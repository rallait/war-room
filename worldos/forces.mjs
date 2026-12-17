// worldos/forces.mjs — 部队池 / 调动 / 损失计算
import * as db from './db.mjs';
import { shortestPath, getTerrain, ADJACENT } from './adj.mjs';

// ========== 师级单位参数（简化）==========
// 每个师的基础火力（按派系）
const DIVISION_FIREPOWER = {
  german_empire: 85,      // 装甲师强
  russia: 68,              // 步兵为主但数量多
  france: 72,
  united_kingdom: 75,
  italy: 55,               // 墨索里尼的军队较弱
  united_states: 80,
  japan: 70,
  austro_hungarian_empire: 50,
  romania: 42,
  hungary: 45,
  bulgaria: 40,
};

// 机动速度（每回合能跨几个省）
const DIVISION_SPEED = {
  german_empire: 2.5,  // 装甲师快
  russia: 1.5,
  france: 1.8,
  united_kingdom: 2.0,
  italy: 1.6,
  united_states: 2.2,
};
const DEFAULT_SPEED = 1.5;

export function divisionFirepower(faction) {
  return DIVISION_FIREPOWER[faction] ?? 55;
}
export function divisionSpeed(faction) {
  return DIVISION_SPEED[faction] ?? DEFAULT_SPEED;
}

// ========== 计算一个集群的总火力 ==========
export function clusterFirepower(cluster) {
  const base = divisionFirepower(cluster.faction) * cluster.divisions;
  const equipMod = cluster.equipment ?? 0.6;
  const readMod = cluster.readiness ?? 0.5;
  return Math.round(base * equipMod * (0.5 + readMod * 0.5));
  // 装备 0.6 → ×0.6；准备度 0.5 → ×(0.5 + 0.25) = ×0.75；总修正 ×0.45
  // 德国 85 × 14 师 = 1190 基础 × 0.88 × (0.5 + 0.85×0.5) = 约 900 实际
}

// ========== 计算调动回合数 ==========
export function computeMove(fromRegion, toRegion, faction) {
  if (fromRegion === toRegion) return { steps: 0, turns: 0, path: [fromRegion] };
  const route = shortestPath(fromRegion, toRegion);
  let steps;
  if (route) {
    steps = route.steps;
  } else {
    // 邻接图不完整 → 用坐标估算直线距离（省数 ≈ 像素距离 / 150）
    // provinces map 在 state.mjs INIT_FORCES 里没加载到 forces.mjs，
    // 这里用一个保守值：默认 3-8 步（玩家指令总是"可达"）
    steps = 5; // 兜底：中等距离
  }
  const speed = divisionSpeed(faction);
  const turns = Math.max(1, Math.ceil(steps / speed));
  return { steps, turns, path: route?.path || [fromRegion, toRegion] };
}

// ========== 计算补给距离 ==========
// 核心省：派系领土中省会/最大城市所在省
const CORE_REGIONS = {
  german_empire: 'berlin',
  russia: 'moscow',
  france: 'ile_de_france',
  united_kingdom: 'london',
  italy: 'latium_abruzzi',
  romania: 'wallachia',
  hungary: 'great_hungarian_plain',
  austro_hungarian_empire: 'austria_styria_carniola',
  bulgaria: 'sofia',
  serbia: 'belgrade',
};

// 1939年9月的同盟关系
const ALLIANCES = [
  ['united_kingdom', 'france', 'russia'],       // 反法西斯同盟
  ['german_empire', 'italy', 'hungary'],        // 轴心国
];
export function isAllied(a, b) {
  if (a === b) return true;
  for (const bloc of ALLIANCES) {
    if (bloc.includes(a) && bloc.includes(b)) return true;
  }
  return false;
}

export function computeSupplyDistance(regionId, faction) {
  const core = CORE_REGIONS[faction];
  if (!core) return 0; // 没核心省 → 不扣供给
  if (core === regionId) return 0;
  // 如果核心省不在邻接图里（没手工配置），跳过补给惩罚
  // 这能避免开局所有集群被误判为"断供"
  if (!ADJACENT.has(core)) return 0;
  if (!ADJACENT.has(regionId)) return 0;
  const route = shortestPath(regionId, core);
  if (!route) return 0; // 不可达也不算断供（地图不完整时的兜底）
  return route.steps;
}

// ========== 综合战场分 ==========
// 规则引擎算出来的分，AI 可以参考但有最终判断权
export function computeBattleScore(cluster, terrainMod, supplyDistance) {
  const baseFire = clusterFirepower(cluster);
  // 地形修正（守方有利 → 攻方火力要打折扣）
  const terrainFactor = terrainMod; // 守方山地 0.6 → 攻方火力 ×0.6
  // 补给修正：距离 0-2 正常，>2 每回合 ×0.85
  let supplyFactor = 1.0;
  if (supplyDistance > 2) supplyFactor = Math.pow(0.85, supplyDistance - 2);
  if (supplyDistance >= 99) supplyFactor = 0.3; // 断供！
  return Math.round(baseFire * terrainFactor * supplyFactor);
}

// ========== 损失计算（AI 不填时兜底）==========
// 根据胜负分算伤亡比例
// 注意：这是**兜底**，AI 可以填更精确的 casualties，这里是安全网
export function estimateCasualties(cluster, winScore, loseScore) {
  // winScore/loseScore 是攻方得分 vs 守方得分
  const ratio = winScore / Math.max(1, loseScore);
  let winLossPct, loseLossPct;

  if (ratio >= 3.0) {
    winLossPct = 0.08;   // 碾压：胜方损失 8%
    loseLossPct = 0.70;  // 败方 70%（基本打残）
  } else if (ratio >= 2.0) {
    winLossPct = 0.12;
    loseLossPct = 0.45;
  } else if (ratio >= 1.5) {
    winLossPct = 0.20;
    loseLossPct = 0.35;
  } else if (ratio >= 1.0) {
    winLossPct = 0.28;
    loseLossPct = 0.28;  // 势均力敌，双方都惨
  } else {
    winLossPct = 0.35;
    loseLossPct = 0.20;
  }

  const casualties = Math.round(cluster.divisions * loseLossPct);
  const equipLoss = +(loseLossPct * 0.6).toFixed(2); // 装备损失率是伤亡率的 60%
  const readLoss = +(loseLossPct * 0.5).toFixed(2);  // 准备度下降

  return {
    casualties,
    equipLoss,
    readLoss,
    newDivisions: Math.max(1, cluster.divisions - casualties),
    newEquipment: Math.max(0.1, +(cluster.equipment - equipLoss).toFixed(2)),
    newReadiness: Math.max(0.1, +(cluster.readiness - readLoss).toFixed(2)),
  };
}

// ========== 应用损失到数据库 ==========
export function applyLosses(clusterId, losses) {
  if (losses.newDivisions <= 0 || losses.casualties >= losses.currentDivisions) {
    db.destroyForce(clusterId);
    return { destroyed: true };
  }
  db.updateForce(clusterId, {
    divisions: losses.newDivisions,
    equipment: losses.newEquipment,
    readiness: losses.newReadiness,
  });
  return { destroyed: false };
}

// ========== 构建 FORCES_BLOCK 给 AI ==========
// 遍历所有省，找出哪些省有**双方部队对峙**（就是战场）
export function buildForcesBlock(provEntries) {
  const allForces = db.listForces();
  const regionMap = new Map(); // regionId → [{faction, divisions, equipment, readiness, firepower, supplyDistance}]

  for (const f of allForces) {
    if (!regionMap.has(f.region_id)) regionMap.set(f.region_id, []);
    const supplyDist = computeSupplyDistance(f.region_id, f.faction);
    regionMap.get(f.region_id).push({
      id: f.id,
      name: f.name,
      faction: f.faction,
      divisions: f.divisions,
      equipment: f.equipment,
      readiness: f.readiness,
      supply_distance: supplyDist,
      firepower: clusterFirepower(f),
    });
  }

  const battles = [];
  const movements = []; // 玩家调动中待到达的集群
  const frontlineHeat = {}; // regionId → 'hot'|'warm'|'calm'

  for (const [regionId, clusters] of regionMap) {
    // 按 faction 分组
    const byFaction = {};
    for (const c of clusters) {
      if (!byFaction[c.faction]) byFaction[c.faction] = [];
      byFaction[c.faction].push(c);
    }
    const factions = Object.keys(byFaction);

    // 只有一个派系 → 平静
    if (factions.length <= 1) {
      frontlineHeat[regionId] = 'calm';
      continue;
    }

    // 多派系 → 这是战场
    const terrainMod = getTerrain(regionId).mod;
    const terrainName = getTerrain(regionId).label;

    // 找到这个省的 owner（从 SQLite owners 表）
    const ownerFac = db.getOwner(regionId);

    // 攻方 = 非 owner 派系中**与 owner 非同盟**的派系；守方 = owner 派系
    let attackerFactions = factions.filter(f => f !== ownerFac && !isAllied(f, ownerFac));
    let defenderFactions = factions.filter(f => f === ownerFac || isAllied(f, ownerFac));

    // 如果所有非 owner 都是友军 → 这省是联合驻扎，不是战场
    if (attackerFactions.length === 0) {
      frontlineHeat[regionId] = 'calm';
      continue;
    }

    // 如果省还没在 owners 表里，就用派系火力最大那对来决定攻/守
    if (!ownerFac || defenderFactions.length === 0) {
      const sorted = factions.sort((a, b) =>
        Object.values(byFaction[b]).reduce((s, c) => s + c.firepower, 0) -
        Object.values(byFaction[a]).reduce((s, c) => s + c.firepower, 0)
      );
      attackerFactions = [sorted[0]];
      defenderFactions = sorted.slice(1);
    }

    const attackerDivisions = Object.values(byFaction[attackerFactions[0]] || {}).reduce((s, c) => s + c.divisions, 0);
    const defenderDivisions = defenderFactions.reduce((s, f) =>
      s + Object.values(byFaction[f] || {}).reduce((ss, c) => ss + c.divisions, 0), 0);
    const attackerFire = Object.values(byFaction[attackerFactions[0]] || {}).reduce((s, c) => s + c.firepower, 0);
    const defenderFire = defenderFactions.reduce((s, f) =>
      s + Object.values(byFaction[f] || {}).reduce((ss, c) => ss + c.firepower, 0), 0);
    const attackerEquip = +((byFaction[attackerFactions[0]] || []).reduce((s, c) => s + c.equipment, 0) / Math.max(1, (byFaction[attackerFactions[0]] || []).length)).toFixed(2);
    const defenderEquip = +(defenderFactions.reduce((s, f) =>
      s + (byFaction[f] || []).reduce((ss, c) => ss + c.equipment, 0), 0) / Math.max(1, defenderDivisions > 0 ? defenderFactions.reduce((s, f) => s + (byFaction[f] || []).length, 0) : 1)).toFixed(2);
    const attackerRead = +((byFaction[attackerFactions[0]] || []).reduce((s, c) => s + c.readiness, 0) / Math.max(1, (byFaction[attackerFactions[0]] || []).length)).toFixed(2);
    const defenderRead = +(defenderFactions.reduce((s, f) =>
      s + (byFaction[f] || []).reduce((ss, c) => ss + c.readiness, 0), 0) / Math.max(1, defenderDivisions > 0 ? defenderFactions.reduce((s, f) => s + (byFaction[f] || []).length, 0) : 1)).toFixed(2);
    const attackerSupply = Math.min(...(byFaction[attackerFactions[0]] || []).map(c => c.supply_distance));
    const defenderSupply = Math.min(...defenderFactions.flatMap(f => (byFaction[f] || []).map(c => c.supply_distance)));

    const attackScore = computeBattleScore({
      firepower: attackerFire, equipment: attackerEquip, readiness: attackerRead, supply_distance: attackerSupply,
    }, terrainMod, attackerSupply);
    const defenseScore = computeBattleScore({
      firepower: defenderFire, equipment: defenderEquip, readiness: defenderRead, supply_distance: defenderSupply,
    }, 1.0, defenderSupply); // 守方不吃自己地形修正（地形修正已经体现在攻方上了）

    const forceRatio = defenseScore > 0 ? +(attackScore / defenseScore).toFixed(2) : 99;

    const note = [];
    if (terrainMod < 0.8) note.push(`${terrainName}守方有利(×${terrainMod})`);
    if (attackerSupply >= 5) note.push(`攻方补给线长${attackerSupply}回合`);
    if (defenderSupply >= 5) note.push(`守方补给线长${defenderSupply}回合`);
    if (attackerSupply >= 99) note.push('攻方断供！');
    if (defenderSupply >= 99) note.push('守方断供！');
    if (forceRatio >= 2.0) note.push('攻方火力压倒性优势');
    else if (forceRatio >= 1.3) note.push('攻方有优势');
    else if (forceRatio <= 0.7) note.push('守方占优');
    else note.push('双方势均力敌');

    battles.push({
      region: regionId,
      terrain: terrainName,
      terrain_mod: terrainMod,
      owner_before: ownerFac || '(争夺中)',
      attacker: {
        faction: attackerFactions[0],
        divisions: attackerDivisions,
        firepower: attackerFire,
        equipment: attackerEquip,
        readiness: attackerRead,
        supply_distance: attackerSupply,
      },
      defender: {
        faction: defenderFactions.join('+'),
        divisions: defenderDivisions,
        firepower: defenderFire,
        equipment: defenderEquip,
        readiness: defenderRead,
        supply_distance: defenderSupply,
      },
      attack_score: attackScore,
      defense_score: defenseScore,
      force_ratio: forceRatio,
      note: note.join('；'),
    });

    frontlineHeat[regionId] = forceRatio >= 1.3 || forceRatio <= 0.7 ? 'hot' : 'warm';
  }

  // 玩家集群列表
  const playerForces = db.listForces();

  return {
    battles,
    frontline_heat: frontlineHeat,
    player_forces: playerForces.map(f => ({
      id: f.id, name: f.name, faction: f.faction, region: f.region_id,
      divisions: f.divisions, equipment: f.equipment, readiness: f.readiness,
      supply_distance: computeSupplyDistance(f.region_id, f.faction),
    })),
    total_player_divisions: playerForces.reduce((s, f) => s + f.divisions, 0),
  };
}
