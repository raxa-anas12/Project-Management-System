# Local preview without Apache: PHP's built-in server on http://localhost:8080
# Uses SQLite (writable/dev.sqlite) so MySQL does not need to be running.
#   powershell -ExecutionPolicy Bypass -File bin\serve.ps1 [-Port 8080] [-Php C:\path\to\php.exe]
param([int]$Port = 8080, [string]$Php = '')
if (-not $Php) {
    $found = Get-Command php -ErrorAction SilentlyContinue
    if ($found) { $Php = $found.Source }
    elseif (Test-Path 'C:\xampp\php\php.exe') { $Php = 'C:\xampp\php\php.exe' }
    else { Write-Error 'PHP 8.1+ was not found. Install it (for example: winget install PHP.PHP.8.4) or pass -Php C:\path\to\php.exe'; exit 1 }
}
$root = Split-Path -Parent $PSScriptRoot
$env:DB_DSN = 'sqlite:writable/dev.sqlite'
$env:APP_DEBUG = '1'
Write-Host "PMS on http://localhost:$Port  (Ctrl+C to stop)"
& $Php -S "localhost:$Port" -t "$root\public" "$root\bin\router.php"
