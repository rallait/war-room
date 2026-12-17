# 战参 War Room Launcher — silent start
# 关键：拉起 node 后必须立即 exit，否则 node 会被 PowerShell 的 Job Object 回收

$here = $PSScriptRoot
if (-not $here) { $here = Split-Path -Parent $MyInvocation.MyCommand.Path }
if (-not $here) { $here = (Get-Item -Path '.').FullName }
$url  = 'http://127.0.0.1:8848'

# 0. 找 node（不再硬编码 C:\Program Files\nodejs\node.exe）
$nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $nodeCmd) { $nodeCmd = Get-Command node -ErrorAction SilentlyContinue }
if (-not $nodeCmd) {
    Write-Host '没检测到 Node.js。请先安装 Node.js 22 或更高版本：https://nodejs.org'
    Start-Sleep -Seconds 3
    exit 1
}
$nodeExe = $nodeCmd.Source

$ver = & $nodeExe -p "process.versions.node" 2>$null
$major = 0
if ($ver) { $major = [int]($ver -split '\.')[0] }
if ($major -lt 22) {
    Write-Host "需要 Node.js 22 或更高版本（当前 $ver）。请到 https://nodejs.org 升级。"
    Start-Sleep -Seconds 3
    exit 1
}

# 1. already running? open browser and exit
try {
    $null = Invoke-WebRequest -Uri "$url/api/bootstrap" -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
    Start-Process $url
    exit 0
} catch { [void]$_ }

# 2. kill 旧的 server.mjs
Get-CimInstance Win32_Process -Filter "name='node.exe'" |
    Where-Object { $_.CommandLine -match 'server\.mjs' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

# 3. 拉起 node
Start-Process -FilePath $nodeExe -ArgumentList 'server.mjs' -WorkingDirectory $here -WindowStyle Hidden

# 4. 另起一个独立 PowerShell 负责等 server 起来 + 开浏览器（不往仓库写临时文件）
$openCmd = "Start-Sleep -Seconds 10; try { `$null = Invoke-WebRequest -Uri '$url/api/bootstrap' -UseBasicParsing -TimeoutSec 3 -ErrorAction Stop; Start-Process '$url' } catch { }"
Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-Command',$openCmd) -WindowStyle Hidden

# 5. 立即退出！让 node 成为独立进程
exit 0
