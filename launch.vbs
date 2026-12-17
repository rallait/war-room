' 战参 War Room 1939 — 静默启动（无控制台窗口，自动开浏览器）
' 路径全部相对脚本所在目录，不再硬编码用户名 / node 安装路径
Option Explicit

Dim sh, fso, base, url
Set sh  = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

base = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = base
url = "http://127.0.0.1:8848"

' 已在运行就直接开浏览器
On Error Resume Next
Dim http
Set http = CreateObject("MSXML2.XMLHTTP")
http.Open "GET", url & "/api/bootstrap", False
http.Send
If Err.Number = 0 And http.Status = 200 Then
    sh.Run url, 1, False
    WScript.Quit 0
End If
Err.Clear
On Error GoTo 0

' 通过 PATH 找 node（安装 Node.js 后默认就在 PATH 里）
sh.Run "cmd /c node server.mjs", 0, False
WScript.Sleep 8000
sh.Run url, 1, False
