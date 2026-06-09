$ErrorActionPreference = "Stop"

$appRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$runtimeNode = Join-Path $env:USERPROFILE ".cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue

if (Test-Path $runtimeNode) {
  $node = $runtimeNode
} elseif ($nodeCommand) {
  $node = $nodeCommand.Source
} else {
  throw "No se encontro Node.js. Instala Node 20+ o ejecuta desde Codex con el runtime incluido."
}

Set-Location $appRoot
Write-Host "IBEX 35 Technical Desk: http://127.0.0.1:4173"
& $node server.js
