# Starts Node A, B, C (independent processes) and the server-control service (lets admins start/stop servers from the web UI).
$root = Split-Path -Parent $PSScriptRoot
New-Item -ItemType Directory -Force -Path "$root\.pids" | Out-Null
foreach ($n in 'A','B','C') {
  $p = Start-Process -FilePath node -ArgumentList "nodes\node$n.js" -WorkingDirectory $root -PassThru -WindowStyle Minimized
  Set-Content -Path "$root\.pids\node$n.pid" -Value $p.Id -Encoding ascii -NoNewline
  Write-Host "node$n started (PID $($p.Id))"
}
$s = Start-Process -FilePath node -ArgumentList "supervisor\index.js" -WorkingDirectory $root -PassThru -WindowStyle Minimized
Set-Content -Path "$root\.pids\supervisor.pid" -Value $s.Id -Encoding ascii -NoNewline
Write-Host "control service started (PID $($s.Id)) on http://127.0.0.1:3100"
