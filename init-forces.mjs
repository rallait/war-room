// init-forces.mjs — 把 forces 表重置为 1939.9.1 开局编制
// 用法：node init-forces.mjs [worlds/xxx]
// 数据源：worldos/initial-forces.mjs（与 state.mjs 开局播种共用同一份）
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as db from './worldos/db.mjs';
import * as state from './worldos/state.mjs';
import { INITIAL_FORCES } from './worldos/initial-forces.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORLD_DIR = path.resolve(process.argv[2] || path.join(__dirname, 'worlds/zhan-zheng-xin-ji-yuan-2-ou-zhou-0f7t'));

// initState 会建表，并在空库时自动播种，空库不会再报 no such table
state.initState(WORLD_DIR);

const now = Date.now();
db.transaction(() => {
  db.rawExec('DELETE FROM forces');
  for (const f of INITIAL_FORCES) {
    db.upsertForce({ ...f, supply_distance: 0, destroyed: 0, created_at: now });
  }
});

const byFaction = {};
for (const f of INITIAL_FORCES) byFaction[f.faction] = (byFaction[f.faction] || 0) + 1;

console.log(`✅ 已重置 ${INITIAL_FORCES.length} 个集群 → ${WORLD_DIR}`);
for (const [fid, n] of Object.entries(byFaction)) console.log(`  ${fid}: ${n} 集群`);

state.shutdown();
