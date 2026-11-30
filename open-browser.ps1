Start-Sleep -Seconds 12
try {
    $null = Invoke-WebRequest -Uri 'http://127.0.0.1:8848/api/bootstrap' -UseBasicParsing -TimeoutSec 3 -ErrorAction Stop
    Start-Process 'http://127.0.0.1:8848'
} catch { }
