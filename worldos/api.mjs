// worldos/api.mjs — HTTP 路由
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import * as db from './db.mjs';
import * as state from './state.mjs';
import * as prompt from './prompt.mjs';
import { buildSystemPrompt, getCfg, timeAnchor } from './prompt.mjs';
import { parseAndApply } from './parser.mjs';
import { buildForcesBlock, computeMove, computeSupplyDistance, computeBattleScore, clusterFirepower, isAllied } from './forces.mjs';
import * as capitulation from './capitulation.mjs';
import * as politics from './politics.mjs';
import * as power from './power.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

// ========== HTTP 辅助 ==========
function json(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}
async function readBody(req) {
  return new Promise((resolve) => {
    let d = '';
    req.on('data', (c) => d += c);
    req.on('end', () => {
      try { resolve(d ? JSON.parse(d) : {}); } catch { resolve({}); }
    });
  });
}
function urlPath(req) {
  const u = new URL(req.url, 'http://127.0.0.1');
  return { p: u.pathname, q: u.searchParams };
}
function _readArrayKV(key) {
  const v = db.getKV(key);
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') {
    try { const a = JSON.parse(v); return Array.isArray(a) ? a : []; } catch { return []; }
  }
  return [];
}
function _readOrders() { return _readArrayKV('orders'); }

// ========== 开局白（剧本数据 openings.json：按派系 × 语言）==========
let OPENINGS_CACHE = null;
function _openings() {
  if (OPENINGS_CACHE) return OPENINGS_CACHE;
  try {
    const fp = path.join(state.getWorldDir(), 'openings.json');
    if (fs.existsSync(fp)) OPENINGS_CACHE = JSON.parse(fs.readFileSync(fp, 'utf8'));
  } catch {}
  return OPENINGS_CACHE || {};
}
// 取某派系的开局白；缺稿时回落到 _default，再缺则给一句通用文案
function _openingFor(factionId, lang = 'zh') {
  const all = _openings();
  const o = all[factionId] || all._default || {};
  const fb = lang === 'en'
    ? '1 September 1939. The guns at Danzig have reached every capital. Your country is not at the centre of the storm — yet.'
    : '1939年9月1日，但泽的炮声已经传到每一个首都。你的国家不在风暴中心——暂时的。';
  return o[lang] || o.zh || o.en || fb;
}

// ========== CORS / 敏感接口最小校验 ==========
function isSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // 非浏览器客户端（curl / 测试脚本）
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

function applyCors(req, res) {
  const origin = req.headers.origin;
  if (!origin) return;
  if (!isSameOrigin(req)) return; // 跨源不返回 ACAO，浏览器侧直接拒绝
  res.setHeader('access-control-allow-origin', origin);
  res.setHeader('vary', 'Origin');
  res.setHeader('access-control-allow-methods', 'GET,POST,OPTIONS');
  res.setHeader('access-control-allow-headers', 'content-type');
}

function isLoopback(req) {
  const a = req.socket?.remoteAddress || '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

// 会改状态/花钱的接口：仅允许本机同源调用，JSON 请求必须带正确 content-type
function requireLocalJson(req, res) {
  if (!isLoopback(req) || !isSameOrigin(req)) {
    json(res, 403, { error: 'forbidden: cross-origin or non-local request' });
    return false;
  }
  const ct = (req.headers['content-type'] || '').toLowerCase();
  if (ct && !ct.includes('application/json')) {
    json(res, 415, { error: 'content-type must be application/json' });
    return false;
  }
  return true;
}

// ========== 国力层级 / 外交施压辅助 ==========
const PRESSURE_CD_MS = 60 * 1000; // 同一对国家的施压冷却

function _powerSnapshot() {
  return power.snapshot({
    owners: capitulation.snapshotOwners(),
    fac: state.getFac(),
    forces: db.listForces(),
    baseline: db.getKV('owner_baseline') || {},
    stats: db.getKV('stats') || {},
    playerFaction: db.getKV('player_faction') || 'russia',
  });
}

// 目标国的靠山：relations[to].patron 或 KV patrons（剧本/后续扩展可写）
function _patronOf(targetId, attackerId, snap, relations) {
  const list = [relations?.[targetId]?.patron, (db.getKV('patrons') || {})[targetId]];
  for (const p of list) {
    if (p && p !== attackerId && snap.byId[p] && snap.byId[p].rank >= 3) return p;
  }
  return null;
}

function _pressureInputs(playerFac, toId) {
  const snap = _powerSnapshot();
  const relations = db.getKV('relations') || {};
  const owners = capitulation.snapshotOwners();
  const distancePx = power.distanceBetween(owners, playerFac, toId);
  const patron = _patronOf(toId, playerFac, snap, relations);
  let atWar = /敌对|交战|宣战|war|hostile/i.test(String(relations[toId]?.status || ''));
  if (!atWar) {
    try {
      const b = buildForcesBlock({});
      atWar = (b.battles || []).some(x =>
        (x.attacker === playerFac && x.defender === toId) || (x.attacker === toId && x.defender === playerFac));
    } catch {}
  }
  return { snap, attacker: snap.byId[playerFac], target: snap.byId[toId], relations, distancePx, patron, atWar };
}

function _pubPower(s) {
  return s ? {
    id: s.id, label: s.label, score: s.score, tier: s.tier,
    tierLabel: power.tierLabel(s.tier, 'zh'), rank: s.rank,
    provinces: s.provinces, divisions: s.divisions,
  } : null;
}

// 统一的 LLM 调用：超时 + HTTP 状态码 / 错误体校验
async function callLLM(cfg, { messages, temperature = 0.85, maxTokens = 4000, timeoutMs = 120000 }) {
  const url = `${cfg.baseURL.replace(/\/$/, '')}/chat/completions`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'authorization': `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({ model: cfg.model, temperature, max_tokens: maxTokens, messages }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!resp.ok) {
    const detail = await resp.text().catch(() => '');
    throw new Error(`LLM HTTP ${resp.status}: ${detail.slice(0, 300)}`);
  }
  const data = await resp.json();
  if (data?.error) {
    const msg = typeof data.error === 'string' ? data.error : (data.error.message || JSON.stringify(data.error));
    throw new Error('LLM error: ' + String(msg).slice(0, 300));
  }
  const content = data?.choices?.[0]?.message?.content;
  if (!content || typeof content !== 'string') throw new Error('LLM 返回内容为空');
  return content;
}

// ========== CORS + 静态文件 ==========
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.webmanifest': 'application/manifest+json', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.json': 'application/json' };

function serveStatic(req, res, filePath, opts = {}) {
  if (!fs.existsSync(filePath)) { res.writeHead(404); res.end(); return; }
  const ext = path.extname(filePath).toLowerCase();
  const ctype = MIME[ext] || 'application/octet-stream';
  const stat = fs.statSync(filePath);
  // ETag 基于 mtime + size，浏览器发 If-None-Match 时可返回 304
  const etag = `"${stat.mtimeMs.toFixed(0)}-${stat.size}"`;
  if (req.headers?.['if-none-match'] === etag) {
    res.writeHead(304, { 'etag': etag }); res.end(); return;
  }
  const cc = opts.cacheControl || 'no-cache';
  res.writeHead(200, {
    'content-type': ctype, 'content-length': stat.size,
    'cache-control': cc, 'etag': etag,
  });
  fs.createReadStream(filePath).pipe(res);
}

// ========== 主路由 ==========
let ACT_IN_FLIGHT = false;

export function createHandler() {
  async function dispatch(req, res) {
    applyCors(req, res);
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    const { p, q } = urlPath(req);
    const WDIR = state.getWorldDir();

    // ===== 静态文件 =====
    if (p === '/' || p === '/index.html') {
      serveStatic(req, res, path.join(ROOT, 'public', 'index.html'), { cacheControl: 'no-cache' });
      return;
    }
    if (p === '/manifest.webmanifest' || p === '/sw.js') {
      serveStatic(req, res, path.join(ROOT, 'public', path.basename(p)), { cacheControl: 'no-cache' });
      return;
    }
    if (p === '/favicon.ico') { res.writeHead(204); res.end(); return; }
    if (p.startsWith('/public/') || p.startsWith('/icons/')) {
      const fp = path.join(ROOT, 'public', ...p.split('/').filter(Boolean).slice(p.startsWith('/public/') ? 1 : 0));
      serveStatic(req, res, fp, { cacheControl: 'public, max-age=86400' }); // 图片/字体等静态资源缓存一天
      return;
    }
    if (p.startsWith('/music/')) {
      const fn = path.basename(p);
      const fp = path.join(ROOT, 'public', 'music', fn);
      if (!fs.existsSync(fp)) { json(res, 404, { error: 'no track' }); return; }
      const ext = path.extname(fp).toLowerCase();
      const ctype = { '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg' }[ext] || 'application/octet-stream';
      const stat = fs.statSync(fp);
      const range = req.headers.range;
      if (range) {
        const m = range.match(/bytes=(\d+)-(\d*)/);
        if (m) {
          const start = +m[1];
          const end = m[2] ? +m[2] : stat.size - 1;
          res.writeHead(206, { 'content-type': ctype, 'content-range': `bytes ${start}-${end}/${stat.size}`, 'content-length': end - start + 1, 'cache-control': 'no-cache' });
          fs.createReadStream(fp, { start, end }).pipe(res);
          return;
        }
      }
      res.writeHead(200, { 'content-type': ctype, 'content-length': stat.size, 'cache-control': 'no-cache' });
      fs.createReadStream(fp).pipe(res);
      return;
    }

    // ===== Bootstrap（前端首屏数据）=====
    // ===== GET/POST lang =====
    if (req.method === 'GET' && p === '/api/lang') {
      json(res, 200, { lang: db.getKV('lang') || 'zh' });
      return;
    }
    if (req.method === 'POST' && p === '/api/lang') {
      if (!requireLocalJson(req, res)) return;
      const body = await readBody(req);
      const lang = (body.lang || body.text || 'zh').toLowerCase();
      if (lang !== 'zh' && lang !== 'en') { json(res, 400, { error: 'lang must be zh or en' }); return; }
      db.setKV('lang', lang);
      json(res, 200, { ok: true, lang });
      return;
    }

    if (req.method === 'GET' && p === '/api/bootstrap') {
      const s = state.getFullState();
      const fb = buildForcesBlock({});
      const cfg = getCfg();
      const facRaw = state.getFac();
      const provRaw = state.getProv();
      const owners = s.owners || {};

      // 统计每个派系有多少省
      const regionsByFac = {};
      for (const [pid, fid] of Object.entries(owners)) {
        regionsByFac[fid] = (regionsByFac[fid] || 0) + 1;
      }

      // 派系数组（前端要用 .find .f.color .f.label .f.regions）
      // 注意：不过滤 0 省派系——流亡政府/被吞并派系仍能发被动来信
      const playerFac = s.faction || 'russia';
      const factions = [];
      if (facRaw) {
        for (const [fid, f] of Object.entries(facRaw)) {
          const n = regionsByFac[fid] || 0;
          factions.push({
            id: fid,
            label: f.label || fid,
            color: f.color || '#2a3a55',    // ← 前端用 f.color
            c: f.color || '#2a3a55',        // ← 前端也用 .c
            regions: n,
            avatar: f.avatar || '',
            // 0 省 = 已灭亡/流亡，但仍显示（避免来信显示 ID）
            extinct: n === 0,
          });
        }
      }

      // 判断状态
      const hasKey = !!cfg.apiKey;
      const hasState = db.getKV('turn') !== null;  // turn 在说明有状态
      const hasCabinet = ['russia','german_empire','united_kingdom','france'].includes(playerFac) || (s.cabinet && s.cabinet.members?.length);
      // 开局白：跟随 UI 语言（KV lang 由前端切换时同步）；双语一并下发，前端切语言无需重拉
      const uiLang = db.getKV('lang') === 'en' ? 'en' : 'zh';
      const openingFac = hasState ? (s.faction || playerFac) : '_default';
      const powerSnap = _powerSnapshot();

      json(res, 200, {
        ...s,
        factions,
        title: `战参 · ${s.clock || '1939年9月1日'}`,
        statItems: [
          { id: '世界紧张', label: '世界紧张', max: 100, color: '#c94a3f' },
          { id: '国家稳定', label: '国家稳定', max: 100, color: '#4f9f5f' },
          { id: '战争支持', label: '战争支持', max: 100, color: '#e8a93f' },
        ],
        hasKey, hasState, hasCabinet,
        politics: politics.snapshot(),
        capitulations: capitulation.candidates(s.owners || {}, facRaw, playerFac),
        power: {
          player: powerSnap.player,
          factions: Object.values(powerSnap.byId).sort((a, b) => b.score - a.score),
        },
        tagline: '参谋部简报 · 战参 War Room',
        opening: _openingFor(openingFac, uiLang),
        openingFaction: openingFac,
        openings: {
          zh: _openingFor(openingFac, 'zh'),
          en: _openingFor(openingFac, 'en'),
        },
        forces_block: fb,
      });
      return;
    }

    // ===== 地图数据 =====
    if (req.method === 'GET' && p === '/api/map') {
      const owners = {};
      db.raw('SELECT region_id, faction FROM owners').forEach(r => { owners[r.region_id] = r.faction; });
      const defense = {};
      db.raw('SELECT region_id, value FROM defense').forEach(r => { defense[r.region_id] = r.value; });
      const forces = db.listForces();

      const facRaw = state.getFac();
      const provRaw = state.getProv();
      const playerFac = db.getKV('player_faction') || 'russia';
      const worldPath = state.getWorldDir();

      // ===== 关键：读 map.json 的 regions（有真实 d/path 数据）=====
      let mapRegionsArr = [];
      let mapCfg = {};
      try {
        const mp = path.join(worldPath, 'apps', 'map.json');
        if (fs.existsSync(mp)) {
          const mj = JSON.parse(fs.readFileSync(mp, 'utf8'));
          if (Array.isArray(mj.regions)) mapRegionsArr = mj.regions;
          mapCfg = mj;
        }
      } catch {}

      // 构建 regions 对象：以 id 为 key，保留 d/mapAnchor + 叠加运行时数据
      const regions = {};
      for (const r of mapRegionsArr) {
        if (!r.id) continue;
        regions[r.id] = {
          d: r.d,                              // ← SVG path 数据！
          a: r.mapAnchor || null,              // anchor 坐标
          b: r.mapBounds || null,              // bounds
          label: r.label || '',
          l: r.label || r.id,
          country: r.country,
          owner: owners[r.id] || r.initialOwner || null,
          df: defense[r.id] != null ? defense[r.id] : null,
          // 保留原始 geometrySource 等
          ...r,
        };
      }

      // 派系映射
      const factions = {};
      if (facRaw) {
        for (const [fid, f] of Object.entries(facRaw)) {
          factions[fid] = {
            id: fid,
            l: f.label || fid,
            label: f.label || fid,
            c: f.color || '#2a3a55',
            color: f.color || '#2a3a55',
            avatar: f.avatar || '',
          };
        }
      }

      // 构建 labels：map.json 是 {x,y,label,faction,fontSize,angle} → 前端要 {x,y,t,f,s,a}
      // 1939 设定：用派系中文短名替换 1914 英文名
      const SHORT = {
        russia: '苏联', german_empire: '德国', france: '法国', united_kingdom: '英国',
        italy: '意大利', austro_hungarian_empire: '匈牙利', ottoman_empire: '土耳其',
        romania: '罗马尼亚', bulgaria: '保加利亚', greece: '希腊', spain: '西班牙',
        portugal: '葡萄牙', poland: '波兰', faction_59: '波兰', faction_55: '捷克',
        faction_60: '奥地利', faction_61: '南斯拉夫', faction_58: '芬兰',
        faction_63: '立陶宛', faction_64: '拉脱维亚', faction_65: '爱沙尼亚',
        netherlands: '荷兰', belgium: '比利时', switzerland: '瑞士', denmark: '丹麦',
        norway: '挪威', sweden: '瑞典', persia: '伊朗', turkey: '土耳其',
        united_states: '美国', canada: '加拿大', mexico: '墨西哥', brazil: '巴西',
        argentina: '阿根廷', chile: '智利', peru: '秘鲁', colombia: '哥伦比亚',
        venezuela: '委内瑞拉', cuba: '古巴', haiti: '海地', south_africa: '南非',
        afghanistan: '阿富汗', oman: '阿曼', faction_56: '阿曼', liberia: '利比里亚',
        albania: '阿尔巴尼亚', luxembourg: '卢森堡', faction_66: '沙特',
        faction_67: '埃塞俄比亚', faction_68: '英属印度', faction_69: '比属刚果',
        faction_54: '法属叙利亚', faction_57: '伊拉克', ireland: '爱尔兰',
        faction_62: '爱尔兰', panama: '巴拿马', guatemala: '危地马拉',
        honduras: '洪都拉斯', 'el_salvador': '萨尔瓦多', nicaragua: '尼加拉瓜',
        'costa_rica': '哥斯达黎加', ecuador: '厄瓜多尔', bolivia: '玻利维亚',
        paraguay: '巴拉圭', uruguay: '乌拉圭', dominican_republic: '多米尼加',
      };
      const labels = (mapCfg.countryLabels || []).map(l => {
        const zh = SHORT[l.faction] || (facRaw?.[l.faction]?.label) || l.label || '';
        // 短名（≤3字）恢复原字号；长名按字符数压缩，避免溢出
        const isShort = zh.length <= 3;
        return {
          x: l.x, y: l.y,
          t: zh,
          f: l.faction || null,
          s: isShort ? l.fontSize || 14 : Math.min((l.fontSize || 14) * 0.7, 20),
          a: l.angle || 0,
        };
      });

      // 1939 补充：有领土但缺标签的派系（南斯拉夫/伊拉克/法属叙利亚/沙特等），用省份锚点均值定位
      {
        const labeled = new Set(labels.map(l => l.f));
        const anchorsByFac = {};
        for (const r of Object.values(regions)) {
          const fid = owners[r.id] || r.initialOwner;
          if (!fid || !r.a) continue;
          (anchorsByFac[fid] ||= []).push(r.a);
        }
        for (const [fid, arr] of Object.entries(anchorsByFac)) {
          if (labeled.has(fid) || arr.length < 4) continue;
          const ax = arr.reduce((s, a) => s + a[0], 0) / arr.length;
          const ay = arr.reduce((s, a) => s + a[1], 0) / arr.length;
          const zh = SHORT[fid] || facRaw?.[fid]?.label || '';
          if (!zh) continue;
          labels.push({ x: ax, y: ay, t: zh, f: fid, s: zh.length <= 3 ? 14 : 11, a: 0 });
        }
      }

      // forces → markers（让前端在地图上画集群徽章）
      const forceMarkers = [];
      for (const f of forces) {
        if (f.destroyed) continue;
        const rid = f.region_id;
        const r = regions[rid];
        if (!r) continue;
        const a = r.a;
        if (!a) continue;
        let kind = 'army';
        if (/航空|空军|air/i.test(f.name)) kind = 'air';
        else if (/舰队|海军|fleet|navy/i.test(f.name)) kind = 'navy';
        forceMarkers.push({
          id: f.id,
          o: f.faction,
          x: a[0], y: a[1],
          l: f.name,
          d: f.divisions,
          c: kind,
          equip: Math.round(f.equipment * 100),
          read: Math.round(f.readiness * 100),
        });
      }

      json(res, 200, {
        owners, defense, forces, regions, factions,
        basemap: mapCfg.backgroundImage || 'basemap.webp',
        labels,
        startView: mapCfg.startView || [1000, 180, 1500, 720],
        viewBox: mapCfg.viewBox || '1655 295 655 478',
        provinces: provRaw,
        markers: forceMarkers,
        strokes: db.getKV('strokes') || [],
        surrender: capitulation.candidates(owners, facRaw, playerFac),
      });
      return;
    }

    // ===== 结束回合（核心：调 LLM + 解析 + 保存）=====
    if (req.method === 'POST' && p === '/api/act') {
      if (!requireLocalJson(req, res)) return;
      if (ACT_IN_FLIGHT) { json(res, 409, { error: '回合结算进行中，请稍候' }); return; }
      ACT_IN_FLIGHT = true;
      try {
        const body = await readBody(req);
        const instructions = body.text || '';
        const directive = body.directive || null;

        const sys = buildSystemPrompt(db.getKV('lang') || 'zh');
        const cfg = getCfg();
        if (!cfg.apiKey) { json(res, 400, { error: 'API key 未配置' }); return; }

        // 读取玩家下达的命令队列（KV 里是数组）
        const playerOrders = _readOrders();
        const ordersText = playerOrders.length
          ? `【玩家下达的命令】\n${playerOrders.map((o, i) => `${i+1}. ${o}`).join('\n')}\n\n请在本回合中执行/回应以上命令。`
          : '';

        const userContent = [
          ordersText,
          instructions ? `【玩家补充】${instructions}` : '',
          directive ? `【指令】${directive}` : '',
          (!ordersText && !instructions && !directive) ? '请按当前局势推进一回合。' : '',
        ].filter(Boolean).join('\n\n') || '请按当前局势推进一回合。';

        // 调 LLM（带超时 + 状态码校验）
        let raw = '';
        try {
          raw = await callLLM(cfg, {
            messages: [
              { role: 'system', content: sys },
              { role: 'user', content: userContent },
            ],
            temperature: 0.85,
            maxTokens: 4000,
          });
          try { db.setKV('last_ai_raw', raw.slice(0, 8000)); } catch {}
        } catch (e) {
          json(res, 502, { error: 'LLM 调用失败', detail: e.message });
          return;
        }

        const turn = Number(db.getKV('turn')) || 0;
        const clock = db.getKV('clock') || '1939年9月1日';

        // 推 turn + 推进时间
        const nextTurn = turn + 1;

        // 推进日期（简单 +14 天）
        let nextClock = clock;
        try {
          const d = new Date(clock.replace('年', '-').replace('月', '-').replace('日', '').split(' ')[0]);
          if (!isNaN(d.getTime())) {
            d.setDate(d.getDate() + 14);
            nextClock = `${d.getFullYear()}年${d.getMonth()+1}月${d.getDate()}日`;
          }
        } catch {}

        // 解析 + 应用 + 保存放在同一个事务里：任何一步失败都整体回滚
        let result;
        let movesApplied = [];
        let capit = { surrenders: [] };
        db.transaction(() => {
          result = parseAndApply(raw, { clock, turn });
          capit = state.applyTurnToDb({
            clock: nextClock,
            turn: nextTurn,
            owners: result.ownersDelta,
            defenseDelta: result.defenseDelta,
            newEvents: result.eventsOut,  // [{date, text}] 干净格式
            relationsDelta: result.relationsDelta,
            statsDelta: result.statsDelta,
            messagesDelta: result.messagesOut,
            summary: result.summary,
            options: result.options,
            surrenders: result.surrenders,
          });
          movesApplied = state.processPendingMoves(nextTurn);
          // 命令队列已在事务内清空，避免崩溃后重复执行
          db.setKV('orders', []);
        });

        // 事务提交后再落 JSON 快照；快照失败不应让已结算的回合报错
        try { state.archiveSnapshot(nextTurn, nextClock); }
        catch (e) { console.warn('⚠️ 回合快照写入失败:', e.message); }

        // 德国政治结算：政治资本累积 + 自动政治事件（事件自行写入 story log）
        let political = { enabled: false, events: [] };
        try { political = politics.afterTurn({ turn: nextTurn, clock: nextClock }); }
        catch (e) { console.warn('⚠️ 政治结算失败:', e.message); }

        // 把 prose（回合叙事总结）也写入 events 表 —— 让前端 pollLog 能拿到
        try {
          const prose = result.summary || '';
          if (prose && prose.trim()) {
            db.insertEvent(nextTurn, nextClock, '📖 回合叙事：' + prose.trim());
          }
        } catch {}

        // 组包前端期望的字段
        const prose = result.summary || raw.slice(0, 500);
        const messages = (result.messagesOut || []).filter(m => m && m.text);
        const relations = result.relationsDelta || {};
        // 政治结算已写入 KV，直接读最终统计，避免被本回合 AI 的旧 statsDelta 覆盖
        let stats = null;
        try { stats = db.getKV('stats') || result.statsDelta || null; } catch { stats = result.statsDelta || null; }

        // strokes/markers —— 让前端刷新地图集群徽章
        const strokes = db.getKV('strokes') || [];
        // markers 需要 region anchor 坐标，从 state 里读 provinces + map
        let markers = [];
        try {
          const mapRegions = JSON.parse(fs.readFileSync(path.join(state.getWorldDir(), 'apps', 'map.json'), 'utf8')).regions || [];
          const regionsById = {};
          for (const r of mapRegions) if (r.id) regionsById[r.id] = r;
          const forcesAfter = db.listForces();
          for (const f of forcesAfter) {
            if (f.destroyed) continue;
            const rid = f.region_id;
            const r = regionsById[rid];
            if (!r || !r.mapAnchor) continue;
            let kind = 'army';
            if (/航空|空军|air/i.test(f.name)) kind = 'air';
            else if (/舰队|海军|fleet|navy/i.test(f.name)) kind = 'navy';
            markers.push({
              id: f.id, o: f.faction,
              x: r.mapAnchor[0], y: r.mapAnchor[1],
              l: f.name, d: f.divisions,
              c: kind,
              equip: Math.round(f.equipment * 100),
              read: Math.round(f.readiness * 100),
            });
          }
        } catch {}

        json(res, 200, {
          turn: nextTurn,
          clock: nextClock,
          prose,
          summary: result.summary,
          changes: [
            ...(result.changes || []),
            ...(capit.surrenders || []).flatMap(s => (s.moves || []).map(m => ({
              region: m.region,
              label: state.getProv()?.[m.region]?.zh || m.region,
              from: m.from,
              fromLabel: state.getFac()?.[m.from]?.label || m.from,
              to: m.to,
              toLabel: state.getFac()?.[m.to]?.label || m.to,
              by: 'surrender',
            }))),
          ],
          surrender: capit.surrenders || [],
          events: [...(result.eventsOut || []), ...(political.events || [])],
          political_events: political.events || [],
          politics: political.snapshot || politics.snapshot(),
          messages,
          relations,
          stats,
          options: result.options,
          orders: [],
          moves: movesApplied,
          strokes,
          markers,
          forces_delta: result.finalForcesDelta,
          forces_block: result.forcesBlock,
        });
        return;
      } finally {
        ACT_IN_FLIGHT = false;
      }
    }

    // ===== 下达命令（前端 queueOrder 调用）=====
    if (req.method === 'POST' && p === '/api/order') {
      if (!requireLocalJson(req, res)) return;
      const body = await readBody(req);
      const text = (body.text || body.directive || '').toString().trim();
      if (!text) { json(res, 400, { ok: false, error: '命令不能为空', orders: _readOrders() }); return; }

      let orders = _readOrders();
      orders.push(text);
      // 最多保留 10 条命令
      if (orders.length > 10) orders = orders.slice(-10);
      db.setKV('orders', orders);
      // 写进故事流 —— 让玩家下达的命令在故事 tab 可见
      try {
        const curTurn = parseInt(db.getKV('turn') || '0', 10);
        const curClock = state.getFullState().clock || '';
        db.insertEvent(curTurn, curClock, '🎖️ 最高统帅部命令：' + text);
      } catch {}
      json(res, 200, { ok: true, orders });
      return;
    }

    // ===== 清空命令队列 =====
    if (req.method === 'POST' && p === '/api/orders/clear') {
      if (!requireLocalJson(req, res)) return;
      db.setKV('orders', []);
      json(res, 200, { ok: true, orders: [] });
      return;
    }

    // ===== 查询命令队列 =====
    if (req.method === 'GET' && p === '/api/orders') {
      json(res, 200, { orders: _readOrders() });
      return;
    }

    // ===== 撤销一条命令 =====
    if (req.method === 'POST' && p === '/api/unorder') {
      if (!requireLocalJson(req, res)) return;
      const body = await readBody(req);
      const idx = Math.max(0, parseInt(body.index, 10) || 0);
      let orders = _readOrders();
      if (idx >= 0 && idx < orders.length) orders.splice(idx, 1);
      db.setKV('orders', orders);
      json(res, 200, { ok: true, orders });
      return;
    }

    // ===== 新档 =====
    if (req.method === 'POST' && (p === '/api/reset' || p === '/api/start')) {
      if (!requireLocalJson(req, res)) return;
      const body = await readBody(req);
      const fid = body.faction || 'russia';
      if (!state.getFac()?.[fid]) { json(res, 400, { error: '未知派系: ' + fid }); return; }
      // 干掉旧 state.json
      try {
        const sj = path.join(state.getWorldDir(), 'state.json');
        if (fs.existsSync(sj)) { fs.renameSync(sj, sj + '.old-' + Date.now()); }
      } catch {}
      // 清观战日志（freshStart 在 state.mjs 里已经清 dialogs 了）
      try { db.setKV('spectate_log', []); } catch {}
      state.freshStart('1939年9月1日', fid);
      json(res, 200, { ok: true, faction: fid });
      return;
    }

    // ===== 军事：查询 FORCES_BLOCK =====
    if (req.method === 'GET' && p === '/api/forces/block') {
      json(res, 200, buildForcesBlock({}));
      return;
    }

    // ===== 军事：查询某个集群调动预览 =====
    if (req.method === 'GET' && p === '/api/forces/move-preview') {
      const from = q.get('from');
      const to = q.get('to');
      const fid = q.get('faction') || db.getKV('player_faction') || 'russia';
      if (!from || !to) { json(res, 400, { error: 'need from & to' }); return; }
      const mv = computeMove(from, to, fid);
      if (mv.steps < 0) { json(res, 200, { reachable: false }); return; }
      json(res, 200, { reachable: true, ...mv });
      return;
    }

    // ===== 军事：调兵（玩家指令）=====
    if (req.method === 'POST' && p === '/api/forces/move') {
      if (!requireLocalJson(req, res)) return;
      const body = await readBody(req);
      // 兼容两种方式：POST JSON body 或 query string
      const forceId = body?.forceId || q.get('forceId');
      const toRegion = body?.toRegion || q.get('toRegion');
      if (!forceId || !toRegion) { json(res, 400, { error: 'need forceId & toRegion' }); return; }

      const playerFac = db.getKV('player_faction') || 'russia';
      const f = db.listForces(null, true).find(x => x.id === forceId && !x.destroyed);
      if (!f) { json(res, 404, { error: 'force not found: ' + forceId }); return; }
      if (f.faction !== playerFac) { json(res, 403, { error: '只能调动本方（' + playerFac + '）的集群' }); return; }
      if (!state.getProv()?.[toRegion]) { json(res, 400, { error: '未知省份: ' + toRegion }); return; }
      if (f.region_id === toRegion) { json(res, 400, { error: '集群已在目标省份' }); return; }

      const mv = computeMove(f.region_id, toRegion, f.faction);
      if (mv.steps < 0) { json(res, 400, { error: 'not reachable' }); return; }

      const turn = Number(db.getKV('turn')) || 0;
      const owner = db.getOwner(toRegion);
      const hostile = !!owner && owner !== f.faction && !isAllied(f.faction, owner);

      // eta_turns 由服务端计算：需要跨回合的调动（或进入敌方省份）不瞬移，登记为待到达
      if (mv.turns > 1 || hostile) {
        const dueTurn = turn + Math.max(1, mv.turns);
        state.queueMove({
          forceId, fromRegion: f.region_id, toRegion,
          queuedTurn: turn, dueTurn, etaTurns: mv.turns, hostile,
        });
        json(res, 200, {
          ok: true, pending: true, from: f.region_id, toRegion,
          movedTo: null, eta_turns: mv.turns, arrive_turn: dueTurn,
        });
        return;
      }

      db.moveForce(forceId, toRegion);
      db.updateForce(forceId, { supply_distance: computeSupplyDistance(toRegion, f.faction) });
      // 守备提升（只在本方/盟国省份）
      if (!owner || owner === f.faction || isAllied(f.faction, owner)) {
        const curDef = db.getDefense(toRegion);
        db.setDefense(toRegion, Math.min(100, curDef + Math.round(f.divisions * 4)));
      }
      json(res, 200, { ok: true, pending: false, from: f.region_id, movedTo: toRegion, eta_turns: mv.turns });
      return;
    }

    // ===== 军事：所有集群列表 =====
    if (req.method === 'GET' && p === '/api/forces/list') {
      const fac = q.get('faction') || null;
      const raw = db.listForces(fac, true);
      const pending = state.listPendingMoves();
      // 前端读 .region，但 SQLite 字段是 region_id → 加别名
      const forces = raw.map(f => ({
        ...f,
        region: f.region_id,
        pending_move: pending.find(m => m.forceId === f.id) || null,
      }));
      json(res, 200, forces);
      return;
    }

    // ===== 军事：战斗模拟（纯规则引擎，不测 AI）=====
    if (req.method === 'GET' && p === '/api/forces/sim') {
      const region = q.get('region');
      const fb = buildForcesBlock({});
      const battle = fb.battles.find(b => b.region === region);
      if (!battle) { json(res, 404, { error: 'no battle there' }); return; }
      json(res, 200, battle);
      return;
    }

    // ===== Key 配置 =====
    if (req.method === 'GET' && p === '/api/key') {
      const c = getCfg();
      json(res, 200, { hasKey: !!c.apiKey, baseURL: c.baseURL, model: c.model });
      return;
    }
    if (req.method === 'POST' && p === '/api/key') {
      if (!requireLocalJson(req, res)) return;
      const body = await readBody(req);
      prompt.setCfg(body);
      json(res, 200, { ok: true });
      return;
    }

    // ===== 日志（故事流）—— 前端要 events/messages 分开 =====
    if (req.method === 'GET' && p === '/api/log') {
      const events = db.recentEvents(50).map(e => ({ date: e.clock, text: e.text, turn: e.turn }));
      const messages = db.getKV('messages') || [];
      json(res, 200, { events, messages });
      return;
    }

    // ===== 轻量状态快照（20s 轮询用）=====
    if (req.method === 'GET' && p === '/api/state') {
      const messages = db.getKV('messages') || [];
      const relations = db.getKV('relations') || {};
      const summary = db.getKV('summary') || '';
      const clock = db.getKV('clock') || '';
      const turn = db.getKV('turn') || 0;
      json(res, 200, { messages, relations, summary, clock, turn });
      return;
    }

    // ===== 省份简报（AI 生成的省情研判）=====
    if (req.method === 'POST' && p === '/api/brief') {
      if (!requireLocalJson(req, res)) return;
      const body = await readBody(req);
      const regionId = body.region;
      if (!regionId) { json(res, 400, { error: 'need region' }); return; }

      const prov = state.getProv();
      const fac = state.getFac();
      const pdata = prov[regionId];
      if (!pdata) { json(res, 404, { error: '未知省份: ' + regionId }); return; }

      const owner = db.getOwner(regionId);
      const defense = db.getDefense(regionId);
      const forces = db.listForces().filter(f => f.region_id === regionId && !f.destroyed);
      const ownerLabel = fac[owner]?.label || owner || '无';

      // peek=true 快速静态预览（不走 AI）
      if (body.peek) {
        const forceSummary = forces.length
          ? forces.map(f => `${f.name}(${f.divisions}师 装备${Math.round(f.equipment*100)}%)`).join('，')
          : '无部署';
        const text = `${pdata.zh || pdata.label} — 控制:${ownerLabel} 防御:${defense ?? '?'}  驻军:${forceSummary}`;
        json(res, 200, { text });
        return;
      }

      // 完整简报走 AI（如果有 API key）
      const cfg = getCfg();
      if (!cfg.apiKey) {
        // 没 key 给静态报告
        const forceSummary = forces.length
          ? forces.map(f => `${f.name} (${f.divisions}师 装备率${Math.round(f.equipment*100)}% 准备度${Math.round(f.readiness*100)}%)`).join('\n  • ')
          : '无部署部队';
        const text = `【${pdata.zh || pdata.label}】\n• 归属：${ownerLabel}\n• 防御值：${defense ?? '未知'}/100\n• 驻军：\n  • ${forceSummary}\n${pdata.country ? `• 所属历史区域：${pdata.country}` : ''}\n\n（未配置 API key，无法生成 AI 研判简报）`;
        json(res, 200, { text });
        return;
      }

      let briefText = '';
      try {
        const sys = `你是二战军事参谋。针对给定的战区情报，用中文写一段 100-200 字的简报：先给局势定性（危/稳/可乘），再指出威胁/机会，最后一条具体建议。不要写 JSON，直接写简报正文。`;
        const forceLines = forces.map(f => `  - ${f.name}: ${f.divisions}师, 装备率${Math.round(f.equipment*100)}%, 准备度${Math.round(f.readiness*100)}%`).join('\n');
        const userPrompt = `【${pdata.zh || pdata.label}】\n归属: ${ownerLabel} (${owner})\n防御值: ${defense ?? '未知'}\n驻军:\n${forceLines || '  (无)'}\n${pdata.country ? '历史归属: ' + pdata.country : ''}\n\n请给出研判简报。`;

        briefText = await callLLM(cfg, {
          messages: [
            { role: 'system', content: sys },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.7,
          maxTokens: 500,
          timeoutMs: 60000,
        });
      } catch (e) {
        briefText = `（AI 调用失败: ${e.message}）`;
      }
      json(res, 200, { text: briefText.trim() });
      return;
    }

    // ===== 点地块弹信息 =====
    if (req.method === 'GET' && p === '/api/region') {
      const id = q.get('id') || q.get('region');
      if (!id) { json(res, 400, { error: 'need id or region' }); return; }
      const prov = state.getProv();
      const pdata = prov[id];
      if (!pdata) { json(res, 404, {}); return; }
      const owner = db.getOwner(id);
      const defense = db.getDefense(id);
      const forces = db.listForces().filter(f => f.region_id === id);
      const fb = buildForcesBlock({});
      const battle = fb.battles.find(b => b.region === id);
      json(res, 200, {
        region: id,
        label: pdata.zh || pdata.label,
        country: pdata.country,
        owner,
        defense,
        forces,
        battle,
        supply_distance: computeSupplyDistance(id, owner || 'russia'),
      });
      return;
    }

    // ===== 内阁 GET =====
    if (req.method === 'GET' && p === '/api/cabinet') {
      const cab = db.getKV('cabinet') || {};
      json(res, 200, {
        members: [], stability: 70, efficiency: 50, purges_used: 0,
        ...cab,
      });
      return;
    }

    // ===== 内阁 POST（动员/清洗/任命）=====
    if (req.method === 'POST' && p === '/api/cabinet/act') {
      if (!requireLocalJson(req, res)) return;
      const body = await readBody(req);
      let cab = db.getKV('cabinet') || { members: [], stability: 70, efficiency: 50, purges_used: 0 };
      const action = body.action || body.act;

      // 清洗/任命：德国走政治模块，保持旧端点兼容
      if (action === 'purge' || action === 'appoint') {
        if (!politics.isEnabled()) {
          json(res, 409, { ok: false, error: '清洗/任命当前仅对德国开放' });
          return;
        }
        const r = action === 'purge'
          ? politics.purge(body.name)
          : politics.appoint(body.postKey, body.name);
        if (!r.ok) {
          json(res, r.status || 400, { ok: false, error: r.error, reasons: r.reasons || [] });
          return;
        }
        const fresh = db.getKV('cabinet');
        json(res, 200, {
          ...fresh, cabinet: fresh,
          note: action === 'purge' ? '清洗完成' : '任命完成',
          politics: r.politics,
        });
        return;
      }

      if (action === 'rally') {
        cab.stability = Math.min(100, cab.stability + 5);
        cab.efficiency = Math.min(100, cab.efficiency + 3);
        // 动员讲话同时为德国政治机制补充政治资本
        politics.grantCapital(4);
      } else {
        json(res, 400, { error: '未知操作：支持 rally（动员讲话）；德国另支持 purge / appoint' });
        return;
      }

      db.setKV('cabinet', cab);
      json(res, 200, cab);
      return;
    }

    // ===== 德国政治机制 =====
    if (req.method === 'GET' && p === '/api/politics') {
      json(res, 200, politics.snapshot());
      return;
    }
    if (req.method === 'GET' && p === '/api/politics/factions') {
      const s = politics.snapshot();
      json(res, 200, { enabled: s.enabled, faction: s.faction, factions: s.factions || [], posts: s.posts || [] });
      return;
    }
    if (req.method === 'GET' && p === '/api/politics/decisions') {
      const s = politics.snapshot();
      json(res, 200, {
        enabled: s.enabled, faction: s.faction,
        political_capital: s.political_capital,
        decisions: s.decisions || [],
      });
      return;
    }
    if (req.method === 'POST' && p === '/api/politics/decision') {
      if (!requireLocalJson(req, res)) return;
      const body = await readBody(req);
      const r = politics.applyDecision(body.id || body.decision);
      if (!r.ok) {
        json(res, r.status || 400, { ok: false, error: r.error, reasons: r.reasons || [], politics: r.politics });
        return;
      }
      json(res, 200, r);
      return;
    }
    if (req.method === 'POST' && p === '/api/politics/purge') {
      if (!requireLocalJson(req, res)) return;
      const body = await readBody(req);
      const r = politics.purge(body.name);
      if (!r.ok) {
        json(res, r.status || 400, { ok: false, error: r.error, reasons: r.reasons || [], politics: r.politics });
        return;
      }
      json(res, 200, r);
      return;
    }
    if (req.method === 'POST' && p === '/api/politics/appoint') {
      if (!requireLocalJson(req, res)) return;
      const body = await readBody(req);
      const r = politics.appoint(body.postKey || body.post, body.name);
      if (!r.ok) {
        json(res, r.status || 400, { ok: false, error: r.error, reasons: r.reasons || [], politics: r.politics });
        return;
      }
      json(res, 200, r);
      return;
    }

    // ===== 内阁成员对话 GET =====
    if (req.method === 'GET' && p === '/api/member/history') {
      const name = q.get('name');
      if (!name) { json(res, 400, { error: 'need name' }); return; }
      const dialogDir = path.join(WDIR, 'dialogs');
      const fp = path.join(dialogDir, `member_${name}.json`);
      let hist = [];
      try { if (fs.existsSync(fp)) hist = JSON.parse(fs.readFileSync(fp, 'utf8')); } catch {}
      // 合并被动来信
      const allMsgs = db.getKV('messages') || [];
      const incoming = allMsgs.filter(m => m.from === name).map(m => ({ role: 'incoming', text: m.text, at: m.at || Date.now() }));
      const merged = [...hist, ...incoming].sort((a, b) => (a.at || 0) - (b.at || 0));
      // 查 cabinet 里这个成员对象
      const cab = db.getKV('cabinet') || {};
      const allMembers = [...(cab.members||[]), ...(cab.politburo||[]), ...(cab.snk||[])];
      const member = allMembers.find(m => m.name === name) || null;
      json(res, 200, { history: merged.slice(-40), incomingCount: incoming.length, member, cabinet: cab });
      return;
    }

    // ===== 内阁成员对话 POST =====
    if (req.method === 'POST' && p === '/api/member/send') {
      if (!requireLocalJson(req, res)) return;
      const body = await readBody(req);
      const { name, text } = body;
      if (!name || !text) { json(res, 400, { error: 'need name & text' }); return; }
      const cfg = getCfg();
      if (!cfg.apiKey) { json(res, 400, { error: 'no key' }); return; }

      // 动态 system prompt（根据派系）
      const facNames = {
        russia: '苏联', german_empire: '德国', united_kingdom: '英国', france: '法国',
        italy: '意大利', faction_58: '芬兰', faction_59: '波兰',
      };
      const facRoles = {
        russia: '内阁（政治局/人民委员会）',
        german_empire: '纳粹高层（全国领袖/帝国部长）',
        united_kingdom: '战时内阁',
        france: '第三共和国内阁',
      };
      const fac = db.getKV('player_faction') || 'russia';
      const facZh = facNames[fac] || fac;
      const facRole = facRoles[fac] || '内阁';
      // 时间锚点：与主叙事共用 prompt.timeAnchor，避免两套 CLOCK/TURN
      const lang = db.getKV('lang') === 'en' ? 'en' : 'zh';
      const anchor = timeAnchor(lang);
      const facEn = state.getFac()?.[fac]?.en || fac;
      const facRoleEn = ({
        russia: 'Cabinet (Politburo / Council of People\'s Commissars)',
        german_empire: 'Nazi high command (Reichsleiter / Reich ministers)',
        united_kingdom: 'War Cabinet',
        france: 'Third Republic cabinet',
      })[fac] || 'cabinet';
      const sysPrompt = lang === 'en'
        ? `You are ${name}, a member of ${facEn} ${facRoleEn}. Speak to the player in your own voice and character; a little emotion is fine. You may append PERF_DELTA: N to indicate a performance change (+/-5).

[TIME ANCHOR — HARD RULE] It is now ${anchor.text}.
- You only know events, people, equipment and technology that existed on or before ${anchor.year}. Never foreshadow, quote, invent or assume future technologies, campaigns, equipment models or outcomes.
- Technology/equipment questions: first align with the current year (${anchor.year}), then describe only what is available or mature by then. In 1939 you must NOT mention Tiger, Panther, Me262 or any 1943-era technology.
- If there is no tech-tree data, state that the current year is authoritative and do not invent future models.
- Plans and predictions must be framed as speculation, never as established fact.`
        : `你是${facZh}${facRole}成员 ${name}。用你的身份风格和玩家对话。回复要像真人，可以带点情绪。可以在回复里写上 PERF_DELTA: N 表示绩效变动（+/-5）。

【时间锚点（硬性）】当前是 ${anchor.text}。
- 你只知道 ${anchor.year} 年及之前已经发生的事件、已经存在的人物、装备与技术；不得预知、不得提前引用未来的科技、战役、装备型号或人物结局。
- 涉及科技/装备问题时：先对齐当前年份（${anchor.year}），只描述该年份已服役或已成熟的装备与工业水平；1939 年不得提及 Tiger、Panther、Me262 或 1943 年的科技。
- 没有科技树数据时，明确以当前年份为准，不要编造未来型号。
- 计划、预测只能作为猜测，不得写成既定事实。`;

      let reply = '';
      try {
        reply = await callLLM(cfg, {
          messages: [
            { role: 'system', content: sysPrompt },
            { role: 'user', content: text },
          ],
          temperature: 0.75,
          maxTokens: 400,
          timeoutMs: 60000,
        });
      } catch (e) { json(res, 502, { error: 'LLM fail', detail: e.message }); return; }

      // 解析 PERF_DELTA
      const perfMatch = reply.match(/PERF_DELTA:\s*(-?\d+)/);
      const perfDelta = perfMatch ? parseInt(perfMatch[1]) : 0;
      const cleanReply = reply.replace(/PERF_DELTA:\s*-?\d+/g, '').trim();

      // 保存对话历史
      const dialogDir = path.join(WDIR, 'dialogs');
      fs.mkdirSync(dialogDir, { recursive: true });
      const fp = path.join(dialogDir, `member_${name}.json`);
      let hist = [];
      try { if (fs.existsSync(fp)) hist = JSON.parse(fs.readFileSync(fp, 'utf8')); } catch {}
      hist.push({ role: 'user', text, at: Date.now() });
      hist.push({ role: 'incoming', from: name, text: cleanReply, at: Date.now() });
      fs.writeFileSync(fp, JSON.stringify(hist.slice(-40), null, 2));

      // 清掉被动来信
      const curMsgs = db.getKV('messages') || [];
      db.setKV('messages', curMsgs.filter(m => m.from !== name));

      // 更新内阁成员绩效
      let memberUpdated = null;
      let cabAfter = null;
      if (perfDelta) {
        const cab = db.getKV('cabinet') || { members: [] };
        const member = cab.members.find(m => m.name === name);
        if (member) {
          member.perf = Math.max(0, Math.min(100, (member.perf || 50) + perfDelta));
          db.setKV('cabinet', cab);
          memberUpdated = member;
          cabAfter = cab;
        }
      }

      json(res, 200, {
        reply: cleanReply,
        perfDelta,
        member: memberUpdated,
        cabinet: cabAfter,
        history: hist.slice(-40),
      });
      return;
    }

    // ===== 国力层级（供外交面板展示 / 施压资格判断）=====
    if (req.method === 'GET' && p === '/api/power') {
      const snap = _powerSnapshot();
      const list = Object.values(snap.byId).sort((a, b) => b.score - a.score);
      json(res, 200, {
        player: snap.player,
        tiers: power.TIERS,
        demands: Object.entries(power.DEMANDS).map(([k, v]) => ({ key: k, label: v.zh, labelEn: v.en })),
        factions: list,
      });
      return;
    }

    // ===== 外交对话上下文：双方国力层级 + 语气规则 =====
    if (req.method === 'GET' && p === '/api/diplo/context') {
      const to = q.get('to');
      const playerFac = db.getKV('player_faction') || 'russia';
      if (!to) { json(res, 400, { error: 'need to' }); return; }
      if (!state.getFac()?.[to]) { json(res, 400, { error: '未知派系: ' + to }); return; }
      if (to === playerFac) { json(res, 400, { error: '目标不能是自己' }); return; }
      const lang = db.getKV('lang') === 'en' ? 'en' : 'zh';
      const ctx = power.diploContext(playerFac, to, lang, _powerSnapshot());
      if (!ctx) { json(res, 400, { error: '无法计算国力层级' }); return; }
      json(res, 200, ctx);
      return;
    }

    // ===== 外交施压预览（不写库、不占冷却，便于 UI 评估）=====
    if (req.method === 'GET' && p === '/api/diplo/pressure/preview') {
      const to = q.get('to');
      const demand = q.get('demand') || 'territory';
      const playerFac = db.getKV('player_faction') || 'russia';
      if (!to) { json(res, 400, { error: 'need to' }); return; }
      if (!state.getFac()?.[to]) { json(res, 400, { error: '未知派系: ' + to }); return; }
      if (to === playerFac) { json(res, 400, { error: '目标不能是自己' }); return; }
      if (!power.isDemand(demand)) { json(res, 400, { error: '无效诉求: ' + demand }); return; }
      const inp = _pressureInputs(playerFac, to);
      if (!inp.attacker || inp.attacker.rank < 3) {
        json(res, 403, { error: '只有大国或超级大国可以施压', tier: inp.attacker?.tier || 'minor' });
        return;
      }
      const seedRaw = q.get('seed');
      const seed = seedRaw !== null && seedRaw !== '' && Number.isFinite(Number(seedRaw)) ? Number(seedRaw) : null;
      const verdict = power.evaluatePressure({
        attacker: inp.attacker, target: inp.target, demand,
        relationStatus: inp.relations[to]?.status || '',
        hasPatron: !!inp.patron, distancePx: inp.distancePx, atWar: inp.atWar, seed,
      });
      json(res, 200, {
        outcome: verdict.outcome, willingness: verdict.willingness,
        demand, demandLabel: power.demandLabel(demand, 'zh'),
        factors: verdict.factors,
        from: _pubPower(inp.attacker), to: _pubPower(inp.target),
        patron: inp.patron, distancePx: inp.distancePx, atWar: inp.atWar,
      });
      return;
    }

    // ===== 外交施压（大国对弱国，后端裁定 accept/counter/refuse）=====
    if (req.method === 'POST' && p === '/api/diplo/pressure') {
      if (!requireLocalJson(req, res)) return;
      const body = await readBody(req);
      const toId = String(body.to || '');
      const demand = String(body.demand || '');
      const playerFac = db.getKV('player_faction') || 'russia';
      if (!toId) { json(res, 400, { error: 'need to' }); return; }
      if (!state.getFac()?.[toId]) { json(res, 400, { error: '未知派系: ' + toId }); return; }
      if (toId === playerFac) { json(res, 400, { error: '目标不能是自己' }); return; }
      if (!power.isDemand(demand)) { json(res, 400, { error: '无效诉求: ' + demand }); return; }

      const inp = _pressureInputs(playerFac, toId);
      if (!inp.attacker || inp.attacker.rank < 3) {
        json(res, 403, { error: '只有大国或超级大国可以施压', tier: inp.attacker?.tier || 'minor' });
        return;
      }

      const cdKey = playerFac + '->' + toId;
      const cds = db.getKV('pressure_cd') || {};
      const now = Date.now();
      const last = Number(cds[cdKey]) || 0;
      if (last && now - last < PRESSURE_CD_MS) {
        json(res, 429, { error: '施压冷却中，请稍后再试', retryAfterMs: PRESSURE_CD_MS - (now - last) });
        return;
      }

      const seedRaw = body.seed;
      const seed = seedRaw !== undefined && seedRaw !== null && seedRaw !== '' && Number.isFinite(Number(seedRaw))
        ? Number(seedRaw) : null;
      const verdict = power.evaluatePressure({
        attacker: inp.attacker, target: inp.target, demand,
        relationStatus: inp.relations[toId]?.status || '',
        hasPatron: !!inp.patron, distancePx: inp.distancePx, atWar: inp.atWar, seed,
      });

      const labelFrom = inp.attacker.label;
      const labelTo = inp.target.label;
      const demandZh = power.demandLabel(demand, 'zh');
      const outcomeZh = { accept: '接受', counter: '讨价还价', refuse: '拒绝' }[verdict.outcome];

      // 回复：有 key 时让 LLM 措辞，但必须服从后端裁定；无 key/失败则用确定性文案
      let reply = verdict.outcome === 'accept'
        ? `${labelTo}接受了${labelFrom}的要求（${demandZh}），表示愿在压力下作出让步。`
        : verdict.outcome === 'counter'
          ? `${labelTo}不敢正面拒绝，就${demandZh}提出讨价还价，试图拖延并换取补偿。`
          : `${labelTo}拒绝了${labelFrom}的${demandZh}要求，措辞克制但立场坚定，两国关系骤然紧张。`;
      const cfg = getCfg();
      if (cfg.apiKey) {
        try {
          const raw = await callLLM(cfg, {
            messages: [
              { role: 'system', content: `你是 ${labelTo} 的外交代表。${labelFrom} 是${power.tierLabel(inp.attacker.tier, 'zh')}（国力 ${inp.attacker.score}），${labelTo} 是${power.tierLabel(inp.target.tier, 'zh')}（国力 ${inp.target.score}）。对方提出「${demandZh}」要求，服务器已裁定你的回应为【${outcomeZh}】。你必须严格遵守该裁定，不得改写成相反态度。${verdict.outcome === 'refuse' ? '可以表达不满与拒绝，但若对方国力明显更强，不得辱骂、羞辱或威胁对方。' : '保持与裁定一致的语气。'}只输出 2-3 句外交辞令正文。` },
              { role: 'user', content: String(body.text || `${labelFrom}要求${labelTo}${demandZh}。`).slice(0, 500) },
            ],
            temperature: 0.7, maxTokens: 240, timeoutMs: 60000,
          });
          if (raw && raw.trim()) reply = raw.trim().slice(0, 800);
        } catch {}
      }

      // 关系与紧张度代价（不自动开战）
      const fullRel = { ...(db.getKV('relations') || {}) };
      const prev = fullRel[toId] || {};
      const noteByOutcome = {
        accept: `面对${labelFrom}的施压，选择顺从：${demandZh}`,
        counter: `对${labelFrom}的施压讨价还价：${demandZh}`,
        refuse: `拒绝了${labelFrom}的${demandZh}要求，关系急剧恶化`,
      };
      fullRel[toId] = {
        ...prev,
        note: noteByOutcome[verdict.outcome],
        lastPressure: { from: playerFac, demand, outcome: verdict.outcome, at: now },
      };
      if (verdict.outcome === 'accept' && /敌对|交战/.test(String(prev.status || ''))) fullRel[toId].status = '中立';
      db.setKV('relations', fullRel);

      const stats = db.getKV('stats') || {};
      const tension = verdict.outcome === 'refuse' ? 3 : verdict.outcome === 'counter' ? 1 : 0;
      if (tension) {
        stats['世界紧张'] = Math.min(100, (Number(stats['世界紧张']) || 0) + tension);
        db.setKV('stats', stats);
      }

      // 冷却 + 施压日志
      cds[cdKey] = now;
      db.setKV('pressure_cd', cds);
      const plog = db.getKV('pressure_log') || [];
      plog.push({ from: playerFac, to: toId, demand, outcome: verdict.outcome, at: now, turn: Number(db.getKV('turn')) || 0 });
      db.setKV('pressure_log', plog.slice(-200));

      // 写入故事流（文本含“外交施压”，前端分类为外交）
      try {
        const curTurn = Number(db.getKV('turn')) || 0;
        const curClock = db.getKV('clock') || '';
        db.insertEvent(curTurn, curClock, '🟥 外交施压：' + labelFrom + ' 要求 ' + labelTo + ' ' + demandZh);
        db.insertEvent(curTurn, curClock, '🟨 外交回应：' + labelTo + outcomeZh + '：' + reply);
      } catch {}

      json(res, 200, {
        ok: true, outcome: verdict.outcome, outcomeLabel: outcomeZh,
        willingness: verdict.willingness, demand, demandLabel: demandZh,
        reply, relation: fullRel[toId],
        from: _pubPower(inp.attacker), to: _pubPower(inp.target),
        patron: inp.patron, distancePx: inp.distancePx, atWar: inp.atWar,
        tension, cooldownMs: PRESSURE_CD_MS,
      });
      return;
    }

    // ===== 派系外交对话 GET =====
    if (req.method === 'GET' && p === '/api/diplo/history') {
      const to = q.get('to');
      if (!to) { json(res, 400, { error: 'need to' }); return; }
      const dialogDir = path.join(WDIR, 'dialogs');
      const fp = path.join(dialogDir, `faction_${to}.json`);
      let hist = [];
      try { if (fs.existsSync(fp)) hist = JSON.parse(fs.readFileSync(fp, 'utf8')); } catch {}
      const allMsgs = db.getKV('messages') || [];
      const incoming = allMsgs.filter(m => m.from === to).map(m => ({ role: 'incoming', text: m.text, at: m.at || Date.now() }));
      const merged = [...hist, ...incoming].sort((a, b) => (a.at || 0) - (b.at || 0));
      json(res, 200, { history: merged.slice(-40), incomingCount: incoming.length });
      return;
    }

    // ===== 派系外交对话 POST =====
    if (req.method === 'POST' && p === '/api/diplo/send') {
      if (!requireLocalJson(req, res)) return;
      const body = await readBody(req);
      const { to, text } = body;
      if (!to || !text) { json(res, 400, { error: 'need to & text' }); return; }
      const cfg = getCfg();
      if (!cfg.apiKey) { json(res, 400, { error: 'no key' }); return; }

      // 玩家派系 + 双方国力层级（回复语气必须受层级约束）
      const playerFac = db.getKV('player_faction') || 'russia';
      const facList = state.getFac() || {};
      if (!facList[to]) { json(res, 400, { error: '未知派系: ' + to }); return; }
      if (to === playerFac) { json(res, 400, { error: '目标不能是自己' }); return; }
      const toLabel = facList[to]?.label || to;
      const playerLabel = facList[playerFac]?.label || playerFac;
      const dctx = power.diploContext(playerFac, to, 'zh', _powerSnapshot());
      const tierLine = dctx
        ? `对方【${playerLabel}】是${dctx.from.tierLabel}（国力 ${dctx.from.score}），你方【${toLabel}】是${dctx.to.tierLabel}（国力 ${dctx.to.score}）。`
        : '';
      const toneRule = dctx?.guidance || '按双方国力与关系决定语气。';

      let reply = '';
      try {
        reply = await callLLM(cfg, {
          messages: [
            { role: 'system', content: `你是 ${toLabel} 派系的外交发言人。${tierLine}${toneRule} 若后端已给出明确裁定（接受/讨价还价/拒绝），必须服从，不得改写成相反态度。可以在回复末尾写 REL_JSON:{"status":"中立","note":"..."} 来更新关系。` },
            { role: 'user', content: text },
          ],
          temperature: 0.85,
          maxTokens: 400,
          timeoutMs: 60000,
        });
      } catch (e) { json(res, 502, { error: 'LLM fail', detail: e.message }); return; }

      // 解析 REL_JSON
      const relMatch = reply.match(/REL_JSON:\s*(\{[\s\S]*?\})/);
      let relUpdate = null;
      if (relMatch) {
        try { relUpdate = JSON.parse(relMatch[1]); } catch {}
      }
      const cleanReply = reply.replace(/REL_JSON:\s*\{[\s\S]*?\}/g, '').trim();

      // 保存对话（再读一次确保完整）
      const dialogDir = path.join(WDIR, 'dialogs');
      fs.mkdirSync(dialogDir, { recursive: true });
      const fp = path.join(dialogDir, `faction_${to}.json`);
      let hist = [];
      try { if (fs.existsSync(fp)) hist = JSON.parse(fs.readFileSync(fp, 'utf8')); } catch {}
      hist.push({ role: 'user', text, at: Date.now() });
      hist.push({ role: 'incoming', from: to, text: cleanReply, at: Date.now() });
      fs.writeFileSync(fp, JSON.stringify(hist.slice(-40), null, 2));

      // 清被动来信
      const curMsgs = db.getKV('messages') || [];
      db.setKV('messages', curMsgs.filter(m => m.from !== to));

      // 更新关系
      let fullRel = db.getKV('relations') || {};
      if (relUpdate) {
        fullRel[to] = { ...(fullRel[to] || {}), ...relUpdate };
        db.setKV('relations', fullRel);
      }

      // 写进故事流 —— 让外交对话在故事 tab 可见
      try {
        const curTurn = parseInt(db.getKV('turn') || '0', 10);
        const curClock = state.getFullState().clock || '';
        const facLabel = state.getFac()[to]?.label || to;
        db.insertEvent(curTurn, curClock, '🟥 ' + playerLabel + '致 ' + facLabel + '：' + text);
        if (cleanReply) db.insertEvent(curTurn, curClock, '🟨 ' + facLabel + ' 回复：' + cleanReply);
      } catch {}

      json(res, 200, {
        reply: cleanReply,
        relations: relUpdate,
        relation: fullRel[to] || null,
        history: hist.slice(-40),
        incomingCount: 0,
      });
      return;
    }

    // ===== 投降处置 / 确定性领土划归（幂等）=====
    if (req.method === 'GET' && p === '/api/capitulation') {
      const owners = capitulation.snapshotOwners();
      json(res, 200, {
        candidates: capitulation.candidates(owners, state.getFac(), db.getKV('player_faction') || 'russia'),
        surrendered: capitulation.surrenderState(),
      });
      return;
    }
    if (req.method === 'POST' && p === '/api/capitulate') {
      if (!requireLocalJson(req, res)) return;
      const body = await readBody(req);
      const faction = (body.faction || '').toString();
      const mode = body.mode === 'negotiate' ? 'negotiate' : 'partition';
      const playerFaction = db.getKV('player_faction') || 'russia';
      if (!state.getFac()?.[faction]) { json(res, 400, { error: '未知派系: ' + faction }); return; }
      if (faction === playerFaction) { json(res, 400, { error: '不能处置玩家自己的派系' }); return; }
      const owners = capitulation.snapshotOwners();
      const remaining = Object.values(owners).filter(f => f === faction).length;
      const done = capitulation.surrenderState()[faction];
      // 幂等：已处置且已无领土，直接返回既有结果
      if (done && !remaining) {
        json(res, 200, {
          ok: true, already: true, faction,
          label: done.label, mode: done.mode, moves: done.moves || [],
          candidates: capitulation.candidates(owners, state.getFac(), playerFaction),
        });
        return;
      }
      if (!remaining) { json(res, 400, { error: '该国已无领土' }); return; }
      const ret = capitulation.surrender(faction, {
        mode, by: 'player',
        turn: Number(db.getKV('turn')) || 0,
        clock: db.getKV('clock') || '',
      }, { owners, fac: state.getFac(), playerFaction });
      if (ret.error) { json(res, 400, ret); return; }
      json(res, 200, {
        ok: true, ...ret,
        candidates: capitulation.candidates(capitulation.snapshotOwners(), state.getFac(), playerFaction),
      });
      return;
    }

    // ===== 观战模式（AI 自动对局：快照隔离） =====
    if (req.method === 'GET' && p === '/api/spectate/mode') {
      const meta = state.spectateMeta();
      json(res, 200, meta ? { ...meta, active: true } : { active: false });
      return;
    }
    if (req.method === 'POST' && p === '/api/spectate/start') {
      if (!requireLocalJson(req, res)) return;
      const cfg = getCfg();
      if (!cfg.apiKey) { json(res, 400, { error: 'API key 未配置，无法启动 AI 观战' }); return; }
      if (ACT_IN_FLIGHT) { json(res, 409, { error: '回合结算进行中，请稍候' }); return; }
      const existing = state.spectateMeta();
      if (existing) { json(res, 409, { error: '观战对局已在进行', mode: existing }); return; }
      const body = await readBody(req);
      const faction = body.faction || db.getKV('player_faction') || 'russia';
      if (!state.getFac()?.[faction]) { json(res, 400, { error: '未知派系: ' + faction }); return; }
      const meta = state.beginSpectate(faction, '1939年9月1日');
      try { db.setKV('spectate_log', []); } catch {}
      json(res, 200, { ok: true, mode: meta });
      return;
    }
    if (req.method === 'POST' && p === '/api/spectate/mode') {
      if (!requireLocalJson(req, res)) return;
      const body = await readBody(req);
      const patch = {};
      if (body.running !== undefined) patch.running = !!body.running;
      if (body.speed !== undefined) patch.speed = Math.max(1, Math.min(3, Number(body.speed) || 2));
      const meta = state.updateSpectateMeta(patch);
      if (!meta) { json(res, 409, { error: '当前不在观战模式' }); return; }
      json(res, 200, { ok: true, mode: meta });
      return;
    }
    if (req.method === 'POST' && p === '/api/spectate/stop') {
      if (!requireLocalJson(req, res)) return;
      if (ACT_IN_FLIGHT) { json(res, 409, { error: '回合结算进行中，请稍候' }); return; }
      if (!state.spectateMeta()) { json(res, 409, { error: '当前不在观战模式' }); return; }
      state.restoreSpectate();
      json(res, 200, { ok: true, restored: true });
      return;
    }
    // AI 替玩家派系下一条命令（观战 tick 用，独立于回合结算）
    if (req.method === 'POST' && p === '/api/spectate/plan') {
      if (!requireLocalJson(req, res)) return;
      const cfg = getCfg();
      if (!cfg.apiKey) { json(res, 400, { error: 'API key 未配置' }); return; }
      const s = state.getFullState();
      const st = s.stats || {};
      const ask = `你是《战参 · War Room 1939》中「${s.faction}」的最高统帅。
当前 ${s.clock}（第 ${s.turn} 回合）。国家稳定 ${st['国家稳定']}，战争支持 ${st['战争支持']}，世界紧张 ${st['世界紧张']}。
请结合当前局势，用一句中文（不超过 40 字）下达本回合的军事/外交命令。只输出命令本身，不要解释。`;
      try {
        const text = await callLLM(cfg, {
          messages: [{ role: 'user', content: ask }],
          temperature: 0.9, maxTokens: 120, timeoutMs: 60000,
        });
        const order = String(text).trim().replace(/^[“"'「]+|[”"'」]+$/g, '').split('\n')[0].slice(0, 80);
        json(res, 200, { ok: true, order });
      } catch (e) {
        json(res, 502, { error: 'AI 下令失败', detail: e.message });
      }
      return;
    }

    // ===== 观战面板：Trae 写日志 / 前端读日志 =====
    if (p === '/api/spectate') {
      if (req.method === 'POST') {
        if (!requireLocalJson(req, res)) return;
        const body = await readBody(req);
        let log = _readArrayKV('spectate_log');
        const item = {
          at: Date.now(),
          turn: body.turn || null,
          clock: body.clock || null,
          thought: body.thought || '',
          action: body.action || '',
          result: body.result || '',
          event: body.event || '',
          ai_options: body.ai_options || null,
        };
        log.push(item);
        if (log.length > 200) log = log.slice(-200);
        db.setKV('spectate_log', log);
        json(res, 200, { ok: true, count: log.length, latest: item });
        return;
      }
      if (req.method === 'GET') {
        if (q.get('clear') && !requireLocalJson(req, res)) return;
        let log = _readArrayKV('spectate_log');
        if (q.get('clear')) { db.setKV('spectate_log', []); log = []; }
        json(res, 200, { log });
        return;
      }
    }

    // ===== 404 =====
    json(res, 404, { error: 'not found', path: p });
  }

  return async function handler(req, res) {
    try {
      await dispatch(req, res);
    } catch (e) {
      console.error('[HTTP] 未捕获异常:', e);
      if (!res.headersSent) {
        json(res, 500, { error: '内部错误', detail: e.message });
      } else {
        try { res.end(); } catch {}
      }
    }
  };
}

// 给静态文件用（serveStatic 需要 req 引用）
// 直接在 handler 内联处理
