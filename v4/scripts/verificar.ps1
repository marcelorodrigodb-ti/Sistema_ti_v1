# Paso 1: comprueba lo necesario. No cambia nada.
. "$PSScriptRoot\comun.ps1"
$errores = 0

# Revisa lo necesario ANTES de instalar: administrador, Windows Server, Node.js 22.12+, npm, PostgreSQL y que el puerto este libre.
Paso 'Comprobando requisitos'
try { Exigir-Administrador; Bien 'Permisos de administrador' } catch { Mal $_.Exception.Message; $errores++ }

$sistema = (Get-CimInstance Win32_OperatingSystem).Caption
if ($sistema -match 'Server') { Bien $sistema } else { Aviso "$sistema (el sistema esta pensado para Windows Server)" }

$node = Join-Path $env:ProgramFiles 'nodejs\node.exe'
# Si no esta en Program Files (instalacion por usuario, winget, etc.) se busca en el PATH.
if (-not (Test-Path $node)) { $cmd = Get-Command node.exe -ErrorAction SilentlyContinue; if ($cmd) { $node = $cmd.Source } }
if (Test-Path $node) {
    $texto = (& $node -v).Trim()
    # Solo se leen los numeros: acepta versiones como v27.0.0-rc.1 o v27.0.0-nightly.
    if ($texto -match '(\d+)\.(\d+)\.(\d+)') { $version = [version]"$($Matches[1]).$($Matches[2]).$($Matches[3])" } else { $version = [version]'0.0.0' }
    if ($version -ge [version]'22.12.0') { Bien "Node.js $texto ($node)" } else { Mal "Node.js $texto; se necesita 22.12 o superior (https://nodejs.org)"; $errores++ }
} else { Mal "No se encuentra Node.js (https://nodejs.org). Instalelo y abra una ventana nueva"; $errores++ }

if (Get-Command npm.cmd -ErrorAction SilentlyContinue) { Bien 'npm' } else { Mal 'Falta npm (viene con Node.js; abra una ventana nueva tras instalarlo)'; $errores++ }

$bin = Buscar-PostgreSQL
if ($bin) { Bien "PostgreSQL en $bin" } else { Mal 'Falta PostgreSQL (https://www.postgresql.org/download/windows)'; $errores++ }
$servicio = Get-Service 'postgresql*' -ErrorAction SilentlyContinue | Where-Object Status -eq 'Running'
if ($servicio) { Bien "Servicio $($servicio[0].Name) en ejecucion" } else { Aviso 'No se ve un servicio de PostgreSQL en ejecucion' }

$puerto = Puerto-Sistema
if (Get-NetTCPConnection -LocalPort $puerto -State Listen -ErrorAction SilentlyContinue) { Aviso "El puerto $puerto ya esta en uso" } else { Bien "Puerto $puerto libre" }

if ($errores) { Mal "Faltan $errores requisito(s). Corrijalos y vuelva a ejecutar."; exit 1 }
Bien 'Todo lo necesario esta disponible.'
exit 0
