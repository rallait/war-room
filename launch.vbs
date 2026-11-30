Set objShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
objShell.CurrentDirectory = "C:\Users\33809\AppData\Local\WorldOS"
objShell.Run """C:\Program Files\nodejs\node.exe"" server.mjs", 0, False
