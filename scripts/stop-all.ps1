# Stops all three nodes and the control service.
$root = Split-Path -Parent $PSScriptRoot
foreach ($name in 'nodeA','nodeB','nodeC','supervisor') {
  $f = "$root\.pids\$name.pid"
  if (Test-Path $f) {
    $id = [int]((Get-Content $f -Raw) -replace '[^0-9]', '')
    Stop-Process -Id $id -Force -ErrorAction SilentlyContinue; Remove-Item $f -ErrorAction SilentlyContinue; Write-Host "$name stopped"
  }
}
