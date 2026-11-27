@echo off
chcp 65001 >nul
cd /d "%~dp0"
title WorldOS 本地版
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  没检测到 Node.js。请先安装：https://nodejs.org  ^(选 LTS 版本即可^)
  echo  装完关掉这个窗口，重新双击本文件。
  echo.
  pause
  exit /b
)
set WORLDOS_OPEN=1
node server.mjs "worlds\zhan-zheng-xin-ji-yuan-2-ou-zhou-0f7t"
echo.
echo  服务已停止。
pause
