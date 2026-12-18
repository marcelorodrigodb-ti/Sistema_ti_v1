# Actualizar con doble clic (ACTUALIZAR.bat): pide permisos de administrador, encuentra el sistema instalado,
# consigue la version nueva, pregunta, respalda y actualiza. No hace falta escribir ningun comando.
#   De donde sale la version nueva, en este orden:
#     1. La carpeta desde donde se abrio, si es una descarga mas nueva que lo instalado.
#     2. Internet: el ultimo ZIP publicado en GitHub.
#     3. Si no hay internet, se abre una ventana para elegir el ZIP descargado.
#   -Simular  solo muestra lo que haria, sin cambiar nada
#   -Destino  carpeta instalada (por defecto, la de la tarea programada "Sistema TI")
param([string]$Destino, [switch]$Simular)

$Zip = 'https://github.com/marcelorodrigodb-ti/Sistema_ti_v1/archive/refs/heads/main.zip'
$aqui = Split-Path $PSScriptRoot -Parent

# Si no se abrio como administrador, se vuelve a abrir pidiendo el permiso de Windows.
$soyAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $soyAdmin -and -not $Simular) {
    try { Start-Process powershell.exe -Verb RunAs -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`"" }
    catch { Write-Host 'Se necesita permiso de administrador.' -ForegroundColor Red; Start-Sleep 5; exit 1 }
    exit 0
}

# Version (de package.json) de una carpeta del sistema, o 0.0.0 si no lo es.
function Version-Carpeta([string]$carpeta) {
    try {
        $p = Get-Content (Join-Path $carpeta 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($p.name -eq 'sistema-ti') { return [version]$p.version }
    } catch {}
    [version]'0.0.0'
}

# La carpeta del sistema de version mas alta dentro de una descarga.
function Buscar-Version([string]$carpeta) {
    Get-ChildItem $carpeta -Recurse -Filter package.json -Depth 2 -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -notmatch 'node_modules' } |
        ForEach-Object { $_.DirectoryName } |
        Sort-Object { Version-Carpeta $_ } -Descending |
        Select-Object -First 1
}

$temporal = $null
$rc = 1
try {
    if (-not $Destino) {
        $tarea = Get-ScheduledTask -TaskName 'Sistema TI' -ErrorAction SilentlyContinue
        if ($tarea) { $Destino = $tarea.Actions[0].WorkingDirectory }
        elseif (Test-Path (Join-Path $aqui '.env')) { $Destino = $aqui }
    }
    if (-not $Destino -or (Version-Carpeta $Destino) -eq [version]'0.0.0') { throw 'No se encontro el sistema instalado en este servidor. Para instalarlo use instalar.bat.' }
    $actual = Version-Carpeta $Destino
    Write-Host "`nSistema instalado: $Destino (version $actual)" -ForegroundColor Cyan

    $fuente = $null
    if ($aqui.TrimEnd('\') -ne $Destino.TrimEnd('\') -and (Version-Carpeta $aqui) -gt $actual) { $fuente = $aqui }
    if (-not $fuente) {
        $temporal = Join-Path $env:TEMP ('sistema_ti_nueva_' + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory $temporal | Out-Null
        $archivo = Join-Path $temporal 'nueva.zip'
        try {
            Write-Host 'Buscando la ultima version en GitHub...'
            [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
            $ProgressPreference = 'SilentlyContinue'
            Invoke-WebRequest $Zip -OutFile $archivo -UseBasicParsing -TimeoutSec 120
        } catch {
            if ($Simular) { throw "No se pudo descargar: $($_.Exception.Message)" }
            Write-Host 'No se pudo descargar. Elija el ZIP que descargo de GitHub.' -ForegroundColor Yellow
            Add-Type -AssemblyName System.Windows.Forms
            $ventana = New-Object System.Windows.Forms.OpenFileDialog
            $ventana.Title = 'ZIP de la version nueva del Sistema TI'
            $ventana.Filter = 'ZIP (*.zip)|*.zip'
            if ($ventana.ShowDialog() -ne 'OK') { throw 'No se eligio ningun archivo.' }
            $archivo = $ventana.FileName
        }
        Expand-Archive -LiteralPath $archivo -DestinationPath (Join-Path $temporal 'contenido')
        $fuente = Buscar-Version (Join-Path $temporal 'contenido')
    }
    if (-not $fuente) { throw 'La descarga no contiene el Sistema TI.' }
    $nueva = Version-Carpeta $fuente

    if ($nueva -le $actual) {
        Write-Host "`nYa tiene la ultima version ($actual). No hay nada que actualizar." -ForegroundColor Green
        $rc = 0
    } elseif ($Simular) {
        Write-Host "`n(Simulacion) Se actualizaria de $actual a $nueva desde $fuente"
        $rc = 0
    } elseif ((Read-Host "`nHay una version nueva: $nueva. Se hara un respaldo y se actualizara. Continuar? (S/N)") -notmatch '^[sSyY]') {
        Write-Host 'No se cambio nada.'
        $rc = 0
    } else {
        # Respaldo completo (base y archivos subidos) antes de tocar nada.
        $env:SISTEMA_RAIZ = $Destino
        . "$PSScriptRoot\comun.ps1"
        Paso 'Respaldo automatico'
        $marca = Get-Date -Format 'yyyyMMdd-HHmmss'
        $carpeta = Join-Path $Destino 'backups\manual'
        $base = Respaldar-Base $carpeta "base-$marca"
        Bien "Base: $base"
        $archivos = Join-Path $Destino 'storage'
        if (Test-Path $archivos) {
            Compress-Archive -Path $archivos -DestinationPath (Join-Path $carpeta "archivos-$marca.zip")
            Bien "Archivos subidos: $carpeta\archivos-$marca.zip"
        }

        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$PSScriptRoot\actualizar.ps1" $fuente -Destino $Destino
        $rc = $LASTEXITCODE

        # Acceso directo en el escritorio para la proxima vez.
        $bat = Join-Path $Destino 'ACTUALIZAR.bat'
        if ($rc -eq 0 -and (Test-Path $bat)) {
            $acceso = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) 'Actualizar Sistema TI.lnk'))
            $acceso.TargetPath = $bat
            $acceso.WorkingDirectory = $Destino
            $acceso.Save()
            Write-Host "`nListo. Para la proxima, use el acceso 'Actualizar Sistema TI' del escritorio." -ForegroundColor Green
        }
    }
} catch {
    Write-Host "`n[ERROR] $($_.Exception.Message)" -ForegroundColor Red
} finally {
    if ($temporal) { Remove-Item $temporal -Recurse -Force -ErrorAction SilentlyContinue }
}
if (-not $Simular) { Read-Host "`nPresione Enter para cerrar" | Out-Null }
exit $rc
