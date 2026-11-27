#!/bin/bash
cd "$(dirname "$0")" || exit 1
clear
if ! command -v node >/dev/null 2>&1; then
  echo "没检测到 Node.js。请先安装：https://nodejs.org （LTS 版）"
  echo "装完重新双击本文件。"
  read -n 1 -s -r -p "按任意键关闭"
  exit 1
fi
WORLDOS_OPEN=1 node server.mjs "worlds/zhan-zheng-xin-ji-yuan-2-ou-zhou-0f7t"
