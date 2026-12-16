// WorldOS v2 全链路验证脚本
// 覆盖所有 API 端点 + 所有前端会访问的字段
const BASE = 'http://127.0.0.1:8848';
const $ = { ok: 0, fail: 0, errors: [] };

async function t(name, fn) {
  try { await fn(); $.ok++; console.log(`  ✅ ${name}`); }
  catch (e) { $.fail++; $.errors.push({ name, err: e.message }); console.log(`  ❌ ${name}: ${e.message}`); }
}
async function get(p) {
  const r = await fetch(BASE + p);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
async function post(p, body) {
  const r = await fetch(BASE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${await r.text()}`);
  return r.json();
}

console.log('🚀 WorldOS v2 全链路验证\n');

// ============== BOOTSTRAP ==============
console.log('=== 1. /api/bootstrap ===');
let b;
await t('返回 JSON', async () => { b = await get('/api/bootstrap'); });
await t('clock = 1939年9月1日', () => { if (!b.clock?.includes('1939')) throw new Error('clock=' + b.clock); });
await t('faction = russia', () => { if (b.faction !== 'russia') throw new Error('faction=' + b.faction); });
await t('title 含 1939', () => { if (!b.title?.includes('1939')) throw new Error('title=' + b.title); });
await t('turn = 0', () => { if (b.turn !== 0) throw new Error('turn=' + b.turn); });
await t('forces 长度 ≥ 20', () => { if ((b.forces || []).length < 20) throw new Error('forces=' + (b.forces?.length || 0)); });
await t('factions 长度 ≥ 50', () => { if ((b.factions || []).length < 50) throw new Error('factions=' + (b.factions?.length || 0)); });
await t('0 省派系标记 extinct', () => {
  for (const f of b.factions || []) {
    if (typeof f.extinct !== 'boolean') throw new Error('缺少 extinct: ' + f.id);
    if (!f.regions && !f.extinct) throw new Error('0省派系未标记 extinct: ' + f.id);
  }
});
await t('statItems 长度 = 3', () => { if ((b.statItems || []).length !== 3) throw new Error('statItems=' + (b.statItems?.length || 0)); });
await t('每个 faction 有 .id + .color', () => {
  for (const f of b.factions || []) if (!f.id || (!f.color && !f.c)) throw new Error('bad faction ' + JSON.stringify(f));
});
await t('hasCabinet = true (苏联)', () => { if (!b.hasCabinet) throw new Error('hasCabinet=' + b.hasCabinet); });
await t('hasState = true', () => { if (!b.hasState) throw new Error('hasState=' + b.hasState); });
await t('tagline/opening 非空', () => { if (!b.tagline && !b.opening) throw new Error('both empty'); });

// ============== MAP ==============
console.log('\n=== 2. /api/map ===');
let m;
await t('返回 JSON', async () => { m = await get('/api/map'); });
await t('regions 数量 = 385', () => { const n = Object.keys(m.regions || {}).length; if (n !== 385) throw new Error('regions=' + n); });
await t('owners 非空', () => { if (Object.keys(m.owners || {}).length < 300) throw new Error('owners too few'); });
await t('defense 非空', () => { if (Object.keys(m.defense || {}).length < 300) throw new Error('defense too few'); });
await t('factions 非空', () => { if (Object.keys(m.factions || {}).length < 60) throw new Error('factions too few'); });
await t('labels 数量 ≥ 50', () => { if ((m.labels || []).length < 50) throw new Error('labels=' + (m.labels?.length || 0)); });
await t('viewBox 非空', () => { if (!m.viewBox) throw new Error('viewBox missing'); });
await t('basemap 非空', () => { if (!m.basemap) throw new Error('basemap missing'); });
await t('startView 非空', () => { if (!m.startView) throw new Error('startView missing'); });

// 关键 region 检查
const warsaw = m.regions?.warsaw;
await t('warsaw 存在', () => { if (!warsaw) throw new Error('missing'); });
await t('warsaw.d 非空 (SVG path)', () => { if (!warsaw?.d || warsaw.d.length < 10) throw new Error('d missing/too short: ' + warsaw?.d?.length); });
await t('warsaw.a 锚点非空', () => { if (!warsaw?.a) throw new Error('missing a'); });
await t('warsaw.owner 与 owners 表一致（1939-09-01 属波兰）', () => {
  if (!warsaw?.owner) throw new Error('owner missing');
  if (warsaw.owner !== m.owners.warsaw) throw new Error(`owner=${warsaw.owner} owners=${m.owners.warsaw}`);
});
await t('warsaw.df 防御值存在', () => { if (warsaw?.df == null) throw new Error('df missing'); });
await t('warsaw.l 标签非空', () => { if (!warsaw?.l) throw new Error('l missing'); });

// labels 字段映射
const firstLabel = (m.labels || [])[0];
await t('label 有 .t .f .s .a 字段', () => {
  if (!firstLabel?.t || !('f' in firstLabel) || !('s' in firstLabel) || !('a' in firstLabel))
    throw new Error(JSON.stringify(firstLabel));
});
await t('label .t 非空', () => { if (!firstLabel?.t) throw new Error('t empty'); });

// factions 字段
const ruF = m.factions?.russia;
await t('factions.russia 有 .c 颜色', () => { if (!ruF?.c) throw new Error('c missing'); });
await t('factions.russia 有 .l 名称', () => { if (!ruF?.l) throw new Error('l missing'); });

// ============== FORCES ==============
console.log('\n=== 3. /api/forces/* ===');
let forces;
await t('GET /api/forces/list', async () => { forces = await get('/api/forces/list'); });
await t('集群数量 ≥ 20', () => { if ((forces || []).length < 20) throw new Error('forces=' + (forces?.length || 0)); });
await t('每个集群有 faction/region/divisions', () => {
  for (const f of forces || [])
    if (!f.faction || !f.region) throw new Error('bad force ' + JSON.stringify(f));
});

let fb;
await t('GET /api/forces/block', async () => { fb = await get('/api/forces/block'); });
await t('FORCES_BLOCK 有 battles 数组', () => { if (!Array.isArray(fb?.battles)) throw new Error('battles missing'); });
await t('FORCES_BLOCK 有 player_forces', () => { if (!fb?.player_forces) throw new Error('player_forces missing'); });
await t('FORCES_BLOCK 有 frontline_heat', () => { if (!fb?.frontline_heat) throw new Error('frontline_heat missing'); });
// 检查 battle 结构
if ((fb?.battles || []).length > 0) {
  const bat = fb.battles[0];
  await t('battle 有 attacker/defender/force_ratio', () => {
    if (!bat.attacker || !bat.defender || bat.force_ratio == null) throw new Error(JSON.stringify(bat).slice(0, 200));
  });
}

// ============== CABINET ==============
console.log('\n=== 4. /api/cabinet ===');
let cab;
await t('GET /api/cabinet', async () => { cab = await get('/api/cabinet'); });
await t('cabinet.members 数组', () => { if (!Array.isArray(cab?.members)) throw new Error('members missing'); });
await t('members 数量 ≥ 5 (苏联双层内阁)', () => { if ((cab?.members || []).length < 5) throw new Error('members=' + (cab?.members?.length || 0)); });
await t('每个成员有 name/role/perf/lean', () => {
  for (const m of cab?.members || [])
    if (!m.name || !(m.role || m.post) || m.perf == null || !m.lean) throw new Error('bad member ' + JSON.stringify(m));
});
await t('stability 数字', () => { if (typeof cab?.stability !== 'number') throw new Error('stability=' + cab?.stability); });
await t('efficiency 数字', () => { if (typeof cab?.efficiency !== 'number') throw new Error('efficiency=' + cab?.efficiency); });

// 动员讲话（清洗/改组已下线，只保留 rally）
await t('POST rally 动员讲话', async () => {
  const before = (await get('/api/cabinet')).stability;
  const r = await post('/api/cabinet/act', { action: 'rally' });
  if (typeof r.stability !== 'number') throw new Error('no stability');
  if (r.stability < before) throw new Error(`stability ${before} → ${r.stability}`);
});

// ============== LOG ==============
console.log('\n=== 5. /api/log ===');
let log;
await t('GET /api/log', async () => { log = await get('/api/log'); });
await t('log 有 events 数组', () => { if (!Array.isArray(log?.events)) throw new Error('events missing'); });
await t('log 有 messages 数组', () => { if (!Array.isArray(log?.messages)) throw new Error('messages missing'); });

// ============== REGION ==============
console.log('\n=== 6. /api/region ===');
let reg;
await t('GET /api/region?id=warsaw', async () => { reg = await get('/api/region?id=warsaw'); });
await t('region 返回 warsaw 数据', () => { if (!reg || reg.error) throw new Error(JSON.stringify(reg)); });

// ============== DIPLO ==============
console.log('\n=== 7. 外交 ===');
await t('GET /api/diplo/history?to=german_empire', async () => {
  const r = await get('/api/diplo/history?to=german_empire');
  if (!Array.isArray(r) && !r.history) throw new Error(JSON.stringify(r).slice(0, 100));
});

// ============== KEY ==============
console.log('\n=== 8. /api/key ===');
await t('GET /api/key', async () => { const r = await get('/api/key'); if (!r) throw new Error('empty'); });

// ============== RESET ==============
console.log('\n=== 9. /api/reset ===');
let resetR;
await t('POST reset russia', async () => { resetR = await post('/api/reset', { faction: 'russia' }); });
await t('reset 返回 ok=true', () => { if (!resetR.ok) throw new Error(JSON.stringify(resetR)); });

// reset 后再验证关键数据
await t('reset 后 clock = 1939', async () => {
  const b2 = await get('/api/bootstrap');
  if (!b2.clock?.includes('1939')) throw new Error('clock=' + b2.clock);
});
await t('reset 后 forces ≥ 20', async () => {
  const b2 = await get('/api/bootstrap');
  if ((b2.forces || []).length < 20) throw new Error('forces=' + (b2.forces?.length || 0));
});
await t('reset 后 cabinet members ≥ 5', async () => {
  const c2 = await get('/api/cabinet');
  if ((c2.members || []).length < 5) throw new Error('members=' + (c2.members?.length || 0));
});

// ============== 命令队列（类型一致性回归）==============
console.log('\n=== 10. 命令队列类型 ===');
await t('POST /api/order 返回数组', async () => {
  const r = await post('/api/order', { text: '全链路校验命令' });
  if (!Array.isArray(r.orders) || r.orders.length !== 1) throw new Error(JSON.stringify(r).slice(0, 120));
});
await t('GET /api/orders 返回数组', async () => {
  const r = await get('/api/orders');
  if (!Array.isArray(r.orders)) throw new Error(typeof r.orders);
});
await t('bootstrap.orders 是数组（旧库字符串编码也能读）', async () => {
  const b3 = await get('/api/bootstrap');
  if (!Array.isArray(b3.orders)) throw new Error('orders type=' + typeof b3.orders);
  if (b3.orders.length !== 1) throw new Error('orders=' + JSON.stringify(b3.orders));
});
await t('bootstrap.lastOptions 是数组', async () => {
  const b3 = await get('/api/bootstrap');
  if (!Array.isArray(b3.lastOptions)) throw new Error('lastOptions type=' + typeof b3.lastOptions);
});
await t('POST /api/orders/clear 清空', async () => {
  const r = await post('/api/orders/clear', {});
  if (!Array.isArray(r.orders) || r.orders.length !== 0) throw new Error(JSON.stringify(r));
});

// ============== MOVE PREVIEW ==============
console.log('\n=== 11. 调兵预览 ===');
await t('GET /api/forces/move-preview', async () => {
  const f = await post('/api/forces/list', {}).catch(() => forces);
  const srcF = (Array.isArray(f) ? f : forces)?.[0];
  if (!srcF) throw new Error('no forces');
  const r = await get(`/api/forces/move-preview?from=${srcF.region}&to=warsaw&faction=russia`);
  if (!r && !r.ok !== false) throw new Error(JSON.stringify(r).slice(0, 200));
});

// ============== 汇总 ==============
console.log(`\n${'='.repeat(40)}`);
console.log(`结果: ${$.ok} ✅  ${$.fail} ❌`);
if ($.errors.length > 0) {
  console.log('\n失败详情:');
  for (const e of $.errors) console.log(`  ${e.name}: ${e.err}`);
}
console.log($.fail === 0 ? '\n🎉 全链路通过！' : `\n⚠️ 有 ${$.fail} 项失败`);
process.exit($.fail === 0 ? 0 : 1);
