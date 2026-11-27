# 战参 · War Room 1939

> 1939年9月1日，德军越过但泽走廊。总参谋部收到里宾特洛甫的最新照会——战争已无法避免。同志，这是你收到的第一份战参简报。

一款基于 LLM 的二战欧洲战略模拟引擎。玩家选择一个主要大国（苏联 / 德国 / 英国 / 法国），在 AI 叙事裁判的主持下，以回合制做出军事、外交、内阁决策。完整军事系统 + 内阁双层结构 + 实时故事流。

---

## ✨ 核心特性

### 🎯 完整军事系统
- **部队池 / 集群编组**：22 个初始集群（集团军群级），含装甲、步兵、空军、舰队
- **调动 / 模拟 / 损失估算**：基于地形、装备率、准备度、兵力比的战斗推演
- **force_ratio 自动领土变更**：AI 给的 owners 字段缺失时，后端按兵力比强制兜底
- **邻接图 + BFS 最短路径**：152/385 省跨国界邻接

### 🏛️ 内阁双层结构（苏联专属）
- **政治局**（最高决策层）：10 人，每人带专属 buff（如"双工业集群"+20% 生产）
- **人民委员会**（执行层）：8 人，含外交、国防、内务、财经等人民委员
- **6 条全局战争机器加成**：指挥梯队 / 双工业集群 / 通信优势 / 战略储备 / 科研环境 / 动员体系
- 点击任意成员可进入私信抽屉，AI 会以该角色的口吻回复并更新绩效

### 🤖 AI 叙事裁判
- 强制 JSON 输出契约（`events` / `owners` / `relations` / `messages` / `options`）
- 失败兜底：解析失败时自动退回原文本 + 保持领土不变
- 内阁 buff 注入 prompt：AI 会按 buff 逻辑产生剧情分支
- **硬性禁令**：AI 禁止输出"苏军通信混乱"这类史实负面剧情

### 🗺️ 385 省欧洲地图
- 2400×1410 viewBox SVG 矢量地图
- 覆盖欧洲 + 中东 + 北非（含波兰、波罗的海、巴尔干、高加索）
- 拖动 / 缩放 / 点击省份弹军事简报

### 🎨 钢铁雄心 HUD 美术风
- 切角金属面板 + 琥珀数据色 + 铁蓝辅助线
- 等宽终端字体 + 大写字母间距标题
- 深灰底 `#0d1017` / 琥珀 `#c89a3f` / 铁蓝 `#3d7a9e`

### ⚔️ 回合制 + 外交 + 命令队列
- 玩家下达命令 → 结束回合 → AI 输出剧情 + 领土变更 + 建议选项
- 外交系统：给其他派系写私信，AI 以对方领导人口吻回复
- 命令队列：可预排多条指令，回合结束自动执行
- 被动来信：AI 主动触发的外交事件

---

## 🎮 四国可玩

| 国家 | 初始省份 | 内阁规模 | 特色 |
|---|---|---|---|
| 🇷🇺 苏联 | 55 | 政治局 10 + 人民委员会 8 | 双工业集群 / 动员体系 / 战略储备 |
| 🇩🇪 德国 | 33 | 5 人 | 装甲闪击 / 工业优势 |
| 🇬🇧 英国 | 48 | 5 人 | 海上霸权 / 情报优势 |
| 🇫🇷 法国 | 42 | 5 人 | 马奇诺防线 / 陆军传统 |

### 开场时间线
**1939年9月1日** — 德军入侵波兰，里宾特洛甫刚签完《苏德互不侵犯条约》。两周前的莫洛托夫-里宾特洛甫分界线已经划好——但斯大林的地图上，东线永远有未知数。

---

## 🚀 快速启动

### 前置条件
- **Node.js ≥ 22**（需要内置 `node:sqlite`）
- **一个 LLM API Key**（任何 OpenAI 兼容端点）

### 一键启动（Windows）

```powershell
# 1. 进入项目目录
cd WorldOS

# 2. 静默启动（无控制台窗口，自动开浏览器）
.\启动-静默.vbs
```

或者直接：

```powershell
node server.mjs
# → http://127.0.0.1:8848
```

### 配置 API Key

启动后访问 `http://127.0.0.1:8848/#key` 输入：
- API Base URL（如 `https://api.openai.com/v1` 或本地 Ollama）
- API Key
- 模型名

配置保存在用户目录的 `.worldos-key`，下次启动自动加载。

### 桌面快捷方式

双击桌面上的 **"战参 War Room 1939"** 图标即可。图标为深底金色剑十字。

---

## 📦 项目结构

```
WorldOS/
├── server.mjs                  # 入口：HTTP server
├── config.json                 # 端口 / 默认世界 / API endpoint
├── .gitignore
│
├── worldos/                    # 核心模块
│   ├── db.mjs                  # SQLite 数据层（WAL 模式，零依赖）
│   ├── state.mjs               # 初始 forces + 新内阁数据（18人+buff）
│   ├── prompt.mjs              # System prompt + 内阁buff + 战争机器加成
│   ├── parser.mjs              # TURN JSON 解析 + force_ratio 兜底变色
│   ├── api.mjs                 # HTTP 路由（~600行）
│   ├── forces.mjs              # 部队池/FORCES_BLOCK/estimateCasualties
│   └── adj.mjs                 # 邻接 + BFS 最短路径
│
├── public/                     # 纯静态前端（单文件 index.html ~1700行）
│   ├── index.html              # 所有 CSS + JS 内嵌
│   ├── manifest.webmanifest
│   ├── sw.js
│   └── music/                  # HOI4 主题 BGM（ogg）
│
├── worlds/
│   └── zhan-zheng-xin-ji-yuan-2-ou-zhou-0f7t/
│       ├── state.db            # SQLite 运行时状态
│       ├── provinces.json      # 385 省定义
│       ├── factions.json
│       ├── fix1939.json        # 1939 初始领土覆盖
│       └── apps/map.json       # 2.8MB 核心 SVG 地图（385省）
│
└── 启动.ps1 / 启动-静默.vbs    # Windows 一键静默启动
```

### API 端点一览

| 方法 | 端点 | 说明 |
|---|---|---|
| GET | `/api/bootstrap` | 完整初始化数据（factions/cabinet/title/forces_block/clock） |
| GET | `/api/map` | 地图数据（owners/defense/regions/factions/markers） |
| GET | `/api/forces/block` | FORCES_BLOCK（当前所有 battle 双方兵力比） |
| GET | `/api/forces/list` | 全量部队列表 |
| GET | `/api/forces/move-preview` | 调动预览（最短路径 + 可通过性） |
| GET | `/api/cabinet` | 完整内阁对象（含 politburo + snk） |
| GET | `/api/log` | 故事流 events + messages |
| GET | `/api/state` | 轻量状态快照（20s 轮询用） |
| POST | `/api/act` | **核心端点**：结束回合，AI 输出解析 |
| POST | `/api/brief` | 省份简报（peek 静态 / AI 研判） |
| POST | `/api/order` | 下达命令（进队列，回合结束自动执行） |
| POST | `/api/diplo/send` | 给其他派系写信，AI 以对方口吻回复 |
| POST | `/api/member/send` | 给内阁成员私信，AI 以该角色口吻回复 |

---

## 🧠 技术栈

- **后端**：Node.js 22+（`node:sqlite` + `node:http` + `node:fs`，**零 npm 依赖**）
- **前端**：原生 HTML/CSS/JS 单文件（~1700 行内嵌）
- **数据库**：SQLite WAL 模式（单机文件，无外部服务）
- **LLM**：任何 OpenAI 兼容端点（Ollama / OpenAI / DeepSeek / 自建）
- **地图**：SVG viewBox 2400×1410，385 省，纯矢量可无限缩放
- **美术**：钢铁雄心 HUD 风（切角 + 琥珀 + 等宽终端字）

### 为什么零依赖？
- 单机部署，不需要 Express/Koa 这种重框架
- Node 22 内置 `node:sqlite`（比 better-sqlite3 快且跨平台）
- 前端纯原生，不需要 React/Vue — 动态界面全部 `document.createElement`

---

## 📝 AI Prompt 契约

```
## 你的任务
读完所有指令和战场数据，写一段叙事剧情（events），然后**严格输出一个合法 JSON 对象**：

{
  "events":    [{"date": "1939年9月15日", "text": "..."}],
  "owners":    {"warsaw": "german_empire"},
  "relations": {"german_empire": {"status": "中立", "note": "..."}},
  "messages":  [{"from": "german_empire", "text": "..."}],
  "summary":   "一段话概述本回合态势",
  "options":   [{"label": "...", "value": "..."}]
}
```

AI 失败兜底：
1. 正则提取首个 `{...}` 块（容错率 90%+）
2. 字段缺失时用 defaults
3. `force_ratio ≥ 1.5 && attack_score > defense_score` → 自动改 owner

---

## 🔧 已知限制

- **邻接图只覆盖 152/385 省**（40%），supply distance 对不在图里的省返回保守估算值
- **远东地图缺失**：当前只有欧洲 + 中东 + 非洲，扩远东需要新 map.json
- **防御值当前是 hash 随机**，可按史实调整
- **BGM 资源**：HOI4 主题 OGG 文件（请确认版权合规性后使用）

---

## 📄 License

MIT — 代码零依赖自由使用。BGM 音乐资源请自行处理版权。

## 🙋 问题

提 Issue 就行。战参 War Room 参谋部感谢你的反馈。

—— rallait / 2026
