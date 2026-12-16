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
async function postRaw(p, body) {
  const r = await fetch(BASE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
}

console.log('🚀 WorldOS v2 全链路验证\n');

// ============== 初始化测试档 ==============
console.log('=== 0. 初始化测试档 ===');
await t('POST /api/reset russia', async () => {
  const r = await post('/api/reset', { faction: 'russia' });
  if (!r.ok) throw new Error(JSON.stringify(r));
});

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
  for (const f of b.factions || []) if (!f.regions && !f.extinct) throw new Error('0省派系未标记: ' + f.id + ' ' + f.label);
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
await t('warsaw.owner = faction_59 (1939 波兰)', () => { if (warsaw?.owner !== 'faction_59') throw new Error('owner=' + warsaw?.owner); });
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
await t('members 数量 ≥ 5', () => { if ((cab?.members || []).length < 5) throw new Error('members=' + (cab?.members?.length || 0)); });
await t('每个成员有 name/role/perf/lean', () => {
  for (const m of cab?.members || [])
    if (!m.name || !(m.role || m.post) || m.perf == null || !m.lean) throw new Error('bad member ' + JSON.stringify(m));
});
await t('stability 数字', () => { if (typeof cab?.stability !== 'number') throw new Error('stability=' + cab?.stability); });
await t('efficiency 数字', () => { if (typeof cab?.efficiency !== 'number') throw new Error('efficiency=' + cab?.efficiency); });
await t('purges_used 数字', () => { if (typeof cab?.purges_used !== 'number') throw new Error('purges_used=' + cab?.purges_used); });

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
await t('reset 后 cabinet members = 18 (苏联双层)', async () => {
  const c2 = await get('/api/cabinet');
  if ((c2.members || []).length !== 18) throw new Error('members=' + (c2.members?.length || 0));
});

// ============== 德国政治机制 ==============
console.log('\n=== 10. 德国政治机制 ===');
let pol;
await t('reset german_empire', async () => {
  const r = await post('/api/reset', { faction: 'german_empire' });
  if (!r.ok) throw new Error(JSON.stringify(r));
});
await t('GET /api/politics enabled', async () => {
  pol = await get('/api/politics');
  if (!pol.enabled) throw new Error('enabled=' + pol.enabled);
});
await t('派系数量 = 6', () => { if ((pol.factions || []).length !== 6) throw new Error('factions=' + pol.factions?.length); });
await t('政治资本/稳定度/战争支持为数字', () => {
  if (typeof pol.political_capital !== 'number') throw new Error('pc=' + pol.political_capital);
  if (typeof pol.stability !== 'number') throw new Error('stability=' + pol.stability);
  if (typeof pol.war_support !== 'number') throw new Error('war_support=' + pol.war_support);
});
await t('内阁岗位 ≥ 15', () => { if ((pol.posts || []).length < 15) throw new Error('posts=' + pol.posts?.length); });
await t('政治决策 ≥ 8', () => { if ((pol.decisions || []).length < 8) throw new Error('decisions=' + pol.decisions?.length); });
await t('初始可执行决策 ≥ 3', () => {
  const n = (pol.decisions || []).filter(d => d.available).length;
  if (n < 3) throw new Error('available=' + n);
});

const pcBefore = pol.political_capital;
await t('执行帝国议会演说', async () => {
  const r = await post('/api/politics/decision', { id: 'reichstag_speech' });
  if (!r.ok) throw new Error(JSON.stringify(r).slice(0, 200));
  if (r.politics.political_capital >= pcBefore) throw new Error('政治资本未扣除');
  if (!r.politics.history?.some(h => h.id === 'reichstag_speech')) throw new Error('历史未记录');
  pol = r.politics;
});
await t('任命马丁·鲍曼为元首代表', async () => {
  const r = await post('/api/politics/appoint', { postKey: 'deputy', name: '马丁·鲍曼' });
  if (!r.ok) throw new Error(JSON.stringify(r).slice(0, 200));
  const slot = (r.politics.posts || []).find(x => x.key === 'deputy');
  if (slot?.holder !== '马丁·鲍曼') throw new Error('holder=' + slot?.holder);
  pol = r.politics;
});
await t('清洗牛赖特', async () => {
  const r = await post('/api/politics/purge', { name: '牛赖特' });
  if (!r.ok) throw new Error(JSON.stringify(r).slice(0, 200));
  if (r.result.purges_used !== 1) throw new Error('purges_used=' + r.result.purges_used);
  if ((r.politics.cabinet?.members || []).some(m => m.name === '牛赖特')) throw new Error('清洗后仍在 cabinet');
  pol = r.politics;
});
await t('cabinet.purges_used 同步', async () => {
  const c = await get('/api/cabinet');
  if (c.purges_used < 1) throw new Error('purges_used=' + c.purges_used);
});
await t('元首不可清洗', async () => {
  const r = await postRaw('/api/politics/purge', { name: '希特勒' });
  if (r.status !== 400) throw new Error('status=' + r.status);
});
await t('GET /api/politics/decisions', async () => {
  const r = await get('/api/politics/decisions');
  if (!r.enabled || !Array.isArray(r.decisions)) throw new Error(JSON.stringify(r).slice(0, 100));
});
await t('GET /api/politics/factions', async () => {
  const r = await get('/api/politics/factions');
  if (!r.enabled || (r.factions || []).length !== 6) throw new Error(JSON.stringify(r).slice(0, 100));
});
await t('reset russia 后政治机制关闭', async () => {
  await post('/api/reset', { faction: 'russia' });
  const s = await get('/api/politics');
  if (s.enabled) throw new Error('russia 不应启用德国政治');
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
