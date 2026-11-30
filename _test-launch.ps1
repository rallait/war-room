# 模拟用户双击快捷方式后的真实行为：启动脚本拉 server 后，脚本自己退出
Start-Process -FilePath "C:\Program Files\nodejs\node.exe" -ArgumentList "server.mjs" -WorkingDirectory "C:\Users\33809\AppData\Local\WorldOS" -WindowStyle Hidden
exit 0
