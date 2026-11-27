# WorldOS 本地版 · 电脑版

《1936：至暗时刻》的离线/自备 key 版本。剧本、地图、存档全部在本地，只有调用模型那一下联网。

---

## 一、准备（只做一次）

装 **Node.js 18 或更高版本**：<https://nodejs.org> 下载 LTS 版，一路下一步。

装完不用配任何环境变量，启动器会自己找。

---

## 二、启动

| 系统 | 双击 |
|---|---|
| Windows | `启动-Windows.bat` |
| macOS | `启动-macOS.command`（首次可能要右键 → 打开） |
| Linux | `start.sh` |

会弹出一个黑窗口显示：

```
  WorldOS 本地版已启动  →  http://127.0.0.1:8848
  世界: 1936:至暗时刻   派系: 未选
  关闭这个窗口即停止服务
```

浏览器会自动打开。**那个黑窗口不要关**，关了服务就停了。

---

## 三、填 API key

第一次打开会弹出「接入你的模型」：

- **API key**：DeepSeek 去 <https://platform.deepseek.com/api_keys> 建一个（充 10 元够玩很久）
- **接口地址**：默认 `https://api.deepseek.com/v1`
- **模型名**：默认 `deepseek-chat`

key 存在用户目录的 `.worldos-key`（Windows 是 `C:\Users\你的名字\.worldos-key`），只在本机，不会上传任何地方。

换别的模型只改后两栏：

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
- **▤**：收起地图，故事区铺满
- **⛶**：地图放大
- **收起选项**：把四个大按钮收起来
- **⟳**：重开（会清空当前存档）

## 五、数据在哪

```
worlds/zhan-zheng-xin-ji-yuan-2-ou-zhou-0f7t/
  state.json       当前存档
  saves/           每回合自动快照（留最近 40 份）
  ui-log.json      故事流
  briefs.json      地区简报缓存
  fix1936.json     1936 年版图修正表
```

**备份就复制整个 worlds 文件夹。** 误操作了从 `saves/` 里捞：

```
saves/state.prev.json  →  复制回去覆盖 state.json
```

## 六、常见问题

**黑窗口一闪就没了**
没装 Node.js，或者装完没重开。

**浏览器说无法访问**
黑窗口关了。重新双击启动器。

**提示「请求失败」**
网络或 key 问题。存档不会丢，修好刷新接着玩。

**端口被占用**
改启动器里的一行：`set PORT=8849`（Windows）/ `PORT=8849 node ...`（mac/Linux）。

**mac 提示「无法打开，因为来自身份不明的开发者」**
右键点 `启动-macOS.command` → 打开 → 再点「打开」。
