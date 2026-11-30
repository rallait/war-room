// worldos/prompt.mjs — system prompt 组装 + FORCES_BLOCK 注入
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import * as db from './db.mjs';
import { getProv, getFac } from './state.mjs';
import { buildForcesBlock, computeSupplyDistance } from './forces.mjs';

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
    baseURL: config.baseURL || 'https://api.deepseek.com/v1',
    model: config.model || 'deepseek-chat',
  };
}

export function setCfg({ apiKey, baseURL, model }) {
  if (apiKey) {
    fs.writeFileSync(KEYFILE, String(apiKey).trim() + '\n', { mode: 0o600 });
  }
  fs.writeFileSync(CONFIGFILE, JSON.stringify({ baseURL: baseURL || getCfg().baseURL, model: model || getCfg().model }, null, 1));
}

// ========== 派系风格表 ==========
const FACTION_PERSONALITY = {
  'german_empire': { label: '德意志帝国', style: '傲慢自信、凡尔赛枷锁、生存空间；元首意志为最高法律；陆军是德国的传统荣耀', note: '德："这一次，我们将用胜利结束凡尔赛的耻辱"' },
  'united_kingdom': { label: '大英帝国', style: '优雅克制、绕弯子、绥靖、日内瓦；日不落的荣誉与对欧陆均势的执着', note: '英："绅士协定、国际法、维持海上霸权"' },
  'france': { label: '法兰西共和国', style: '疲惫优雅、马其诺、"不再为但泽而死"；一战记忆刻在骨头上', note: '法："我们会守，但不会为了波兰流最后一滴血"' },
  'united_states': { label: '美利坚合众国', style: '务实直接、孤立主义、中立法案；经济与军事实力背后是参议院的犹豫', note: '美："孤立主义万岁，先卖军火给两边赚利息"' },
  'russia': { label: '苏维埃俄国', style: '正式、马列术语、集体安全、NKID、斯大林同志；红军是解放者', note: '苏："我们的目标是让全世界工人阶级获得解放"' },
  'italy': { label: '意大利', style: '热情好面子、墨索里尼崇拜、地中海；经济和军事底子薄但嗓门大', note: '意："我们要重建罗马帝国！虽然我们还在追埃塞俄比亚叛军"' },
  'japan': { label: '大日本帝国', style: '武士道、大东亚共荣圈、对俄仇恨；海军是核心，陆军是炮灰', note: '日："皇军将为陛下征服整个太平洋"' },
  'austro_hungarian_empire': { label: '奥匈帝国', style: '腐朽垂死、民族矛盾、哈布斯堡血统；军队拼凑、经济停滞', note: '奥："我们之所以还没崩，只是因为没人想第一个动手"' },
};

const MEMBER_PERSONALITY = {
  chairman: { label: '主席', style: '铁腕、大局、斯大林腔；不解释、只下令', example: '斯大林同志说："同志，你是不是还没搞清楚现在谁在当家？"' },
  foreign: { label: '外交人民委员', style: '优雅、圆滑、李维诺夫腔；集体安全、外交辞令', example: '李维诺夫："我们寻求一切和平的可能。英法的绥靖令我们忧心忡忡。"' },
  military: { label: '军事人民委员', style: '强硬、伏罗希洛夫腔；红军队列、机械化、总参谋部', example: '伏罗希洛夫："陆军不是阅兵场，同志！我们要钢铁洪流！"' },
  finance: { label: '财政人民委员', style: '务实、数字控、卡冈诺维奇腔；预算、工业、五年计划', example: '卡冈诺维奇："同志，军工预算砍到每月 120 亿卢布，再降就没弹药了。"' },
  nkvd: { label: '内务人民委员', style: '冷酷、叶若夫/贝利亚腔；肃反、间谍、古拉格', example: '叶若夫："同志，你的身边到处是德意志间谍。让我们清理一下。"' },
};

// ========== 内阁渲染（输出 buff 给 AI） ==========
export function renderCabinetPrompt() {
  const cabinet = db.getKV('cabinet');
  if (!cabinet?.members?.length) return '';

  const faction = cabinet.faction || 'russia';
  let out = `\n【玩家内阁 · ${faction === 'russia' ? '苏联 1939 强化版' : ''}】\n`;

  if (cabinet.politburo?.length) {
    out += '\n▲ 政治局（最高决策层）\n';
    for (const m of cabinet.politburo) {
      out += `- ${m.name}（${m.role || m.post || ''}，绩效${m.perf ?? 50}，${m.lean || '平衡'}）\n`;
      if (m.buff) out += `  · ${m.buff}\n`;
    }
  }

  if (cabinet.snk?.length) {
    out += '\n◆ 人民委员会（执行层）\n';
    for (const m of cabinet.snk) {
      out += `- ${m.name}（${m.role || m.post || ''}，绩效${m.perf ?? 50}，${m.lean || '平衡'}）\n`;
      if (m.buff) out += `  · ${m.buff}\n`;
    }
  } else if (cabinet.members?.length) {
    // 兼容旧格式（德/英/法扁平 members）
    out += '\n【内阁成员】\n';
    for (const m of cabinet.members) {
      out += `- ${m.name}（${m.role || m.post || ''}，绩效${m.perf ?? 50}，${m.lean || '平衡'}）\n`;
      if (m.buff) out += `  · ${m.buff}\n`;
    }
  }

  out += `\n内阁稳定度: ${cabinet.stability ?? 70}/100，效率: ${cabinet.efficiency ?? 60}/100\n`;

  // ========== 全局战争机器加成（针对苏联，其他派系无此段落）==========
  if (cabinet.faction === 'russia') {
    out += `\n【苏联总体战争机器加成（全局生效）】
★ 指挥梯队完整：高级、中层军官储备充足，纵深作战、机械化协同学说成熟，机械化军组建速度+40%；演习敢于暴露问题，不会隐瞒缺陷。
★ 双工业集群：西部主力工业区+乌拉尔-西伯利亚后备工业基地主体完工。一旦西部遇袭，工业转移损失大幅降低，不会出现1941年大量工厂来不及搬迁的灾难。
★ 通信优势：无线电产能充足，坦克、炮兵、航空兵之间的通信链路更加可靠，步坦空地协同的惩罚大幅降低。
★ 战略储备增厚：粮食、成品油、弹药、橡胶储备高于史实同期；外贸渠道稳定，短期封锁扛得住。
★ 科研环境稳定：设计师、工程师安全感高，新式装备迭代更快，T-34、KV量产时间提前，火箭炮项目（喀秋莎）研发加速。
★ 动员体系打磨完成：兵役、后备役、民兵训练方案经过多轮演习校验，扩军的时候新兵整合速度更快。

叙事硬性要求：以上6条加成必须在后续回合的 events、forces_delta、stats 中体现——
  · 军工生产/装备迭代速度快于史实
  · 部队伤亡率低于同等 force_ratio 下的基准值
  · 工业东迁/储备消耗压力更小
  · 不要写出"苏军通信混乱""工厂被德军空袭炸瘫""新兵缺乏训练"这类史实中常见、但本设定已修正的负面剧情\n`;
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

// ========== 派系列表（给 LLM 参考）==========
export function factionsPrompt() {
  const fac = getFac();
  if (!fac) return '';
  return Object.entries(fac).map(([id, f]) => {
    const p = FACTION_PERSONALITY[id] || { label: f.label, style: '' };
    return `${id}(${p.label}) - ${p.style}`;
  }).join('\n');
}

// ========== System Prompt ==========
export function buildSystemPrompt() {
  const cfg = getCfg();
  const state = db.getKV('player_faction') || 'russia';
  const clock = db.getKV('clock') || '1939年9月1日';
  const turn = db.getKV('turn') || 0;
  const cabinet = renderCabinetPrompt();
  const forces = forcesBlockJSON();
  const factions = factionsPrompt();

  let base = `你是战参 War Room 战略模拟引擎的叙事裁判。玩家控制【${state}】，当前【${clock}】，第${turn}回合。

## 你的任务
读完所有指令和战场数据，写一段叙事剧情（events），然后**严格输出一个合法 JSON 对象**，字段如下：

\`\`\`json
{
  "events": [{"date":"1939-09-01","text":"叙事描述..."}],
  "owners": {"省id": "派系id", ...},
  "defense": {"省id": 数值, ...},
  "forces_delta": {
    "派系id": {"casualties": 数字, "equipment_loss": 0-1, "readiness_loss": 0-1}
  },
  "stats": {"世界紧张": 0-100, "国家稳定": 0-100, "战争支持": 0-100},
  "messages": [{"from":"派系id或成员名","text":"..."}],
  "relations": {"派系id": {"status":"敌对/中立/同盟","note":"..."}},
  "summary": "一句话总结当前局势",
  "options": ["选项A...", "选项B...", "选项C...", "选项D..."]
}
\`\`\`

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

## 叙事要求
- 风格要像《钢铁雄心4》的旁白，但更文学化
- 可以写多个事件（按时间顺序）
- 事件里可以有具体人名、地名、部队番号
- 描写战斗时要结合 FORCES_BLOCK 里的地形（平原/山地/要塞）
- 消息（messages）是其他派系主动发给玩家的外交文书，要有派系风格

${expand('system_prompt_extra')}
`;

  return expand(base);
}
