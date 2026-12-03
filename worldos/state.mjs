// worldos/state.mjs — state 读写 + 从 state.json 迁移到 SQLite
import * as db from './db.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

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

  // 迁移：如果 state.json 存在但 SQLite 空 → 迁移
  migrateFromJson();

  // 版本号（用于未来 schema 升级）
  const ver = db.getKV('schema_version');
  if (!ver) db.setKV('schema_version', 1);
}

export function shutdown() { db.close(); }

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
// SQLite 自动事务，state.json 也存一份作为存档
export function saveAfterTurn(turnResult) {
  const { clock, turn, owners, defenseDelta, forcesDelta, newEvents, relationsDelta } = turnResult;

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
  });

  // 也存一份完整 JSON 作为存档
  const s = getFullState();
  const savesDir = path.join(WORLD_DIR, 'saves');
  fs.mkdirSync(savesDir, { recursive: true });
  const tag = Date.now().toString(36);
  fs.writeFileSync(path.join(savesDir, `s-${tag}.json`), JSON.stringify(s));
  db.insertSave(turn, clock, JSON.stringify(s), Date.now());

  return { saveTag: tag };
}

// ========== 开局初始化（开新档）==========
const INITIAL_FORCES = [
  // 德国
  { id:'de_north',  faction:'german_empire', name:'北方集团军群', region_id:'posen',              divisions:14, equipment:0.88, readiness:0.85 },
  { id:'de_south',  faction:'german_empire', name:'南方集团军群', region_id:'silesia_breslau',    divisions:10, equipment:0.82, readiness:0.78 },
  { id:'de_west',   faction:'german_empire', name:'西方集团军群', region_id:'rhineland_westphalia', divisions:10, equipment:0.78, readiness:0.70 },
  { id:'de_center', faction:'german_empire', name:'中央预备队',   region_id:'berlin',             divisions:8,  equipment:0.75, readiness:0.90 },
  { id:'de_air',    faction:'german_empire', name:'第三航空舰队', region_id:'berlin',             divisions:4,  equipment:0.90, readiness:0.92 },
  // 苏联
  { id:'ru_west',    faction:'russia', name:'西方特别军区',   region_id:'vilna',         divisions:18, equipment:0.55, readiness:0.50 },
  { id:'ru_south',   faction:'russia', name:'基辅特别军区',   region_id:'kiev',          divisions:12, equipment:0.48, readiness:0.45 },
  { id:'ru_north',   faction:'russia', name:'列宁格勒军区',   region_id:'st_petersburg', divisions:8,  equipment:0.50, readiness:0.55 },
  { id:'ru_center',  faction:'russia', name:'内地后备集群',   region_id:'moscow',        divisions:24, equipment:0.62, readiness:0.80 },
  { id:'ru_caucasus',faction:'russia', name:'外高加索军区',   region_id:'tiflis',        divisions:6,  equipment:0.45, readiness:0.50 },
  // 法国
  { id:'fr_north',  faction:'france', name:'第一集团军', region_id:'nord',                divisions:8,  equipment:0.78, readiness:0.80 },
  { id:'fr_center', faction:'france', name:'第二集团军', region_id:'meuse',               divisions:6,  equipment:0.75, readiness:0.75 },
  { id:'fr_maginot',faction:'france', name:'马奇诺防线', region_id:'meurthe_et_moselle',   divisions:10, equipment:0.82, readiness:0.85 },
  { id:'fr_reserve',faction:'france', name:'战略预备队', region_id:'ile_de_france',       divisions:6,  equipment:0.80, readiness:0.90 },
  // 英国（1939.9 BEF 已在法国北部集结）
  { id:'uk_exp',    faction:'united_kingdom', name:'远征军',    region_id:'nord',              divisions:4, equipment:0.80, readiness:0.85 },
  { id:'uk_home',   faction:'united_kingdom', name:'本土守备', region_id:'london',            divisions:6, equipment:0.82, readiness:0.90 },
  { id:'uk_fleet',  faction:'united_kingdom', name:'皇家海军', region_id:'orkney_shetland',   divisions:3, equipment:0.92, readiness:0.95 },
  // 意大利
  { id:'it_north',  faction:'italy', name:'北方集团军', region_id:'piedmont_lombardy',    divisions:8, equipment:0.55, readiness:0.60 },
  { id:'it_central',faction:'italy', name:'中央集群',   region_id:'latium_abruzzi',      divisions:5, equipment:0.50, readiness:0.55 },
  { id:'it_colony', faction:'italy', name:'利比亚驻军', region_id:'tripolitania_cyrenaica', divisions:4, equipment:0.45, readiness:0.50 },
  // 罗马尼亚（边防集群守比萨拉比亚边境，对苏方向）
  { id:'ro_main', faction:'romania', name:'主力部队', region_id:'wallachia', divisions:6, equipment:0.45, readiness:0.50 },
  { id:'ro_border',faction:'romania', name:'边防集群', region_id:'moldavia', divisions:3, equipment:0.40, readiness:0.45 },
];

export function freshStart(clock, playerFaction, initialDefense = null) {
  // 先清 dialogs 文件夹（不在 transaction 里，transaction 只包 SQLite）
  try {
    const dialogDir = path.join(WORLD_DIR, 'dialogs');
    if (fs.existsSync(dialogDir)) {
      const files = fs.readdirSync(dialogDir);
      for (const f of files) if (f.endsWith('.json')) fs.unlinkSync(path.join(dialogDir, f));
    }
  } catch {}

  db.transaction(() => {
    db.rawExec('DELETE FROM forces');
    db.rawExec('DELETE FROM owners');
    db.rawExec('DELETE FROM defense');
    db.rawExec('DELETE FROM events');
    db.rawExec('DELETE FROM saves');
    // 清 KV 里的游戏状态（保留系统字段）
    db.rawExec("DELETE FROM kv WHERE k NOT IN ('db_version','migrated_from_json','migrated_from_json_ts','api_cfg')");

    // 建初始 owners（fix1939 覆盖）
    for (const [rid, pv] of Object.entries(PROV)) {
      let owner = pv.owner;
      if (FIX1939 && FIX1939[rid]) owner = FIX1939[rid];
      db.setOwner(rid, owner, Date.now());
    }

    // 初始 forces（1939.9.1）
    const now = Date.now();
    for (const f of INITIAL_FORCES) {
      db.upsertForce({ ...f, supply_distance: 0, destroyed: 0, created_at: now });
    }

    // 初始 defense
    const seedDefense = initialDefense || generateDefaultDefense();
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

    // 初始内阁（苏联用完整双层名单，德/英/法用精简版）
    const CAB = {
      faction: playerFaction,
      members: [],         // 扁平数组，含 tier: 'politburo'|'snk'
      politburo: [],       // 政治局（最高决策层）
      snk: [],             // 人民委员会（执行层）
      stability: 50, efficiency: 50,
    };
    if (playerFaction === 'russia') {
      // ========== 苏联 1939 完整内阁（按用户提供的新名单） ==========
      const POLITBURO = [
        { name:'斯大林',   role:'联共(布)中央第一书记', perf:95, lean:'铁腕', tier:'politburo',
          buff:'总战略仲裁人。肃反红线收紧，军工总规划拍板，外交双线(集体安全+对德后手)并行决策。' },
        { name:'莫洛托夫', role:'人民委员会主席', perf:82, lean:'务实', tier:'politburo',
          buff:'统筹政府运转、战时资源调度优先级(军工>战略储备>民用)、集体安全条约外交。' },
        { name:'李维诺夫', role:'外交人民委员', perf:78, lean:'温和', tier:'politburo',
          buff:'集体安全谈判主导者。对英法、德国、远东情报预判效率+30%；波罗的海/芬兰/巴尔干外交总负责人。' },
        { name:'伏罗希洛夫', role:'国防人民委员(正职)', perf:70, lean:'强硬', tier:'politburo',
          buff:'兵役/民兵/政工/后备动员体系负责人。定期跨军区联合大演习常态化，装甲兵/航空兵独立总局。' },
        { name:'图哈切夫斯基', role:'副国防人民委员+红军总参谋长', perf:85, lean:'强硬', tier:'politburo',
          buff:'权重大幅提升。直接统管装甲兵总局、航空兵作战规划、筑垒工程、全军作战预案；纵深作战理论为全军核心教学纲领；西部边境筑垒计划提前两年开工。' },
        { name:'日丹诺夫', role:'中央书记', perf:68, lean:'务实', tier:'politburo',
          buff:'军工科研院所协调人，列宁格勒工业集群战时疏散主管，宣传口负责人。' },
        { name:'米高扬',   role:'对外贸易人民委员', perf:72, lean:'务实', tier:'politburo',
          buff:'战略物资进口专项负责人。瑞典/伊朗长期贸易合同，橡胶/钨/钼/精密机床稳定进口，储备量+25%。' },
        { name:'卡冈诺维奇', role:'交通人民委员', perf:74, lean:'务实', tier:'politburo',
          buff:'西伯利亚主干铁路/复线/军用支线竣工；战时工业东迁运力充足；军用公路网覆盖西部筑垒地带。' },
        { name:'沃兹涅先斯基', role:'国家计委主席', perf:80, lean:'务实', tier:'politburo',
          buff:'预算优先级：军工>战略储备>民用，战略石油/粮食/有色金属专项储备库分批落成。' },
        { name:'加里宁',   role:'最高苏维埃主席团主席', perf:55, lean:'温和', tier:'politburo',
          buff:'仪式性职位，偶尔在外交场合出面。' },
      ];
      const SNK = [
        { name:'谢尔盖·奥尔忠尼启则', role:'重工业人民委员', perf:90, lean:'务实', tier:'snk',
          buff:'乌拉尔/库兹涅茨克/西伯利亚第二梯队工业主体基建完成；坦克/火炮/特种钢材产能比史实同期+35%；T-34/KV原型测试完成、量产线提前铺设。' },
        { name:'鲍里斯·万尼科夫',   role:'军械人民委员', perf:78, lean:'务实', tier:'snk',
          buff:'弹药/炸药/迫击炮弹储备目标翻倍，区域弹药库体系建立，弹药损耗预案完善。' },
        { name:'图波列夫/伊留申/雅克夫列夫', role:'航空工业总局(重工业下辖)', perf:88, lean:'务实', tier:'snk',
          buff:'新式歼击机/强击机/轰炸机研发进度加快，航空发动机国产化提速，航空兵规模扩张更快。' },
        { name:'兹韦列夫',   role:'财政人民委员', perf:68, lean:'务实', tier:'snk',
          buff:'专项战时基金设立，金融抗风险能力+40%。' },
        { name:'安德烈耶夫', role:'农业人民委员', perf:62, lean:'温和', tier:'snk',
          buff:'粮食储备指标上调，集体农庄政策缓和，征购压力降低，粮食减产风险-25%。' },
        { name:'叶若夫',     role:'内务人民委员(NKVD,权限严格约束)', perf:50, lean:'铁腕', tier:'snk',
          buff:'军队案件必须军事法庭+政治局复核；重点转向反间谍/边防，不再随意清洗指挥层；可后续轮换。' },
        { name:'库兹涅佐夫', role:'海军人民委员', perf:72, lean:'强硬', tier:'snk',
          buff:'潜艇/鱼雷艇造舰计划提速；波罗的海/黑海/北方舰队岸防体系完善。' },
        { name:'佩尔谢',     role:'通信人民委员(新增!)', perf:70, lean:'务实', tier:'snk',
          buff:'独立部门！无线电工厂扩产，部队电台配发优先级拉高，解决步坦协同最大短板——通信不足。' },
      ];
      CAB.politburo = POLITBURO;
      CAB.snk = SNK;
      CAB.members = [...POLITBURO, ...SNK];
      CAB.stability = 85;   // 新内阁凝聚力强
      CAB.efficiency = 80;  // 强化加成
    } else if (playerFaction === 'german_empire') {
      // ========== 德国 1939 完整内阁（双层） ==========
      const NATIONAL = [
        { name:'希特勒',   role:'元首兼帝国总理', perf:95, lean:'铁腕', tier:'national',
          buff:'独裁者，一切最终决策者。生存空间理论总设计师，闪电战战略拍板人。对军事/外交/经济有一票否决权。' },
        { name:'戈林',     role:'帝国元帅/空军总司令/四年计划全权负责人', perf:88, lean:'务实', tier:'national',
          buff:'纳粹二号人物。一手抓空军建设（斯图卡/梅塞施米特产能拉满），一手抓战时经济调度（取代沙赫特接管经济决策权）。装甲/空军协同效率+25%。' },
        { name:'戈培尔',   role:'国民教育与宣传部长', perf:82, lean:'铁腕', tier:'national',
          buff:'精神动员+舆论战。闪击战前伪造"波兰袭击德国边境"事件；战时通过广播+报纸维持国内士气稳定。外交谎言可信度+30%。' },
        { name:'希姆莱',   role:'党卫军全国领袖/德国警察总监', perf:78, lean:'铁腕', tier:'national',
          buff:'内务+恐怖+间谍。盖世太保/党卫队监控党政军，反间谍/反颠覆效率极高；但过度清洗可能伤害军队战斗力（需玩家制衡）。' },
        { name:'里宾特洛甫', role:'外交部长', perf:68, lean:'强硬', tier:'national',
          buff:'1938 年接替牛赖特上任。意识形态化外交，与英法谈判时态度比前任更强硬，但实际国际情报网不如李维诺夫。' },
        { name:'凯特尔',   role:'国防军最高统帅部参谋长(OKW)', perf:72, lean:'强硬', tier:'national',
          buff:'国防军统一指挥架构设计者。把陆海空三军整合进 OKW 统一指挥，后勤/情报/作战预案效率+20%。' },
        { name:'勃劳希契', role:'陆军总司令', perf:76, lean:'强硬', tier:'national',
          buff:'陆军重建核心人物。1935-1939 年把 7 个师扩编成 50 个师，装甲兵/炮兵/步兵比例现代化。地面部队训练水平+25%。' },
        { name:'哈尔德',   role:'陆军总参谋长', perf:80, lean:'务实', tier:'national',
          buff:'闪击战理论在总参谋部的主要推动者。曼施坦因/古德里安/克莱斯特等将领的幕后支持者。作战预案质量+30%。' },
      ];
      const MINISTERS = [
        { name:'雷德尔',   role:'海军总司令', perf:70, lean:'温和', tier:'ministers',
          buff:'1939 年德国海军仍处于重建中（Z 计划尚未完成）。潜艇部队+水面舰协同弱，但潜艇破交战有潜力。' },
        { name:'施佩尔',   role:'帝国建筑总监(后来的军备部长)', perf:75, lean:'务实', tier:'ministers',
          buff:'1939 年刚崭露头角。负责柏林重建+公路网+军用设施建设。未来可能接替戈林的军备角色。' },
        { name:'沙赫特',   role:'国家银行行长', perf:85, lean:'温和', tier:'ministers',
          buff:'经济奇才。1930-1938 年用"梅林-沙赫特"组合让德国从大萧条恢复。但 1939 年与戈林/希特勒在经济优先级上有分歧——可能被边缘化。' },
        { name:'牛赖特',   role:'波希米亚-摩拉维亚保护国总督(前外交部长)', perf:62, lean:'温和', tier:'ministers',
          buff:'1938 年被里宾特洛甫挤掉外长职位，闲置在布拉格。对纳粹激进路线有疑虑，但表面顺从。' },
        { name:'弗里克',   role:'内务部长', perf:65, lean:'务实', tier:'ministers',
          buff:'负责行政/法律/户籍。配合希姆莱的警察体系，但自身权力在纳粹体制内被边缘化。' },
        { name:'托特',     role:'劳工阵线领袖/帝国公路总监', perf:68, lean:'务实', tier:'ministers',
          buff:'公路+铁路+军用工程。军用公路网覆盖西部筑垒地带，战时工业东迁运力充足。' },
        { name:'罗森贝格', role:'纳粹党外交政策局局长', perf:55, lean:'强硬', tier:'ministers',
          buff:'意识形态理论家。鼓吹"东方总计划"——但实际外交事务由里宾特洛甫主导，权力有限。' },
        { name:'穆勒',     role:'盖世太保首脑(希姆莱副手)', perf:72, lean:'铁腕', tier:'ministers',
          buff:'秘密警察实际负责人。监控党政军高层，反间谍/反颠覆。但过度清洗可能自毁长城。' },
      ];
      CAB.national = NATIONAL;
      CAB.ministers = MINISTERS;
      CAB.members = [...NATIONAL, ...MINISTERS];
      CAB.stability = 72;   // 纳粹体制内派系矛盾：戈林-沙赫特-希姆莱三角
      CAB.efficiency = 75;  // 四年计划+闪电战加成
    } else if (playerFaction === 'united_kingdom') {
      CAB.members = [
        { name: '张伯伦',   post: 'chairman', postKey: 'chairman', lean: '温和', perf: 60 },
        { name: '哈利法克斯', post: 'foreign',  postKey: 'foreign', lean: '务实', perf: 65 },
        { name: '艾恩赛德', post: 'military', postKey: 'military', lean: '强硬', perf: 70 },
        { name: '西蒙',     post: 'finance',  postKey: 'finance',  lean: '务实', perf: 62 },
        { name: '霍尔-贝利沙', post: 'nkvd', postKey: 'nkvd', lean: '温和', perf: 58 },
      ];
      CAB.stability = 68; CAB.efficiency = 60;
    } else if (playerFaction === 'france') {
      CAB.members = [
        { name: '达拉第',   post: 'chairman', postKey: 'chairman', lean: '温和', perf: 55 },
        { name: '博内',     post: 'foreign',  postKey: 'foreign',  lean: '务实', perf: 62 },
        { name: '甘末林',   post: 'military', postKey: 'military', lean: '强硬', perf: 68 },
        { name: '雷诺',     post: 'finance',  postKey: 'finance',  lean: '务实', perf: 58 },
        { name: '蒙杜斯',   post: 'nkvd',     postKey: 'nkvd',     lean: '温和', perf: 52 },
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
