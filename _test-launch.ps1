# 模拟用户双击快捷方式后的真实行为：启动脚本拉 server 后，脚本自己退出
$here = $PSScriptRoot
if (-not $here) { $here = (Get-Item -Path '.').FullName }
$nodeExe = (Get-Command node.exe -ErrorAction Stop).Source
Start-Process -FilePath $nodeExe -ArgumentList "server.mjs" -WorkingDirectory $here -WindowStyle Hidden
exit 0
