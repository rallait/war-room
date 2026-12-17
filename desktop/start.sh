#!/usr/bin/env bash
# 从 desktop/ 回到仓库根目录再启动，避免找不到 server.mjs
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo "没检测到 Node.js。请先安装 Node.js 22 或更高版本：https://nodejs.org"
  exit 1
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "需要 Node.js 22 或更高版本（当前 $(node -v)）。请升级：https://nodejs.org"
  exit 1
fi

WORLDOS_OPEN=1 node server.mjs "worlds/zhan-zheng-xin-ji-yuan-2-ou-zhou-0f7t"
