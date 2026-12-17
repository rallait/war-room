// worldos/capitulation.mjs — 战败国投降处置与确定性领土划归
// 目标：国家投降后不依赖 LLM 恰好输出完整 owners，也能按剧本/邻接关系一次划清。
import * as db from './db.mjs';
import { BORDER_PAIRS } from './adj.mjs';

// 已知首都（省份 id）。没有列出的派系走「剩余省份比例」或玩家手动处置。
export const CAPITALS = {
  faction_59: 'warsaw',        // 波兰
  german_empire: 'berlin',
  russia: 'moscow',
  united_kingdom: 'london',
};

// 剧本化的瓜分方案（目前只有波兰：德/苏按历史分界线）
export const PARTITION_PLANS = {
  faction_59: {
    label: '瓜分波兰',
    split: {
      german_empire: ['warsaw', 'kielce', 'lublin', 'west_galicia', 'galicia_przemysl'],
      russia: ['lomza_bialystok', 'grodno', 'brest_litovsk', 'volhynia', 'vilna', 'tarnopol', 'stanislau', 'east_galicia'],
    },
  },
};

const NEI = (() => {
  const m = {};
  for (const [a, b] of BORDER_PAIRS) {
    (m[a] || (m[a] = [])).push(b);
    (m[b] || (m[b] = [])).push(a);
  }
  return m;
})();

export function snapshotOwners() {
  const owners = {};
  db.raw('SELECT region_id, faction FROM owners').forEach(r => { owners[r.region_id] = r.faction; });
  return owners;
}

export function surrenderState() {
  return db.getKV('surrender_state') || {};
}

function counts(owners) {
  const c = {};
  for (const f of Object.values(owners)) c[f] = (c[f] || 0) + 1;
  return c;
}

// 1939 开局各省份数基线；老存档没有基线时用当前局面兜底一次
export function ensureBaseline(owners) {
  let base = db.getKV('owner_baseline');
  if (!base || !Object.keys(base).length) {
    base = counts(owners);
    db.setKV('owner_baseline', base);
  }
  return base;
}

// 剩余省优先给接壤最多的受益国；没有接壤时用剧本默认受益国
function neighborBeneficiary(region, faction, owners, allowed) {
  const tally = {};
  for (const nb of NEI[region] || []) {
    const o = owners[nb];
    if (!o || o === faction) continue;
    if (allowed && !allowed.includes(o)) continue;
    tally[o] = (tally[o] || 0) + 1;
  }
  const list = Object.entries(tally).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return list.length ? list[0][0] : null;
}

// 生成确定性划归方案：{ label, moves:[{region,to}] }
export function planFor(faction, owners) {
  const owned = Object.keys(owners).filter(r => owners[r] === faction).sort();
  const plan = PARTITION_PLANS[faction];
  if (plan) {
    const assigned = {};
    for (const [to, regs] of Object.entries(plan.split)) for (const r of regs) assigned[r] = to;
    const beneficiaries = Object.keys(plan.split);
    const moves = owned.map(region => {
      const to = assigned[region]
        || neighborBeneficiary(region, faction, owners, beneficiaries)
        || beneficiaries[0];
      return { region, to };
    });
    return { label: plan.label, moves };
  }
  const moves = [];
  for (const region of owned) {
    const to = neighborBeneficiary(region, faction, owners, null);
    if (to) moves.push({ region, to });
  }
  return { label: '领土划归', moves };
}

// 可处置状态（前端入口 / 接口展示用）
export function candidates(owners, fac, playerFaction) {
  const base = ensureBaseline(owners);
  const st = surrenderState();
  const cur = counts(owners);
  const out = [];
  for (const [fid, initial] of Object.entries(base)) {
    const owned = cur[fid] || 0;
    if (!owned) continue;
    const cap = CAPITALS[fid];
    const capitalLost = !!(cap && owners[cap] && owners[cap] !== fid);
    const ratio = owned / Math.max(1, initial);
    const hasPlan = !!PARTITION_PLANS[fid];
    const canSurrender = fid !== playerFaction && !st[fid]
      && (capitalLost || ratio <= 0.5);
    if (!canSurrender && !st[fid]) continue;
    out.push({
      id: fid,
      label: fac[fid]?.label || fid,
      owned, initial,
      capital: cap || null,
      capitalLost,
      ratio: Math.round(ratio * 100) / 100,
      hasPlan,
      canSurrender,
      surrendered: !!st[fid],
      mode: st[fid]?.mode || null,
    });
  }
  return out.sort((a, b) => Number(a.surrendered) - Number(b.surrendered) || a.ratio - b.ratio);
}

// 执行一次投降处置（幂等：已处置直接返回 already）
// mode: 'partition'（默认，按方案划归）| 'negotiate'（停战谈判，不割地）
export function surrender(faction, opts, ctx) {
  const { mode = 'partition', by = 'player', turn = 0, clock = '' } = opts || {};
  const { owners, fac } = ctx;
  const st = surrenderState();
  if (st[faction]) {
    return { already: true, faction, label: st[faction].label, mode: st[faction].mode, moves: st[faction].moves || [] };
  }
  if (!fac[faction]) return { error: '未知派系: ' + faction };
  const plan = planFor(faction, owners);
  const moves = mode === 'negotiate' ? [] : plan.moves;
  const label = mode === 'negotiate' ? '停战谈判' : plan.label;

  db.transaction(() => {
    for (const m of moves) {
      db.setOwner(m.region, m.to, Date.now());
      db.setDefense(m.region, 30);
    }
    const next = surrenderState();
    next[faction] = {
      at: Date.now(), mode, by, turn, clock,
      label,
      moves: moves.map(m => ({ region: m.region, from: faction, to: m.to })),
    };
    db.setKV('surrender_state', next);
    const who = [...new Set(moves.map(m => fac[m.to]?.label || m.to))].join('、');
    const text = mode === 'negotiate'
      ? `⚑ ${fac[faction]?.label || faction} 接受停战谈判，暂不割让领土。`
      : `⚑ ${fac[faction]?.label || faction} 投降：${label}${moves.length ? `，${moves.length} 省划归 ${who}` : ''}。`;
    db.insertEvent(turn, clock, text, Date.now());
  });

  return { already: false, faction, label, mode, moves };
}

// 回合结束后的自动判定：首都失守的剧本国家 / 剩余领土过少的国家自动处置
export function autoSurrender({ owners, fac, playerFaction, turn, clock }) {
  const base = ensureBaseline(owners);
  const st = surrenderState();
  const cur = counts(owners);
  const applied = [];
  for (const [fid, initial] of Object.entries(base)) {
    if (fid === playerFaction || st[fid]) continue;
    const owned = cur[fid] || 0;
    if (!owned) continue;
    const cap = CAPITALS[fid];
    const capitalLost = !!(cap && owners[cap] && owners[cap] !== fid);
    const ratio = owned / Math.max(1, initial);
    const trigger = (PARTITION_PLANS[fid] && capitalLost)
      || (capitalLost && ratio <= 0.6)
      || (!cap && ratio <= 0.3);
    if (!trigger) continue;
    const r = surrender(fid, { mode: 'partition', by: 'auto', turn, clock }, { owners, fac });
    if (r && !r.error) applied.push(r);
  }
  return applied;
}
