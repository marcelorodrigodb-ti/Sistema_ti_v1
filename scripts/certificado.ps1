# Paso 4: genera el certificado HTTPS para este servidor.
#   -Nombres  nombres o IP adicionales, separados por coma (ej: sistema.midominio.local)
#   -Renovar  reemplaza un certificado existente
param([string]$Nombres, [switch]$Renovar)
. "$PSScriptRoot\comun.ps1"
# Usa "npm run cert" (server\cert.js): crea una autoridad certificadora propia y el certificado del servidor con los nombres e IP del equipo.
try {
    Set-Location $Raiz
    Paso 'Certificado HTTPS'
    if ((Test-Path 'certs\server.key') -and -not $Renovar) { Bien 'Ya hay un certificado; se conserva (use -Renovar para cambiarlo)'; exit 0 }
    if (-not (Test-Path 'node_modules\node-forge')) { throw 'Primero ejecute el paso 3 (dependencias).' }
    $env:CERT_HOSTS = if ($Nombres) { $Nombres } else { (Leer-Env)['CERT_HOSTS'] }
    Ejecutar 'node.exe' @('server/cert.js')
    Bien 'Certificado creado en la carpeta certs'
    exit 0
} catch { Mal $_.Exception.Message; exit 1 }
