// worldos/state.mjs — state 读写 + 从 state.json 迁移到 SQLite
import * as db from './db.mjs';
import { INITIAL_FORCES } from './initial-forces.mjs';
import { computeSupplyDistance } from './forces.mjs';
import * as capitulation from './capitulation.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const DEFAULT_CLOCK = '1939年9月1日';
const DEFAULT_FACTION = 'russia';

let WORLD_DIR = null;
let PROV = null;
let FAC = null;
let FIX1939 = null;

export function getWorldDir() { return WORLD_DIR; }
export function getProv() { return PROV; }
export function getFac() { return FAC; }

// ========== 初始化：加载剧本 + 准备 SQLite ==========
export function initState(worldDir) {
  WORLD_DIR = worldDir;
  PROV = JSON.parse(fs.readFileSync(path.join(worldDir, 'provinces.json'), 'utf8'));
  FAC = JSON.parse(fs.readFileSync(path.join(worldDir, 'factions.json'), 'utf8'));

  const fixPath = path.join(worldDir, 'fix1939.json');
  FIX1939 = fs.existsSync(fixPath) ? JSON.parse(fs.readFileSync(fixPath, 'utf8')) : null;

  const dbPath = path.join(worldDir, 'state.db');
  db.init(dbPath);

  // 上次观战未正常退出（崩溃/直接关页面）→ 先用快照恢复玩家存档
  recoverSpectateIfNeeded();

  // 迁移：如果 state.json 存在但 SQLite 空 → 迁移
  migrateFromJson();

  // 自举：全新环境（空库）自动按 state.seed.json 播种，避免首屏空世界
  seedIfEmpty();

  // 版本号（用于未来 schema 升级）
  const ver = db.getKV('schema_version');
  if (!ver) db.setKV('schema_version', 1);
}

export function shutdown() { db.close(); }

// ========== 观战快照（AI 自动对局隔离） ==========
// 观战会把当前 state.db 整库快照到 state.db.bak，然后以同一派系重开一局给 AI 玩；
// 退出时丢弃 AI 档、还原快照。服务重启时若发现未结束的观战，会自动恢复。
const SPECTATE_BACKUP = 'state.db.bak';
const SPECTATE_MARKER = 'state.json.bak-spectate.json';

function spectatePaths() {
  return {
    dbFile: path.join(WORLD_DIR, 'state.db'),
    backup: path.join(WORLD_DIR, SPECTATE_BACKUP),
    marker: path.join(WORLD_DIR, SPECTATE_MARKER),
  };
}

export function spectateMeta() {
  const { marker } = spectatePaths();
  try {
    if (fs.existsSync(marker)) return JSON.parse(fs.readFileSync(marker, 'utf8'));
  } catch {}
  return null;
}

function writeSpectateMeta(meta) {
  const { marker } = spectatePaths();
  if (meta) fs.writeFileSync(marker, JSON.stringify(meta, null, 2));
  else { try { fs.unlinkSync(marker); } catch {} }
}

function checkpoint() {
  try { db.rawExec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch {}
}

// 启动观战：快照玩家存档 → 标记 → 以同一派系重开 AI 新档
export function beginSpectate(faction, clock = DEFAULT_CLOCK) {
  const { dbFile, backup } = spectatePaths();
  if (spectateMeta()) restoreSpectate(); // 异常残留先恢复
  checkpoint();
  fs.copyFileSync(dbFile, backup);
  const meta = { active: true, faction, clock, startedAt: Date.now(), speed: 2, running: true, turn: 0 };
  // 先写标记：这样 freshStart 会跳过清理玩家 dialogs
  writeSpectateMeta(meta);
  freshStart(clock, faction);
  return meta;
}

export function updateSpectateMeta(patch = {}) {
  const meta = spectateMeta();
  if (!meta) return null;
  for (const [k, v] of Object.entries(patch)) if (v !== undefined) meta[k] = v;
  writeSpectateMeta(meta);
  return meta;
}

// 结束观战：丢弃 AI 档 → 还原玩家快照 → 重开数据库连接
export function restoreSpectate() {
  const { dbFile, backup } = spectatePaths();
  const meta = spectateMeta();
  if (!meta) return null;
  checkpoint();
  db.close();
  try {
    if (fs.existsSync(backup)) fs.copyFileSync(backup, dbFile);
  } finally {
    for (const suf of ['-wal', '-shm']) { try { fs.unlinkSync(dbFile + suf); } catch {} }
    try { fs.unlinkSync(backup); } catch {}
    writeSpectateMeta(null);
    db.init(dbFile);
  }
  seedIfEmpty();
  return meta;
}

function recoverSpectateIfNeeded() {
  if (!spectateMeta()) return;
  console.log('⚠️ 检测到未结束的观战对局，正在恢复玩家存档…');
  try {
    restoreSpectate();
    console.log('✅ 玩家存档已恢复（观战快照）');
  } catch (e) {
    console.error('❌ 观战快照恢复失败:', e.message);
  }
}

// ========== 自举播种 ==========
function loadSeed() {
  const seedPath = path.join(WORLD_DIR, 'state.seed.json');
  if (!fs.existsSync(seedPath)) return null;
  try {
    const s = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
    return s && typeof s === 'object' ? s : null;
  } catch (e) {
    console.warn('⚠️ state.seed.json 解析失败，改用默认开局:', e.message);
    return null;
  }
}

function isEmptyWorld() {
  const row = db.raw('SELECT COUNT(*) AS c FROM owners')[0];
  return (!row || row.c === 0) && db.getKV('turn') === null;
}

function seedIfEmpty() {
  if (!isEmptyWorld()) return;

  const seed = loadSeed() || {};
  const clock = typeof seed.clock === 'string' && seed.clock.trim() ? seed.clock.trim() : DEFAULT_CLOCK;
  const faction = FAC?.[seed.faction] ? seed.faction : DEFAULT_FACTION;

  freshStart(clock, faction, seed.defense && typeof seed.defense === 'object' ? seed.defense : null);

  // seed 里显式给出的覆盖值（空对象/空数组视为“用默认”）
  db.transaction(() => {
    if (seed.stats && typeof seed.stats === 'object' && Object.keys(seed.stats).length) {
      db.setKV('stats', { '世界紧张': 75, '国家稳定': 70, '战争支持': 40, ...seed.stats });
    }
    if (seed.summary) db.setKV('summary', seed.summary);
    if (seed.relations && typeof seed.relations === 'object') db.setKV('relations', seed.relations);
    for (const [rid, fac] of Object.entries(seed.owners || {})) {
      if (PROV?.[rid] && FAC?.[fac]) db.setOwner(rid, fac);
    }
    for (const [rid, val] of Object.entries(seed.defense || {})) {
      if (PROV?.[rid] && typeof val === 'number') db.setDefense(rid, val);
    }
  });

  console.log(`✅ 空世界自举完成：${clock} · ${faction}（来源 state.seed.json）`);
}

// ========== 迁移：state.json → SQLite ==========
function migrateFromJson() {
  const statePath = path.join(WORLD_DIR, 'state.json');
  const migratedFlag = db.getKV('migrated_from_json');
  if (!fs.existsSync(statePath) || migratedFlag) return;

  const s = JSON.parse(fs.readFileSync(statePath, 'utf8'));

  db.transaction(() => {
    // 迁移 owners
    for (const [rid, fac] of Object.entries(s.owners || {})) {
      db.setOwner(rid, fac, Date.now());
    }

    // 迁移 defense
    for (const [rid, val] of Object.entries(s.defense || {})) {
      db.setDefense(rid, val);
    }

    // 迁移 events
    let turn = 0;
    for (const e of s.events || []) {
      const text = typeof e === 'string' ? e : e.text || '';
      const evTurn = typeof e === 'object' && e.turn ? e.turn : turn;
      const clock = typeof e === 'object' && e.date ? e.date : (typeof e === 'object' && e.clock ? e.clock : s.clock);
      db.insertEvent(evTurn, clock, text, Date.now());
    }

    // 其他大对象存 KV
    if (s.relations) db.setKV('relations', s.relations);
    if (s.stats) db.setKV('stats', s.stats);
    if (s.cabinet) db.setKV('cabinet', s.cabinet);
    if (s.messages) db.setKV('messages', s.messages);
    if (s.markers) db.setKV('markers', s.markers);
    if (s.strokes) db.setKV('strokes', s.strokes);
    if (s.summary) db.setKV('summary', s.summary);
    if (s.lastOptions) db.setKV('lastOptions', s.lastOptions);
    if (s.orders) db.setKV('orders', s.orders);
    if (s.faction) db.setKV('player_faction', s.faction);
    if (s.clock) db.setKV('clock', s.clock);
    if (typeof s.turn === 'number') db.setKV('turn', s.turn);

    db.setKV('migrated_from_json', true);
    db.setKV('migrated_from_json_ts', Date.now());
  });

  // 备份老 state.json，保留以防万一
  const bak = statePath + '.bak';
  if (!fs.existsSync(bak)) fs.copyFileSync(statePath, bak);

  console.log('✅ state.json → SQLite 迁移完成');
}

// ========== 完整 state 快照（前端/API 返回用）==========
// SQLite 拆表了，但前端需要一个完整 JSON 对象
export function getFullState() {
  // 从 KV 读大对象
  const relations = db.getKV('relations') || {};
  const stats = db.getKV('stats') || { '世界紧张': 50, '国家稳定': 70, '战争支持': 30 };
  const cabinet = db.getKV('cabinet') || null;
  const messages = db.getKV('messages') || [];
  const markers = db.getKV('markers') || [];
  const strokes = db.getKV('strokes') || [];
  const summary = db.getKV('summary') || '';
  const lastOptions = db.getKV('lastOptions') || [];
  const orders = db.getKV('orders') || [];
  const faction = db.getKV('player_faction') || 'russia';
  const clock = db.getKV('clock') || '1939年9月1日';
  const turn = db.getKV('turn') || 0;

  // 从表读 owners / defense
  const owners = {};
  db.raw('SELECT region_id, faction FROM owners').forEach(r => { owners[r.region_id] = r.faction; });
  const defense = {};
  db.raw('SELECT region_id, value FROM defense').forEach(r => { defense[r.region_id] = r.value; });

  // 部队（SQLite forces 表）
  const forces = db.listForces();

  // 最近事件
  const events = db.recentEvents(100).map(r => r.text);

  return {
    clock, faction, stats, turn, events, messages, orders, lastOptions,
    owners, defense, relations, markers, strokes, summary, cabinet, forces,
  };
}

// ========== 保存（回合结束后调用）==========
// 只写数据库，供 /api/act 与解析结果放在同一个事务里
export function applyTurnToDb(turnResult) {
  const { clock, turn, owners, defenseDelta, newEvents, relationsDelta } = turnResult;
  const surrendered = [];

  db.transaction(() => {
    // 更新 owners
    for (const [rid, fac] of Object.entries(owners || {})) {
      db.setOwner(rid, fac);
    }
    // 更新 defense
    for (const [rid, val] of Object.entries(defenseDelta || {})) {
      db.setDefense(rid, val);
    }
    // 插入事件（newEvents 现在是 [{date, text}] 对象数组）
    for (const ev of newEvents || []) {
      const evClock = ev?.date || clock;
      const evText = ev?.text || String(ev);
      db.insertEvent(turn, evClock, evText, Date.now());
    }
    // 更新 relations（merge 到 KV）
    if (relationsDelta) {
      const cur = db.getKV('relations') || {};
      for (const [fid, rel] of Object.entries(relationsDelta)) {
        const curR = cur[fid] || {};
        cur[fid] = { ...curR, ...rel };
      }
      db.setKV('relations', cur);
    }
    // 更新 turn / clock
    db.setKV('turn', turn);
    db.setKV('clock', clock);
    // 更新 stats（merge）
    if (turnResult.statsDelta) {
      const cur = db.getKV('stats') || {};
      for (const [k, v] of Object.entries(turnResult.statsDelta)) cur[k] = v;
      db.setKV('stats', cur);
    }
    if (turnResult.messagesDelta) {
      const cur = db.getKV('messages') || [];
      cur.push(...turnResult.messagesDelta);
      db.setKV('messages', cur.slice(-50));
    }
    if (turnResult.summary) db.setKV('summary', turnResult.summary);
    if (turnResult.options) db.setKV('lastOptions', turnResult.options);

    // 投降处置：先处理 AI 明确宣告的，再自动判定首都失守 / 领土过少的国家
    try {
      const playerFaction = db.getKV('player_faction') || DEFAULT_FACTION;
      for (const fid of turnResult.surrenders || []) {
        if (fid === playerFaction) continue;
        const r = capitulation.surrender(fid, { mode: 'partition', by: 'ai', turn, clock },
          { owners: capitulation.snapshotOwners(), fac: FAC, playerFaction });
        if (r && !r.error) surrendered.push(r);
      }
      const auto = capitulation.autoSurrender({
        owners: capitulation.snapshotOwners(),
        fac: FAC, playerFaction, turn, clock,
      });
      for (const r of auto) if (!surrendered.some(x => x.faction === r.faction)) surrendered.push(r);
    } catch (e) {
      console.warn('⚠️ 投降处置失败:', e.message);
    }
  });
  return { surrenders: surrendered };
}

// 事务提交后再落一份完整 JSON 存档（文件 + saves 表）
export function archiveSnapshot(turn, clock) {
  // 观战对局不写玩家存档目录，避免 AI 档混进玩家 saves
  if (spectateMeta()) return { saveTag: null };
  const s = getFullState();
  const savesDir = path.join(WORLD_DIR, 'saves');
  fs.mkdirSync(savesDir, { recursive: true });
  const tag = Date.now().toString(36);
  fs.writeFileSync(path.join(savesDir, `s-${tag}.json`), JSON.stringify(s));
  db.insertSave(turn, clock, JSON.stringify(s), Date.now());
  return { saveTag: tag };
}

export function saveAfterTurn(turnResult) {
  applyTurnToDb(turnResult);
  return archiveSnapshot(turnResult.turn, turnResult.clock);
}

// ========== 待到达的调动（eta_turns > 1 时不瞬移）==========
export function listPendingMoves() {
  const list = db.getKV('pending_moves');
  return Array.isArray(list) ? list : [];
}

export function queueMove(move) {
  const list = listPendingMoves().filter(m => m.forceId !== move.forceId);
  list.push(move);
  db.setKV('pending_moves', list);
}

// 回合推进后结算到期调动，返回本回合实际到达的集群
export function processPendingMoves(turn) {
  const list = listPendingMoves();
  const due = list.filter(m => m.dueTurn <= turn);
  if (!due.length) return [];
  const applied = [];

  db.transaction(() => {
    for (const m of due) {
      const f = db.listForces(null, true).find(x => x.id === m.forceId && !x.destroyed);
      if (!f || f.region_id !== m.fromRegion) continue;
      db.moveForce(m.forceId, m.toRegion);
      db.updateForce(m.forceId, { supply_distance: computeSupplyDistance(m.toRegion, f.faction) });
      if (db.getOwner(m.toRegion) === f.faction) {
        const curDef = db.getDefense(m.toRegion);
        db.setDefense(m.toRegion, Math.min(100, curDef + Math.round(f.divisions * 4)));
      }
      applied.push({ forceId: m.forceId, name: f.name, toRegion: m.toRegion, etaTurns: m.etaTurns });
    }
    db.setKV('pending_moves', list.filter(m => m.dueTurn > turn));
  });

  return applied;
}

// ========== 开局初始化（开新档）==========
export function freshStart(clock, playerFaction, initialDefense = null) {
  // 先清 dialogs 文件夹（观战模式下不清，避免污染玩家对话存档）
  if (!spectateMeta()) {
    try {
      const dialogDir = path.join(WORLD_DIR, 'dialogs');
      if (fs.existsSync(dialogDir)) {
        const files = fs.readdirSync(dialogDir);
        for (const f of files) if (f.endsWith('.json')) fs.unlinkSync(path.join(dialogDir, f));
      }
    } catch {}
  }

  db.transaction(() => {
    db.rawExec('DELETE FROM forces');
    db.rawExec('DELETE FROM owners');
    db.rawExec('DELETE FROM defense');
    db.rawExec('DELETE FROM events');
    db.rawExec('DELETE FROM saves');
    // 清 KV 里的游戏状态（保留系统字段）
    db.rawExec("DELETE FROM kv WHERE k NOT IN ('db_version','migrated_from_json','migrated_from_json_ts','api_cfg')");

    // 初始 owners（fix1939 覆盖）
    const baseCounts = {};
    for (const [rid, pv] of Object.entries(PROV)) {
      let owner = pv.owner;
      if (FIX1939 && FIX1939[rid]) owner = FIX1939[rid];
      db.setOwner(rid, owner, Date.now());
      baseCounts[owner] = (baseCounts[owner] || 0) + 1;
    }
    // 投降判定基线：开局各省份数
    db.setKV('owner_baseline', baseCounts);

    // 初始 forces（1939.9.1）
    const now = Date.now();
    for (const f of INITIAL_FORCES) {
      db.upsertForce({ ...f, supply_distance: 0, destroyed: 0, created_at: now });
    }

    // 初始 defense
    const seedDefense = initialDefense && Object.keys(initialDefense).length ? initialDefense : generateDefaultDefense();
    for (const [rid, val] of Object.entries(seedDefense)) {
      db.setDefense(rid, val);
    }

    // 初始 KV
    db.setKV('player_faction', playerFaction);
    db.setKV('clock', clock);
    db.setKV('turn', 0);
    db.setKV('stats', { '世界紧张': 75, '国家稳定': 70, '战争支持': 40 });
    db.setKV('relations', {});
    db.setKV('events', []);
    db.setKV('messages', []);
    db.setKV('orders', []);
    db.setKV('summary', '二战爆发前夜，1939年9月1日。德军集结完毕，苏联严阵以待。');
    db.setKV('markers', []);
    db.setKV('strokes', []);
    db.setKV('lastOptions', []);
    db.setKV('pending_moves', []);

    // 初始内阁（苏联用完整双层名单，德/英/法用精简版）
    const CAB = {
      faction: playerFaction,
      members: [],         // 扁平数组，含 tier: 'politburo'|'snk'
      politburo: [],       // 政治局（最高决策层）
      snk: [],             // 人民委员会（执行层）
      stability: 50, efficiency: 50,
      purges_used: 0,
    };
    if (playerFaction === 'russia') {
      // ========== 苏联 1939 完整内阁（按用户提供的新名单） ==========
      const POLITBURO = [
        { name:'斯大林',   name_en:'Stalin',   role:'联共(布)中央第一书记', role_en:'General Secretary of the CPSU', perf:95, lean:'铁腕', tier:'politburo',
          buff:'总战略仲裁人。肃反红线收紧，军工总规划拍板，外交双线(集体安全+对德后手)并行决策。', buff_en:'Supreme strategist. Controls purges, military-industrial planning, dual diplomacy (collective security + German backup).' },
        { name:'莫洛托夫', name_en:'Molotov',  role:'人民委员会主席', role_en:'Chairman of the Council of People\'s Commissars', perf:82, lean:'务实', tier:'politburo',
          buff:'统筹政府运转、战时资源调度优先级(军工>战略储备>民用)、集体安全条约外交。', buff_en:'Coordinates government, wartime resource priorities (arms > reserves > civilian), collective security diplomacy.' },
        { name:'李维诺夫', name_en:'Litvinov', role:'外交人民委员', role_en:'People\'s Commissar for Foreign Affairs', perf:78, lean:'温和', tier:'politburo',
          buff:'集体安全谈判主导者。对英法、德国、远东情报预判效率+30%；波罗的海/芬兰/巴尔干外交总负责人。', buff_en:'Collective security negotiator. +30% intel on UK/France/Germany/Far East. Handles Baltic/Finland/Balkan diplomacy.' },
        { name:'伏罗希洛夫', name_en:'Voroshilov', role:'国防人民委员(正职)', role_en:'People\'s Commissar for Defense', perf:70, lean:'强硬', tier:'politburo',
          buff:'兵役/民兵/政工/后备动员体系负责人。定期跨军区联合大演习常态化，装甲兵/航空兵独立总局。', buff_en:'Militia, political education, reserve mobilization. Regular cross-MD exercises, independent armor/aviation directorates.' },
        { name:'图哈切夫斯基', name_en:'Tukhachevsky', role:'副国防人民委员+红军总参谋长', role_en:'Deputy Defense Commissar + Red Army Chief of Staff', perf:85, lean:'强硬', tier:'politburo',
          buff:'权重大幅提升。直接统管装甲兵总局、航空兵作战规划、筑垒工程、全军作战预案；纵深作战理论为全军核心教学纲领；西部边境筑垒计划提前两年开工。', buff_en:'Running armor, aviation planning, fortifications, war plans. Deep Operations doctrine. Western border forts 2 years ahead of schedule.' },
        { name:'日丹诺夫', name_en:'Zhdanov', role:'中央书记', role_en:'Central Committee Secretary', perf:68, lean:'务实', tier:'politburo',
          buff:'军工科研院所协调人，列宁格勒工业集群战时疏散主管，宣传口负责人。', buff_en:'Coordinates military R&D, Leningrad industrial wartime evacuation, propaganda chief.' },
        { name:'米高扬',   name_en:'Mikoyan',   role:'对外贸易人民委员', role_en:'People\'s Commissar for Foreign Trade', perf:72, lean:'务实', tier:'politburo',
          buff:'战略物资进口专项负责人。瑞典/伊朗长期贸易合同，橡胶/钨/钼/精密机床稳定进口，储备量+25%。', buff_en:'Strategic imports chief. Sweden/Iran trade deals, rubber/tungsten/molybdenum/precision tools. +25% reserves.' },
        { name:'卡冈诺维奇', name_en:'Kaganovich', role:'交通人民委员', role_en:'People\'s Commissar for Transport', perf:74, lean:'务实', tier:'politburo',
          buff:'西伯利亚主干铁路/复线/军用支线竣工；战时工业东迁运力充足；军用公路网覆盖西部筑垒地带。', buff_en:'Siberian trunk railways, double-tracks, military branches finished. Wartime industrial east-shift capacity sufficient.' },
        { name:'沃兹涅先斯基', name_en:'Voznesensky', role:'国家计委主席', role_en:'Gosplan Chairman', perf:80, lean:'务实', tier:'politburo',
          buff:'预算优先级：军工>战略储备>民用，战略石油/粮食/有色金属专项储备库分批落成。', buff_en:'Budget priority: arms > reserves > civilian. Strategic oil/grain/non-ferrous metals reserves built.' },
        { name:'加里宁',   name_en:'Kalinin',   role:'最高苏维埃主席团主席', role_en:'Supreme Soviet Presidium Chairman', perf:55, lean:'温和', tier:'politburo',
          buff:'仪式性职位，偶尔在外交场合出面。', buff_en:'Ceremonial head of state, occasionally represents USSR diplomatically.' },
      ];
      const SNK = [
        { name:'谢尔盖·奥尔忠尼启则', name_en:'Sergo Ordzhonikidze', role:'重工业人民委员', role_en:'People\'s Commissar for Heavy Industry', perf:90, lean:'务实', tier:'snk',
          buff:'乌拉尔/库兹涅茨克/西伯利亚第二梯队工业主体基建完成；坦克/火炮/特种钢材产能比史实同期+35%；T-34/KV原型测试完成、量产线提前铺设。', buff_en:'Ural/Kuznetsk/Siberian industrial base built. Tank/arti/special steel capacity +35% vs. history. T-34/KV protos tested, production lines laid.' },
        { name:'鲍里斯·万尼科夫',   name_en:'Boris Vannikov',   role:'军械人民委员', role_en:'People\'s Commissar for Armaments', perf:78, lean:'务实', tier:'snk',
          buff:'弹药/炸药/迫击炮弹储备目标翻倍，区域弹药库体系建立，弹药损耗预案完善。', buff_en:'Ammo/explosives/mortar reserves doubled. Regional ammo depots network established.' },
        { name:'图波列夫/伊留申/雅克夫列夫', name_en:'Tupolev/Ilyushin/Yakovlev', role:'航空工业总局(重工业下辖)', role_en:'Aviation Industry Directorate (under Heavy Industry)', perf:88, lean:'务实', tier:'snk',
          buff:'新式歼击机/强击机/轰炸机研发进度加快，航空发动机国产化提速，航空兵规模扩张更快。', buff_en:'New fighters/strike/bombers accelerated. Aero engine localization sped up. Aviation expansion faster.' },
        { name:'兹韦列夫',   name_en:'Zverev',   role:'财政人民委员', role_en:'People\'s Commissar for Finance', perf:68, lean:'务实', tier:'snk',
          buff:'专项战时基金设立，金融抗风险能力+40%。', buff_en:'Wartime fund established. Financial risk resistance +40%.' },
        { name:'安德烈耶夫', name_en:'Andreev', role:'农业人民委员', role_en:'People\'s Commissar for Agriculture', perf:62, lean:'温和', tier:'snk',
          buff:'粮食储备指标上调，集体农庄政策缓和，征购压力降低，粮食减产风险-25%。', buff_en:'Grain targets raised, kolkhoz policy relaxed, procurement pressure reduced. Famine risk -25%.' },
        { name:'叶若夫',     name_en:'Yezhov',     role:'内务人民委员(NKVD,权限严格约束)', role_en:'People\'s Commissar for Internal Affairs (NKVD)', perf:50, lean:'铁腕', tier:'snk',
          buff:'军队案件必须军事法庭+政治局复核；重点转向反间谍/边防，不再随意清洗指挥层；可后续轮换。', buff_en:'Military cases require military court + Politburo review. Focus shifted to counter-espionage, not purges.' },
        { name:'库兹涅佐夫', name_en:'Kuznetsov', role:'海军人民委员', role_en:'People\'s Commissar for the Navy', perf:72, lean:'强硬', tier:'snk',
          buff:'潜艇/鱼雷艇造舰计划提速；波罗的海/黑海/北方舰队岸防体系完善。', buff_en:'Submarine/torpedo boat programs accelerated. Baltic/Black Sea/North Fleet coastal defense improved.' },
        { name:'佩尔谢',     name_en:'Persche',     role:'通信人民委员(新增!)', role_en:'People\'s Commissar for Communications (New!)', perf:70, lean:'务实', tier:'snk',
          buff:'独立部门！无线电工厂扩产，部队电台配发优先级拉高，解决步坦协同最大短板——通信不足。', buff_en:'Independent ministry! Radio factories expanded, military radio priority raised. Fixes biggest infantry-tank coordination gap.' },
      ];
      CAB.politburo = POLITBURO;
      CAB.snk = SNK;
      CAB.members = [...POLITBURO, ...SNK];
      CAB.stability = 85;   // 新内阁凝聚力强
      CAB.efficiency = 80;  // 强化加成
    } else if (playerFaction === 'german_empire') {
      // ========== 德国 1939 完整内阁（双层） ==========
      const NATIONAL = [
        { name:'希特勒',   name_en:'Hitler',   role:'元首兼帝国总理', role_en:'Führer and Reich Chancellor', perf:95, lean:'铁腕', tier:'national',
          buff:'独裁者，一切最终决策者。生存空间理论总设计师，闪电战战略拍板人。对军事/外交/经济有一票否决权。', buff_en:'Dictator, supreme decision-maker. Lebensraum architect, Blitzkrieg strategist. Veto on military/diplomacy/economy.' },
        { name:'戈林',     name_en:'Goring',   role:'帝国元帅/空军总司令/四年计划全权负责人', role_en:'Reichsmarschall / Luftwaffe Chief / Four-Year Plan Plenipotentiary', perf:88, lean:'务实', tier:'national',
          buff:'纳粹二号人物。一手抓空军建设（斯图卡/梅塞施米特产能拉满），一手抓战时经济调度。装甲/空军协同效率+25%。', buff_en:'Nazi #2. Runs Luftwaffe (Stuka/Messerschmitt maxed) and war economy. +25% armor-air coordination.' },
        { name:'戈培尔',   name_en:'Goebbels', role:'国民教育与宣传部长', role_en:'Reich Minister of Propaganda', perf:82, lean:'铁腕', tier:'national',
          buff:'精神动员+舆论战。闪击战前伪造"波兰袭击德国边境"事件；战时维持国内士气。外交谎言可信度+30%。', buff_en:'Mobilization and psyops. Faked Polish border attacks before Blitzkrieg. +30% diplomatic lie credibility.' },
        { name:'希姆莱',   name_en:'Himmler',   role:'党卫军全国领袖/德国警察总监', role_en:'SS Reichsfuhrer / Chief of German Police', perf:78, lean:'铁腕', tier:'national',
          buff:'内务+恐怖+间谍。盖世太保/党卫队监控党政军，反间谍/反颠覆效率极高。', buff_en:'Internal security + terror + espionage. Gestapo/SS monitors party/state/army. High counter-espionage.' },
        { name:'里宾特洛甫', name_en:'Ribbentrop', role:'外交部长', role_en:'Reich Foreign Minister', perf:68, lean:'强硬', tier:'national',
          buff:'1938 年接替牛赖特上任。意识形态化外交，与英法谈判时态度更强硬。', buff_en:'Replaced Neurath 1938. Ideological diplomacy, harder line with Britain/France than predecessor.' },
        { name:'凯特尔',   name_en:'Keitel',   role:'国防军最高统帅部参谋长(OKW)', role_en:'OKW Chief of Staff', perf:72, lean:'强硬', tier:'national',
          buff:'国防军统一指挥架构设计者。把陆海空三军整合进 OKW 统一指挥，后勤/情报/作战预案效率+20%。', buff_en:'Designed unified Wehrmacht command structure. Integrated all three branches into OKW. +20% logistics/intel/plan efficiency.' },
        { name:'勃劳希契', name_en:'Brauchitsch', role:'陆军总司令', role_en:'Commander-in-Chief of the Army', perf:76, lean:'强硬', tier:'national',
          buff:'陆军重建核心人物。1935-1939 年把 7 个师扩编成 50 个师，装甲兵/炮兵/步兵比例现代化。地面部队训练水平+25%。', buff_en:'Core of army rebuild. Expanded 7→50 divisions 1935-39, modernized armor/arti/infantry mix. +25% ground training.' },
        { name:'哈尔德',   name_en:'Halder',   role:'陆军总参谋长', role_en:'Army Chief of Staff', perf:80, lean:'务实', tier:'national',
          buff:'闪击战理论在总参谋部的主要推动者。曼施坦因/古德里安/克莱斯特等将领的幕后支持者。作战预案质量+30%。', buff_en:'Blitzkrieg champion in the General Staff. Backs Manstein/Guderian/Kleist. +30% war plan quality.' },
      ];
      const MINISTERS = [
        { name:'雷德尔',   name_en:'Raeder',   role:'海军总司令', role_en:'Commander-in-Chief of the Navy', perf:70, lean:'温和', tier:'ministers',
          buff:'1939 年德国海军仍处于重建中（Z 计划尚未完成）。潜艇破交战有潜力。', buff_en:'1939 navy still rebuilding (Z-Plan unfinished). Submarine commerce warfare potential.' },
        { name:'施佩尔',   name_en:'Speer',   role:'帝国建筑总监(后来的军备部长)', role_en:'Reich Building Inspector (later Armaments Minister)', perf:75, lean:'务实', tier:'ministers',
          buff:'1939 年刚崭露头角。负责柏林重建+公路网+军用设施建设。', buff_en:'Rising star 1939. Berlin reconstruction, highway network, military infrastructure.' },
        { name:'沙赫特',   name_en:'Schacht',   role:'国家银行行长', role_en:'Reichsbank President', perf:85, lean:'温和', tier:'ministers',
          buff:'经济奇才。1930-1938 年让德国从大萧条恢复。但与戈林/希特勒在经济优先级上有分歧。', buff_en:'Economic genius. Restored Germany from Depression 1930-38. Disagrees with Goring/Hitler on priorities.' },
        { name:'牛赖特',   name_en:'Neurath',   role:'波希米亚-摩拉维亚保护国总督(前外交部长)', role_en:'Protector of Bohemia-Moravia (ex-Foreign Minister)', perf:62, lean:'温和', tier:'ministers',
          buff:'1938 年被里宾特洛甫挤掉外长职位，闲置在布拉格。', buff_en:'Sidelined by Ribbentrop 1938, stuck in Prague.' },
        { name:'弗里克',   name_en:'Frick',   role:'内务部长', role_en:'Interior Minister', perf:65, lean:'务实', tier:'ministers',
          buff:'负责行政/法律/户籍。配合希姆莱的警察体系，但自身权力边缘化。', buff_en:'Administration/law/identity. Cooperates with Himmler, but marginalized.' },
        { name:'托特',     name_en:'Todt',     role:'劳工阵线领袖/帝国公路总监', role_en:'Labor Front Leader / Reich Highway Director', perf:68, lean:'务实', tier:'ministers',
          buff:'公路+铁路+军用工程。', buff_en:'Highways, railways, military engineering.' },
        { name:'罗森贝格', role_en:'Rosenberg', role:'纳粹党外交政策局局长', role_en:'Nazi Party Foreign Policy Bureau Chief', perf:55, lean:'强硬', tier:'ministers',
          buff:'意识形态理论家。鼓吹"东方总计划"——但实际权力有限。', buff_en:'Ideologue. Pushes "Generalplan Ost" but limited real power.' },
        { name:'穆勒',     name_en:'Muller',     role:'盖世太保首脑(希姆莱副手)', role_en:'Gestapo Chief (Himmler deputy)', perf:72, lean:'铁腕', tier:'ministers',
          buff:'秘密警察实际负责人。', buff_en:'Actual Gestapo head.' },
      ];
      CAB.national = NATIONAL;
      CAB.ministers = MINISTERS;
      CAB.members = [...NATIONAL, ...MINISTERS];
      CAB.stability = 72;   // 纳粹体制内派系矛盾：戈林-沙赫特-希姆莱三角
      CAB.efficiency = 75;  // 四年计划+闪电战加成
    } else if (playerFaction === 'united_kingdom') {
      CAB.members = [
        { name: '张伯伦',       name_en: 'Chamberlain',  post: 'chairman', postKey: 'chairman', lean: '温和', perf: 60, post_en: 'Prime Minister' },
        { name: '哈利法克斯',   name_en: 'Halifax',      post: 'foreign',  postKey: 'foreign',  lean: '务实', perf: 65, post_en: 'Foreign Secretary' },
        { name: '艾恩赛德',     name_en: 'Ironside',     post: 'military', postKey: 'military', lean: '强硬', perf: 70, post_en: 'CIGS' },
        { name: '西蒙',         name_en: 'Simon',        post: 'finance',  postKey: 'finance',  lean: '务实', perf: 62, post_en: 'Chancellor of the Exchequer' },
        { name: '霍尔-贝利沙',   name_en: 'Hore-Belisha', post: 'nkvd', postKey: 'nkvd', lean: '温和', perf: 58, post_en: 'Home Secretary' },
      ];
      CAB.stability = 68; CAB.efficiency = 60;
    } else if (playerFaction === 'france') {
      CAB.members = [
        { name: '达拉第',       name_en: 'Daladier',  post: 'chairman', postKey: 'chairman', lean: '温和', perf: 55, post_en: 'Prime Minister' },
        { name: '博内',         name_en: 'Bonnet',    post: 'foreign',  postKey: 'foreign',  lean: '务实', perf: 62, post_en: 'Foreign Minister' },
        { name: '甘末林',       name_en: 'Gamelin',   post: 'military', postKey: 'military', lean: '强硬', perf: 68, post_en: 'Chief of Staff' },
        { name: '雷诺',         name_en: 'Reynaud',   post: 'finance',  postKey: 'finance',  lean: '务实', perf: 58, post_en: 'Finance Minister' },
        { name: '蒙杜斯',       name_en: 'Mandel',    post: 'nkvd',     postKey: 'nkvd',     lean: '温和', perf: 52, post_en: 'Interior Minister' },
      ];
      CAB.stability = 58; CAB.efficiency = 52;
    }
    db.setKV('cabinet', CAB);
  });
}

// 1939 前线热点省（防御工事密集：德波/德法/苏波/苏罗/意法边界）
const FRONTLINE = new Set([
  // 德波边境（德方 + 已占领的波兰核心）
  'posen','silesia_breslau','east_prussia','west_prussia','danzig','marienwerder_marienburg',
  'kalisz','piotrkow','warsaw','kielce','lublin','lomza_bialystok',
  // 德法边境（齐格菲/马奇诺）
  'rhineland_westphalia','southern_rhineland_saar','wuerttemberg_baden_hesse',
  'nord','pas_de_calais','ardennes','meuse','meurthe_et_moselle',
  'lower_alsace','upper_alsace','german_lorraine',
  // 苏波边境
  'minsk','vilna','grodno','brest_litovsk','volhynia','east_galicia','tarnopol','stanislau',
  // 苏罗边境（比萨拉比亚）
  'bessarabia_north','bessarabia_central','kiev','podolia','moldavia',
  // 意法边境
  'piedmont_lombardy',
  // 苏芬边境
  'southern_finland',
]);

// 默认 defense：前线 62-86，内地 22-46（1939 态势）
function generateDefaultDefense() {
  const out = {};
  for (const [k] of Object.entries(PROV)) {
    let h = 0;
    for (const ch of k) h = (h * 31 + ch.charCodeAt(0)) % 997;
    out[k] = FRONTLINE.has(k) ? 62 + (h % 25) : 22 + (h % 25);
  }
  return out;
}
