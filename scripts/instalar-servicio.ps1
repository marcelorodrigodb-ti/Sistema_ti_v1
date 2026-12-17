# Deja el sistema arrancando solo con Windows, sin que nadie inicie sesion.
# Ejecutar como administrador. Para quitarlo: instalar-servicio.ps1 -Quitar
param([switch]$Quitar, [switch]$SoloPermisos)
$ErrorActionPreference = 'Stop'
$name = 'Sistema TI'
$root = Split-Path $PSScriptRoot -Parent
. "$PSScriptRoot\comun.ps1"
Exigir-Administrador
if (-not $SoloPermisos) { Exigir-MismaCarpeta }

if ($Quitar) {
    Stop-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
    Write-Host "Se quito el arranque automatico."
    return
}

# Corre con la cuenta "Servicio local", de pocos privilegios: lee el programa y solo escribe
# en los archivos subidos (storage), respaldos (backups) y registros (logs).
# Se usan SID, iguales en cualquier idioma: Administradores, SYSTEM y Servicio local.
# Los usuarios comunes del servidor quedan sin acceso, porque aqui estan .env y la llave privada.
New-Item -ItemType Directory -Force (Join-Path $root 'logs'), (Join-Path $root 'storage\files'), (Join-Path $root 'backups\sistema') | Out-Null
icacls $root /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' '*S-1-5-19:(OI)(CI)RX' /Q | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'No se pudieron aplicar los permisos a la carpeta' }
foreach ($carpeta in 'storage', 'logs', 'backups', 'certs') {
    if (-not (Test-Path (Join-Path $root $carpeta))) { continue }
    icacls (Join-Path $root $carpeta) /grant '*S-1-5-19:(OI)(CI)M' /Q | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "No se pudieron aplicar los permisos a $carpeta" }
}
if ($SoloPermisos) { Write-Host 'Permisos aplicados.'; return }

$script = Join-Path $PSScriptRoot 'servicio.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$script`"" -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId 'S-1-5-19' -LogonType ServiceAccount
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 99 -RestartInterval (New-TimeSpan -Minutes 1) `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Principal $principal -Settings $settings `
    -Description 'Servidor del Sistema TI' -Force | Out-Null
Start-ScheduledTask -TaskName $name
Write-Host "Listo: el sistema arranca solo con Windows. Registro en $root\logs\servidor.log"
