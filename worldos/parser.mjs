// worldos/parser.mjs — TURN JSON 解析 + 强制兜底
// 接收 LLM 返回的原始 text，提取 TURN JSON 块，校验，应用到 state

import * as db from './db.mjs';
import { getProv, getFac } from './state.mjs';
import { buildForcesBlock, estimateCasualties } from './forces.mjs';
import { TERRAIN } from './adj.mjs';

// ========== 从 LLM 原始输出里提取 JSON ==========
function tryParse(text) {
  try { return JSON.parse(text); } catch { return null; }
}

// 从 start 开始按括号配对截取（识别字符串内的括号），未闭合返回 null
function sliceBalanced(text, start) {
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; continue; }
    if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

// 修复被 max_tokens 截断的 JSON：去掉尾部残缺片段 + 补齐引号/括号
function repairTruncated(text) {
  let t = text.trim();
  for (let attempt = 0; attempt < 40; attempt++) {
    let out = t.replace(/[,:]\s*$/, '');
    let depth = 0, inStr = false, esc = false;
    const stack = [];
    for (let i = 0; i < out.length; i++) {
      const c = out[i];
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') { inStr = true; continue; }
      if (c === '{' || c === '[') { stack.push(c === '{' ? '}' : ']'); depth++; }
      else if (c === '}' || c === ']') { stack.pop(); depth--; }
    }
    let repaired = out;
    if (inStr) repaired += '"';
    for (let i = stack.length - 1; i >= 0; i--) repaired += stack[i];
    const j = tryParse(repaired);
    if (j && typeof j === 'object' && !Array.isArray(j)) return j;
    // 仍然不合法 → 砍掉最后一个逗号之后的片段再试
    const cut = out.lastIndexOf(',');
    if (cut <= 0) break;
    t = out.slice(0, cut);
  }
  return null;
}

// 只有含至少一个 TURN 字段的对象才算有效回合，避免把正文/数组里的零散对象当成回合
const TURN_KEYS = ['events', 'owners', 'defense', 'forces_delta', 'stats', 'messages', 'relations', 'summary', 'options'];
function looksLikeTurn(o) {
  return !!o && typeof o === 'object' && !Array.isArray(o) && TURN_KEYS.some(k => k in o);
}

export function extractTurnJson(rawText) {
  const raw = String(rawText ?? '').trim();
  if (!raw) return { __parse_failed: true };

  // 1. ```json ... ``` / ```JSON ... ``` / ``` ... ```
  for (const m of raw.matchAll(/```[ \t]*(?:json)?[ \t]*\r?\n?([\s\S]*?)```/gi)) {
    const body = m[1].trim();
    const j = tryParse(body) || repairTruncated(body);
    if (looksLikeTurn(j)) return j;
  }

  // 2. 按出现顺序尝试每个对象起点：先完整配对解析，失败再按截断修复
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] !== '{') continue;
    const seg = sliceBalanced(raw, i);
    const j = seg ? tryParse(seg) : repairTruncated(raw.slice(i));
    if (looksLikeTurn(j)) return j;
  }

  return { __parse_failed: true };
}

// ========== 主解析函数 ==========
export function parseAndApply(rawText, opts = {}) {
  const { clock = '1939年9月1日', turn = 0 } = opts;
  const prov = getProv();
  const fac = getFac();
  const forcesBlock = buildForcesBlock({});

  const t = extractTurnJson(rawText);
  const parseFailed = t.__parse_failed === true;

  // AI 输出里的数值一律先做有限性校验，避免 NaN 写进 SQLite 触发约束错误
  const toNum = (v, def = 0) => {
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? n : def;
  };
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

  const ownersDelta = {};
  const defenseDelta = {};
  const eventsOut = [];  // [{date, text}] 干净对象数组
  const messagesOut = [];
  const relationsDelta = {};
  const statsDelta = {};
  const forcesApplied = []; // 这个回合哪些集群被修改了
  let summary = '';
  let options = [];
  const changes = [];

  // ========== events ==========
  if (parseFailed) {
    // 兜底不能静默丢回合：用剧本内时间（而非真实系统时间）记录一条可读事件
    eventsOut.push({ date: clock, text: '（本回合 AI 返回内容无法解析为 TURN JSON，战局按当前态势推进；原始输出已记录到服务端 last_ai_raw）' });
  }
  if (Array.isArray(t.events)) {
    for (const e of t.events) {
      if (typeof e === 'string') {
        if (e.trim()) eventsOut.push({ date: clock, text: e.trim() });
        continue;
      }
      if (e && typeof e.text === 'string' && e.text.trim()) {
        const d = typeof e.date === 'string' && e.date ? e.date : clock;
        eventsOut.push({ date: d, text: e.text.trim() });
      }
    }
  }
  // 按日期字符串排序（兼容 ISO 和中文日期）
  eventsOut.sort((a, b) => String(a.date).localeCompare(String(b.date)));

  // ========== summary ==========
  summary = typeof t.summary === 'string' ? t.summary.trim() : '';

  // ========== options ==========
  options = (Array.isArray(t.options) ? t.options : [])
    .map(o => {
      // 兼容对象格式 {label, text, value} 和纯字符串
      let s;
      if (typeof o === 'object' && o !== null) s = o.label || o.text || o.value || '';
      else s = String(o || '');
      return String(s).replace(/^\s*[A-Da-d][.、)）:：]\s*/, '').trim();
    })
    .filter(s => s);

  // ========== stats ==========
  // 英文 prompt 用 world_tension/national_stability/war_support，前端按中文 key 渲染，这里统一成中文
  const STAT_ALIAS = { world_tension: '世界紧张', national_stability: '国家稳定', war_support: '战争支持' };
  if (isPlainObject(t.stats)) {
    for (const [rawK, v] of Object.entries(t.stats)) {
      const k = STAT_ALIAS[rawK] || rawK;
      const n = toNum(v, NaN);
      if (!Number.isFinite(n)) continue;
      statsDelta[k] = Math.round(clamp(n, 0, 100));
    }
  }

  // ========== messages ==========
  if (Array.isArray(t.messages)) {
    const validMembers = (db.listForces().map(f => f.name)).concat([]); // 扩展
    const junkRe = /^[\s?？!！.。…\-—~、,，；;：:·]*$/;
    for (const m of t.messages) {
      if (!m || typeof m !== 'object') continue;
      const from = m.from || m.name;
      const text = typeof m.text === 'string' ? m.text.trim() : '';
      if (!fac[from] && !validMembers.includes(from)) continue;
      if (text.length < 3 || junkRe.test(text)) continue;
      messagesOut.push({ from: fac[from] ? from : (m.name || from), text, at: Date.now() });
    }
  }

  // ========== relations ==========
  if (isPlainObject(t.relations)) {
    for (const [fid, rel] of Object.entries(t.relations)) {
      // rel 可能是 null（AI 常见输出），直接取属性会抛错并中断整个回合
      if (!fac[fid] || !isPlainObject(rel)) continue;
      relationsDelta[fid] = {
        status: typeof rel.status === 'string' && rel.status ? rel.status : '中立',
        note: typeof rel.note === 'string' ? rel.note : '',
      };
    }
  }

  // ========== owners — 核心！领土变更 ==========
  // 建中文名→省id映射
  const zhToProv = {}, labelToProv = {};
  for (const [pid, pv] of Object.entries(prov)) {
    if (pv.zh) zhToProv[pv.zh.replace(/[（(].*?[)）]/g, '').trim()] = pid;
    if (pv.label) {
      const bare = pv.label.replace(/[（(].*?[)）]/g, '').trim();
      labelToProv[bare] = pid;
    }
  }
  const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const resolveProvKey = (k) => {
    if (hasOwn(prov, k)) return k;
    if (hasOwn(zhToProv, k)) return zhToProv[k];
    const bare = String(k).replace(/[（(].*?[)）]/g, '').trim();
    if (hasOwn(zhToProv, bare)) return zhToProv[bare];
    if (hasOwn(labelToProv, bare)) return labelToProv[bare];
    for (const [zh, pid] of Object.entries(zhToProv)) if (zh.includes(bare) || bare.includes(zh)) return pid;
    return null;
  };

  // 先处理 AI 显式给的 owners
  if (isPlainObject(t.owners)) {
    for (const [k, v] of Object.entries(t.owners)) {
      if (!fac[v]) continue;
      // k 是省 id / 中文名 / 派系 id
      let pk = resolveProvKey(k);
      if (pk) {
        const oldOwner = db.getOwner(pk);
        if (oldOwner !== v) {
          ownersDelta[pk] = v;
          changes.push({ region: pk, label: prov[pk]?.zh || pk, from: oldOwner, fromLabel: fac[oldOwner]?.label || oldOwner, to: v, toLabel: fac[v]?.label || v, by: 'ai' });
        }
        continue;
      }
      // k 不是省 id，但可能是派系 id → 派系覆灭（把 k 的所有省转给 v）
      if (fac[k]) {
        const owned = Object.keys(prov).filter(p => db.getOwner(p) === k);
        for (const pk of owned) {
          ownersDelta[pk] = v;
          changes.push({ region: pk, label: prov[pk]?.zh || pk, from: k, fromLabel: fac[k]?.label || k, to: v, toLabel: fac[v]?.label || v, by: 'ai-takeover' });
        }
      }
    }
  }

  // ========== 强制兜底：AI 漏填但 FORCES_BLOCK 里有明确胜负的战场 ==========
  for (const battle of forcesBlock.battles) {
    const pk = battle.region;
    const oldOwner = db.getOwner(pk);
    if (ownersDelta[pk]) continue; // AI 已经填了，不覆盖

    // force_ratio ≥ 1.5 且攻方得分 > 守方得分 → 自动变色
    const shouldChange = battle.force_ratio >= 1.5 && battle.attack_score > battle.defense_score;
    // 守方完全断供 + 攻方有优势 → 更要变色
    const defenderDestroyed = battle.defender.supply_distance >= 99 && battle.force_ratio >= 1.2;
    // 守方师数=0（FORCES_BLOCK 只列有部队的省，这种情况可能是 owner 已经被灭）
    const attackerFaction = battle.attacker.faction;

    if (shouldChange || defenderDestroyed) {
      if (oldOwner !== attackerFaction) {
        ownersDelta[pk] = attackerFaction;
        changes.push({ region: pk, label: prov[pk]?.zh || pk, from: oldOwner, fromLabel: fac[oldOwner]?.label || oldOwner, to: attackerFaction, toLabel: fac[attackerFaction]?.label || attackerFaction, by: 'auto-ratio', forceRatio: battle.force_ratio });
      }
    }
  }

  // ========== defense ==========
  if (isPlainObject(t.defense)) {
    for (const [k, v] of Object.entries(t.defense)) {
      const pk = resolveProvKey(k);
      if (!pk) continue;
      const n = toNum(v, NaN);
      if (!Number.isFinite(n)) continue;
      defenseDelta[pk] = Math.round(clamp(n, 0, 100));
    }
  }

  // 如果 owners 有变更但 defense 没对应更新，兜底：攻方占领的省 defense 变成其攻方装备率对应的水平
  for (const pk of Object.keys(ownersDelta)) {
    if (defenseDelta[pk] == null) {
      const battle = forcesBlock.battles.find(b => b.region === pk);
      if (battle) {
        defenseDelta[pk] = Math.round(clamp(toNum(battle.attacker?.equipment, 0.5), 0.1, 1) * 80);
      } else {
        defenseDelta[pk] = 40; // 默认
      }
    }
  }

  // ========== forces_delta（AI 给的伤亡）==========
  const forcesDelta = isPlainObject(t.forces_delta) ? t.forces_delta : {};
  // 同时用 FORCES_BLOCK 兜底（AI 不填时自动估算）
  const estimatedCasualties = {};
  for (const battle of forcesBlock.battles) {
    if (battle.defender.divisions <= 0) continue;
    const est = estimateCasualties(
      { divisions: battle.defender.divisions },
      battle.attack_score, battle.defense_score
    );
    if (!estimatedCasualties[battle.defender.faction]) estimatedCasualties[battle.defender.faction] = 0;
    estimatedCasualties[battle.defender.faction] += est.casualties;
  }

  // 合并：AI 给的优先，AI 没给的用估算
  const finalForcesDelta = {};
  for (const facId of new Set([...Object.keys(forcesDelta), ...Object.keys(estimatedCasualties)])) {
    const ai = isPlainObject(forcesDelta[facId]) ? forcesDelta[facId] : {};
    const est = estimatedCasualties[facId] || 0;
    finalForcesDelta[facId] = {
      casualties: Math.max(0, Math.round(toNum(ai.casualties, est))),
      equipment_loss: clamp(toNum(ai.equipment_loss, 0), 0, 1),
      readiness_loss: clamp(toNum(ai.readiness_loss, 0), 0, 1),
      source: ai.casualties !== undefined ? 'ai' : 'estimated',
    };
  }

  // ========== 应用伤亡到 forces 表 ==========
  for (const [facId, delta] of Object.entries(finalForcesDelta)) {
    if (delta.casualties <= 0) continue;
    const forces = db.listForces(facId);
    if (!forces.length) continue;

    // 把伤亡分摊到这个派系的所有集群（按师数比例）
    const totalDivs = forces.reduce((s, f) => s + f.divisions, 0) || 1;
    const killedTotal = delta.casualties;
    const equipLoss = delta.equipment_loss;
    const readLoss = delta.readiness_loss;

    for (const f of forces) {
      const share = f.divisions / totalDivs;
      const killedForThis = clamp(Math.round(killedTotal * share), 0, f.divisions);
      const newDivs = Math.max(0, f.divisions - killedForThis);
      if (newDivs === 0) {
        db.destroyForce(f.id);
        forcesApplied.push({ id: f.id, destroyed: true, by: delta.source });
      } else {
        db.updateForce(f.id, {
          divisions: newDivs,
          equipment: +(Math.max(0.1, f.equipment - equipLoss)).toFixed(2),
          readiness: +(Math.max(0.1, f.readiness - readLoss)).toFixed(2),
        });
        forcesApplied.push({ id: f.id, newDivisions: newDivs, by: delta.source });
      }
    }
  }

  return {
    ownersDelta, defenseDelta, eventsOut, messagesOut,
    relationsDelta, statsDelta, summary, options,
    finalForcesDelta, changes, forcesApplied, parseFailed,
    raw: t,
    forcesBlock,  // 把 FORCES_BLOCK 回传，前端可能要用
  };
}
