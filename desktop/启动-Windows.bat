@echo off
chcp 65001 >nul
rem 从 desktop\ 回到仓库根目录再启动
cd /d "%~dp0.."
title 战参 War Room 1939 本地版
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  没检测到 Node.js。请先安装 Node.js 22 或更高版本：https://nodejs.org
  echo  装完关掉这个窗口，重新双击本文件。
  echo.
  pause
  exit /b
)
for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set NODE_MAJOR=%%v
if not defined NODE_MAJOR set NODE_MAJOR=0
if %NODE_MAJOR% LSS 22 (
  echo.
  echo  当前 Node.js 版本过低，需要 22 或更高版本。
  node -v
  echo  请到 https://nodejs.org 下载 LTS 版覆盖安装。
  echo.
  pause
  exit /b
)
set WORLDOS_OPEN=1
node server.mjs "worlds\zhan-zheng-xin-ji-yuan-2-ou-zhou-0f7t"
echo.
echo  服务已停止。
pause
