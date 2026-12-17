// worldos/power.mjs — 国力评分与外交层级（确定性、可解释）
// 评分 = 领土 25% + 军事 30% + 工业/经济 30% + 稳定度 15%
// 领土/兵力/稳定度来自运行时数据库；工业指数与可动员军力为 1939 静态基线（剧本数据未提供工业字段）。
import * as db from './db.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { shortestPath } from './adj.mjs';
import { getFac, getWorldDir } from './state.mjs';

// ========== 层级 ==========
export const TIERS = {
  super:    { zh: '超级大国', en: 'Superpower',     rank: 4 },
  great:    { zh: '大国',     en: 'Great Power',    rank: 3 },
  regional: { zh: '地区强国', en: 'Regional Power', rank: 2 },
  minor:    { zh: '小国',     en: 'Minor Power',    rank: 1 },
};
export function tierLabel(tier, lang = 'zh') {
  return TIERS[tier]?.[lang === 'en' ? 'en' : 'zh'] || tier;
}

// ========== 1939 静态基线：工业/经济指数（0-100）==========
const INDUSTRY = {
  german_empire: 95, united_states: 100, united_kingdom: 88, russia: 80, france: 78,
  italy: 62, austro_hungarian_empire: 55, faction_55: 45, sweden: 42, faction_59: 38,
  netherlands: 38, belgium: 38, switzerland: 36, faction_58: 32, spain: 30, canada: 30,
  ottoman_empire: 28, romania: 28, faction_61: 26, denmark: 22, norway: 20, portugal: 20,
  greece: 20, brazil: 22, argentina: 22, faction_57: 22, south_africa: 20, mexico: 20,
  bulgaria: 18, faction_63: 14, faction_64: 14, faction_65: 12, faction_54: 12,
};

// ========== 1939 静态基线：可动员军力（0-100，与 forces 表的现役集群互补）==========
const ARMY = {
  german_empire: 98, russia: 70, france: 65, united_kingdom: 55, united_states: 45,
  italy: 45, faction_59: 48, ottoman_empire: 38, faction_61: 34, faction_55: 30,
  faction_58: 30, spain: 30, romania: 26, switzerland: 22, greece: 20, sweden: 18,
  bulgaria: 18, netherlands: 15, belgium: 15, portugal: 10, denmark: 12, norway: 12,
  austro_hungarian_empire: 32, canada: 18, south_africa: 16, brazil: 16, argentina: 16,
  mexico: 14, faction_57: 14, faction_63: 12, faction_64: 12, faction_65: 10,
};

// ========== 民族抵抗意志（影响小国是否敢拒绝大国施压）==========
const RESOLVE = {
  russia: 25, united_kingdom: 20, german_empire: 15, france: 8, italy: 5, united_states: 5,
  faction_58: 30,   // 芬兰
  faction_59: 28,   // 波兰
  switzerland: 25, spain: 22, ottoman_empire: 20, faction_61: 18, greece: 15,
  faction_55: 4, romania: 2, bulgaria: 2, denmark: 2, netherlands: 2, belgium: 2,
  norway: 6, sweden: 6, portugal: 3,
};

// ========== 剧本保证：这六国至少是大国 ==========
const POWER_FLOOR = {
  german_empire: 'super',
  russia: 'great', united_kingdom: 'great', france: 'great', italy: 'great', united_states: 'great',
};

// ========== 施压诉求 ==========
export const DEMANDS = {
  territory:  { zh: '割让领土',     en: 'territorial concession',  severity: -18 },
  resource:   { zh: '资源让渡',     en: 'resource concession',     severity: -8  },
  passage:    { zh: '军事通行',     en: 'military transit rights', severity: -2  },
  alignment:  { zh: '外交转向',     en: 'diplomatic realignment',  severity: -12 },
  government: { zh: '政府人事调整', en: 'government reshuffle',    severity: -22 },
};
export function isDemand(key) { return !!DEMANDS[key]; }
export function demandLabel(key, lang = 'zh') {
  return DEMANDS[key]?.[lang === 'en' ? 'en' : 'zh'] || key;
}

// ========== 首都提示（仅用于距离估算，不参与投降判定，避免影响 capitulation 逻辑）==========
const CAPITAL_HINTS = {
  faction_59: 'warsaw', german_empire: 'berlin', russia: 'moscow', united_kingdom: 'london',
  france: 'ile_de_france', italy: 'latium_abruzzi', united_states: 'us_northeast',
  netherlands: 'holland_zeeland', belgium: 'brabant', denmark: 'jutland_isles',
  norway: 'southern_norway', sweden: 'svealand_gotaland', faction_58: 'southern_finland',
  romania: 'wallachia', bulgaria: 'sofia', greece: 'central_greece_peloponnese',
  spain: 'new_castile_extremadura', portugal: 'southern_portugal',
  switzerland: 'bern_west_switzerland', ottoman_empire: 'constantinople',
  faction_61: 'belgrade', austro_hungarian_empire: 'great_hungarian_plain',
};

function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
function num(v, fb) { const n = Number(v); return Number.isFinite(n) ? n : fb; }

function readOwners() {
  const owners = {};
  db.raw('SELECT region_id, faction FROM owners').forEach(r => { owners[r.region_id] = r.faction; });
  return owners;
}

// 单派系评分
function scoreOne(fid, ctx) {
  const provinces = ctx.counts[fid] || 0;
  const territory = clamp(provinces / ctx.maxProv * 100, 0, 100);
  const industry = INDUSTRY[fid] ?? clamp(10 + provinces * 1.5, 8, 45);

  const f = ctx.forces[fid] || null;
  const staticArmy = ARMY[fid] ?? 8;
  let military = staticArmy;
  if (f && f.count > 0) {
    // 现役集群战力（师 × 装备率 × 战备）与静态动员能力加权
    const dyn = clamp(f.effective / 30 * 100, 0, 100);
    military = clamp(staticArmy * 0.6 + dyn * 0.4, 0, 100);
  }

  let stability;
  if (fid === ctx.player) {
    stability = clamp(num(ctx.stats['国家稳定'], 60), 0, 100);
  } else {
    const base = num(ctx.baseline[fid], 0);
    const ratio = base > 0 ? provinces / base : (provinces > 0 ? 1 : 0);
    stability = clamp(55 + clamp((ratio - 1) * 60, -25, 8), 0, 100);
  }

  const score = territory * 0.25 + military * 0.30 + industry * 0.30 + stability * 0.15;
  let tier = score >= 80 ? 'super' : score >= 50 ? 'great' : score >= 34 ? 'regional' : 'minor';
  const floor = POWER_FLOOR[fid];
  if (floor && TIERS[floor].rank > TIERS[tier].rank) tier = floor;

  return {
    id: fid,
    score: Math.round(score * 10) / 10,
    tier,
    rank: TIERS[tier].rank,
    provinces,
    divisions: f?.divisions || 0,
    industry,
    military: Math.round(military * 10) / 10,
    stability: Math.round(stability * 10) / 10,
  };
}

// 全量快照
export function snapshot(opts = {}) {
  const fac = opts.fac || getFac() || {};
  const owners = opts.owners || readOwners();
  const counts = {};
  for (const f of Object.values(owners)) counts[f] = (counts[f] || 0) + 1;

  const forces = opts.forces || db.listForces();
  const fmap = {};
  for (const f of forces) {
    if (f.destroyed) continue;
    const o = fmap[f.faction] || (fmap[f.faction] = { count: 0, divisions: 0, effective: 0 });
    o.count++;
    o.divisions += f.divisions;
    o.effective += f.divisions * num(f.equipment, 0.5) * num(f.readiness, 0.5);
  }

  const ctx = {
    counts, forces: fmap, maxProv: Math.max(1, ...Object.values(counts)),
    baseline: opts.baseline || db.getKV('owner_baseline') || {},
    stats: opts.stats || db.getKV('stats') || {},
    player: opts.playerFaction || db.getKV('player_faction') || 'russia',
  };

  const byId = {};
  for (const [fid, f] of Object.entries(fac)) {
    byId[fid] = { ...scoreOne(fid, ctx), label: f.label || fid, labelEn: f.en || f.label || fid };
  }
  // 防御性：有省份但不在 factions.json 的 id 也纳入
  for (const fid of Object.keys(counts)) {
    if (byId[fid]) continue;
    byId[fid] = { ...scoreOne(fid, ctx), label: fid, labelEn: fid };
  }
  return { player: ctx.player, byId };
}

export function factionOf(snap, fid) { return snap?.byId?.[fid] || null; }

// ========== 系统提示：国力层级 + 外交态度规则 ==========
export function powerPrompt(lang = 'zh', snap = snapshot()) {
  const EN = lang === 'en';
  const groups = { super: [], great: [], regional: [], minor: [] };
  for (const s of Object.values(snap.byId)) groups[s.tier].push(s);
  const sortDesc = (a, b) => b.score - a.score;
  for (const k of Object.keys(groups)) groups[k].sort(sortDesc);
  const nm = (arr, n) => arr.slice(0, n).map(s => EN ? s.labelEn : s.label).join(EN ? ', ' : '、');

  const lines = [];
  lines.push(EN ? '## Power Tiers (server-scored; narrative MUST respect)' : '## 国力层级（服务端评分，叙事必须遵守）');
  lines.push(EN ? `- Superpower: ${nm(groups.super, 3)}` : `- 超级大国：${nm(groups.super, 3)}`);
  lines.push(EN ? `- Great Powers: ${nm(groups.great, 8)}` : `- 大国：${nm(groups.great, 8)}`);
  lines.push(EN ? `- Regional Powers: ${nm(groups.regional, 8)}` : `- 地区强国：${nm(groups.regional, 8)}`);
  lines.push(EN ? `- Minor Powers: ${nm(groups.minor, 6)} and ${Math.max(0, groups.minor.length - 6)} others` : `- 小国：${nm(groups.minor, 6)} 等 ${groups.minor.length} 国`);
  lines.push('');
  lines.push(EN ? '## Diplomatic Attitude Rules (hard constraints)' : '## 外交态度规则（硬性约束）');
  if (EN) {
    lines.push('1. Great Powers / Superpowers may threaten, issue ultimatums, and demand concessions from regional/minor powers; minors default to compliance, bargaining, or fear.');
    lines.push('2. Minor powers must NOT insult or humiliate great powers without cause — only if they have a great-power patron, or their existence is at stake (capital lost / all territory gone).');
    lines.push('3. Great powers of the same tier may be blunt and unyielding to each other.');
    lines.push('4. Hostile relations allow cold or tough wording, but the power gap still caps how defiant a minor may sound.');
    lines.push('5. If the server has already determined a stance/outcome (accept / counter / refuse), you MUST obey it and never rewrite it into the opposite attitude.');
  } else {
    lines.push('1. 大国/超级大国对地区强国和小国可以威胁、下最后通牒、要求割让或让渡；小国默认顺从、讨价还价或恐惧。');
    lines.push('2. 小国不得无缘无故辱骂、羞辱大国；除非它有同级大国作靠山，或已触及亡国条件（首都失守/领土尽失）。');
    lines.push('3. 同级大国之间可以强硬、互不相让，不必低声下气。');
    lines.push('4. 关系敌对时可以冷淡强硬，但国力差距仍限制小国的强硬上限。');
    lines.push('5. 若后端已给出 stance/outcome（接受/讨价还价/拒绝），必须服从，不得改写成相反态度。');
  }
  return lines.join('\n');
}

// ========== 外交对话上下文（供 /api/diplo/send 与前端使用）==========
export function diploContext(fromId, toId, lang = 'zh', snap = snapshot()) {
  const a = snap.byId[fromId], b = snap.byId[toId];
  if (!a || !b) return null;
  const EN = lang === 'en';
  let tone, guidance;
  const rankGap = b.rank - a.rank;
  // 只有明显弱势方才转为恭顺：大国对超级大国仍可强硬（tone=equal）
  const deferential = rankGap >= 2 || (rankGap === 1 && a.rank <= 2);
  if (deferential) {
    tone = 'deferential';
    guidance = EN
      ? 'Their power clearly exceeds yours: stay restrained, respectful, or bargain; never insult, humiliate, or threaten them unless your existence is at stake.'
      : '对方国力明显强于你方：保持克制、恭敬或讨价还价，不得辱骂、羞辱或威胁对方；只有触及亡国条件时才可强硬表态。';
  } else if (b.rank < a.rank) {
    tone = 'dominant';
    guidance = EN
      ? 'You are stronger: you may pressure, threaten, or issue an ultimatum; if they are rude, you may rebuke them.'
      : '你方国力强于对方：可以施压、威胁或下最后通牒；对方若出言不逊，可予训斥。';
  } else {
    tone = 'equal';
    guidance = EN
      ? 'Comparable power: you may be blunt and unyielding, and need not grovel; keep diplomatic form.'
      : '双方国力接近或同级：可以强硬、互不相让，不必低声下气，但仍需外交辞令。';
  }
  const pub = (s) => ({
    id: s.id, label: EN ? s.labelEn : s.label, score: s.score,
    tier: s.tier, tierLabel: tierLabel(s.tier, lang), rank: s.rank,
    provinces: s.provinces, divisions: s.divisions,
  });
  return {
    from: pub(a), to: pub(b), tone, guidance, mustObey: true,
    lang: EN ? 'en' : 'zh',
  };
}

// ========== 施压裁定（确定性；seed 可复现）==========
function mulberry32(seed) {
  let t = seed >>> 0;
  return function () {
    t = (t + 0x6D2B79F5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

export function evaluatePressure({
  attacker, target, demand = 'territory', relationStatus = '',
  hasPatron = false, distancePx = null, atWar = false, seed = null,
}) {
  if (!attacker || !target) throw new Error('attacker/target required');
  const spec = DEMANDS[demand] || DEMANDS.territory;
  const gap = attacker.score - target.score;

  const factors = {
    base: 40,
    powerGap: clamp(gap * 0.6, -25, 30),
    targetTier: target.tier === 'minor' ? 14 : target.tier === 'regional' ? 6 : target.tier === 'great' ? -18 : -28,
    relation: /同盟|联盟|友好|allied|alliance|friendly/i.test(relationStatus) ? 8 : (/敌对|交战|宣战|war|hostile/i.test(relationStatus) ? -18 : 0),
    patron: hasPatron ? -22 : 0,
    distance: distancePx == null ? -8 : distancePx <= 120 ? 8 : distancePx <= 300 ? 0 : -8,
    atWar: atWar ? -12 : 0,
    demand: spec.severity,
    resolve: -(RESOLVE[target.id] ?? 5),
  };
  const rand = seed == null ? Math.random() : mulberry32(Number(seed))();
  factors.jitter = Math.round((rand * 2 - 1) * 10);

  let w = 0;
  for (const v of Object.values(factors)) w += v;
  w = clamp(w, 0, 100);
  const outcome = w >= 55 ? 'accept' : w >= 38 ? 'counter' : 'refuse';
  return { outcome, willingness: Math.round(w), factors, demand };
}

// ========== 距离：两派系首都（或首个省份）在地图上的像素距离 ==========
let ANCHORS = null;
function anchors() {
  if (ANCHORS) return ANCHORS;
  ANCHORS = {};
  try {
    const fp = path.join(getWorldDir() || '', 'apps', 'map.json');
    if (getWorldDir() && fs.existsSync(fp)) {
      const j = JSON.parse(fs.readFileSync(fp, 'utf8'));
      for (const r of j.regions || []) if (r.id && Array.isArray(r.mapAnchor)) ANCHORS[r.id] = r.mapAnchor;
    }
  } catch {}
  return ANCHORS;
}

export function distanceBetween(owners, fromId, toId, capitals = {}) {
  const capitalOf = (fid) => {
    const known = capitals[fid] || CAPITAL_HINTS[fid];
    if (known && owners[known] === fid) return known;
    const owned = Object.keys(owners).filter(r => owners[r] === fid).sort();
    return owned[0] || null;
  };
  const a = capitalOf(fromId), b = capitalOf(toId);
  if (!a || !b) return null;
  if (a === b) return 0;
  const A = anchors();
  if (A[a] && A[b]) {
    const dx = A[a][0] - A[b][0], dy = A[a][1] - A[b][1];
    return Math.round(Math.sqrt(dx * dx + dy * dy));
  }
  const r = shortestPath(a, b);
  return r ? r.steps * 60 : null;
}
