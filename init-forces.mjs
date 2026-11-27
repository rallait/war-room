// init-forces.mjs — 跑一次脚本，初始化 1939.9.1 的 forces 数据
// 用法：node init-forces.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORLD_DIR = path.resolve(process.argv[2] || 'worlds/zhan-zheng-xin-ji-yuan-2-ou-zhou-0f7t');
const dbPath = path.join(WORLD_DIR, 'state.db');
const { DatabaseSync } = await import('node:sqlite');

const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode=WAL');

db.exec('BEGIN');
db.exec('DELETE FROM forces');

const now = Date.now();

// ========== 德国（玩家可能控制苏联，但德国要有军队在）==========
const DE = 'german_empire';
const DE_FORCES = [
  { id:'de_north',  faction:DE, name:'北方集团军群', region_id:'posen',              divisions:14, equipment:0.88, readiness:0.85 },
  { id:'de_south',  faction:DE, name:'南方集团军群', region_id:'silesia_breslau',    divisions:10, equipment:0.82, readiness:0.78 },
  { id:'de_west',   faction:DE, name:'西方集团军群', region_id:'rhineland_westphalia', divisions:10, equipment:0.78, readiness:0.70 },
  { id:'de_center', faction:DE, name:'中央预备队',   region_id:'berlin',             divisions:8,  equipment:0.75, readiness:0.90 },
  { id:'de_air',    faction:DE, name:'第三航空舰队', region_id:'berlin',             divisions:4,  equipment:0.90, readiness:0.92 },
];

// ========== 苏联（玩家派系）==========
const RU = 'russia';
const RU_FORCES = [
  { id:'ru_west',    faction:RU, name:'西方特别军区',   region_id:'vilna',             divisions:18, equipment:0.55, readiness:0.50 },
  { id:'ru_south',   faction:RU, name:'基辅特别军区',   region_id:'kiev',              divisions:12, equipment:0.48, readiness:0.45 },
  { id:'ru_north',   faction:RU, name:'列宁格勒军区',   region_id:'st_petersburg',     divisions:8,  equipment:0.50, readiness:0.55 },
  { id:'ru_far',     faction:RU, name:'远东方面军',     region_id:'us_south_atlantic', divisions:12, equipment:0.42, readiness:0.40 }, // 暂时占位
  { id:'ru_center',  faction:RU, name:'内地后备集群',   region_id:'moscow',            divisions:24, equipment:0.62, readiness:0.80 },
  { id:'ru_caucasus',faction:RU, name:'外高加索军区',   region_id:'tiklis',            divisions:6,  equipment:0.45, readiness:0.50 },
];

// ========== 法国 ==========
const FR = 'france';
const FR_FORCES = [
  { id:'fr_north',  faction:FR, name:'第一集团军', region_id:'nord',                divisions:8,  equipment:0.78, readiness:0.80 },
  { id:'fr_center', faction:FR, name:'第二集团军', region_id:'meuse',               divisions:6,  equipment:0.75, readiness:0.75 },
  { id:'fr_maginot',faction:FR, name:'马奇诺防线守备', region_id:'meurthe_et_moselle', divisions:10, equipment:0.82, readiness:0.85 },
  { id:'fr_reserve',faction:FR, name:'战略预备队', region_id:'ile_de_france',       divisions:6,  equipment:0.80, readiness:0.90 },
];

// ========== 英国 ==========
const UK = 'united_kingdom';
const UK_FORCES = [
  { id:'uk_exp',    faction:UK, name:'远征军',    region_id:'holland_zeeland',  divisions:4, equipment:0.80, readiness:0.85 },
  { id:'uk_home',   faction:UK, name:'本土守备', region_id:'london',           divisions:6, equipment:0.82, readiness:0.90 },
  { id:'uk_fleet',  faction:UK, name:'皇家海军', region_id:'orkney_shetland',  divisions:3, equipment:0.92, readiness:0.95 },
];

// ========== 意大利 ==========
const IT = 'italy';
const IT_FORCES = [
  { id:'it_north',  faction:IT, name:'北方集团军', region_id:'piedmont_lombardy',  divisions:8, equipment:0.55, readiness:0.60 },
  { id:'it_central',faction:IT,name:'中央集群',   region_id:'latium_abruzzi',    divisions:5, equipment:0.50, readiness:0.55 },
  { id:'it_colony', faction:IT, name:'利比亚驻军', region_id:'tripolitania_cyrenaica', divisions:4, equipment:0.45, readiness:0.50 },
];

// ========== 日本 ==========
// 日本省份不在欧洲剧本里，暂时跳过

// ========== 波兰（还剩没被瓜分的省？先不写，反正很快被灭）==========

// ========== 罗马尼亚 ==========
const RO = 'romania';
const RO_FORCES = [
  { id:'ro_main', faction:RO, name:'主力部队', region_id:'wallachia',  divisions:6, equipment:0.45, readiness:0.50 },
  { id:'ro_border',faction:RO,name:'边防集群', region_id:'north_transylvania', divisions:3, equipment:0.40, readiness:0.45 },
];

const ALL = [
  ...DE_FORCES.map(f => ({...f, created_at: now})),
  ...RU_FORCES.map(f => ({...f, created_at: now})),
  ...FR_FORCES.map(f => ({...f, created_at: now})),
  ...UK_FORCES.map(f => ({...f, created_at: now})),
  ...IT_FORCES.map(f => ({...f, created_at: now})),
  ...RO_FORCES.map(f => ({...f, created_at: now})),
];

for (const f of ALL) {
  db.prepare(`INSERT OR REPLACE INTO forces
    (id, faction, name, region_id, divisions, equipment, readiness, supply_distance, destroyed, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
    f.id, f.faction, f.name, f.region_id,
    f.divisions, f.equipment, f.readiness,
    0, 0, f.created_at
  );
}

db.exec('COMMIT');
db.close();

console.log(`✅ 插入 ${ALL.length} 个集群到 forces 表`);
console.log('  DE:', DE_FORCES.length, '集群');
console.log('  RU:', RU_FORCES.length, '集群');
console.log('  FR:', FR_FORCES.length, '集群');
console.log('  UK:', UK_FORCES.length, '集群');
console.log('  IT:', IT_FORCES.length, '集群');
console.log('  RO:', RO_FORCES.length, '集群');
