# Paso 3: instala las dependencias (necesita internet) y compila la pantalla web.
. "$PSScriptRoot\comun.ps1"
try {
    Set-Location $Raiz
    Paso 'Instalando dependencias'
    Ejecutar 'npm.cmd' @('ci', '--no-audit', '--no-fund')
    Paso 'Compilando la aplicacion web'
    Ejecutar 'npm.cmd' @('run', 'build')
    Bien 'Dependencias instaladas y aplicacion compilada'
    exit 0
} catch { Mal $_.Exception.Message; exit 1 }
