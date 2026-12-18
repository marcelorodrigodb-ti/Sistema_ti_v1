# Mantiene el servidor en marcha: lo inicia y, si se cae (o la base aun no responde), lo reintenta.
# Lo ejecuta la tarea programada "Sistema TI" que crea instalar-servicio.ps1.
# Carpeta del sistema (un nivel sobre scripts).
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
$node = Join-Path $env:ProgramFiles 'nodejs\node.exe'
if (-not (Test-Path $node)) { $cmd = Get-Command node.exe -ErrorAction SilentlyContinue; if ($cmd) { $node = $cmd.Source } }
$log = Join-Path $root 'logs\servidor.log'

# Avisa al servidor que hay quien lo vuelva a iniciar: habilita el boton de reinicio de la pantalla.
$env:SISTEMA_SUPERVISADO = '1'

while ($true) {
    if ((Test-Path $log) -and (Get-Item $log).Length -gt 5MB) { Move-Item $log "$log.1" -Force }
    Add-Content $log "$(Get-Date -Format s) Iniciando el servidor"
    cmd /c "`"$node`" --env-file=.env server\index.js >> `"$log`" 2>&1"
    Add-Content $log "$(Get-Date -Format s) El servidor termino (codigo $LASTEXITCODE). Reintento en 10 segundos"
    Start-Sleep -Seconds 10
}
