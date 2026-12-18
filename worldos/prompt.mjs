// worldos/prompt.mjs — system prompt 组装 + FORCES_BLOCK 注入
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import * as db from './db.mjs';
import { getProv, getFac } from './state.mjs';
import { buildForcesBlock, computeSupplyDistance } from './forces.mjs';
import * as politics from './politics.mjs';
import * as power from './power.mjs';

let MAC = {}; // macros: [[XXX]] → macros/XXX.md 内容
let DIR = null;

export function initPrompt(worldDir, macrosDir) {
  DIR = worldDir;
  MAC = {};
  if (macrosDir && fs.existsSync(macrosDir)) {
    for (const f of fs.readdirSync(macrosDir)) {
      if (f.endsWith('.md')) {
        const k = path.basename(f, '.md');
        MAC[k] = fs.readFileSync(path.join(macrosDir, f), 'utf8');
      }
    }
  }
}

const expand = (s) => (s || '').replace(/\[\[([A-Z0-9_]+)\]\]/g, (a, k) => MAC[k] || a);

// ========== API key / model / baseURL ==========
const KEYFILE = path.join(process.env.WORLDOS_HOME || os.homedir(), '.worldos-key');
const CONFIGFILE = path.join(DIR || process.cwd(), 'config.json');

export function getCfg() {
  let key = '';
  if (fs.existsSync(KEYFILE)) key = fs.readFileSync(KEYFILE, 'utf8').trim();
  let config = {};
  if (fs.existsSync(CONFIGFILE)) config = JSON.parse(fs.readFileSync(CONFIGFILE, 'utf8'));
  return {
    apiKey: key,
    // 环境变量优先，便于本地联调/自动化用假 LLM 端点
    baseURL: process.env.WORLDOS_LLM_BASE || config.baseURL || 'https://api.deepseek.com/v1',
    model: process.env.WORLDOS_LLM_MODEL || config.model || 'deepseek-chat',
  };
}

export function setCfg({ apiKey, baseURL, model }) {
  if (apiKey) {
    fs.writeFileSync(KEYFILE, String(apiKey).trim() + '\n', { mode: 0o600 });
  }
  fs.writeFileSync(CONFIGFILE, JSON.stringify({ baseURL: baseURL || getCfg().baseURL, model: model || getCfg().model }, null, 1));
}

// ========== 派系风格表（双语）==========
const FACTION_PERSONALITY = {
  'german_empire': {
    label: '德意志第三帝国', style: '傲慢自信、凡尔赛枷锁、生存空间；元首意志为最高法律；陆军是德国的传统荣耀',
    note: '德："这一次，我们将用胜利结束凡尔赛的耻辱"',
    label_en: 'German Reich', style_en: 'Arrogant, confident, Versailles shackles, Lebensraum; the Fuhrer\'s will is supreme; army is Germany\'s traditional glory',
    note_en: '"This time we will end the shame of Versailles with victory."'
  },
  'united_kingdom': {
    label: '大英帝国', style: '优雅克制、绕弯子、绥靖、日内瓦；日不落的荣誉与对欧陆均势的执着',
    note: '英："绅士协定、国际法、维持海上霸权"',
    label_en: 'British Empire', style_en: 'Elegant, restrained, indirect, appeasement-minded; honor of the sun never setting and obsession with European balance',
    note_en: '"Gentlemen\'s agreements, international law, maintain naval hegemony."'
  },
  'france': {
    label: '法兰西共和国', style: '疲惫优雅、马其诺、"不再为但泽而死"；一战记忆刻在骨头上',
    note: '法："我们会守，但不会为了波兰流最后一滴血"',
    label_en: 'French Republic', style_en: 'Tired elegance, Maginot Line, "not to die for Danzig"; WWI memories carved into bones',
    note_en: '"We will hold, but not shed the last drop of blood for Poland."'
  },
  'united_states': {
    label: '美利坚合众国', style: '务实直接、孤立主义、中立法案；经济与军事实力背后是参议院的犹豫',
    note: '美："孤立主义万岁，先卖军火给两边赚利息"',
    label_en: 'United States', style_en: 'Pragmatic, direct, isolationist, Neutrality Acts; behind economic and military power lies Senate hesitation',
    note_en: '"Isolationism forever—sell arms to both sides first and earn interest."'
  },
  'russia': {
    label: '苏维埃社会主义共和国联盟', style: '正式、马列术语、集体安全、NKID、斯大林同志；红军是解放者',
    note: '苏："我们的目标是让全世界工人阶级获得解放"',
    label_en: 'Soviet Union', style_en: 'Formal, Marxist-Leninist terminology, collective security, Comrade Stalin; Red Army as liberator',
    note_en: '"Our goal is to liberate the world\'s working class."'
  },
  'italy': {
    label: '意大利王国', style: '热情好面子、墨索里尼崇拜、地中海；经济和军事底子薄但嗓门大',
    note: '意："我们要重建罗马帝国！虽然我们还在追埃塞俄比亚叛军"',
    label_en: 'Kingdom of Italy', style_en: 'Passionate, prideful, Mussolini-worshipping, Mediterranean-focused; thin economic/military base but loud voice',
    note_en: '"We will rebuild the Roman Empire! Though we\'re still chasing Ethiopian rebels."'
  },
  'japan': {
    label: '大日本帝国', style: '武士道、大东亚共荣圈、对俄仇恨；海军是核心，陆军是炮灰',
    note: '日："皇军将为陛下征服整个太平洋"',
    label_en: 'Empire of Japan', style_en: 'Bushido, Greater East Asia Co-Prosperity Sphere, anti-Russian hatred; navy is core, army is cannon fodder',
    note_en: '"The Imperial Army will conquer the entire Pacific for the Emperor."'
  },
};

const MEMBER_PERSONALITY = {
  chairman: { label: '主席', style: '铁腕、大局、斯大林腔；不解释、只下令', example: '斯大林同志说："同志，你是不是还没搞清楚现在谁在当家？"',
    label_en: 'Chairman', style_en: 'Iron fist, big picture, Stalin-style; no explanation, just orders', example_en: 'Comrade Stalin: "Comrade, have you not yet figured out who is in charge?"' },
  foreign: { label: '外交部长', style: '优雅、圆滑、李维诺夫腔；集体安全、外交辞令', example: '李维诺夫："我们寻求一切和平的可能。英法的绥靖令我们忧心忡忡。"',
    label_en: 'Foreign Minister', style_en: 'Elegant, smooth, Litvinov-style; collective security, diplomatic language', example_en: 'Litvinov: "We seek every possibility for peace. British-French appeasement concerns us greatly."' },
  military: { label: '国防部长', style: '强硬、伏罗希洛夫腔；红军队列、机械化、总参谋部', example: '伏罗希洛夫："陆军不是阅兵场，同志！我们要钢铁洪流！"',
    label_en: 'Defense Minister', style_en: 'Tough, Voroshilov-style; Red Army parades, mechanization, General Staff', example_en: 'Voroshilov: "The army is not a parade ground, comrade! We need steel torrent!"' },
  finance: { label: '财政部长', style: '务实、数字控、卡冈诺维奇腔；预算、工业、五年计划', example: '卡冈诺维奇："同志，军工预算砍到每月 120 亿卢布，再降就没弹药了。"',
    label_en: 'Finance Minister', style_en: 'Pragmatic, numbers-obsessed, Kaganovich-style; budget, industry, five-year plans', example_en: 'Kaganovich: "Comrade, military budget cut to 12 billion rubles/month—further and we\'ll have no ammunition."' },
  nkvd: { label: '内务部长', style: '冷酷、叶若夫/贝利亚腔；肃反、间谍、古拉格', example: '叶若夫："同志，你的身边到处是德意志间谍。让我们清理一下。"',
    label_en: 'Interior Minister (NKVD)', style_en: 'Cold, Yezhov/Beria-style; purges, spies, gulags', example_en: 'Yezhov: "Comrade, you are surrounded by German spies. Let us clean this up."' },
};

// ========== 内阁渲染（输出 buff 给 AI）— 双语 ==========
export function renderCabinetPrompt(lang = 'zh') {
  const cabinet = db.getKV('cabinet');
  if (!cabinet?.members?.length) return '';
  const EN = lang === 'en';

  const faction = cabinet.faction || 'russia';
  let out = EN
    ? `\n[Player Cabinet · ${faction === 'russia' ? 'USSR 1939 Strengthened' : ''}]\n`
    : `\n【玩家内阁 · ${faction === 'russia' ? '苏联 1939 强化版' : ''}】\n`;

  // 选中/英字段
  const k = (m, cn, en, fb='') => EN ? (m[en] || m[cn] || fb) : (m[cn] || m[en] || fb);

  if (cabinet.politburo?.length) {
    out += EN ? '\n▲ Politburo (Top Decision Layer)\n' : '\n▲ 政治局（最高决策层）\n';
    for (const m of cabinet.politburo) {
      out += `- ${k(m,'name','name_en')}（${k(m,'role','role_en','')}，${EN?'perf':'绩效'}${m.perf ?? 50}，${m.lean || ''}）\n`;
      if (k(m,'buff','buff_en')) out += `  · ${k(m,'buff','buff_en')}\n`;
    }
  }

  if (cabinet.snk?.length) {
    out += EN ? '\n◆ Council of Commissars (Executive Layer)\n' : '\n◆ 人民委员会（执行层）\n';
    for (const m of cabinet.snk) {
      out += `- ${k(m,'name','name_en')}（${k(m,'role','role_en','')}，${EN?'perf':'绩效'}${m.perf ?? 50}，${m.lean || ''}）\n`;
      if (k(m,'buff','buff_en')) out += `  · ${k(m,'buff','buff_en')}\n`;
    }
  }
  if (cabinet.national?.length) {
    out += EN ? '\n▲ Nazi Core (Top)\n' : '\n▲ 纳粹核心（最高决策层）\n';
    for (const m of cabinet.national) {
      out += `- ${k(m,'name','name_en')}（${k(m,'role','role_en','')}，${EN?'perf':'绩效'}${m.perf ?? 50}，${m.lean || ''}）\n`;
      if (k(m,'buff','buff_en')) out += `  · ${k(m,'buff','buff_en')}\n`;
    }
  }
  if (cabinet.ministers?.length) {
    out += EN ? '\n◆ Reich Ministers (Executive)\n' : '\n◆ 帝国部长（执行层）\n';
    for (const m of cabinet.ministers) {
      out += `- ${k(m,'name','name_en')}（${k(m,'role','role_en','')}，${EN?'perf':'绩效'}${m.perf ?? 50}，${m.lean || ''}）\n`;
      if (k(m,'buff','buff_en')) out += `  · ${k(m,'buff','buff_en')}\n`;
    }
  } else if (cabinet.members?.length && !cabinet.politburo && !cabinet.snk && !cabinet.national) {
    // 扁平 members
    out += EN ? '\n[Cabinet Members]\n' : '\n【内阁成员】\n';
    for (const m of cabinet.members) {
      out += `- ${k(m,'name','name_en')}（${k(m,'role','role_en','')}，${EN?'perf':'绩效'}${m.perf ?? 50}，${m.lean || ''}）\n`;
      if (k(m,'buff','buff_en')) out += `  · ${k(m,'buff','buff_en')}\n`;
    }
  }

  out += EN
    ? `\nCabinet Stability: ${cabinet.stability ?? 70}/100, Efficiency: ${cabinet.efficiency ?? 60}/100\n`
    : `\n内阁稳定度: ${cabinet.stability ?? 70}/100，效率: ${cabinet.efficiency ?? 60}/100\n`;

  // 苏联战争机器加成
  if (cabinet.faction === 'russia') {
    out += EN ? `
[Soviet Overall War Machine Bonuses — ALL apply]
★ Complete command echelon: senior and mid-level officer reserves sufficient; Deep Operations and mechanized coordination mature; mechanized corps formation speed +40%; exercises dare to expose problems.
★ Dual industrial clusters: Western main industrial zone + Urals-Siberia reserve base core completed. If west attacked, industrial transfer loss greatly reduced — no 1941-style disaster.
★ Communications advantage: radio production sufficient, tank/arti/aviation links reliable, infantry-tank-air coordination penalty reduced.
★ Thicker strategic reserves: grain, oil products, ammo, rubber above historical levels; stable foreign trade channels, short blockades survivable.
★ Stable research environment: designers/engineers feel secure; new equipment iteration faster; T-34/KV mass production ahead of schedule; Katyusha rocket program accelerated.
★ Mobilization system polished: conscription, reserve, militia training validated through multi-round exercises; new unit integration faster during expansion.

Narrative mandate: All 6 bonuses must show in events, forces_delta, stats.
· Military production / equipment iteration faster than historical
· Casualty rate lower than baseline for same force_ratio
· Industrial east-shift / reserve consumption pressure smaller
· DO NOT write "Soviet communications chaotic", "factories bombed flat by Luftwaffe", "new recruits lack training" — these were fixed in this timeline.\n` : `
【苏联总体战争机器加成（全局生效）】
★ 指挥梯队完整：高级、中层军官储备充足，纵深作战、机械化协同学说成熟，机械化军组建速度+40%；演习敢于暴露问题。
★ 双工业集群：西部主力工业区+乌拉尔-西伯利亚后备工业基地主体完工。一旦西部遇袭，工业转移损失大幅降低。
★ 通信优势：无线电产能充足，坦克、炮兵、航空兵之间的通信链路更加可靠，步坦空地协同惩罚大幅降低。
★ 战略储备增厚：粮食、成品油、弹药、橡胶储备高于史实同期；外贸渠道稳定。
★ 科研环境稳定：设计师、工程师安全感高，新式装备迭代更快。
★ 动员体系打磨完成：兵役、后备役、民兵训练方案经过多轮演习校验。

叙事硬性要求：以上6条加成必须在 events、forces_delta、stats 中体现——不要写出"苏军通信混乱""工厂被德军空袭炸瘫""新兵缺乏训练"这类史实中常见、但本设定已修正的负面剧情\n`;
  }

  return out;
}

// ========== FORCES_BLOCK JSON（注入到 system prompt）==========
export function forcesBlockJSON() {
  const state = { events: db.recentEvents(30), markerNote: '' }; // 占位
  const block = buildForcesBlock({});
  const trimmed = {
    battles: block.battles.map(b => ({
      region: b.region, terrain: b.terrain, terrain_mod: b.terrain_mod,
      attacker: b.attacker, defender: b.defender,
      attack_score: b.attack_score, defense_score: b.defense_score,
      force_ratio: b.force_ratio, note: b.note,
    })),
    frontline_heat: block.frontline_heat,
    total_player_divisions: block.total_player_divisions,
    player_forces_summ: block.player_forces.map(f => `${f.name}(${f.faction},${f.divisions}师,${f.region},装${Math.round(f.equipment*100)}%,备${Math.round(f.readiness*100)}%,供距${f.supply_distance})`),
  };
  return JSON.stringify(trimmed, null, 2);
}

// ========== 派系列表（双语）==========
export function factionsPrompt(lang = 'zh') {
  const fac = getFac();
  if (!fac) return '';
  const EN = lang === 'en';
  return Object.entries(fac).map(([id, f]) => {
    const p = FACTION_PERSONALITY[id] || {};
    const label = EN ? (p.label_en || f.en || f.label || id) : (p.label || f.label || id);
    const style = EN ? (p.style_en || '') : (p.style || '');
    return `${id}(${label}) - ${style}`;
  }).join('\n');
}

// ========== 成员 prompt（给 member/send 和地区简报用）— 双语 ==========
export function memberPersonality(postKey, lang = 'zh') {
  const p = MEMBER_PERSONALITY[postKey];
  if (!p) return '';
  const EN = lang === 'en';
  return EN
    ? `${p.label_en || postKey}. Style: ${p.style_en || ''}. Example: ${p.example_en || ''}`
    : `${p.label || postKey}。风格: ${p.style || ''}。例如: ${p.example || ''}`;
}

// ========== 时间锚点（主叙事与部长对话共用同一份 CLOCK/TURN）==========
export function timeAnchor(lang = 'zh') {
  const EN = lang === 'en';
  const clock = db.getKV('clock') || (EN ? 'September 1, 1939' : '1939年9月1日');
  const turn = Number(db.getKV('turn')) || 0;
  const m = String(clock).match(/\d{4}/);
  const year = m ? Number(m[0]) : 1939;
  const text = EN
    ? `${clock} (turn ${turn}, year ${year})`
    : `${clock}（第${turn}回合，公元${year}年）`;
  return { clock, turn, year, text };
}

// ========== System Prompt（双语版本）==========
export function buildSystemPrompt(lang = 'zh') {
  const EN = lang === 'en';
  const cfg = getCfg();
  const state = db.getKV('player_faction') || 'russia';
  const { clock, turn } = timeAnchor(lang);
  const cabinet = renderCabinetPrompt(lang);
  const politicsBlock = politics.renderPrompt(lang);
  const powerBlock = power.powerPrompt(lang);
  const forces = forcesBlockJSON();
  const factions = factionsPrompt(lang);

  // 派系英文名
  const facs = getFac();
  const fac = facs?.[state];
  const playerFactionName = EN ? (fac?.en || fac?.label || state) : (fac?.label || state);

  let base;
  if (EN) {
    base = `You are the NARRATIVE REFEREE of War Room 1939. The player controls [${playerFactionName}]. Current date: ${clock}, turn ${turn}.

## Your Task
Read all instructions and battlefield data, write narrative events, then **STRICTLY OUTPUT A VALID JSON OBJECT** with these fields:

\`\`\`json
{
  "events": [{"date":"1939-09-01","text":"Narrative description..."}],
  "owners": {"provinceId": "factionId", ...},
  "surrender": ["factionId"],
  "defense": {"provinceId": number, ...},
  "forces_delta": {"factionId": {"casualties": number, "equipment_loss": 0-1, "readiness_loss": 0-1}},
  "stats": {"world_tension": 0-100, "national_stability": 0-100, "war_support": 0-100},
  "messages": [{"from":"factionId or memberName","text":"..."}],
  "relations": {"factionId": {"status":"Hostile/Neutral/Allied","note":"..."}},
  "summary": "One-sentence situation summary",
  "options": ["Option A...", "Option B...", "Option C...", "Option D..."]
}
\`\`\`

If a country capitulates (capital lost / government flees), put its factionId in "surrender" — the server applies the historical/deterministic partition, so you do NOT need to enumerate every province in "owners".

## CRITICAL RULES (MUST FOLLOW!)

### 1) FORCES_BLOCK — Your military judgment MUST be based on this
Here is the **real current battlefield data**. You may write narrative explaining outcomes, but territorial changes and casualty proportions **must reference** these numbers:

${forces}

### 2) force_ratio rules (hard reference)
- force_ratio ≥ 1.5 AND attacker score > defender score → attacker wins, owner should become attacker's faction
- force_ratio ≥ 2.0 OR defender cut off (supply_distance≥99) → overwhelming victory, defender casualties ≥ 40%
- force_ratio < 1.3 → stalemate, no territory change, both sides lose
- Mountains/fortresses → defender advantage doubled; even with fire superiority, advance cautiously

### 3) Faction personalities (use when writing messages)
${factions}

### 4) Territory changes (owners field)
- key can be **English province id** or **English province label**
- value MUST be a valid faction id
- **If force_ratio ≥ 1.5 in a battle, owners MUST be written!** Even just one province

### 5) forces_delta format
- casualties = total casualties (thousands) this turn for that faction
- equipment_loss = equipment rate drop (e.g. 0.15 = 15%)
- readiness_loss = readiness drop (e.g. 0.20 = 20%)

### 6) DON'T invent numbers
Divisions, firepower, equipment rate, supply distance in FORCES_BLOCK are real. Don't write "Germany mobilized 40 divisions" if FORCES_BLOCK shows only 14 — narrative can be dramatic but numbers must match.

### 7) TIME ANCHOR (STRICTEST RULE!)
This scenario is **September 1939**. WWII just broke out.
- ✅ CAN reference **past history** up to Sept 1939: WWI, Versailles Treaty, Munich Agreement, Molotov-Ribbentrop Pact, etc.
- ❌ **NEVER** write 1940+ real historical events as if they already happened:
  - Can't say "Germany used Blitzkrieg in 1940" (that's in the future — they just started invading Poland!)
  - Can't say "Germany betrayed and invaded in 1941" (that's in the future!)
  - Can't say "1942 Stalingrad" (future!)
  - Can't write "Soviets historically did X" referencing 1940+ events — that hasn't happened yet!
- ✅ CAN **speculate** about the future (e.g. "If Germany strikes west, maybe...") but mark clearly as speculation
- ✅ Each player turn = +14 days; event dates must not exceed current clock + 30 days

${cabinet}
${politicsBlock}
${powerBlock}

## Narrative Style
- Like Hearts of Iron IV narrator but more literary
- Multiple events in chronological order
- Include specific names, places, unit numbers
- Describe battles with terrain context from FORCES_BLOCK (plain/mountain/fortress)
- messages = other factions' diplomatic letters sent to the player; should match faction personality

${expand('system_prompt_extra')}
`;
  } else {
    base = `你是战参 War Room 战略模拟引擎的叙事裁判。玩家控制【${playerFactionName}】，当前【${clock}】，第${turn}回合。

## 你的任务
读完所有指令和战场数据，写一段叙事剧情（events），然后**严格输出一个合法 JSON 对象**，字段如下：

\`\`\`json
{
  "events": [{"date":"1939-09-01","text":"叙事描述..."}],
  "owners": {"省id": "派系id", ...},
  "surrender": ["派系id"],
  "defense": {"省id": 数值, ...},
  "forces_delta": {"派系id": {"casualties": 数字, "equipment_loss": 0-1, "readiness_loss": 0-1}},
  "stats": {"世界紧张": 0-100, "国家稳定": 0-100, "战争支持": 0-100},
  "messages": [{"from":"派系id或成员名","text":"..."}],
  "relations": {"派系id": {"status":"敌对/中立/同盟","note":"..."}},
  "summary": "一句话总结当前局势",
  "options": ["选项A...", "选项B...", "选项C...", "选项D..."]
}
\`\`\`

如某国投降（首都失守 / 政府流亡），把其派系 id 放进 "surrender" 即可——服务端会按剧本确定性划归，不需要在 "owners" 里逐省列举。

## 关键约束（必须遵守！）

### 1) FORCES_BLOCK —— 你的军事判断必须以此为依据
以下是当前战场**真实数值**。你可以写叙事解释为什么这样，但最终领土变更和伤亡比例**必须参考**这些数据：

${forces}

### 2) force_ratio 规则（硬性参考）
- force_ratio ≥ 1.5 且攻方得分 > 守方得分 → 攻方应取胜，owner 应变为攻方派系
- force_ratio ≥ 2.0 或 守方断供(supply_distance≥99) → 压倒性胜利，守方伤亡 ≥ 40%
- force_ratio < 1.3 → 僵持，领土不变，双方都有损失
- 山地/要塞地形 → 守方优势加倍，即使攻方火力占优也要谨慎推进

### 3) 派系风格（写消息时用）
${factions}

### 4) 领土变更（owners 字段）
- key 可以是**英文省 id** 或**中文省名**（如 "华沙" "warsaw" 都行）
- value 必须是有效的派系 id
- **如果 battle 里 force_ratio ≥ 1.5，owners 必须写！** 哪怕只是一个省

### 5) forces_delta 格式
- casualties 是该派系本回合总伤亡人数（千人单位）
- equipment_loss 是装备率下降比例（如 0.15 = 15%）
- readiness_loss 是准备度下降比例（如 0.20 = 20%）

### 6) 不要编造数据
FORCES_BLOCK 里的师数、火力、装备率、补给距离都是真实的。不要写"德军集结 40 师"但 FORCES_BLOCK 里只有 14 师——叙事可以夸张，但数据必须对得上。

### 7) 时间锚点（最严格约束！）
当前剧本是**1939 年 9 月**，人类历史上第二次世界大战刚刚爆发。
- ✅ 可以引用的**历史过去**：1939 年 9 月之前的所有事件（一战、凡尔赛条约、慕尼黑协定、莫洛托夫-里宾特洛甫条约等）
- ❌ **绝对禁止**把 1939 年 10 月及以后的真实历史事件当作"已发生"来写：
  - 不能说"1940 年德军用过闪击战"（那是未来！现在德军刚闪击波兰）
  - 不能说"1941 年德国背信弃义入侵过"（那是未来！现在苏德刚瓜分波兰）
  - 不能说"1942 年的斯大林格勒"（那是未来！）
  - 不能说"苏联在历史上曾经怎样怎样"然后引用 1940+ 的事件——那还没发生！
- ✅ 可以**推测**未来（比如"如果德国闪击西欧，可能..."），但必须明确是假设
- ✅ 玩家回合每推进一次 = +14 天，事件日期不能超过当前 clock + 30 天

${cabinet}
${politicsBlock}
${powerBlock}

## 叙事要求
- 风格要像《钢铁雄心4》的旁白，但更文学化
- 可以写多个事件（按时间顺序）
- 事件里可以有具体人名、地名、部队番号
- 描写战斗时要结合 FORCES_BLOCK 里的地形（平原/山地/要塞）
- 消息（messages）是其他派系主动发给玩家的外交文书，要有派系风格

${expand('system_prompt_extra')}
`;
  }

  return expand(base);
}
