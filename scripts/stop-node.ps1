# Usage: .\scripts\stop-node.ps1 B     (stops one node to simulate a failure; the web UI's Stop button does the same)
param([Parameter(Mandatory=$true)][ValidateSet('A','B','C')]$Node)
$root = Split-Path -Parent $PSScriptRoot
$f = "$root\.pids\node$Node.pid"
if (Test-Path $f) {
  $id = [int]((Get-Content $f -Raw) -replace '[^0-9]', '')
  Stop-Process -Id $id -Force -ErrorAction SilentlyContinue; Remove-Item $f -ErrorAction SilentlyContinue; Write-Host "node$Node stopped"
} else { Write-Host "no PID file for node$Node" }
