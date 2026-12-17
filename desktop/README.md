# 战参 · War Room 1939 · 本地版

《战参 · War Room 1939》的本地运行版：剧本、地图、存档都在本地，只有回合结算调用模型时联网。

---

## 一、准备（只做一次）

安装 **Node.js 22 或更高版本**（需要内置 `node:sqlite`）：<https://nodejs.org>

- 零 npm 依赖，不需要 `npm install`，也没有构建步骤
- 装完不用配任何环境变量，启动脚本会自己找 Node

---

## 二、启动

| 系统 | 双击 | 对应命令 |
|---|---|---|
| Windows | `启动-Windows.bat` | `node server.mjs "worlds\zhan-zheng-xin-ji-yuan-2-ou-zhou-0f7t"` |
| macOS | `启动-macOS.command`（首次可能要右键 → 打开） | `node server.mjs worlds/…` |
| Linux | `start.sh` | `node server.mjs` |

也可以直接在仓库根目录运行：

```bash
node server.mjs
# → http://127.0.0.1:8848
```

启动后终端会显示：

```
  战参 HQ War Room 已启动 → http://127.0.0.1:8848
  世界: …/worlds/zhan-zheng-xin-ji-yuan-2-ou-zhou-0f7t
  派系: russia
  SQLite（node:sqlite）已就绪，全 Node 内置模块
```

浏览器会自动打开。**那个终端窗口不要关**，关了服务就停了。

默认只监听 `127.0.0.1`。需要局域网访问时用 `HOST=0.0.0.0 node server.mjs`（注意：服务没有账号体系，仅建议在可信网络使用）。

**空库首次启动会自动播种** 1939-09-01 开局（385 省归属 / 防御 / 22 个初始集群 / 内阁；德国政治状态在首次打开政治面板时初始化），不需要手动点重置。

---

## 三、填 API key

第一次打开若未配置 Key，页面会弹出「接入你的模型」：

- **API key**：DeepSeek 可在 <https://platform.deepseek.com/api_keys> 申请
- **接口地址**：默认 `https://api.deepseek.com/v1`
- **模型名**：默认 `deepseek-chat`

key 存在 `$WORLDOS_HOME/.worldos-key`（Windows 默认 `C:\Users\你的名字\.worldos-key`），只在本机，不会上传。

换别的 OpenAI 兼容模型只改后两栏：

| 模型 | 接口地址 | 模型名 |
|---|---|---|
| DeepSeek | `https://api.deepseek.com/v1` | `deepseek-chat` |
| Kimi | `https://api.moonshot.cn/v1` | `kimi-k2-0905-preview` |
| OpenRouter | `https://openrouter.ai/api/v1` | `anthropic/claude-sonnet-4.5` |
| 本地 Ollama | `http://127.0.0.1:11434/v1` | `qwen2.5:14b` |

---

## 四、怎么玩

- 底部输入框写命令 → 点「**下达**」→ 只排进队列，**时间不动**
- 可以连着下好几条，每条都能按 × 撤掉
- 排完了点「**▶ 结束回合（N 条命令）**」→ 一次性结算，时间前进一格
- **跳过 1 月 / 3 月 / 1 年**：先结算队列，再快进
- 上面的选项按钮点了也是**入队**，不是立刻执行
- **点地块**：看归属、守备、邻近地区，要简报点「生成简报」，四个行动按钮可以直接下令
- **▤**：收起地图，故事区铺满；**⛶**：地图放大；**⟳**：重开（会清空当前存档）
- **🎤 语音**：命令框旁麦克风，跟随界面语言识别（Chrome / Edge），中间结果实时回填，停止后可编辑再发
- **观战页**：启动 AI 自动对局，可暂停 / 继续 / 调速 / 退出；退出会恢复观战前的存档
- **德国政治**：选德国时顶部出现 🏛️，可查看政治资本、6 个派系、17 个岗位、8 项决策、后备人选与政治史，并执行决策 / 任命 / 清洗

---

## 五、数据在哪

```
worlds/zhan-zheng-xin-ji-yuan-2-ou-zhou-0f7t/
  state.db          当前存档（SQLite，WAL 模式，自动生成）
  saves/            每回合快照（JSON，不自动清理，可手动删除）
  dialogs/          内阁 / 外交私信记录
  state.seed.json   空库自举用的显式种子
  openings.json     12 国中英开场白
  provinces.json / factions.json / fix1939.json
  apps/map.json     SVG 地图数据
```

**备份就复制整个 `worlds` 文件夹。** `saves/` 里的回合快照可供排查问题或手动参考（目前没有一键回滚入口，恢复前请先备份当前 `state.db`）。

观战模式使用 `state.db.bak` 快照隔离；正常退出或服务重启后会自动还原并删除，不会留在存档里。

---

## 六、常见问题

**窗口一闪就没了**
没装 Node.js，或版本低于 22，或装完没重开终端。

**浏览器说无法访问**
终端窗口关了。重新双击启动器。

**提示「请求失败」**
网络或 key 问题。存档不会丢，修好刷新接着玩。

**端口被占用**
换端口启动：Windows `set PORT=8849 && node server.mjs`；mac/Linux `PORT=8849 node server.mjs`。

**mac 提示「无法打开，因为来自身份不明的开发者」**
右键点 `启动-macOS.command` → 打开 → 再点「打开」。

**语音按钮没反应**
浏览器不支持语音识别（建议 Chrome / Edge），或麦克风权限被拒绝；页面会给出提示，手动输入不受影响。
