#!/usr/bin/env bash
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "需要 Node.js 18+：https://nodejs.org"; exit 1
fi
WORLDOS_OPEN=1 node server.mjs "worlds/zhan-zheng-xin-ji-yuan-2-ou-zhou-0f7t"
