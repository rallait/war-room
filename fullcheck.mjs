// WorldOS v2 全链路验证脚本
// 特点：自建临时世界目录（显式 state.seed.json）+ 独立端口 + 跑完清理
// 不再 reset 玩家真实存档，也不需要手动先启服务
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const REPO = path.dirname(fileURLToPath(import.meta.url));
const SRC_WORLD = path.join(REPO, 'worlds', 'zhan-zheng-xin-ji-yuan-2-ou-zhou-0f7t');
const PORT = Number(process.env.FULLCHECK_PORT || (18000 + (process.pid % 500)));
const BASE = `http://127.0.0.1:${PORT}`;

const $ = { ok: 0, fail: 0, errors: [] };
async function t(name, fn) {
  try { await fn(); $.ok++; console.log(`  ✅ ${name}`); }
  catch (e) { $.fail++; $.errors.push({ name, err: e.message }); console.log(`  ❌ ${name}: ${e.message}`); }
}
async function get(p, headers = {}) {
  const r = await fetch(BASE + p, { headers });
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${await r.text()}`);
  return r.json();
}
async function post(p, body = {}, headers = {}) {
  const r = await fetch(BASE + p, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: r.status, ok: r.ok, data, headers: r.headers };
}
async function postOk(p, body = {}, headers = {}) {
  const r = await post(p, body, headers);
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.data)}`);
  return r.data;
}

function makeTempWorld() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'worldos-check-'));
  const world = path.join(root, 'world');
  fs.mkdirSync(world, { recursive: true });
  for (const f of ['provinces.json', 'factions.json', 'fix1939.json', 'fix1936.json', 'openings.json']) {
    const src = path.join(SRC_WORLD, f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(world, f));
  }
  fs.cpSync(path.join(SRC_WORLD, 'apps'), path.join(world, 'apps'), { recursive: true });

  // 显式 seed：空库启动时由 state.mjs 自动播种这份数据
  fs.writeFileSync(path.join(world, 'state.seed.json'), JSON.stringify({
    clock: '1939年9月1日',
    faction: 'russia',
    stats: { '世界紧张': 75, '国家稳定': 70, '战争支持': 40 },
    owners: {},
    defense: {},
    events: [],
    messages: [],
    relations: {},
    summary: '回归测试开局：1939年9月1日。',
  }, null, 2));

  return { root, world };
}

async function waitForServer(child, logs) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('server 提前退出:\n' + logs.join(''));
    try {
      const r = await fetch(`${BASE}/api/bootstrap`);
      if (r.ok) return;
    } catch {}
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error('server 启动超时:\n' + logs.join(''));
}

async function main() {
  const { root, world } = makeTempWorld();
  const logs = [];
  const child = spawn(process.execPath, ['server.mjs', world], {
    cwd: REPO,
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', WORLDOS_HOME: root },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', d => logs.push(String(d)));
  child.stderr.on('data', d => logs.push(String(d)));

  try {
    await waitForServer(child, logs);
    console.log('🚀 WorldOS v2 全链路验证（临时世界：' + world + '）\n');

    await t('首次启动空库自举完成（日志）', () => {
      if (!logs.join('').includes('空世界自举完成')) throw new Error('未看到自举日志');
    });

    // ============== BOOTSTRAP ==============
    console.log('=== 1. /api/bootstrap ===');
    let b;
    await t('返回 JSON', async () => { b = await get('/api/bootstrap'); });
    await t('clock = 1939年9月1日（来自 seed）', () => { if (!b.clock?.includes('1939')) throw new Error('clock=' + b.clock); });
    await t('faction = russia', () => { if (b.faction !== 'russia') throw new Error('faction=' + b.faction); });
    await t('title 含 1939', () => { if (!b.title?.includes('1939')) throw new Error('title=' + b.title); });
    await t('turn = 0', () => { if (b.turn !== 0) throw new Error('turn=' + b.turn); });
    await t('forces 长度 ≥ 22', () => { if ((b.forces || []).length < 22) throw new Error('forces=' + (b.forces?.length || 0)); });
    await t('orders 是数组', () => { if (!Array.isArray(b.orders)) throw new Error('orders=' + typeof b.orders); });
    await t('lastOptions 是数组', () => { if (!Array.isArray(b.lastOptions)) throw new Error('lastOptions=' + typeof b.lastOptions); });
    await t('factions 长度 ≥ 60', () => { if ((b.factions || []).length < 60) throw new Error('factions=' + (b.factions?.length || 0)); });
    await t('每个 faction 有 .id + .label + .color', () => {
      for (const f of b.factions || []) if (!f.id || !f.label || (!f.color && !f.c)) throw new Error('bad faction ' + JSON.stringify(f));
    });
    await t('statItems 长度 = 3', () => { if ((b.statItems || []).length !== 3) throw new Error('statItems=' + (b.statItems?.length || 0)); });
    await t('hasCabinet = true (苏联)', () => { if (!b.hasCabinet) throw new Error('hasCabinet=' + b.hasCabinet); });
    await t('hasState = true', () => { if (!b.hasState) throw new Error('hasState=' + b.hasState); });
    await t('tagline/opening 非空', () => { if (!b.tagline && !b.opening) throw new Error('both empty'); });
    await t('开局白按派系下发（russia 双语稿）', () => {
      if (!b.openings?.zh || !b.openings?.en) throw new Error('openings missing ' + JSON.stringify(b.openings || null).slice(0, 120));
      if (b.openingFaction !== 'russia') throw new Error('openingFaction=' + b.openingFaction);
      if (!b.openings.zh.includes('莫斯科')) throw new Error('zh 未取到 russia 稿: ' + b.openings.zh.slice(0, 40));
      if (b.opening !== b.openings.zh) throw new Error('opening 未跟随 UI 语言');
      if (b.openings.zh === b.openings.en) throw new Error('zh/en 相同');
    });

    // ============== MAP ==============
    console.log('\n=== 2. /api/map ===');
    let m;
    await t('返回 JSON', async () => { m = await get('/api/map'); });
    await t('regions 数量 = 385', () => { const n = Object.keys(m.regions || {}).length; if (n !== 385) throw new Error('regions=' + n); });
    await t('owners 非空（自举播种）', () => { if (Object.keys(m.owners || {}).length < 300) throw new Error('owners too few'); });
    await t('defense 非空（自举播种）', () => { if (Object.keys(m.defense || {}).length < 300) throw new Error('defense too few'); });
    await t('factions 非空', () => { if (Object.keys(m.factions || {}).length < 60) throw new Error('factions too few'); });
    await t('labels 数量 ≥ 50', () => { if ((m.labels || []).length < 50) throw new Error('labels=' + (m.labels?.length || 0)); });
    await t('viewBox 非空', () => { if (!m.viewBox) throw new Error('viewBox missing'); });
    await t('basemap 非空', () => { if (!m.basemap) throw new Error('basemap missing'); });
    await t('startView 非空', () => { if (!m.startView) throw new Error('startView missing'); });
    await t('markers 有集群徽章', () => { if ((m.markers || []).length < 20) throw new Error('markers=' + (m.markers?.length || 0)); });

    const warsaw = m.regions?.warsaw;
    await t('warsaw 存在', () => { if (!warsaw) throw new Error('missing'); });
    await t('warsaw.d 非空 (SVG path)', () => { if (!warsaw?.d || warsaw.d.length < 10) throw new Error('d missing/too short: ' + warsaw?.d?.length); });
    await t('warsaw.a 锚点非空', () => { if (!warsaw?.a) throw new Error('missing a'); });
    await t('warsaw.owner = faction_59 (fix1939)', () => { if (warsaw?.owner !== 'faction_59') throw new Error('owner=' + warsaw?.owner); });
    await t('warsaw.df 防御值存在', () => { if (warsaw?.df == null) throw new Error('df missing'); });
    await t('warsaw.l 标签非空', () => { if (!warsaw?.l) throw new Error('l missing'); });

    const firstLabel = (m.labels || [])[0];
    await t('label 有 .t .f .s .a 字段', () => {
      if (!firstLabel?.t || !('f' in firstLabel) || !('s' in firstLabel) || !('a' in firstLabel))
        throw new Error(JSON.stringify(firstLabel));
    });
    const ruF = m.factions?.russia;
    await t('factions.russia 有 .c 颜色', () => { if (!ruF?.c) throw new Error('c missing'); });
    await t('factions.russia 有 .l 名称', () => { if (!ruF?.l) throw new Error('l missing'); });

    // ============== FORCES ==============
    console.log('\n=== 3. /api/forces/* ===');
    let forces;
    await t('GET /api/forces/list', async () => { forces = await get('/api/forces/list'); });
    await t('集群数量 ≥ 22', () => { if ((forces || []).length < 22) throw new Error('forces=' + (forces?.length || 0)); });
    await t('每个集群有 faction/region/divisions', () => {
      for (const f of forces || [])
        if (!f.faction || !f.region || f.divisions == null) throw new Error('bad force ' + JSON.stringify(f));
    });

    let fb;
    await t('GET /api/forces/block', async () => { fb = await get('/api/forces/block'); });
    await t('FORCES_BLOCK 有 battles 数组', () => { if (!Array.isArray(fb?.battles)) throw new Error('battles missing'); });
    await t('FORCES_BLOCK 有 player_forces', () => { if (!fb?.player_forces) throw new Error('player_forces missing'); });
    await t('FORCES_BLOCK 有 frontline_heat', () => { if (!fb?.frontline_heat) throw new Error('frontline_heat missing'); });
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
    await t('苏联 members ≥ 18（政治局+人民委员会）', () => { if ((cab?.members || []).length < 18) throw new Error('members=' + (cab?.members?.length || 0)); });
    await t('politburo=10 / snk=8', () => {
      if ((cab?.politburo || []).length !== 10) throw new Error('politburo=' + (cab?.politburo?.length || 0));
      if ((cab?.snk || []).length !== 8) throw new Error('snk=' + (cab?.snk?.length || 0));
    });
    await t('每个成员有 name/role/perf/lean', () => {
      for (const mem of cab?.members || [])
        if (!mem.name || !mem.role || mem.perf == null || !mem.lean) throw new Error('bad member ' + JSON.stringify(mem));
    });
    await t('stability/efficiency/purges_used 都是数字', () => {
      if (typeof cab?.stability !== 'number') throw new Error('stability=' + cab?.stability);
      if (typeof cab?.efficiency !== 'number') throw new Error('efficiency=' + cab?.efficiency);
      if (typeof cab?.purges_used !== 'number') throw new Error('purges_used=' + cab?.purges_used);
    });
    await t('POST rally 提升稳定度', async () => {
      const before = (await get('/api/cabinet')).stability;
      const r = await postOk('/api/cabinet/act', { action: 'rally' });
      if (typeof r.stability !== 'number') throw new Error('no stability');
      if (r.stability < Math.min(100, before)) throw new Error('stability dropped');
    });

    // ============== LOG ==============
    console.log('\n=== 5. /api/log ===');
    let log;
    await t('GET /api/log', async () => { log = await get('/api/log'); });
    await t('log 有 events 数组', () => { if (!Array.isArray(log?.events)) throw new Error('events missing'); });
    await t('log 有 messages 数组', () => { if (!Array.isArray(log?.messages)) throw new Error('messages missing'); });

    // ============== REGION ==============
    console.log('\n=== 6. /api/region ===');
    await t('GET /api/region?id=warsaw', async () => {
      const reg = await get('/api/region?id=warsaw');
      if (!reg || reg.error || reg.region !== 'warsaw') throw new Error(JSON.stringify(reg).slice(0, 200));
    });

    // ============== DIPLO ==============
    console.log('\n=== 7. 外交 ===');
    await t('GET /api/diplo/history', async () => {
      const r = await get('/api/diplo/history?to=german_empire');
      if (!Array.isArray(r.history)) throw new Error(JSON.stringify(r).slice(0, 100));
    });
    await t('POST /api/diplo/send 无 key → 400', async () => {
      const r = await post('/api/diplo/send', { to: 'german_empire', text: 'test' });
      if (r.status !== 400) throw new Error('status=' + r.status);
    });

    // ============== KEY / LANG ==============
    console.log('\n=== 8. /api/key / /api/lang ===');
    await t('GET /api/key 返回字段', async () => {
      const r = await get('/api/key');
      if (!('hasKey' in r) || !r.baseURL || !r.model) throw new Error(JSON.stringify(r));
    });
    await t('POST /api/lang en → GET en → 恢复 zh', async () => {
      await postOk('/api/lang', { lang: 'en' });
      const en = await get('/api/lang');
      if (en.lang !== 'en') throw new Error('lang=' + en.lang);
      await postOk('/api/lang', { lang: 'zh' });
    });

    // ============== ORDERS（数组化回归）=============
    console.log('\n=== 9. 命令队列（orders 数组化）===');
    await t('POST /api/order 入队', async () => {
      await postOk('/api/orders/clear');
      const r = await postOk('/api/order', { text: '全线戒备' });
      if (!Array.isArray(r.orders) || r.orders[0] !== '全线戒备') throw new Error(JSON.stringify(r));
    });
    await t('GET /api/orders 能读回（不再双重 JSON 编码）', async () => {
      const r = await get('/api/orders');
      if (!Array.isArray(r.orders) || !r.orders.includes('全线戒备')) throw new Error(JSON.stringify(r));
    });
    await t('POST /api/unorder 撤销', async () => {
      await postOk('/api/order', { text: '第二条命令' });
      const r = await postOk('/api/unorder', { index: 0 });
      if (r.orders.includes('全线戒备')) throw new Error(JSON.stringify(r));
    });
    await t('POST /api/orders/clear 清空', async () => {
      const r = await postOk('/api/orders/clear');
      if (!Array.isArray(r.orders) || r.orders.length !== 0) throw new Error(JSON.stringify(r));
    });

    // ============== RESET（只影响临时世界）==========
    console.log('\n=== 10. /api/reset（临时世界）===');
    let resetR;
    await t('POST reset russia', async () => { resetR = await postOk('/api/reset', { faction: 'russia' }); });
    await t('reset 返回 ok=true', () => { if (!resetR.ok) throw new Error(JSON.stringify(resetR)); });
    await t('reset 后 clock = 1939', async () => {
      const b2 = await get('/api/bootstrap');
      if (!b2.clock?.includes('1939')) throw new Error('clock=' + b2.clock);
    });
    await t('reset 后 forces ≥ 22', async () => {
      const b2 = await get('/api/bootstrap');
      if ((b2.forces || []).length < 22) throw new Error('forces=' + (b2.forces?.length || 0));
    });
    await t('reset 后 cabinet members ≥ 18', async () => {
      const c2 = await get('/api/cabinet');
      if ((c2.members || []).length < 18) throw new Error('members=' + (c2.members?.length || 0));
    });
    await t('reset 后 orders 清空', async () => {
      const r = await get('/api/orders');
      if (r.orders.length !== 0) throw new Error(JSON.stringify(r));
    });
    await t('POST reset 未知派系 → 400', async () => {
      const r = await post('/api/reset', { faction: 'no_such_faction' });
      if (r.status !== 400) throw new Error('status=' + r.status);
    });

    // ============== 调兵业务校验 ==============
    console.log('\n=== 11. /api/forces/move 业务校验 ===');
    await t('不能调动敌方集群 → 403', async () => {
      const r = await post('/api/forces/move', { forceId: 'de_north', toRegion: 'warsaw' });
      if (r.status !== 403) throw new Error('status=' + r.status + ' ' + JSON.stringify(r.data));
    });
    await t('未知省份 → 400', async () => {
      const r = await post('/api/forces/move', { forceId: 'ru_center', toRegion: 'no_such_region' });
      if (r.status !== 400) throw new Error('status=' + r.status);
    });
    await t('远程调动登记 pending，不瞬移', async () => {
      const r = await postOk('/api/forces/move', { forceId: 'ru_center', toRegion: 'london' });
      if (!r.ok || r.eta_turns < 1) throw new Error(JSON.stringify(r));
      if (r.eta_turns > 1 || r.pending) {
        const list = await get('/api/forces/list');
        const f = list.find(x => x.id === 'ru_center');
        if (!f) throw new Error('ru_center missing');
        if (f.region !== 'moscow') throw new Error('force teleported to ' + f.region);
        if (!f.pending_move) throw new Error('pending_move missing');
      }
    });
    await t('GET /api/forces/move-preview', async () => {
      const r = await get('/api/forces/move-preview?from=moscow&to=warsaw&faction=russia');
      if (r.reachable === undefined) throw new Error(JSON.stringify(r).slice(0, 200));
    });

    // ============== CORS / 敏感接口 ==============
    console.log('\n=== 12. CORS / 敏感接口 ===');
    await t('跨源 OPTIONS 不返回 ACAO', async () => {
      const r = await fetch(BASE + '/api/reset', {
        method: 'OPTIONS',
        headers: { origin: 'http://evil.example', 'access-control-request-method': 'POST' },
      });
      if (r.headers.get('access-control-allow-origin')) throw new Error('ACAO=' + r.headers.get('access-control-allow-origin'));
    });
    await t('跨源 POST /api/reset → 403', async () => {
      const r = await post('/api/reset', { faction: 'russia' }, { origin: 'http://evil.example' });
      if (r.status !== 403) throw new Error('status=' + r.status);
    });
    await t('跨源 POST /api/key → 403', async () => {
      const r = await post('/api/key', { apiKey: 'x' }, { origin: 'http://evil.example' });
      if (r.status !== 403) throw new Error('status=' + r.status);
    });
    await t('非 JSON content-type 的敏感请求 → 415', async () => {
      const r = await fetch(BASE + '/api/orders/clear', {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: 'x',
      });
      if (r.status !== 415) throw new Error('status=' + r.status);
    });
    await t('同源 POST /api/reset 正常', async () => {
      const r = await post('/api/reset', { faction: 'russia' }, { origin: BASE });
      if (!r.ok) throw new Error('status=' + r.status + ' ' + JSON.stringify(r.data));
    });

    // ============== LLM 未配置时的兜底 ==============
    console.log('\n=== 13. LLM 未配置（隔离 WORLDOS_HOME）===');
    await t('POST /api/act 无 key → 400', async () => {
      const r = await post('/api/act', { text: '推进' });
      if (r.status !== 400) throw new Error('status=' + r.status);
    });
    await t('POST /api/member/send 无 key → 400', async () => {
      const r = await post('/api/member/send', { name: '斯大林', text: 'test' });
      if (r.status !== 400) throw new Error('status=' + r.status);
    });
    await t('POST /api/spectate/start 无 key → 400', async () => {
      const r = await post('/api/spectate/start', {});
      if (r.status !== 400) throw new Error('status=' + r.status);
      if ((await get('/api/spectate/mode')).active) throw new Error('无 key 不应启动观战');
    });
    await t('POST /api/brief peek 静态返回', async () => {
      const r = await postOk('/api/brief', { region: 'warsaw', peek: true });
      if (!r.text || !r.text.includes('华沙')) throw new Error(JSON.stringify(r).slice(0, 200));
    });

    // ============== 德国政治机制 ==============
    console.log('\n=== 14. 德国政治机制 ===');
    await t('reset german_empire', async () => {
      const r = await postOk('/api/reset', { faction: 'german_empire' });
      if (!r.ok) throw new Error(JSON.stringify(r));
    });
    let pol;
    await t('GET /api/politics 已启用', async () => {
      pol = await get('/api/politics');
      if (!pol.enabled) throw new Error('enabled=' + pol.enabled);
    });
    await t('党内派系数量 = 6', () => { if ((pol.factions || []).length !== 6) throw new Error('factions=' + pol.factions?.length); });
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
    await t('执行帝国议会演说（扣政治资本 + 记历史）', async () => {
      const r = await postOk('/api/politics/decision', { id: 'reichstag_speech' });
      if (r.politics.political_capital >= pcBefore) throw new Error('政治资本未扣除');
      if (!r.politics.history?.some(h => h.id === 'reichstag_speech')) throw new Error('历史未记录');
      pol = r.politics;
    });
    await t('任命马丁·鲍曼为元首代表', async () => {
      const r = await postOk('/api/politics/appoint', { postKey: 'deputy', name: '马丁·鲍曼' });
      const slot = (r.politics.posts || []).find(x => x.key === 'deputy');
      if (slot?.holder !== '马丁·鲍曼') throw new Error('holder=' + slot?.holder);
    });
    await t('清洗牛赖特（移出内阁 + purges_used=1）', async () => {
      const r = await postOk('/api/politics/purge', { name: '牛赖特' });
      if (r.result.purges_used !== 1) throw new Error('purges_used=' + r.result.purges_used);
      if ((r.politics.cabinet?.members || []).some(m => m.name === '牛赖特')) throw new Error('清洗后仍在 cabinet');
    });
    await t('cabinet.purges_used 同步', async () => {
      const c = await get('/api/cabinet');
      if (c.purges_used < 1) throw new Error('purges_used=' + c.purges_used);
    });
    await t('元首不可清洗 → 400', async () => {
      const r = await post('/api/politics/purge', { name: '希特勒' });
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
      await postOk('/api/reset', { faction: 'russia' });
      const s = await get('/api/politics');
      if (s.enabled) throw new Error('russia 不应启用德国政治');
    });

    // ============== 12 国开场白 ==============
    console.log('\n=== 15. 12 国开场白 ===');
    const NATIONS = [
      'german_empire', 'united_kingdom', 'france', 'russia', 'italy', 'faction_59',
      'united_states', 'ottoman_empire', 'faction_61', 'romania', 'spain', 'austro_hungarian_empire',
    ];
    const defaultZh = '1939年9月1日，但泽的炮声沿着电报线传遍了每一个首都。';
    const seenZh = new Set();
    for (const fid of NATIONS) {
      await t(`${fid} 有专属开局白`, async () => {
        await postOk('/api/reset', { faction: fid });
        const bb = await get('/api/bootstrap');
        if (bb.openingFaction !== fid) throw new Error('openingFaction=' + bb.openingFaction);
        if (!bb.openings?.zh || !bb.openings?.en) throw new Error('openings missing');
        if (bb.openings.zh.startsWith(defaultZh)) throw new Error('回落到了 _default');
        if (bb.opening !== bb.openings.zh) throw new Error('opening 未按语言解析');
        seenZh.add(bb.openings.zh);
      });
    }
    await t('12 国开场白各不相同', () => { if (seenZh.size !== 12) throw new Error('unique=' + seenZh.size); });

    // ============== 16. 外交国力层级 / 施压 ==============
    console.log('\n=== 16. 外交国力层级 / 施压 ===');
    await t('reset german_empire（外交测试）', async () => { await postOk('/api/reset', { faction: 'german_empire' }); });
    const powerRes = await get('/api/power');
    const powById = Object.fromEntries((powerRes.factions || []).map(f => [f.id, f]));
    await t('/api/power 六大国至少为大国', () => {
      for (const fid of ['german_empire', 'russia', 'united_kingdom', 'france', 'italy', 'united_states']) {
        if ((powById[fid]?.rank || 0) < 3) throw new Error(fid + '=' + JSON.stringify(powById[fid] || null));
      }
    });
    await t('德国超级大国 / 罗马尼亚小国 / 波兰地区强国', () => {
      if (powById.german_empire?.tier !== 'super') throw new Error('de=' + powById.german_empire?.tier);
      if (powById.romania?.rank !== 1) throw new Error('ro=' + powById.romania?.rank);
      if (powById.faction_59?.rank !== 2) throw new Error('pl=' + powById.faction_59?.rank);
    });
    await t('bootstrap 携带 power 快照', async () => {
      const bb = await get('/api/bootstrap');
      if (!bb.power?.factions?.length) throw new Error('power 缺失');
      if (bb.power.player !== 'german_empire') throw new Error('player=' + bb.power.player);
    });
    await t('大国对弱国 tone=dominant（德国→罗马尼亚）', async () => {
      const c = await get('/api/diplo/context?to=romania');
      if (c.tone !== 'dominant') throw new Error('tone=' + c.tone);
      if (!c.mustObey) throw new Error('mustObey 缺失');
      if (!/可以施压/.test(c.guidance || '')) throw new Error('guidance=' + c.guidance);
    });
    await t('德国压罗马尼亚 → 接受或讨价还价（不辱骂）', async () => {
      const r = await postOk('/api/diplo/pressure', { to: 'romania', demand: 'territory', seed: 3 });
      if (!['accept', 'counter'].includes(r.outcome)) throw new Error('outcome=' + r.outcome);
      if (!r.reply) throw new Error('无回复');
      if (/辱骂|白痴|废物|下贱/.test(r.reply)) throw new Error('回复出现辱骂：' + r.reply);
      if (!r.relation?.note) throw new Error('关系未记录');
    });
    await t('施压结果写入故事流（外交文案）', async () => {
      const log = await get('/api/log');
      const evs = (log.events || []).map(e => e.text);
      if (!evs.some(x => x.includes('外交施压'))) throw new Error('缺少施压事件');
      if (!evs.some(x => x.includes('外交回应'))) throw new Error('缺少外交回应事件');
      if (!evs.some(x => x.includes('罗马尼亚'))) throw new Error('缺少目标国名');
    });
    await t('同一目标施压冷却 → 429', async () => {
      const r = await post('/api/diplo/pressure', { to: 'romania', demand: 'resource' });
      if (r.status !== 429) throw new Error('status=' + r.status);
      if (!(r.data?.retryAfterMs > 0)) throw new Error('retryAfterMs=' + r.data?.retryAfterMs);
    });
    await t('苏联压芬兰 → 可能拒绝（seed 扫描出现 refuse）', async () => {
      await postOk('/api/reset', { faction: 'russia' });
      const outs = [];
      for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
        const v = await get(`/api/diplo/pressure/preview?to=faction_58&demand=territory&seed=${seed}`);
        outs.push(v.outcome);
      }
      if (!outs.includes('refuse')) throw new Error(outs.join(','));
    });
    await t('无靠山小国拒绝率低（德国→荷兰）', async () => {
      await postOk('/api/reset', { faction: 'german_empire' });
      const outs = [];
      for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
        const v = await get(`/api/diplo/pressure/preview?to=netherlands&demand=territory&seed=${seed}`);
        outs.push(v.outcome);
      }
      const refuse = outs.filter(x => x === 'refuse').length;
      if (refuse > 1) throw new Error('refuse=' + refuse + ' ' + outs.join(','));
    });
    await t('英国对德可强硬（预览恒拒绝 + tone=equal）', async () => {
      await postOk('/api/reset', { faction: 'united_kingdom' });
      for (const seed of [0, 1, 2, 3]) {
        const v = await get(`/api/diplo/pressure/preview?to=german_empire&demand=territory&seed=${seed}`);
        if (v.outcome !== 'refuse') throw new Error('seed' + seed + '=' + v.outcome);
      }
      const c = await get('/api/diplo/context?to=german_empire');
      if (c.tone !== 'equal') throw new Error('tone=' + c.tone);
    });
    await t('罗马尼亚主动对德 → 克制（deferential）', async () => {
      await postOk('/api/reset', { faction: 'romania' });
      const c = await get('/api/diplo/context?to=german_empire');
      if (c.tone !== 'deferential') throw new Error('tone=' + c.tone);
      if (!/不得辱骂/.test(c.guidance || '')) throw new Error('guidance=' + c.guidance);
    });
    await t('非大国施压 → 403', async () => {
      const r = await post('/api/diplo/pressure', { to: 'german_empire', demand: 'territory' });
      if (r.status !== 403) throw new Error('status=' + r.status);
    });
    await t('自我目标 / 无效目标 / 无效诉求 → 400', async () => {
      await postOk('/api/reset', { faction: 'german_empire' });
      const a = await post('/api/diplo/pressure', { to: 'german_empire', demand: 'territory' });
      const b = await post('/api/diplo/pressure', { to: 'no_such_faction', demand: 'territory' });
      const c = await post('/api/diplo/pressure', { to: 'romania', demand: 'nonsense' });
      if (a.status !== 400 || b.status !== 400 || c.status !== 400) {
        throw new Error(`self=${a.status} unknown=${b.status} demand=${c.status}`);
      }
    });
    await t('系统提示注入国力层级与外交规则', () => {
      const script = `
        import('./worldos/state.mjs').then(async (s) => {
          s.initState(${JSON.stringify(world)});
          const p = await import('./worldos/prompt.mjs');
          p.initPrompt(${JSON.stringify(world)}, null);
          const zh = p.buildSystemPrompt('zh');
          const en = p.buildSystemPrompt('en');
          console.log(JSON.stringify({
            zhPower: zh.includes('国力层级'),
            zhRules: zh.includes('不得无缘无故辱骂'),
            zhObey: zh.includes('必须服从'),
            enPower: en.includes('Power Tiers'),
            enRules: en.includes('must NOT insult'),
          }));
          s.shutdown();
        }).catch(e => { console.error(e); process.exit(1); });
      `;
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
        cwd: REPO, env: { ...process.env, WORLDOS_HOME: root }, encoding: 'utf8',
      });
      if (r.status !== 0) throw new Error('子进程失败: ' + String(r.stderr).slice(0, 200));
      const out = JSON.parse(String(r.stdout).trim().split('\n').pop());
      if (!out.zhPower || !out.zhRules || !out.zhObey || !out.enPower || !out.enRules) {
        throw new Error(JSON.stringify(out));
      }
    });

    // ============== 17. 投降处置 / 领土划归 ==============
    console.log('\n=== 17. 投降处置 / 领土划归 ===');
    const countOwner = (m, f) => Object.values(m.owners || {}).filter(x => x === f).length;
    await t('reset german_empire（准备瓜分波兰）', async () => {
      await postOk('/api/reset', { faction: 'german_empire' });
    });
    const m0 = await get('/api/map');
    await t('开局波兰 13 省 / 德国 27 省 / 苏联 38 省', () => {
      if (countOwner(m0, 'faction_59') !== 13) throw new Error('poland=' + countOwner(m0, 'faction_59'));
      if (countOwner(m0, 'german_empire') !== 27) throw new Error('de=' + countOwner(m0, 'german_empire'));
      if (countOwner(m0, 'russia') !== 38) throw new Error('su=' + countOwner(m0, 'russia'));
    });
    const cap1 = await postOk('/api/capitulate', { faction: 'faction_59' });
    await t('波兰投降 → 按剧本一次划归 13 省', () => {
      if (cap1.already) throw new Error('不应是 already');
      if ((cap1.moves || []).length !== 13) throw new Error('moves=' + (cap1.moves || []).length);
    });
    const m1 = await get('/api/map');
    await t('波兰全境消失（0 省）', () => {
      if (countOwner(m1, 'faction_59') !== 0) throw new Error('poland=' + countOwner(m1, 'faction_59'));
    });
    await t('德国获得西波兰（32 省）', () => {
      if (countOwner(m1, 'german_empire') !== 32) throw new Error('de=' + countOwner(m1, 'german_empire'));
    });
    await t('苏联获得东波兰（46 省）', () => {
      if (countOwner(m1, 'russia') !== 46) throw new Error('su=' + countOwner(m1, 'russia'));
    });
    const capState = await get('/api/capitulation');
    await t('投降状态可查询（mode=partition）', () => {
      const s = capState.surrendered?.faction_59;
      if (!s) throw new Error('缺少 surrender_state');
      if (s.mode !== 'partition') throw new Error('mode=' + s.mode);
    });
    const cap2 = await postOk('/api/capitulate', { faction: 'faction_59' });
    await t('重复处置幂等（already=true，0 新变更）', () => {
      if (!cap2.already) throw new Error('already=' + cap2.already);
    });
    const m2 = await get('/api/map');
    await t('重复处置后领土不变', () => {
      if (countOwner(m2, 'german_empire') !== 32 || countOwner(m2, 'russia') !== 46) throw new Error('owners drifted');
    });
    await t('旧投降状态残留省可继续补划', async () => {
      const { DatabaseSync } = await import('node:sqlite');
      const d = new DatabaseSync(path.join(world, 'state.db'));
      d.prepare("UPDATE owners SET faction='faction_59' WHERE region_id='warsaw'").run();
      d.close();
      const r = await postOk('/api/capitulate', { faction: 'faction_59' });
      if (r.already) throw new Error('不应直接返回 already');
      const after = await get('/api/map');
      if (countOwner(after, 'faction_59') !== 0) throw new Error('left=' + countOwner(after, 'faction_59'));
    });
    await t('全部非玩家派系处置后 0 省', async () => {
      const player = 'german_empire';
      const map = await get('/api/map');
      const ids = [...new Set(Object.values(map.owners || {}).filter(f => f && f !== player))];
      const fails = [];
      for (const fid of ids) {
        const r = await post('/api/capitulate', { faction: fid });
        if (r.status !== 200) { fails.push(fid + ':HTTP' + r.status); continue; }
        if (!(r.data.moves || []).length) fails.push(fid + ':no-moves');
        const after = await get('/api/map');
        if (countOwner(after, fid) !== 0) fails.push(fid + ':left' + countOwner(after, fid));
      }
      if (fails.length) throw new Error(fails.join(','));
    });
    await t('非方案国重复处置返回 already（faction_61）', async () => {
      await postOk('/api/capitulate', { faction: 'faction_61' });
      const again = await postOk('/api/capitulate', { faction: 'faction_61' });
      if (!again.already) throw new Error('already=' + again.already);
    });
    const self = await post('/api/capitulate', { faction: 'german_empire' });
    await t('不能处置玩家派系 → 400', () => { if (self.status !== 400) throw new Error('status=' + self.status); });
    const unknown = await post('/api/capitulate', { faction: 'no_such_faction' });
    await t('未知派系 → 400', () => { if (unknown.status !== 400) throw new Error('status=' + unknown.status); });

    // ============== 18. 静态资源 / PWA ==============
    console.log('\n=== 18. 静态资源 / PWA ===');
    await t('manifest.webmanifest 可访问且不再引用缺失图标', async () => {
      const r = await fetch(BASE + '/manifest.webmanifest');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      if (Array.isArray(j.icons) && j.icons.length) throw new Error('仍引用 /icons/ 图标');
    });
    await t('sw.js 可访问', async () => {
      const r = await fetch(BASE + '/sw.js');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const t = await r.text();
      if (!t.includes('addEventListener')) throw new Error('内容异常');
    });
    await t('favicon.ico 不返回 404', async () => {
      const r = await fetch(BASE + '/favicon.ico');
      if (r.status === 404) throw new Error('HTTP 404');
    });
    await t('index.html 不再引用缺失的 /icons/', async () => {
      const r = await fetch(BASE + '/');
      const html = await r.text();
      if (html.includes('/icons/')) throw new Error('仍引用 /icons/');
    });

    // ============== 19. 内阁对话时间锚点（假 LLM 捕获 prompt）==============
    console.log('\n=== 19. 内阁对话时间锚点 ===');
    const mw = makeTempWorld();
    const MPORT = PORT + 1;
    const MBASE = `http://127.0.0.1:${MPORT}`;
    const captured = [];
    const fakeLLM = http.createServer((req, res) => {
      let buf = '';
      req.on('data', d => { buf += d; });
      req.on('end', () => {
        try { captured.push(JSON.parse(buf)); } catch {}
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: '收到，按当前年份回答。PERF_DELTA: 1' } }] }));
      });
    });
    await new Promise(r => fakeLLM.listen(0, '127.0.0.1', r));
    const fakePort = fakeLLM.address().port;
    fs.writeFileSync(path.join(mw.root, '.worldos-key'), 'fake-key\n', { mode: 0o600 });
    const mlogs = [];
    const mchild = spawn(process.execPath, ['server.mjs', mw.world], {
      cwd: REPO,
      env: {
        ...process.env, PORT: String(MPORT), HOST: '127.0.0.1', WORLDOS_HOME: mw.root,
        WORLDOS_LLM_BASE: `http://127.0.0.1:${fakePort}/v1`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    mchild.stdout.on('data', d => mlogs.push(String(d)));
    mchild.stderr.on('data', d => mlogs.push(String(d)));
    const mpost = async (p, body) => {
      const r = await fetch(MBASE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      return { status: r.status, data: await r.json().catch(() => null) };
    };
    try {
      await new Promise((res, rej) => {
        const deadline = Date.now() + 20000;
        const tick = async () => {
          if (mchild.exitCode !== null) return rej(new Error('子服务退出: ' + mlogs.join('').slice(-300)));
          try { const r = await fetch(MBASE + '/api/bootstrap'); if (r.ok) return res(); } catch {}
          if (Date.now() > deadline) return rej(new Error('子服务启动超时'));
          setTimeout(tick, 200);
        };
        tick();
      });
      await t('member/send 注入当前日期、回合与“不得引用未来”规则', async () => {
        captured.length = 0;
        const r = await mpost('/api/member/send', { name: '斯大林', text: '我们现在有哪些坦克？' });
        if (r.status !== 200) throw new Error('HTTP ' + r.status + ' ' + JSON.stringify(r.data));
        const sys = captured.at(-1)?.messages?.[0]?.content || '';
        if (!sys.includes('1939年9月1日')) throw new Error('缺日期: ' + sys.slice(0, 160));
        if (!sys.includes('第0回合')) throw new Error('缺回合');
        if (!/不得预知|不得提前引用/.test(sys)) throw new Error('缺未来引用规则');
        if (!/Tiger/.test(sys)) throw new Error('缺科技反例');
      });
      await t('时钟推进到 1943 后 prompt 年份与回合跟随', async () => {
        const { DatabaseSync } = await import('node:sqlite');
        const d = new DatabaseSync(path.join(mw.world, 'state.db'));
        d.prepare("UPDATE kv SET v=? WHERE k='clock'").run(JSON.stringify('1943年6月1日'));
        d.prepare("UPDATE kv SET v=? WHERE k='turn'").run(JSON.stringify(42));
        d.close();
        const r = await mpost('/api/member/send', { name: '斯大林', text: '现在的科技水平如何？' });
        if (r.status !== 200) throw new Error('HTTP ' + r.status);
        const sys = captured.at(-1)?.messages?.[0]?.content || '';
        if (!sys.includes('1943年6月1日')) throw new Error('年份未跟随: ' + sys.slice(0, 200));
        if (!sys.includes('第42回合')) throw new Error('回合未跟随');
        if (sys.includes('1939年9月1日')) throw new Error('仍残留 1939 日期');
      });
      await t('英文模式下 member/send 同样含时间锚点与规则', async () => {
        const lr = await mpost('/api/lang', { lang: 'en' });
        if (lr.status !== 200) throw new Error('lang HTTP ' + lr.status);
        const r = await mpost('/api/member/send', { name: '斯大林', text: 'What tanks do we have?' });
        if (r.status !== 200) throw new Error('HTTP ' + r.status);
        const sys = captured.at(-1)?.messages?.[0]?.content || '';
        if (!sys.includes('year 1943')) throw new Error('缺英文年份: ' + sys.slice(0, 200));
        if (!/must NOT mention Tiger/.test(sys)) throw new Error('缺英文规则');
      });
    } finally {
      mchild.kill('SIGTERM');
      await Promise.race([
        new Promise(r => mchild.once('exit', () => r(true))),
        new Promise(r => setTimeout(() => r(false), 3000)),
      ]);
      mchild.kill('SIGKILL');
      fakeLLM.close();
      try { fs.rmSync(mw.root, { recursive: true, force: true }); } catch {}
    }

    // ============== 汇总 ==============
    console.log(`\n${'='.repeat(40)}`);
    console.log(`结果: ${$.ok} ✅  ${$.fail} ❌`);
    if ($.errors.length > 0) {
      console.log('\n失败详情:');
      for (const e of $.errors) console.log(`  ${e.name}: ${e.err}`);
    }
    console.log($.fail === 0 ? '\n🎉 全链路通过！' : `\n⚠️ 有 ${$.fail} 项失败`);
  } finally {
    child.kill('SIGTERM');
    const exited = await Promise.race([
      new Promise(r => child.once('exit', () => r(true))),
      new Promise(r => setTimeout(() => r(false), 3000)),
    ]);
    if (!exited) child.kill('SIGKILL');
    try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
    console.log('🧹 临时世界已清理:', root);
  }
}

main()
  .then(() => { process.exitCode = $.fail === 0 ? 0 : 1; })
  .catch((e) => { console.error('fullcheck 运行失败:', e); process.exitCode = 1; });
