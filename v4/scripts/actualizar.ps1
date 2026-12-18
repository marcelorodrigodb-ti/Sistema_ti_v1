# Actualiza el sistema a una version nueva sin tocar datos, .env, certificados ni archivos subidos.
#   actualizar.bat C:\Descargas\sistema_ti-2.0.0.zip      (tambien sirve una carpeta; o arrastre el ZIP sobre el .bat)
#   -Forzar        permite reinstalar la misma version o una anterior
#   -SinServicio   no detiene ni inicia la tarea programada (instalaciones manuales)
param([Parameter(Position = 0)][string]$Origen, [switch]$Forzar, [switch]$SinServicio, [switch]$DesdeTemporal, [string]$Destino)

# El actualizador reemplaza la carpeta scripts: por eso se ejecuta desde una copia temporal de si mismo.
if (-not $DesdeTemporal) {
    $tmp = Join-Path $env:TEMP ('sistema_ti_act_' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory $tmp | Out-Null
    Copy-Item "$PSScriptRoot\actualizar.ps1", "$PSScriptRoot\comun.ps1" $tmp
    # -Destino permite actualizar la carpeta instalada ejecutando el actualizador desde una descarga.
    $env:SISTEMA_RAIZ = if ($Destino) { $Destino } else { Split-Path $PSScriptRoot -Parent }
    $args2 = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "$tmp\actualizar.ps1", '-DesdeTemporal')
    if ($Origen) { $args2 += $Origen }
    if ($Forzar) { $args2 += '-Forzar' }
    if ($SinServicio) { $args2 += '-SinServicio' }
    & powershell.exe @args2
    $rc = $LASTEXITCODE
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
    exit $rc
}

. "$PSScriptRoot\comun.ps1"
$Carpetas = 'server', 'web', 'scripts', 'instalador'
$Archivos = 'package.json', 'package-lock.json', 'vite.config.js', 'README.md', 'CHANGELOG.md', 'LICENSE', 'instalar.bat', 'ACTUALIZAR.bat', '.env.example', '.gitignore', '.gitattributes'
$temporales = @()
$detenido = $false
$copia = $null

# Copia el codigo (nunca .env, certs, storage, backups, logs ni node_modules) desde una carpeta.
function Aplicar([string]$desde) {
    foreach ($d in $Carpetas) {
        if (Test-Path (Join-Path $desde $d)) {
            robocopy (Join-Path $desde $d) (Join-Path $Raiz $d) /MIR /NFL /NDL /NJH /NJS /NP /R:2 /W:1 | Out-Null
            if ($LASTEXITCODE -ge 8) { throw "No se pudo copiar $d (robocopy $LASTEXITCODE)" }
        }
    }
    $global:LASTEXITCODE = 0
    foreach ($f in $Archivos) { if (Test-Path (Join-Path $desde $f)) { Copy-Item (Join-Path $desde $f) (Join-Path $Raiz $f) -Force } }
}

function Instalar-Dependencias {
    Push-Location $Raiz
    try {
        Ejecutar 'npm.cmd' @('ci', '--no-audit', '--no-fund')
        Ejecutar 'npm.cmd' @('run', 'build')
    } finally { Pop-Location }
}

function Iniciar-Y-Comprobar {
    if ($SinServicio) { Aviso 'Inicie el sistema usted (modo -SinServicio).'; return }
    Start-ScheduledTask $Tarea
    $puerto = Puerto-Sistema
    $limite = (Get-Date).AddSeconds(90)
    while (-not (Get-NetTCPConnection -LocalPort $puerto -State Listen -ErrorAction SilentlyContinue)) {
        if ((Get-Date) -gt $limite) { throw "El sistema no responde en el puerto $puerto." }
        Start-Sleep -Seconds 1
    }
    Start-Sleep -Seconds 5
    if (-not (Get-NetTCPConnection -LocalPort $puerto -State Listen -ErrorAction SilentlyContinue)) { throw 'El sistema se cerro al iniciar.' }
}

try {
    Exigir-Administrador
    if (-not $Origen) { throw 'Indique la version nueva: actualizar.bat C:\ruta\sistema_ti-X.Y.Z.zip (o arrastre el ZIP sobre actualizar.bat).' }
    if (-not $SinServicio) {
        Exigir-MismaCarpeta
        if (-not (Get-ScheduledTask -TaskName $Tarea -ErrorAction SilentlyContinue)) { throw 'El sistema no esta instalado como servicio (paso 6).' }
    }

    Paso 'Preparando la version nueva'
    if (-not (Test-Path -LiteralPath $Origen)) { throw "No existe: $Origen" }
    $buscar = (Resolve-Path -LiteralPath $Origen).Path
    if (-not (Get-Item -LiteralPath $buscar).PSIsContainer) {
        $descomprimido = Join-Path $env:TEMP ('sistema_ti_zip_' + [guid]::NewGuid().ToString('N'))
        $temporales += $descomprimido
        Expand-Archive -LiteralPath $buscar -DestinationPath $descomprimido
        $buscar = $descomprimido
    }
    # Los ZIP de GitHub traen una carpeta por dentro (y el repositorio tiene una carpeta por version): se busca el package.json del sistema y, si hay varios, se usa el de la version mas alta.
    $fuente = Get-ChildItem $buscar -Recurse -Filter package.json -Depth 2 -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -notmatch 'node_modules' } |
        Where-Object { try { (Get-Content $_.FullName -Raw -Encoding UTF8 | ConvertFrom-Json).name -eq 'sistema-ti' } catch { $false } } |
        Sort-Object { try { [version](Get-Content $_.FullName -Raw -Encoding UTF8 | ConvertFrom-Json).version } catch { [version]'0.0.0' } } -Descending |
        Select-Object -First 1 -ExpandProperty DirectoryName
    if (-not $fuente) { throw 'Eso no parece una version de Sistema TI (no hay package.json del sistema).' }
    foreach ($necesario in 'server\index.js', 'server\schema.sql', 'web\index.html', 'package-lock.json') {
        if (-not (Test-Path (Join-Path $fuente $necesario))) { throw "A la version nueva le falta $necesario" }
    }
    $actual = [version](Version-De $Raiz)
    $nueva = [version](Version-De $fuente)
    Bien "Instalada: $actual   Nueva: $nueva"
    if ($nueva -le $actual -and -not $Forzar) { throw 'La version nueva no es mayor que la instalada (use -Forzar para reinstalar).' }

    Paso 'Copia de seguridad previa'
    $marca = Get-Date -Format 'yyyyMMdd-HHmmss'
    $copia = Join-Path $Raiz "backups\antes-de-actualizar\$actual-$marca"
    Respaldar-Base $copia 'base' | Out-Null
    $contenido = @($Carpetas + $Archivos) | Where-Object { Test-Path (Join-Path $Raiz $_) } | ForEach-Object { Join-Path $Raiz $_ }
    Compress-Archive -Path $contenido -DestinationPath (Join-Path $copia 'codigo.zip')
    Bien "Base y codigo guardados en $copia"

    Paso 'Deteniendo el sistema'
    if (-not $SinServicio) {
        Stop-ScheduledTask $Tarea -ErrorAction SilentlyContinue
        Esperar-PuertoLibre (Puerto-Sistema)
        $detenido = $true
    }
    Bien 'Detenido'

    try {
        Paso 'Instalando la version nueva'
        Aplicar $fuente
        Instalar-Dependencias
        if (-not $SinServicio) { & "$Raiz\scripts\instalar-servicio.ps1" -SoloPermisos | Out-Null }
        Paso 'Iniciando'
        Iniciar-Y-Comprobar
    } catch {
        Mal "Fallo la actualizacion: $($_.Exception.Message)"
        Paso "Volviendo a la version $actual"
        $viejo = Join-Path $env:TEMP ('sistema_ti_vieja_' + [guid]::NewGuid().ToString('N'))
        $temporales += $viejo
        Expand-Archive -LiteralPath (Join-Path $copia 'codigo.zip') -DestinationPath $viejo
        Aplicar $viejo
        Instalar-Dependencias
        if (-not $SinServicio) { Stop-ScheduledTask $Tarea -ErrorAction SilentlyContinue; Esperar-PuertoLibre (Puerto-Sistema) }
        Iniciar-Y-Comprobar
        Aviso "El sistema volvio a la version $actual. Los datos no se tocaron (copia en $copia)."
        exit 1
    }

    Paso 'Actualizacion terminada'
    Bien "Version $nueva en funcionamiento. Copia previa: $copia"
    exit 0
} catch {
    Mal $_.Exception.Message
    if ($detenido) { Aviso "El sistema quedo detenido. Inicielo con instalador\iniciar.bat. Copia previa: $copia" }
    exit 1
} finally {
    foreach ($t in $temporales) { Remove-Item $t -Recurse -Force -ErrorAction SilentlyContinue }
}
