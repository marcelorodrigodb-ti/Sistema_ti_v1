# Funciones compartidas por los scripts de instalacion.
# Cualquier error detiene el script (nada sigue a medias).
$ErrorActionPreference = 'Stop'
# SISTEMA_RAIZ la fija el actualizador, que corre desde una copia temporal de si mismo.
# Carpeta del sistema: la que contiene scripts\ (o SISTEMA_RAIZ, que usa el actualizador al ejecutarse desde una copia temporal).
$Raiz = if ($env:SISTEMA_RAIZ) { $env:SISTEMA_RAIZ } else { Split-Path $PSScriptRoot -Parent }
# Nombre de la tarea programada que mantiene el sistema en marcha.
$Tarea = 'Sistema TI'
# Nombre de la regla de firewall del puerto del sistema.
$ReglaFirewall = 'Sistema TI (HTTPS)'

# Mensajes de avance con color: titulo de paso, correcto, aviso y error.
function Paso($texto) { Write-Host "`n== $texto ==" -ForegroundColor Cyan }
function Bien($texto) { Write-Host "  [OK]    $texto" -ForegroundColor Green }
function Aviso($texto) { Write-Host "  [AVISO] $texto" -ForegroundColor Yellow }
function Mal($texto) { Write-Host "  [ERROR] $texto" -ForegroundColor Red }

# Detiene el script si no se ejecuta como administrador de Windows.
function Exigir-Administrador {
    $yo = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
    if (-not $yo.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Ejecute este archivo como administrador (clic derecho, Ejecutar como administrador).'
    }
}

# Carpeta bin de la version mas nueva de PostgreSQL instalada, o $null.
# Carpeta bin de la instalacion de PostgreSQL mas nueva (donde estan psql y pg_dump).
function Buscar-PostgreSQL {
    $base = Join-Path $env:ProgramFiles 'PostgreSQL'
    Get-ChildItem $base -Directory -ErrorAction SilentlyContinue |
        Sort-Object { [int]($_.Name -replace '\D', '') } -Descending |
        ForEach-Object { Join-Path $_.FullName 'bin' } |
        Where-Object { Test-Path (Join-Path $_ 'psql.exe') } | Select-Object -First 1
}

# Lee .env como tabla clave -> valor.
function Leer-Env {
    $datos = @{}
    $ruta = Join-Path $Raiz '.env'
    if (Test-Path $ruta) {
        foreach ($linea in Get-Content $ruta -Encoding UTF8) {
            if ($linea -match '^\s*([A-Z_0-9]+)\s*=(.*)$') { $datos[$Matches[1]] = $Matches[2].Trim().Trim('"') }
        }
    }
    $datos
}

# Cambia o agrega valores en .env (si no existe, parte de .env.example). Sin BOM: Node lo exige.
# Escribe o actualiza claves en .env sin tocar las demas (sin BOM, para que Node lo lea bien).
function Guardar-Env([hashtable]$valores) {
    $ruta = Join-Path $Raiz '.env'
    $origen = if (Test-Path $ruta) { $ruta } else { Join-Path $Raiz '.env.example' }
    $lineas = [Collections.Generic.List[string]](Get-Content $origen -Encoding UTF8)
    foreach ($clave in $valores.Keys) {
        $nueva = "$clave=$($valores[$clave])"
        $i = $lineas.FindIndex([Predicate[string]] { param($l) $l -match "^\s*$clave\s*=" })
        if ($i -ge 0) { $lineas[$i] = $nueva } else { $lineas.Add($nueva) }
    }
    [IO.File]::WriteAllLines($ruta, $lineas, (New-Object Text.UTF8Encoding $false))
}

# Puerto configurado en .env (PORT) o 3501.
function Puerto-Sistema { $p = (Leer-Env)['PORT']; if ($p) { [int]$p } else { 3501 } }

# Detiene si la tarea o la regla ya pertenecen a una instalacion en otra carpeta.
# Si ya hay un servicio instalado desde OTRA carpeta, se niega a modificarlo (evita pisar otra instalacion).
function Exigir-MismaCarpeta {
    $t = Get-ScheduledTask -TaskName $Tarea -ErrorAction SilentlyContinue
    if ($t -and $t.Actions[0].WorkingDirectory -and $t.Actions[0].WorkingDirectory.TrimEnd('\') -ne $Raiz.TrimEnd('\')) {
        throw "Ya existe una instalacion en $($t.Actions[0].WorkingDirectory). No se modifica nada."
    }
}

# Ejecuta un programa externo y se detiene si falla.
# Ejecuta un programa y detiene el script si termina con error.
function Ejecutar([string]$programa, [string[]]$argumentos) {
    & $programa @argumentos
    if ($LASTEXITCODE -ne 0) { throw "$programa termino con codigo $LASTEXITCODE" }
}

# Version que declara el package.json de una carpeta.
function Version-De([string]$carpeta) { (Get-Content (Join-Path $carpeta 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version }

# pg_dump de la base configurada en .env. Devuelve la ruta del archivo.
# Copia de seguridad de la base con pg_dump (formato comprimido) en la carpeta indicada.
function Respaldar-Base([string]$destino, [string]$nombre = 'base') {
    $e = Leer-Env
    $bin = Buscar-PostgreSQL
    if (-not $bin) { throw 'No se encontro PostgreSQL.' }
    New-Item -ItemType Directory -Force $destino | Out-Null
    $archivo = Join-Path $destino "$nombre.dump"
    $env:PGPASSWORD = $e['PGPASSWORD']
    try { Ejecutar (Join-Path $bin 'pg_dump.exe') @('-h', $e['PGHOST'], '-p', $e['PGPORT'], '-U', $e['PGUSER'], '-n', $e['PGSCHEMA'], '-Fc', '-f', $archivo, $e['PGDATABASE']) }
    finally { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }
    $archivo
}

# Espera a que nadie escuche el puerto. Si un node de este sistema quedo colgado, lo cierra.
# Espera a que el sistema deje de escuchar en su puerto (tras detenerlo).
function Esperar-PuertoLibre([int]$puerto, [int]$segundos = 20) {
    $limite = (Get-Date).AddSeconds($segundos)
    $cerrado = $false
    while ($true) {
        $c = Get-NetTCPConnection -LocalPort $puerto -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $c) { return }
        if ((Get-Date) -gt $limite) {
            $p = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue
            if (-not $cerrado -and $p -and $p.ProcessName -eq 'node') { Stop-Process -Id $p.Id -Force; $cerrado = $true; $limite = (Get-Date).AddSeconds(10); continue }
            throw "El puerto $puerto sigue ocupado."
        }
        Start-Sleep -Milliseconds 500
    }
}
