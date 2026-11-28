# 战参 War Room Launcher — silent start + auto-open browser
# 桌面快捷方式直接指向 powershell.exe -WindowStyle Hidden -File 本脚本
# 不再需要 VBS 中转（VBS + 中文路径在 Windows 上不稳定）

# 获取脚本目录（多种兜底，防止 PowerShell -File 执行时 $MyInvocation 为 null）
$here = $PSScriptRoot
if (-not $here) { $here = Split-Path -Parent $MyInvocation.MyCommand.Path }
if (-not $here) { $here = (Get-Item -Path '.').FullName }  # 最后兜底：当前目录
Write-Host "启动目录: $here"
$url    = 'http://127.0.0.1:8848'

# 1. already running? open browser
$running = $false
try {
    $r = Invoke-WebRequest -Uri "$url/api/bootstrap" -UseBasicParsing -TimeoutSec 3 -ErrorAction Stop
    $running = ($r.StatusCode -eq 200)
} catch { [void]$_ }

if ($running) {
    Start-Process $url
    exit 0
}

# 2. kill old server.mjs processes
Get-CimInstance Win32_Process -Filter "name='node.exe'" |
    Where-Object { $_.CommandLine -match 'server\.mjs' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Start-Sleep -Seconds 2

# 3. start server (hidden window)
$null = Start-Process -FilePath 'C:\Program Files\nodejs\node.exe' `
    -ArgumentList 'server.mjs "worlds\zhan-zheng-xin-ji-yuan-2-ou-zhou-0f7t"' `
    -WorkingDirectory $here `
    -WindowStyle Hidden

# 4. wait up to 25 seconds
for ($i = 0; $i -lt 25; $i++) {
    Start-Sleep -Seconds 1
    try {
        $r = Invoke-WebRequest -Uri "$url/api/bootstrap" -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
        if ($r.StatusCode -eq 200) {
            Start-Process $url
            exit 0
        }
    } catch { [void]$_ }
}
Start-Process $url
