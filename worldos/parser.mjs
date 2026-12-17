// worldos/parser.mjs — TURN JSON 解析 + 强制兜底
// 接收 LLM 返回的原始 text，提取 TURN JSON 块，校验，应用到 state

import * as db from './db.mjs';
import { getProv, getFac } from './state.mjs';
import { buildForcesBlock, estimateCasualties } from './forces.mjs';
import { TERRAIN } from './adj.mjs';

// ========== 从 LLM 原始输出里提取 JSON ==========
export function extractTurnJson(rawText) {
  // 尝试多种方式找 JSON
  let json = null;

  // 1. 先找 ```json ... ``` 代码块
  const m1 = rawText.match(/```json\s*([\s\S]*?)```/);
  if (m1) {
    try { json = JSON.parse(m1[1].trim()); } catch {}
  }
  if (!json) {
    // 2. 找第一个 { ... } 大对象
    const m2 = rawText.match(/\{[\s\S]*\}/);
    if (m2) {
      try { json = JSON.parse(m2[0]); } catch {}
    }
  }
  if (!json) {
    // 3. 逐字符找合法 JSON 对象（宽容解析）
    let depth = 0, start = -1;
    for (let i = 0; i < rawText.length; i++) {
      const c = rawText[i];
      if (c === '{') { if (depth === 0) start = i; depth++; }
      if (c === '}') { depth--; if (depth === 0 && start >= 0) {
        try { json = JSON.parse(rawText.slice(start, i + 1)); break; } catch {}
      }}
    }
  }

  if (!json) {
    // 4. 实在不行就造一个空的带默认值的
    json = { events: [{ date: new Date().toISOString().slice(0, 10), text: '(AI 输出解析失败，请见原始回复)' }] };
  }

  return json;
}

// ========== 主解析函数 ==========
export function parseAndApply(rawText, opts = {}) {
  const { clock = '1939年9月1日', turn = 0 } = opts;
  const prov = getProv();
  const fac = getFac();
  const forcesBlock = buildForcesBlock({});

  const t = extractTurnJson(rawText);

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
  if (Array.isArray(t.events)) {
    for (const e of t.events) {
      if (typeof e === 'string') {
        eventsOut.push({ date: clock, text: e.trim() });
        continue;
      }
      if (e && typeof e.text === 'string') {
        eventsOut.push({ date: e.date || clock, text: e.text.trim() });
      }
    }
  }
  // 按日期字符串排序（兼容 ISO 和中文日期）
  eventsOut.sort((a, b) => String(a.date).localeCompare(String(b.date)));

  // ========== summary ==========
  summary = t.summary || '';

  // ========== options ==========
  options = (Array.isArray(t.options) ? t.options : [])
    .map(o => {
      // 兼容对象格式 {label, text, value} 和纯字符串
      let s;
      if (typeof o === 'object' && o !== null) s = o.label || o.text || o.value || '';
      else s = String(o || '');
      return s.replace(/^\s*[A-Da-d][.、)）:：]\s*/, '').trim();
    })
    .filter(s => s);

  // ========== stats ==========
  if (t.stats && typeof t.stats === 'object') {
    for (const [k, v] of Object.entries(t.stats)) {
      if (typeof v === 'number') statsDelta[k] = Math.max(0, Math.min(100, v));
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
  if (t.relations && typeof t.relations === 'object') {
    for (const [fid, rel] of Object.entries(t.relations)) {
      if (!fac[fid] || typeof rel !== 'object') continue;
      relationsDelta[fid] = {
        status: rel.status || '中立',
        note: rel.note || '',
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
  const resolveProvKey = (k) => {
    if (prov[k]) return k;
    if (zhToProv[k]) return zhToProv[k];
    const bare = String(k).replace(/[（(].*?[)）]/g, '').trim();
    if (zhToProv[bare]) return zhToProv[bare];
    if (labelToProv[bare]) return labelToProv[bare];
    for (const [zh, pid] of Object.entries(zhToProv)) if (zh.includes(bare) || bare.includes(zh)) return pid;
    return null;
  };

  // 先处理 AI 显式给的 owners
  if (t.owners && typeof t.owners === 'object') {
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
  if (t.defense && typeof t.defense === 'object') {
    for (const [k, v] of Object.entries(t.defense)) {
      const pk = resolveProvKey(k);
      if (!pk || typeof v !== 'number') continue;
      defenseDelta[pk] = Math.max(0, Math.min(100, Math.round(v)));
    }
  }

  // 如果 owners 有变更但 defense 没对应更新，兜底：攻方占领的省 defense 变成其攻方装备率对应的水平
  for (const [pk, newOwner] of Object.entries(ownersDelta)) {
    if (!defenseDelta[pk]) {
      const battle = forcesBlock.battles.find(b => b.region === pk);
      if (battle) {
        defenseDelta[pk] = Math.round(battle.attacker.equipment * 80);
      } else {
        defenseDelta[pk] = 40; // 默认
      }
    }
  }

  // ========== forces_delta（AI 给的伤亡）==========
  const forcesDelta = t.forces_delta || {};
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
    const ai = forcesDelta[facId] || {};
    const est = estimatedCasualties[facId] || 0;
    finalForcesDelta[facId] = {
      casualties: ai.casualties ?? est,
      equipment_loss: ai.equipment_loss ?? 0,
      readiness_loss: ai.readiness_loss ?? 0,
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
      const killedForThis = Math.max(0, Math.round(killedTotal * share));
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

  // ========== surrender — AI 明确宣告某国投降（后续由服务端确定性划归）==========
  const surrenders = [];
  const rawSurrender = t.surrender ?? t.surrenders;
  if (rawSurrender) {
    const list = Array.isArray(rawSurrender) ? rawSurrender : [rawSurrender];
    for (const s of list) {
      const id = typeof s === 'string' ? s : (s && (s.faction || s.id));
      if (id && fac[id] && !surrenders.includes(id)) surrenders.push(id);
    }
  }

  return {
    ownersDelta, defenseDelta, eventsOut, messagesOut,
    relationsDelta, statsDelta, summary, options,
    finalForcesDelta, changes, forcesApplied,
    surrenders,
    raw: t,
    forcesBlock,  // 把 FORCES_BLOCK 回传，前端可能要用
  };
}
