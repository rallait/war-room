// server.mjs — 入口（60 行）
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

import * as state from './worldos/state.mjs';
import { initPrompt } from './worldos/prompt.mjs';
import { createHandler } from './worldos/api.mjs';
import * as db from './worldos/db.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORLD_DIR = path.resolve(process.argv[2] || 'worlds/zhan-zheng-xin-ji-yuan-2-ou-zhou-0f7t');
const MACROS_DIR = path.join(__dirname, 'macros');
const PORT = Number(process.env.PORT || 8848);

async function start() {
  // 1. 初始化 state（加载剧本 + SQLite）
  state.initState(WORLD_DIR);

  // 2. 初始化 prompt 宏
  initPrompt(WORLD_DIR, MACROS_DIR);

  // 3. 创建 HTTP server
  const handler = createHandler();
  const server = http.createServer(handler);

  server.listen(PORT, () => {
    console.log(`
  战参 HQ War Room 已启动 → http://127.0.0.1:${PORT}
  世界: ${WORLD_DIR}
  派系: ${db.getKV('player_faction') || 'russia'}
  SQLite 已就绪
  SQL.js 零依赖，全 Node 内置模块
`);
  });

  // 优雅退出：先停止接收新连接、等在途请求结束，再关数据库
  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    console.log('\n  关闭中...');
    server.close(() => { state.shutdown(); console.log('  再见'); process.exit(0); });
    server.closeIdleConnections?.();
    // 兜底：5 秒仍未关完则强制退出，避免进程挂死
    setTimeout(() => {
      try { state.shutdown(); } catch {}
      console.log('  强制退出');
      process.exit(0);
    }, 5000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  // 全局异常捕获——防止静默崩溃
  process.on('uncaughtException', (err) => {
    console.error('[FATAL] uncaughtException:', err);
    console.error(err.stack);
  });
  process.on('unhandledRejection', (reason) => {
    console.error('[FATAL] unhandledRejection:', reason);
  });
}

start().catch((e) => {
  console.error('启动失败:', e);
  process.exit(1);
});
