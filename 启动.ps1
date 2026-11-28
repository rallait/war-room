# 战参 War Room Launcher — silent start
# 关键：拉起 node 后必须立即 exit，否则 node 会被 PowerShell 的 Job Object 回收

$here = $PSScriptRoot
if (-not $here) { $here = Split-Path -Parent $MyInvocation.MyCommand.Path }
if (-not $here) { $here = (Get-Item -Path '.').FullName }
$url  = 'http://127.0.0.1:8848'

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
$nodeExe = 'C:\Program Files\nodejs\node.exe'
Start-Process -FilePath $nodeExe -ArgumentList 'server.mjs' -WorkingDirectory $here -WindowStyle Hidden

# 4. 另起一个独立 PowerShell 负责等 server 起来 + 开浏览器
$waitDir = $here
$waitUrl = $url
$openPs1 = Join-Path $here 'open-browser.ps1'
Set-Content -Path $openPs1 -Value @"
Start-Sleep -Seconds 12
try {
    `$null = Invoke-WebRequest -Uri '$waitUrl/api/bootstrap' -UseBasicParsing -TimeoutSec 3 -ErrorAction Stop
    Start-Process '$waitUrl'
} catch { }
"@ -Encoding ASCII

$openPs1Full = $openPs1
Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File',$openPs1Full -WindowStyle Hidden

# 5. 立即退出！让 node 成为独立进程
exit 0
