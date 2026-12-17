# Instalacion completa: ejecuta los pasos 1 a 6 en orden y se detiene si alguno falla.
. "$PSScriptRoot\comun.ps1"
# Orquesta los 6 pasos con sus propios scripts; si uno falla se detiene y no sigue.
try {
    Exigir-Administrador
    foreach ($paso in 'verificar', 'base-datos', 'dependencias', 'certificado', 'firewall', 'instalar-servicio') {
        $global:LASTEXITCODE = 0
        & "$PSScriptRoot\$paso.ps1"
        if ($LASTEXITCODE -ne 0) { throw "La instalacion se detuvo en el paso '$paso'." }
    }
    Paso 'Instalacion terminada'
    Bien "Abra https://localhost:$(Puerto-Sistema) EN ESTE SERVIDOR para crear la empresa y el administrador."
    exit 0
} catch { Mal $_.Exception.Message; exit 1 }
