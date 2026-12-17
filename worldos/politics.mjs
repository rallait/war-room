// worldos/politics.mjs — 德国专属政治机制
// 党内派系影响力 / 内阁人事任命 / 清洗 / 政治决策 / 回合政治事件

import * as db from './db.mjs';

const GERMANY = 'german_empire';
const STATE_KEY = 'politics';
const clamp = (n, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, Math.round(Number(n) || 0)));

// ========== 党内派系（影响力 0-100，初始合计 100）==========
export const PARTY_FACTIONS = [
  {
    id: 'party_core', name: '纳粹党核心', name_en: 'Nazi Party Core', leader: '戈培尔',
    influence: 34, loyalty: 90,
    desc: '党务机关、宣传与元首办公厅。主张党对国家的绝对领导，扩张党务系统权力。',
    desc_en: 'Party apparatus, propaganda and the Führer Chancellery. Demands absolute party control and a larger party bureaucracy.',
  },
  {
    id: 'wehrmacht', name: '国防军传统派', name_en: 'Wehrmacht Traditionalists', leader: '勃劳希契',
    influence: 24, loyalty: 55,
    desc: '总参谋部与高级军官团。争取参谋自主和军费，反对党卫队插手军事。',
    desc_en: 'General Staff and senior officer corps. Seeks staff autonomy and budget, resists SS interference in military affairs.',
  },
  {
    id: 'luftwaffe_economy', name: '空军与四年计划集团', name_en: 'Luftwaffe & Four-Year Plan Bloc', leader: '戈林',
    influence: 16, loyalty: 75,
    desc: '戈林系。以空军和四年计划为中心分配资源，扩张经济帝国。',
    desc_en: 'Göring faction. Centers resource allocation on the Luftwaffe and Four-Year Plan, expanding its economic empire.',
  },
  {
    id: 'ss_police', name: '党卫队与警察系统', name_en: 'SS & Police Apparatus', leader: '希姆莱',
    influence: 12, loyalty: 88,
    desc: '党卫队、盖世太保与治安警察。主张扩大监控与镇压权限。',
    desc_en: 'SS, Gestapo and security police. Pushes to expand surveillance and repression powers.',
  },
  {
    id: 'old_guard', name: '保守官僚与工业界', name_en: 'Conservative Bureaucrats & Industry', leader: '沙赫特',
    influence: 8, loyalty: 45,
    desc: '旧官僚、银行家与重工业界。要求稳定经济秩序，警惕激进政策。',
    desc_en: 'Old bureaucrats, bankers and heavy industry. Wants economic stability and distrusts radical measures.',
  },
  {
    id: 'technocrats', name: '技术官僚', name_en: 'Technocrats', leader: '施佩尔',
    influence: 6, loyalty: 65,
    desc: '建筑师、工程师与军备技术官僚。主张以效率和技术优先配置资源。',
    desc_en: 'Architects, engineers and armaments technocrats. Prioritizes efficiency and technical solutions.',
  },
];

// 内阁成员 → 派系（清洗/任命时用于计算影响力变化）
const MEMBER_FACTION = {
  '希特勒': 'party_core',
  '戈培尔': 'party_core',
  '里宾特洛甫': 'party_core',
  '罗森贝格': 'party_core',
  '戈林': 'luftwaffe_economy',
  '凯特尔': 'wehrmacht',
  '勃劳希契': 'wehrmacht',
  '哈尔德': 'wehrmacht',
  '雷德尔': 'wehrmacht',
  '希姆莱': 'ss_police',
  '穆勒': 'ss_police',
  '沙赫特': 'old_guard',
  '牛赖特': 'old_guard',
  '弗里克': 'old_guard',
  '施佩尔': 'technocrats',
  '托特': 'technocrats',
};

// ========== 内阁岗位（holder 为初始任职者，实际以 appointments 为准）==========
const POST_SPECS = [
  { key: 'fuehrer', title: '元首兼帝国总理', title_en: 'Führer and Reich Chancellor', tier: 'national', holder: '希特勒' },
  { key: 'deputy', title: '元首代表（党务）', title_en: 'Deputy Führer (Party Affairs)', tier: 'national', holder: null },
  { key: 'air', title: '空军总司令 / 四年计划全权', title_en: 'Luftwaffe C-in-C / Four-Year Plan Plenipotentiary', tier: 'national', holder: '戈林' },
  { key: 'propaganda', title: '国民教育与宣传部长', title_en: 'Reich Minister of Propaganda', tier: 'national', holder: '戈培尔' },
  { key: 'ss', title: '党卫军全国领袖 / 德国警察总监', title_en: 'SS Reichsführer / Chief of German Police', tier: 'national', holder: '希姆莱' },
  { key: 'foreign', title: '外交部长', title_en: 'Reich Foreign Minister', tier: 'national', holder: '里宾特洛甫' },
  { key: 'okw', title: '国防军最高统帅部参谋长', title_en: 'OKW Chief of Staff', tier: 'national', holder: '凯特尔' },
  { key: 'army_cin', title: '陆军总司令', title_en: 'Commander-in-Chief of the Army', tier: 'national', holder: '勃劳希契' },
  { key: 'army_staff', title: '陆军总参谋长', title_en: 'Army Chief of Staff', tier: 'national', holder: '哈尔德' },
  { key: 'navy', title: '海军总司令', title_en: 'Commander-in-Chief of the Navy', tier: 'ministers', holder: '雷德尔' },
  { key: 'economy', title: '国家银行行长 / 经济全权', title_en: 'Reichsbank President / Economic Plenipotentiary', tier: 'ministers', holder: '沙赫特' },
  { key: 'construction', title: '帝国建筑总监', title_en: 'Reich Building Inspector', tier: 'ministers', holder: '施佩尔' },
  { key: 'interior', title: '内务部长', title_en: 'Interior Minister', tier: 'ministers', holder: '弗里克' },
  { key: 'labor', title: '劳工阵线领袖 / 帝国公路总监', title_en: 'Labor Front Leader / Reich Highway Director', tier: 'ministers', holder: '托特' },
  { key: 'ideology', title: '纳粹党外交政策局局长', title_en: 'Nazi Party Foreign Policy Bureau Chief', tier: 'ministers', holder: '罗森贝格' },
  { key: 'gestapo', title: '盖世太保首脑', title_en: 'Gestapo Chief', tier: 'ministers', holder: '穆勒' },
  { key: 'protectorate', title: '波希米亚-摩拉维亚保护国总督', title_en: 'Protector of Bohemia-Moravia', tier: 'ministers', holder: '牛赖特' },
];

// ========== 可任命的后备人选 ==========
const RESERVE_POOL = [
  {
    name: '鲁道夫·赫斯', name_en: 'Rudolf Hess', role: '元首代表', role_en: 'Deputy Führer',
    perf: 55, lean: '温和', factionId: 'party_core', eligible: ['deputy'],
    buff: '名义上的元首代表，党务仪式性角色，可稳定党内老人情绪。',
    buff_en: 'Ceremonial Deputy Führer; reassures the party old guard.',
  },
  {
    name: '马丁·鲍曼', name_en: 'Martin Bormann', role: '元首府办公厅主任', role_en: 'Chief of the Party Chancellery',
    perf: 80, lean: '铁腕', factionId: 'party_core', eligible: ['deputy'],
    buff: '掌控元首日程与党务机器，党务执行力提升，但会加剧官僚内斗。',
    buff_en: 'Controls the Führer\'s schedule and party machine. Better party execution, more bureaucratic infighting.',
  },
  {
    name: '莱因哈德·海德里希', name_en: 'Reinhard Heydrich', role: '帝国安全总局局长', role_en: 'Chief of the Reich Security Main Office',
    perf: 84, lean: '铁腕', factionId: 'ss_police', eligible: ['gestapo', 'ss'],
    buff: '整合警察与情报机构，镇压与反间谍效率大幅提升，但军官团戒心上升。',
    buff_en: 'Unifies police and intelligence. Much better repression and counter-espionage, but the officer corps grows wary.',
  },
  {
    name: '卡尔·邓尼茨', name_en: 'Karl Dönitz', role: '潜艇部队司令', role_en: 'Commander of the Submarine Fleet',
    perf: 78, lean: '强硬', factionId: 'wehrmacht', eligible: ['navy'],
    buff: '潜艇战专家，破交作战与海军训练效率提升。',
    buff_en: 'Submarine warfare expert. Better commerce raiding and naval training.',
  },
  {
    name: '埃里希·冯·曼施坦因', name_en: 'Erich von Manstein', role: '集团军群参谋长', role_en: 'Army Group Chief of Staff',
    perf: 88, lean: '务实', factionId: 'wehrmacht', eligible: ['army_staff', 'army_cin'],
    buff: '战役级天才，作战预案质量与装甲部队协同显著提升。',
    buff_en: 'Operational genius. Better war plans and armor coordination.',
  },
  {
    name: '瓦尔特·丰克', name_en: 'Walther Funk', role: '经济部国务秘书', role_en: 'State Secretary in the Economics Ministry',
    perf: 70, lean: '务实', factionId: 'old_guard', eligible: ['economy'],
    buff: '工业界与党国的桥梁，经济调度更顺从，但缺乏沙赫特的独立性。',
    buff_en: 'Bridge between industry and party. More pliable economic management, less independent than Schacht.',
  },
  {
    name: '罗伯特·莱伊', name_en: 'Robert Ley', role: '德国劳工阵线领袖', role_en: 'Leader of the German Labor Front',
    perf: 60, lean: '铁腕', factionId: 'party_core', eligible: ['labor'],
    buff: '劳工阵线动员能力强，但腐败与低效会拖累生产。',
    buff_en: 'Strong labor mobilization, but corruption and inefficiency hurt production.',
  },
  {
    name: '汉斯·弗兰克', name_en: 'Hans Frank', role: '波兰总督府总督', role_en: 'Governor-General of Poland',
    perf: 66, lean: '铁腕', factionId: 'party_core', eligible: ['protectorate', 'interior'],
    buff: '占领区行政与警察统治经验，适合处理被占领土。',
    buff_en: 'Experience in occupation administration and police rule.',
  },
];

// ========== 玩家政治决策 ==========
export const DECISIONS = [
  {
    id: 'reichstag_speech', name: '帝国议会演说', name_en: 'Reichstag Speech',
    desc: '元首在克罗尔歌剧院发表演说，重申生存空间与战争决心，提振后方士气。',
    desc_en: 'The Führer speaks at the Kroll Opera House, reaffirming Lebensraum and war resolve.',
    pc: 12, cooldown: 2,
    effects: { war_support: 6, stability: 1, influence: { party_core: 3 }, loyalty: { party_core: 3 } },
    event: '帝国议会大厅座无虚席。演说通过电台传遍全国，短期内征兵站前排起长队。',
    event_en: 'The Reichstag is packed. The speech is broadcast nationwide; recruitment offices see short-term queues.',
  },
  {
    id: 'propaganda_campaign', name: '全国宣传攻势', name_en: 'Nationwide Propaganda Drive',
    desc: '戈培尔调动新闻周报、电台与电影院，把前线局部胜利包装成决定性进展。',
    desc_en: 'Goebbels mobilizes newsreels, radio and cinemas to frame local victories as decisive progress.',
    pc: 15, cooldown: 3, requires: { member: '戈培尔' },
    effects: { war_support: 5, stability: 2, influence: { party_core: 2, old_guard: -1 } },
    event: '新闻周报里前线高歌猛进，街头却开始流传配给缩减的耳语；宣传部把质疑者称为国家的敌人。',
    event_en: 'Newsreels show triumph while rumors of ration cuts spread; the Propaganda Ministry labels doubters enemies of the state.',
  },
  {
    id: 'four_year_plan', name: '四年计划扩权', name_en: 'Expand the Four-Year Plan',
    desc: '把更多军工与原料配额划归四年计划办公室，绕过传统经济官僚。',
    desc_en: 'Shift more armaments and raw-material quotas to the Four-Year Plan office, bypassing traditional economic bureaucrats.',
    pc: 20, cooldown: 4, requires: { member: '戈林', factionMin: { luftwaffe_economy: 12 } },
    effects: { efficiency: 5, cabinet_stability: 4, stability: -2, war_support: 1, influence: { luftwaffe_economy: 6, technocrats: -2, wehrmacht: -2 } },
    event: '四年计划办公室搬进更大的大楼。军备订单加速，但经济部与军工企业开始抱怨多头指挥。',
    event_en: 'The Four-Year Plan office moves into a larger building. Orders accelerate, but the Economics Ministry and industry complain of competing chains of command.',
  },
  {
    id: 'gestapo_crackdown', name: '盖世太保整肃', name_en: 'Gestapo Crackdown',
    desc: '授权希姆莱扩大保护性拘留范围，清查军中与工厂内的"失败主义"言论。',
    desc_en: 'Authorize Himmler to expand protective custody and root out "defeatism" in the army and factories.',
    pc: 18, cooldown: 3, requires: { factionMin: { ss_police: 12 }, member: '希姆莱' },
    effects: { stability: 5, war_support: -4, cabinet_stability: 2, influence: { ss_police: 6, old_guard: -4, wehrmacht: -2 }, loyalty: { ss_police: 3, wehrmacht: -3 } },
    event: '夜间逮捕名单变长。工厂里的窃窃私语消失了，但军官团的晚宴上多了沉默。',
    event_en: 'The night arrest lists grow longer. Factory whispers stop, but silence settles over officers\' dinners.',
  },
  {
    id: 'army_compromise', name: '与国防军妥协', name_en: 'Compromise with the Wehrmacht',
    desc: '在作战指挥与军费分配上向总参谋部让步，换取军官团对政权继续效忠。',
    desc_en: 'Concede operational autonomy and budget influence to the General Staff in exchange for the officer corps\' loyalty.',
    pc: 15, cooldown: 3, requires: { member: '勃劳希契', factionMin: { wehrmacht: 15 } },
    effects: { stability: 4, war_support: -2, efficiency: 2, influence: { wehrmacht: 6, ss_police: -3 }, loyalty: { wehrmacht: 8 } },
    event: '元首在总理府单独接见几位集团军司令。没有记录，没有公报，只有一份被悄悄修改的作战指令。',
    event_en: 'The Führer meets several army commanders alone. No minutes, no communiqué—only a quietly revised operation order.',
  },
  {
    id: 'industrial_pact', name: '工业界协定', name_en: 'Pact with Industry',
    desc: '与鲁尔重工业和银行界达成新协议，以稳定利润换取战争生产承诺。',
    desc_en: 'Strike a new deal with Ruhr heavy industry and bankers: stable profits for wartime production pledges.',
    pc: 12, cooldown: 3, requires: { member: '沙赫特' },
    effects: { stability: 3, efficiency: 3, war_support: -1, influence: { old_guard: 5, party_core: -2 } },
    event: '鲁尔的经理们重新打开账本。工厂烟囱冒烟，但党内激进派指责元首向资本家低头。',
    event_en: 'Ruhr managers reopen their ledgers. Chimneys smoke, but party radicals accuse the Führer of bowing to capital.',
  },
  {
    id: 'party_rally', name: '党代会总动员', name_en: 'Party Rally Mobilization',
    desc: '在纽伦堡举行大规模党代会，用仪式、火炬与队列把党内各派重新绑上战车。',
    desc_en: 'Hold a mass party rally at Nuremberg, binding factions together with ritual, torches and parades.',
    pc: 22, cooldown: 4, requires: { factionMin: { party_core: 25 } },
    effects: { war_support: 7, stability: 2, cabinet_stability: 2, influence: { party_core: 5, wehrmacht: -1, old_guard: -1, ss_police: 1 }, loyalty: { party_core: 5 } },
    event: '火炬游行持续到午夜。外国记者写道：这个国家像一台被重新上紧发条的机器。',
    event_en: 'Torchlight parades last past midnight. Foreign correspondents write that the country looks like a machine rewound to full tension.',
  },
  {
    id: 'fuehrer_arbitration', name: '元首仲裁', name_en: 'Führer Arbitration',
    desc: '在派系争斗失控前，元首亲自出面重新划定权限，暂时压服各方。',
    desc_en: 'Before factional fighting spirals, the Führer personally redraws jurisdictions and temporarily forces compliance.',
    pc: 25, cooldown: 5, requires: { stabilityMax: 55 },
    effects: { stability: 8, cabinet_stability: 6, war_support: -2, influence: { party_core: 5, luftwaffe_economy: -2, wehrmacht: -2, ss_police: -2, old_guard: -2 } },
    event: '总理府的会议从傍晚开到凌晨。走出房间的部长们表情一致：没有人赢，但所有人都暂时服从。',
    event_en: 'The Chancellery meeting runs from dusk to dawn. The ministers emerge with one expression: no one won, but everyone obeys—for now.',
  },
];

// ========== 回合自动政治事件（按优先级取第一个满足条件且不在冷却的）==========
const TRIGGERS = [
  {
    id: 'purge_fear', cooldown: 4, when: (p) => p.purges_used >= 2,
    title: '清洗后的恐惧', title_en: 'Fear After the Purges',
    text: '连续清洗让部长们彼此猜忌，公文流转变慢，军官团开始销毁私人信件。',
    text_en: 'Repeated purges make ministers suspicious of one another. Paperwork slows; officers begin burning private letters.',
    effects: { stability: -2, war_support: -2, efficiency: -2, loyalty: { wehrmacht: -3 } },
  },
  {
    id: 'army_plot', cooldown: 5, when: (p) => p.factions.wehrmacht.loyalty <= 45 || p.factions.wehrmacht.influence <= 15,
    title: '总参谋部的低语', title_en: 'Whispers in the General Staff',
    text: '总参谋部内出现密谋传单，几位集团军司令对新的冒险计划公开表示保留。',
    text_en: 'Conspiracy leaflets appear in the General Staff; several army commanders openly question the next gamble.',
    effects: { stability: -3, war_support: -1, influence: { wehrmacht: 2, ss_police: 1 }, loyalty: { wehrmacht: -3 } },
  },
  {
    id: 'party_rivalry', cooldown: 5, when: (p) => secondHighestInfluence(p) >= 32,
    title: '党内两强相争', title_en: 'Two Party Blocs Collide',
    text: '党内两大集团为战争经济配额公开攻讦，元首不得不在总理府连续两晚召集仲裁。',
    text_en: 'Two party blocs publicly clash over war-economy quotas; the Führer must arbitrate two nights running at the Chancellery.',
    effects: { stability: -3, war_support: 1, influence: { party_core: -1, luftwaffe_economy: -1, wehrmacht: 1 } },
  },
  {
    id: 'goering_corruption', cooldown: 4, when: (p, c) => p.factions.luftwaffe_economy.influence >= 20 && hasMember(c, '戈林'),
    title: '戈林的私人专列', title_en: 'Göring\'s Private Train',
    text: '戈林以四年计划名义兼并企业并订购私人专列，工业界怨声载道，前线物资却被优先拨给空军。',
    text_en: 'Göring seizes firms under the Four-Year Plan and orders a private train. Industry seethes while front-line supplies are diverted to the Luftwaffe.',
    effects: { stability: -1, war_support: -2, influence: { luftwaffe_economy: -2, party_core: 1 } },
  },
  {
    id: 'ss_expansion', cooldown: 4, when: (p) => p.factions.ss_police.influence >= 18,
    title: '希姆莱扩权', title_en: 'Himmler Expands His Reach',
    text: '希姆莱将盖世太保权限扩展到军事情报领域，总参谋部保持沉默，但军官团私下议论纷纷。',
    text_en: 'Himmler extends Gestapo authority into military intelligence. The General Staff stays silent; officers talk behind closed doors.',
    effects: { stability: 2, war_support: -1, influence: { ss_police: 3, wehrmacht: -2 }, loyalty: { wehrmacht: -2 } },
  },
  {
    id: 'home_shortage', cooldown: 4, when: (p, c, s) => (s['战争支持'] ?? 40) <= 35,
    title: '后方配给危机', title_en: 'Home-Front Rationing Crisis',
    text: '肉类与煤炭短缺，鲁尔区工人开始消极怠工，宣传部的乐观报道与街头现实脱节。',
    text_en: 'Meat and coal shortages hit the Ruhr; workers slow down and propaganda\'s optimism diverges from the street.',
    effects: { stability: -2, war_support: -2, influence: { old_guard: -1, party_core: -1 } },
  },
  {
    id: 'victory_mood', cooldown: 5, when: (p, c, s) => (s['战争支持'] ?? 40) >= 70,
    title: '捷报与狂欢', title_en: 'Victory Bulletins and Celebration',
    text: '前线捷报经新闻周报放大后传遍全国，柏林街头出现自发的庆祝游行，报名参军人数上升。',
    text_en: 'Front-line bulletins, amplified by newsreels, sweep the country. Spontaneous parades break out in Berlin; enlistment rises.',
    effects: { war_support: 2, stability: 1, influence: { party_core: 2 } },
  },
  {
    id: 'bureaucratic_friction', cooldown: 3, when: (p, c) => (c.efficiency ?? 50) < 80,
    title: '部委扯皮', title_en: 'Ministries Squabble',
    text: '四年计划办公室、劳工阵线与国防军军备局为同一批钢材互相扯皮，生产计划被迫延期。',
    text_en: 'The Four-Year Plan office, Labor Front and Wehrmacht armaments office fight over the same steel; production slips.',
    effects: { stability: -1, efficiency: -1 },
  },
];

// ========== 基础工具 ==========
export function isEnabled() {
  return (db.getKV('player_faction') || 'russia') === GERMANY;
}

function factionDef(id) {
  return PARTY_FACTIONS.find(f => f.id === id) || null;
}

function getStats() {
  return db.getKV('stats') || { '世界紧张': 50, '国家稳定': 70, '战争支持': 40 };
}

function addStat(key, delta) {
  const s = getStats();
  s[key] = clamp((s[key] ?? 50) + delta);
  db.setKV('stats', s);
  return s[key];
}

function getCabinet() {
  const cab = db.getKV('cabinet') || {};
  cab.members ||= [];
  if (!Array.isArray(cab.politburo)) cab.politburo = [];
  if (!Array.isArray(cab.snk)) cab.snk = [];
  if (!Array.isArray(cab.national)) cab.national = [];
  if (!Array.isArray(cab.ministers)) cab.ministers = [];
  return cab;
}

function hasMember(cab, name) {
  return (cab.members || []).some(m => m.name === name);
}

function memberFaction(name, member = null) {
  if (member?.factionId) return member.factionId;
  return MEMBER_FACTION[name] || 'party_core';
}

function removeMember(cab, name) {
  for (const key of ['members', 'politburo', 'snk', 'national', 'ministers']) {
    if (Array.isArray(cab[key])) cab[key] = cab[key].filter(m => m.name !== name);
  }
}

function secondHighestInfluence(pol) {
  return PARTY_FACTIONS
    .map(f => pol.factions[f.id]?.influence ?? 0)
    .sort((a, b) => b - a)[1] ?? 0;
}

function recomputeLeaders(pol, cab) {
  for (const def of PARTY_FACTIONS) {
    const st = pol.factions[def.id];
    if (!st) continue;
    const members = (cab.members || [])
      .filter(m => m.name !== '希特勒' && memberFaction(m.name, m) === def.id)
      .sort((a, b) => (b.perf ?? 50) - (a.perf ?? 50));
    if (st.leader && members.some(m => m.name === st.leader)) continue;
    st.leader = members[0]?.name || null;
  }
}

function record(pol, entry) {
  pol.history.push({ at: Date.now(), ...entry });
  if (pol.history.length > 60) pol.history = pol.history.slice(-60);
}

function insertPoliticalEvent(turn, clock, title, text) {
  db.insertEvent(turn, clock, `🏛️ ${title}：${text}`);
}

function applyEffects(pol, cab, effects = {}) {
  const out = {};
  if (effects.stability) out.stability = addStat('国家稳定', effects.stability);
  if (effects.war_support) out.war_support = addStat('战争支持', effects.war_support);
  if (effects.tension) out.world_tension = addStat('世界紧张', effects.tension);
  if (effects.cabinet_stability) {
    cab.stability = clamp((cab.stability ?? 70) + effects.cabinet_stability);
    out.cabinet_stability = cab.stability;
  }
  if (effects.efficiency) {
    cab.efficiency = clamp((cab.efficiency ?? 50) + effects.efficiency);
    out.cabinet_efficiency = cab.efficiency;
  }
  if (effects.political_capital) {
    pol.political_capital = clamp(pol.political_capital + effects.political_capital);
    out.political_capital = pol.political_capital;
  }
  for (const [fid, delta] of Object.entries(effects.influence || {})) {
    if (!pol.factions[fid]) continue;
    pol.factions[fid].influence = clamp(pol.factions[fid].influence + delta);
  }
  for (const [fid, delta] of Object.entries(effects.loyalty || {})) {
    if (!pol.factions[fid]) continue;
    pol.factions[fid].loyalty = clamp(pol.factions[fid].loyalty + delta);
  }
  return out;
}

// ========== 状态初始化 ==========
function seedState() {
  const cab = getCabinet();
  const pol = {
    v: 1,
    faction: GERMANY,
    political_capital: 50,
    purges_used: 0,
    factions: {},
    appointments: {},
    reserve: RESERVE_POOL.map(x => ({ ...x, eligible: [...x.eligible] })),
    purged: [],
    decision_used: {},
    decision_count: {},
    auto_used: {},
    history: [],
  };
  for (const def of PARTY_FACTIONS) {
    pol.factions[def.id] = { influence: def.influence, loyalty: def.loyalty, leader: def.leader };
  }
  for (const spec of POST_SPECS) {
    pol.appointments[spec.key] = spec.holder && hasMember(cab, spec.holder) ? spec.holder : null;
  }
  recomputeLeaders(pol, cab);
  return pol;
}

function ensureState() {
  if (!isEnabled()) return null;
  const raw = db.getKV(STATE_KEY);
  if (raw && raw.v === 1 && raw.faction === GERMANY) {
    raw.auto_used ||= {};
    raw.decision_used ||= {};
    raw.decision_count ||= {};
    raw.history ||= [];
    raw.reserve ||= [];
    raw.purged ||= [];
    raw.appointments ||= {};
    raw.factions ||= {};
    for (const def of PARTY_FACTIONS) {
      if (!raw.factions[def.id]) {
        raw.factions[def.id] = { influence: def.influence, loyalty: def.loyalty, leader: def.leader };
      }
    }
    return raw;
  }
  const seeded = seedState();
  db.setKV(STATE_KEY, seeded);
  return seeded;
}

// ========== 决策可用性 ==========
function decisionAvailability(pol, decision, cab) {
  const turn = db.getKV('turn') || 0;
  const stats = getStats();
  const last = pol.decision_used[decision.id];
  const cooldownLeft = last == null ? 0 : Math.max(0, decision.cooldown - (turn - last));
  const reasons = [];

  if (pol.political_capital < decision.pc) reasons.push(`政治资本不足（需要 ${decision.pc}）`);
  if (cooldownLeft > 0) reasons.push(`冷却中（还需 ${cooldownLeft} 回合）`);

  const req = decision.requires || {};
  if (req.stabilityMin != null && (stats['国家稳定'] ?? 0) < req.stabilityMin) reasons.push(`需要国家稳定 ≥ ${req.stabilityMin}`);
  if (req.stabilityMax != null && (stats['国家稳定'] ?? 0) > req.stabilityMax) reasons.push(`需要国家稳定 ≤ ${req.stabilityMax}`);
  if (req.warSupportMin != null && (stats['战争支持'] ?? 0) < req.warSupportMin) reasons.push(`需要战争支持 ≥ ${req.warSupportMin}`);
  for (const [fid, min] of Object.entries(req.factionMin || {})) {
    if ((pol.factions[fid]?.influence ?? 0) < min) {
      reasons.push(`需要「${factionDef(fid)?.name || fid}」影响力 ≥ ${min}`);
    }
  }
  if (req.member && !hasMember(cab, req.member)) reasons.push(`需要 ${req.member} 在内阁`);

  return { available: reasons.length === 0, reasons, cooldown_left: cooldownLeft };
}

function listDecisions(pol, cab) {
  return DECISIONS.map(d => {
    const av = decisionAvailability(pol, d, cab);
    return {
      id: d.id, name: d.name, name_en: d.name_en,
      desc: d.desc, desc_en: d.desc_en,
      pc: d.pc, cooldown: d.cooldown, cooldown_left: av.cooldown_left,
      available: av.available, reasons: av.reasons,
      requires: d.requires || {}, effects: d.effects,
    };
  });
}

function purgeCost(pol) {
  return 20 + pol.purges_used * 5;
}

// ========== 对外快照 ==========
export function snapshot() {
  const faction = db.getKV('player_faction') || 'russia';
  if (faction !== GERMANY) {
    return { enabled: false, faction, reason: 'germany_only' };
  }

  const pol = ensureState();
  const cab = getCabinet();
  const stats = getStats();
  const stability = stats['国家稳定'] ?? 70;
  const warSupport = stats['战争支持'] ?? 40;

  const factions = PARTY_FACTIONS.map(def => {
    const st = pol.factions[def.id] || { influence: def.influence, loyalty: def.loyalty, leader: def.leader };
    return {
      id: def.id, name: def.name, name_en: def.name_en,
      desc: def.desc, desc_en: def.desc_en,
      influence: st.influence, loyalty: st.loyalty, leader: st.leader,
    };
  });

  const posts = POST_SPECS.map(spec => {
    const holderName = pol.appointments[spec.key] || null;
    const member = holderName ? (cab.members || []).find(m => m.name === holderName) : null;
    return {
      key: spec.key, title: spec.title, title_en: spec.title_en, tier: spec.tier,
      holder: member ? member.name : null,
      holder_name_en: member?.name_en || null,
      holder_faction: member ? memberFaction(member.name, member) : null,
      holder_perf: member?.perf ?? null,
      vacant: !member,
    };
  });

  const reserve = pol.reserve.map(c => ({
    name: c.name, name_en: c.name_en, role: c.role, role_en: c.role_en,
    perf: c.perf, lean: c.lean, factionId: c.factionId,
    faction: factionDef(c.factionId)?.name || c.factionId,
    eligible: c.eligible, buff: c.buff, buff_en: c.buff_en,
  }));

  const dominant = factions.slice().sort((a, b) => b.influence - a.influence)[0] || null;

  return {
    enabled: true,
    faction,
    turn: db.getKV('turn') || 0,
    clock: db.getKV('clock') || '',
    political_capital: pol.political_capital,
    purges_used: pol.purges_used,
    stability,
    war_support: warSupport,
    world_tension: stats['世界紧张'] ?? 50,
    cabinet_stability: cab.stability ?? 70,
    cabinet_efficiency: cab.efficiency ?? 50,
    dominant_faction: dominant ? { id: dominant.id, name: dominant.name, influence: dominant.influence } : null,
    purge_cost: purgeCost(pol),
    factions,
    posts,
    reserve,
    decisions: listDecisions(pol, cab),
    history: pol.history.slice(-20).reverse(),
    flags: {
      crisis: stability < 30,
      purge_fatigue: pol.purges_used >= 3,
      army_unrest: (pol.factions.wehrmacht?.loyalty ?? 55) < 40,
      faction_deadlock: secondHighestInfluence(pol) >= 32,
    },
    cabinet: cab,
  };
}

// ========== 玩家操作 ==========
export function applyDecision(id) {
  if (!isEnabled()) return { ok: false, status: 409, error: '德国专属政治机制未启用' };
  const pol = ensureState();
  const cab = getCabinet();
  const decision = DECISIONS.find(d => d.id === id);
  if (!decision) return { ok: false, status: 404, error: `未知政治决策：${id}` };

  const av = decisionAvailability(pol, decision, cab);
  if (!av.available) {
    return { ok: false, status: 400, error: '当前无法执行该决策', reasons: av.reasons, politics: snapshot() };
  }

  const turn = db.getKV('turn') || 0;
  const clock = db.getKV('clock') || '';
  pol.political_capital = clamp(pol.political_capital - decision.pc);
  const applied = applyEffects(pol, cab, decision.effects);
  pol.decision_used[decision.id] = turn;
  pol.decision_count[decision.id] = (pol.decision_count[decision.id] || 0) + 1;
  record(pol, { turn, clock, type: 'decision', id: decision.id, title: decision.name, title_en: decision.name_en, text: decision.event, text_en: decision.event_en, effects: decision.effects, applied });

  db.setKV('cabinet', cab);
  db.setKV(STATE_KEY, pol);
  insertPoliticalEvent(turn, clock, decision.name, decision.event);

  return {
    ok: true,
    action: 'decision',
    result: {
      id: decision.id, name: decision.name, name_en: decision.name_en,
      pc_spent: decision.pc, effects: decision.effects, applied,
    },
    politics: snapshot(),
  };
}

export function purge(name) {
  if (!isEnabled()) return { ok: false, status: 409, error: '德国专属政治机制未启用' };
  if (!name) return { ok: false, status: 400, error: '需要提供清洗对象 name' };

  const pol = ensureState();
  const cab = getCabinet();
  const member = (cab.members || []).find(m => m.name === name);
  if (!member) return { ok: false, status: 404, error: `内阁中没有 ${name}` };
  if (name === '希特勒') return { ok: false, status: 400, error: '元首不可被清洗' };

  const cost = purgeCost(pol);
  if (pol.political_capital < cost) {
    return { ok: false, status: 400, error: `政治资本不足（清洗需要 ${cost}）`, politics: snapshot() };
  }

  const turn = db.getKV('turn') || 0;
  const clock = db.getKV('clock') || '';
  const fid = memberFaction(name, member);
  const isLeader = pol.factions[fid]?.leader === name;
  const severity = 4 + Math.floor((member.perf ?? 50) / 25) + Math.min(4, pol.purges_used) + (isLeader ? 2 : 0);

  pol.political_capital -= cost;
  pol.purges_used += 1;

  removeMember(cab, name);
  for (const key of Object.keys(pol.appointments)) {
    if (pol.appointments[key] === name) pol.appointments[key] = null;
  }
  pol.purged.push({ name, faction: fid, turn, clock, at: Date.now() });

  const facName = factionDef(fid)?.name || fid;
  const facNameEn = factionDef(fid)?.name_en || fid;
  const influence = { party_core: 3, ss_police: 2 };
  influence[fid] = (influence[fid] || 0) + (isLeader ? -12 : -8);
  const effects = {
    stability: -severity,
    war_support: -2,
    cabinet_stability: -severity,
    efficiency: -Math.max(1, Math.round((member.perf ?? 50) / 40)),
    influence,
    loyalty: { [fid]: isLeader ? -15 : -8 },
  };
  applyEffects(pol, cab, effects);

  let escalation = '';
  if (pol.purges_used >= 3) {
    addStat('国家稳定', -2);
    escalation += ' 连续清洗已让党内人人自危。';
  }
  if (pol.purges_used >= 5) {
    addStat('战争支持', -2);
    pol.factions.wehrmacht.loyalty = clamp(pol.factions.wehrmacht.loyalty - 3);
    escalation += ' 军官团开始公开质疑清洗的边界。';
  }

  recomputeLeaders(pol, cab);
  cab.purges_used = pol.purges_used;

  const text = `元首下令将${member.name}（${member.role || facName}）免职并移交秘密警察。${isLeader ? `「${facName}」失去其领袖。` : ''}${escalation}`;
  const textEn = `The Führer dismisses ${member.name_en || member.name} (${member.role_en || facNameEn}) and hands them to the secret police.${isLeader ? ` The ${facNameEn} loses its leader.` : ''}`;
  record(pol, { turn, clock, type: 'purge', id: name, title: '清洗', title_en: 'Purge', text, text_en: textEn, effects });
  db.setKV('cabinet', cab);
  db.setKV(STATE_KEY, pol);
  insertPoliticalEvent(turn, clock, '内阁清洗', text);

  return {
    ok: true,
    action: 'purge',
    result: {
      name, faction: fid, faction_name: facName, was_leader: isLeader,
      pc_spent: cost, stability_loss: severity, purges_used: pol.purges_used,
      successor: pol.factions[fid]?.leader || null,
    },
    politics: snapshot(),
  };
}

export function appoint(postKey, name) {
  if (!isEnabled()) return { ok: false, status: 409, error: '德国专属政治机制未启用' };
  const spec = POST_SPECS.find(s => s.key === postKey);
  if (!spec) return { ok: false, status: 404, error: `未知内阁岗位：${postKey}` };
  if (postKey === 'fuehrer') return { ok: false, status: 400, error: '元首职位不可任命' };

  const pol = ensureState();
  const cab = getCabinet();
  const idx = pol.reserve.findIndex(c => c.name === name);
  if (idx < 0) return { ok: false, status: 404, error: `候选人 ${name} 不在可任命名单中` };

  const cand = pol.reserve[idx];
  if (!cand.eligible.includes(postKey)) {
    return { ok: false, status: 400, error: `${name} 不具备出任「${spec.title}」的资格` };
  }

  const cost = 10;
  if (pol.political_capital < cost) {
    return { ok: false, status: 400, error: `政治资本不足（任命需要 ${cost}）`, politics: snapshot() };
  }

  const turn = db.getKV('turn') || 0;
  const clock = db.getKV('clock') || '';
  const oldName = pol.appointments[postKey] || null;
  const oldMember = oldName ? (cab.members || []).find(m => m.name === oldName) : null;
  if (oldMember && oldMember.name === name) {
    return { ok: false, status: 400, error: `${name} 已在该岗位` };
  }

  pol.political_capital -= cost;
  pol.reserve.splice(idx, 1);

  if (oldMember) {
    removeMember(cab, oldMember.name);
    pol.reserve.push({
      name: oldMember.name, name_en: oldMember.name_en,
      role: oldMember.role, role_en: oldMember.role_en,
      perf: oldMember.perf, lean: oldMember.lean,
      factionId: memberFaction(oldMember.name, oldMember),
      eligible: [postKey], buff: oldMember.buff || '', buff_en: oldMember.buff_en || '',
    });
  }

  const newMember = {
    name: cand.name, name_en: cand.name_en,
    role: spec.title, role_en: spec.title_en,
    perf: cand.perf, lean: cand.lean, tier: spec.tier,
    factionId: cand.factionId,
    buff: cand.buff || '', buff_en: cand.buff_en || '',
  };
  if (spec.tier === 'national') cab.national.push(newMember);
  else cab.ministers.push(newMember);
  cab.members.push(newMember);
  pol.appointments[postKey] = cand.name;

  const oldFaction = oldMember ? memberFaction(oldMember.name, oldMember) : null;
  const oldPerf = oldMember?.perf ?? 48;
  const perfDelta = (cand.perf ?? 50) - oldPerf;
  const influence = { [cand.factionId]: 5 };
  if (oldFaction) influence[oldFaction] = (influence[oldFaction] || 0) - 4;
  const effects = {
    cabinet_stability: oldMember ? clamp(perfDelta / 8, -4, 4) : 1,
    efficiency: clamp(perfDelta / 10, -3, 3),
    stability: clamp(perfDelta / 20, -2, 2),
    influence,
    loyalty: { [cand.factionId]: 3 },
  };
  const applied = applyEffects(pol, cab, effects);
  recomputeLeaders(pol, cab);

  const text = oldMember
    ? `${cand.name} 接替 ${oldMember.name} 出任「${spec.title}」。${oldFaction === cand.factionId ? '同一派系内部换马。' : '派系版图随之变动。'}`
    : `${cand.name} 被任命为「${spec.title}」，填补了长期空缺。`;
  const textEn = oldMember
    ? `${cand.name_en || cand.name} replaces ${oldMember.name_en || oldMember.name} as ${spec.title_en}.`
    : `${cand.name_en || cand.name} is appointed ${spec.title_en}, filling a long-vacant post.`;
  record(pol, { turn, clock, type: 'appoint', id: postKey, title: '内阁任命', title_en: 'Cabinet Appointment', text, text_en: textEn, effects, applied });
  db.setKV('cabinet', cab);
  db.setKV(STATE_KEY, pol);
  insertPoliticalEvent(turn, clock, '内阁任命', text);

  return {
    ok: true,
    action: 'appoint',
    result: {
      post: postKey, post_title: spec.title, name: cand.name,
      replaced: oldMember?.name || null, pc_spent: cost, effects,
    },
    politics: snapshot(),
  };
}

export function grantCapital(amount) {
  if (!isEnabled()) return null;
  const pol = ensureState();
  pol.political_capital = clamp(pol.political_capital + amount);
  db.setKV(STATE_KEY, pol);
  return pol.political_capital;
}

// ========== 回合结算：政治资本累积 + 自动政治事件 ==========
export function afterTurn({ turn, clock }) {
  if (!isEnabled()) return { enabled: false, events: [] };
  const pol = ensureState();
  const cab = getCabinet();
  const stats = getStats();
  const events = [];

  // 政治资本：每回合随内阁效率增长
  const gain = 5 + Math.round((cab.efficiency ?? 50) / 25);
  pol.political_capital = clamp(pol.political_capital + gain);

  const trigger = TRIGGERS.find(t => {
    const last = pol.auto_used[t.id];
    if (last != null && turn - last < t.cooldown) return false;
    try { return !!t.when(pol, cab, stats); } catch { return false; }
  });

  if (trigger) {
    pol.auto_used[trigger.id] = turn;
    const applied = applyEffects(pol, cab, trigger.effects);
    record(pol, { turn, clock, type: 'auto', id: trigger.id, title: trigger.title, title_en: trigger.title_en, text: trigger.text, text_en: trigger.text_en, effects: trigger.effects, applied });
    insertPoliticalEvent(turn, clock, trigger.title, trigger.text);
    events.push({ date: clock, text: `🏛️ ${trigger.title}：${trigger.text}` });
  }

  recomputeLeaders(pol, cab);
  db.setKV('cabinet', cab);
  db.setKV(STATE_KEY, pol);

  const after = getStats();
  return {
    enabled: true,
    events,
    trigger: trigger?.id || null,
    capital_gain: gain,
    stats: { '国家稳定': after['国家稳定'], '战争支持': after['战争支持'] },
    political_capital: pol.political_capital,
    snapshot: snapshot(),
  };
}

// ========== 注入 LLM 提示词 ==========
export function renderPrompt(lang = 'zh') {
  if (!isEnabled()) return '';
  const s = snapshot();
  if (!s.enabled) return '';
  const EN = lang === 'en';

  const memberNameEn = (name) => (s.cabinet?.members || []).find(m => m.name === name)?.name_en || name;
  const facLines = s.factions.map(f => EN
    ? `- ${f.name_en} (${f.id}): influence ${f.influence}/100, loyalty ${f.loyalty}/100, leader ${f.leader ? memberNameEn(f.leader) : 'none'} — ${f.desc_en}`
    : `- ${f.name}（${f.id}）：影响力 ${f.influence}/100，忠诚 ${f.loyalty}/100，领袖 ${f.leader || '无'}——${f.desc}`
  ).join('\n');

  const posts = s.posts.filter(p => p.holder).map(p => EN
    ? `${p.title_en}=${p.holder_name_en || p.holder}`
    : `${p.title}=${p.holder}`
  ).join(EN ? '; ' : '；');

  const available = s.decisions.filter(d => d.available).map(d => EN ? d.name_en : d.name);
  const recent = s.history.slice(0, 3).map(h => EN
    ? `${h.title_en || h.title}: ${h.text_en || h.text}`
    : `${h.title}：${h.text}`
  ).join(EN ? ' | ' : '；') || (EN ? 'none' : '无');

  if (EN) {
    return `
[German Domestic Politics · Party Factions and Führer Authority]
Political Capital: ${s.political_capital}/100 | National Stability: ${s.stability} | War Support: ${s.war_support} | Cabinet Stability: ${s.cabinet_stability} | Purges: ${s.purges_used}
Party faction influence:
${facLines}
Key appointments: ${posts}
Available political decisions: ${available.join(', ') || 'none'}
Recent political developments: ${recent}

Narrative mandate:
- Events must reflect the influence gap between the factions above. Do NOT invent new party factions.
- Changes in national stability and war support must correspond to political decisions, purges and factional struggles.
- If a faction reaches influence >= 40, narrate its expanding power and the others' counter-moves. If purges >= 2, narrate fear and officer-corps unease.
- Do not execute political decisions the player has not taken; you may foreshadow why they are needed.
`;
  }

  return `
【德国政治 · 党内派系与元首权威】
政治资本 ${s.political_capital}/100｜国家稳定 ${s.stability}｜战争支持 ${s.war_support}｜内阁稳定 ${s.cabinet_stability}｜清洗 ${s.purges_used} 次
党内派系影响力：
${facLines}
关键人事：${posts}
当前可执行政治决策：${available.join('、') || '无'}
最近政治动向：${recent}

叙事要求：
- 剧情必须体现上述派系影响力差异，不要凭空发明新的党内派系。
- 国家稳定与战争支持的涨落，要与政治决策、清洗和派系博弈对应。
- 某派系影响力 ≥ 40 时，写出其扩张权势及其他派系的反制；清洗 ≥ 2 次时，写出恐惧氛围与军官团的不安。
- 玩家未执行的政治决策不要替玩家执行，可以铺垫其必要性。
`;
}
