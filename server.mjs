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
const HOST = process.env.HOST || '127.0.0.1'; // 默认只监听本机，避免无鉴权服务暴露到局域网

async function start() {
  // 1. 初始化 state（加载剧本 + SQLite）
  state.initState(WORLD_DIR);

  // 2. 初始化 prompt 宏
  initPrompt(WORLD_DIR, MACROS_DIR);

  // 3. 创建 HTTP server
  const handler = createHandler();
  const server = http.createServer(handler);

  server.listen(PORT, HOST, () => {
    console.log(`
  战参 HQ War Room 已启动 → http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}
  世界: ${WORLD_DIR}
  派系: ${db.getKV('player_faction') || 'russia'}
  SQLite 已就绪（监听 ${HOST}:${PORT}）
  SQLite（node:sqlite）已就绪，全 Node 内置模块
`);
  });

  // 优雅退出
  const shutdown = () => {
    console.log('\n  关闭中...');
    state.shutdown();
    server.close(() => { console.log('  再见'); process.exit(0); });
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
