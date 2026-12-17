# Uso diario: operacion.ps1 iniciar | detener | estado | respaldar | desinstalar
param([Parameter(Mandatory)][ValidateSet('iniciar', 'detener', 'estado', 'respaldar', 'desinstalar')][string]$Accion)
. "$PSScriptRoot\comun.ps1"

function Exigir-Tarea {
    Exigir-MismaCarpeta
    if (-not (Get-ScheduledTask -TaskName $Tarea -ErrorAction SilentlyContinue)) { throw 'El sistema no esta instalado como servicio (paso 6).' }
}

try {
    Set-Location $Raiz
    $puerto = Puerto-Sistema
    # iniciar/detener: manejan la tarea programada. estado: version, tarea, puerto y ultimas lineas del registro. respaldar: base + archivos subidos. desinstalar: quita tarea y regla de firewall (los datos no se tocan).
    switch ($Accion) {
        'iniciar' { Exigir-Administrador; Exigir-Tarea; Start-ScheduledTask $Tarea; Bien "Iniciado: https://localhost:$puerto" }
        'detener' { Exigir-Administrador; Exigir-Tarea; Stop-ScheduledTask $Tarea; Bien 'Detenido' }
        'estado' {
            Bien "Version instalada: $(Version-De $Raiz)"
            $t = Get-ScheduledTask -TaskName $Tarea -ErrorAction SilentlyContinue
            if ($t) { Bien "Tarea '$Tarea': $($t.State)" } else { Aviso 'No esta instalado como servicio' }
            if (Get-NetTCPConnection -LocalPort $puerto -State Listen -ErrorAction SilentlyContinue) { Bien "Escuchando en el puerto $puerto" } else { Mal "Nada escucha en el puerto $puerto" }
            if (Test-Path 'logs\servidor.log') { Write-Host "`nUltimas lineas del registro:"; Get-Content 'logs\servidor.log' -Tail 10 }
        }
        'respaldar' {
            Exigir-Administrador
            $carpeta = Join-Path $Raiz 'backups\manual'
            $marca = Get-Date -Format 'yyyyMMdd-HHmmss'
            $archivo = Respaldar-Base $carpeta "base-$marca"
            Bien "Base: $archivo"
            if (Test-Path 'storage') {
                Compress-Archive -Path 'storage' -DestinationPath "$carpeta\archivos-$marca.zip"
                Bien "Archivos y llave de cifrado: $carpeta\archivos-$marca.zip (guardelo en un lugar protegido)"
            }
        }
        'desinstalar' {
            Exigir-Administrador; Exigir-MismaCarpeta
            if ((Read-Host "  Se quitan el servicio y la regla de firewall. Los datos se conservan. Escriba SI") -ne 'SI') { Aviso 'Cancelado'; exit 0 }
            if (Get-ScheduledTask -TaskName $Tarea -ErrorAction SilentlyContinue) { & "$PSScriptRoot\instalar-servicio.ps1" -Quitar }
            Get-NetFirewallRule -DisplayName $ReglaFirewall -ErrorAction SilentlyContinue | Remove-NetFirewallRule
            Bien 'Desinstalado. La base de datos, .env y los archivos siguen en su lugar.'
        }
    }
    exit 0
} catch { Mal $_.Exception.Message; exit 1 }
finally { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }
