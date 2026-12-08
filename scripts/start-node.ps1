# Usage: .\scripts\start-node.ps1 B     (starts/restarts one node; the web UI's Start button does the same)
param([Parameter(Mandatory=$true)][ValidateSet('A','B','C')]$Node)
$root = Split-Path -Parent $PSScriptRoot
New-Item -ItemType Directory -Force -Path "$root\.pids" | Out-Null
$p = Start-Process -FilePath node -ArgumentList "nodes\node$Node.js" -WorkingDirectory $root -PassThru -WindowStyle Minimized
Set-Content -Path "$root\.pids\node$Node.pid" -Value $p.Id -Encoding ascii -NoNewline
Write-Host "node$Node started (PID $($p.Id))"
