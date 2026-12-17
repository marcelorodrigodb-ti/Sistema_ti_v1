# Uso diario: operacion.ps1 iniciar | detener | estado | respaldar | actualizar | desinstalar
param([Parameter(Mandatory)][ValidateSet('iniciar', 'detener', 'estado', 'respaldar', 'actualizar', 'desinstalar')][string]$Accion)
. "$PSScriptRoot\comun.ps1"

function Exigir-Tarea {
    Exigir-MismaCarpeta
    if (-not (Get-ScheduledTask -TaskName $Tarea -ErrorAction SilentlyContinue)) { throw 'El sistema no esta instalado como servicio (paso 6).' }
}

try {
    Set-Location $Raiz
    $puerto = Puerto-Sistema
    switch ($Accion) {
        'iniciar' { Exigir-Administrador; Exigir-Tarea; Start-ScheduledTask $Tarea; Bien "Iniciado: https://localhost:$puerto" }
        'detener' { Exigir-Administrador; Exigir-Tarea; Stop-ScheduledTask $Tarea; Bien 'Detenido' }
        'estado' {
            $t = Get-ScheduledTask -TaskName $Tarea -ErrorAction SilentlyContinue
            if ($t) { Bien "Tarea '$Tarea': $($t.State)" } else { Aviso 'No esta instalado como servicio' }
            if (Get-NetTCPConnection -LocalPort $puerto -State Listen -ErrorAction SilentlyContinue) { Bien "Escuchando en el puerto $puerto" } else { Mal "Nada escucha en el puerto $puerto" }
            if (Test-Path 'logs\servidor.log') { Write-Host "`nUltimas lineas del registro:"; Get-Content 'logs\servidor.log' -Tail 10 }
        }
        'respaldar' {
            Exigir-Administrador
            $e = Leer-Env
            $bin = Buscar-PostgreSQL
            if (-not $bin) { throw 'No se encontro PostgreSQL.' }
            $carpeta = Join-Path $Raiz 'backups\manual'
            New-Item -ItemType Directory -Force $carpeta | Out-Null
            $marca = Get-Date -Format 'yyyyMMdd-HHmmss'
            $env:PGPASSWORD = $e['PGPASSWORD']
            Ejecutar (Join-Path $bin 'pg_dump.exe') @('-h', $e['PGHOST'], '-p', $e['PGPORT'], '-U', $e['PGUSER'], '-n', $e['PGSCHEMA'], '-Fc', '-f', "$carpeta\base-$marca.dump", $e['PGDATABASE'])
            Bien "Base: $carpeta\base-$marca.dump"
            if (Test-Path 'storage') {
                Compress-Archive -Path 'storage' -DestinationPath "$carpeta\archivos-$marca.zip"
                Bien "Archivos y llave de cifrado: $carpeta\archivos-$marca.zip (guardelo en un lugar protegido)"
            }
        }
        'actualizar' {
            Exigir-Administrador; Exigir-Tarea
            Stop-ScheduledTask $Tarea
            & "$PSScriptRoot\dependencias.ps1"
            if ($LASTEXITCODE -ne 0) { throw 'La actualizacion fallo; el sistema quedo detenido.' }
            Start-ScheduledTask $Tarea
            Bien 'Actualizado e iniciado'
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
