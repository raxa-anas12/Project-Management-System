# Test the phone app against THIS PC over your home Wi-Fi (no Hostinger needed).
#   powershell -ExecutionPolicy Bypass -File bin\serve-lan.ps1
# The phone and this PC must be on the same network. Windows may ask to allow PHP through the
# firewall: allow it on Private networks only. Stop with Ctrl+C when you are done.
# For testing only: it serves plain http:// to devices on your local network.
param([int]$Port = 8090, [string]$Php = 'C:\xampp\php\php.exe')
$root = Split-Path -Parent $PSScriptRoot
$env:DB_DSN = 'sqlite:writable/dev.sqlite'
$env:LAN_HTTP_TEST = '1'
$ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -match '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)' } |
    Select-Object -ExpandProperty IPAddress
foreach ($ip in $ips) { Write-Host "Phone test address: http://${ip}:$Port/" }
Write-Host 'Press Ctrl+C to stop.'
& $Php -S "0.0.0.0:$Port" -t "$root\public" "$root\bin\router.php"
