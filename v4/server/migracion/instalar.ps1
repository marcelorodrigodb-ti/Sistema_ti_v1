# Instala este paquete de migracion en un servidor nuevo: descifra el paquete con la frase de contrasena, restaura la base, el codigo, los archivos y la llave.
# Instala el Sistema TI en este servidor a partir de un paquete de migracion. Se ejecuta con instalar.bat como administrador.
# Pide: la frase de contrasena del paquete, la carpeta de instalacion y la clave del usuario "postgres" (no se guarda).
param([string]$Destino = 'C:\SistemaTI', [int]$PuertoPg = 5432, [string]$Administrador = 'postgres', [string]$Base = 'sistema_ti', [string]$Usuario = 'sistema_ti')
$ErrorActionPreference = 'Stop'
$Aqui = $PSScriptRoot
$Tarea = 'Sistema TI'
$ReglaFirewall = 'Sistema TI (HTTPS)'
function Paso($t) { Write-Host "`n== $t ==" -ForegroundColor Cyan }
function Bien($t) { Write-Host "  [OK]    $t" -ForegroundColor Green }
function Aviso($t) { Write-Host "  [AVISO] $t" -ForegroundColor Yellow }
function Mal($t) { Write-Host "  [ERROR] $t" -ForegroundColor Red }
function Ejecutar([string]$programa, [string[]]$argumentos) { & $programa @argumentos; if ($LASTEXITCODE -ne 0) { throw "$programa termino con codigo $LASTEXITCODE" } }
function Leer-Secreto([string]$pregunta) { $s = Read-Host $pregunta -AsSecureString; (New-Object Net.NetworkCredential('', $s)).Password }
function Buscar-PostgreSQL {
    $base = Join-Path $env:ProgramFiles 'PostgreSQL'
    Get-ChildItem $base -Directory -ErrorAction SilentlyContinue | Sort-Object { [int]($_.Name -replace '\D', '') } -Descending |
        ForEach-Object { Join-Path $_.FullName 'bin' } | Where-Object { Test-Path (Join-Path $_ 'psql.exe') } | Select-Object -First 1
}
# Cambia o agrega valores en .env (sin BOM: Node lo exige).
function Guardar-Env([string]$ruta, [hashtable]$valores) {
    $lineas = [Collections.Generic.List[string]]@(if (Test-Path $ruta) { Get-Content $ruta -Encoding UTF8 })
    foreach ($clave in $valores.Keys) {
        $nueva = "$clave=$($valores[$clave])"
        $i = $lineas.FindIndex([Predicate[string]] { param($l) $l -match "^\s*$clave\s*=" })
        if ($i -ge 0) { $lineas[$i] = $nueva } else { $lineas.Add($nueva) }
    }
    [IO.File]::WriteAllLines($ruta, $lineas, (New-Object Text.UTF8Encoding $false))
}

try {
    Paso 'Requisitos'
    $yo = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
    if (-not $yo.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Ejecute instalar.bat como administrador (clic derecho, Ejecutar como administrador).' }
    $node = Join-Path $env:ProgramFiles 'nodejs\node.exe'
    if (-not (Test-Path $node)) { throw "Falta Node.js 22 o superior en $env:ProgramFiles\nodejs (https://nodejs.org). Instalelo y abra una ventana nueva." }
    if ([version]((& $node -v).TrimStart('v')) -lt [version]'22.12.0') { throw 'Se necesita Node.js 22.12 o superior.' }
    Bien "Node.js $(& $node -v)"
    $bin = Buscar-PostgreSQL
    if (-not $bin) { throw 'Falta PostgreSQL (https://www.postgresql.org/download/windows).' }
    $psql = Join-Path $bin 'psql.exe'; $restore = Join-Path $bin 'pg_restore.exe'
    Bien "PostgreSQL en $bin"
    $tar = Join-Path $env:SystemRoot 'System32\tar.exe'
    if (-not (Test-Path $tar)) { throw 'Falta tar.exe de Windows.' }
    $paquete = Join-Path $Aqui 'paquete.enc'
    if (-not (Test-Path $paquete)) { throw 'No encuentro paquete.enc junto a este instalador. Descomprima todo el .zip antes de ejecutar.' }
    $t = Get-ScheduledTask -TaskName $Tarea -ErrorAction SilentlyContinue
    if ($t) { throw "Este servidor ya tiene el Sistema TI instalado en $($t.Actions[0].WorkingDirectory). No se modifica nada." }

    Paso 'Carpeta de instalacion'
    $r = Read-Host "  Carpeta donde instalar [$Destino]"
    if ($r) { $Destino = $r }
    $Destino = [IO.Path]::GetFullPath($Destino)
    if ((Test-Path $Destino) -and (Get-ChildItem $Destino -Force | Select-Object -First 1)) { throw "La carpeta $Destino ya tiene contenido. Use una vacia." }
    New-Item -ItemType Directory -Force $Destino | Out-Null
    Bien $Destino

    Paso 'Descifrando el paquete'
    $env:MIGRACION_FRASE = Leer-Secreto '  Frase de contrasena del paquete'
    $crudo = Join-Path $Destino '_paquete.tar.gz'
    try { Ejecutar $node @((Join-Path $Aqui 'decifrar.mjs'), $paquete, $crudo) } finally { Remove-Item Env:MIGRACION_FRASE -ErrorAction SilentlyContinue }
    Ejecutar $tar @('-xzf', $crudo, '-C', $Destino)
    Remove-Item $crudo -Force
    $tmp = Join-Path $Destino '_migracion'
    $manifiesto = Get-Content (Join-Path $tmp 'manifest.json') -Raw | ConvertFrom-Json
    Bien "Paquete de $($manifiesto.from), version $($manifiesto.version), creado $($manifiesto.created)"

    Paso "Base de datos $Base y usuario $Usuario"
    $claveAdmin = $env:PGADMIN_PASSWORD
    if (-not $claveAdmin) { $claveAdmin = Leer-Secreto "  Clave del usuario '$Administrador' de PostgreSQL" }
    $env:PGPASSWORD = $claveAdmin
    $env:PGCLIENTENCODING = 'UTF8'
    $admin = @('-X', '-q', '-v', 'ON_ERROR_STOP=1', '-h', 'localhost', '-p', "$PuertoPg", '-U', $Administrador)
    function Consultar($sql, $db = 'postgres') { $s = $sql | & $psql @admin -d $db -tA -f -; if ($LASTEXITCODE -ne 0) { throw 'La consulta a PostgreSQL fallo.' }; "$s".Trim() }
    foreach ($n in $Base, $Usuario) { if ($n -cnotmatch '^[a-z_][a-z0-9_]*$') { throw "Nombre no valido: $n" } }
    if ((Consultar 'select rolsuper from pg_roles where rolname = current_user') -ne 't') { throw "El usuario $Administrador no es administrador de PostgreSQL." }
    if (Consultar "select 1 from pg_database where datname = '$Base'") { throw "Ya existe la base $Base en este PostgreSQL. No se toca: elija otro nombre con -Base o borrela si es una prueba vieja." }
    if (Consultar "select 1 from pg_roles where rolname = '$Usuario'") { throw "Ya existe el usuario $Usuario en este PostgreSQL. No se toca: elija otro nombre con -Usuario." }
    $letras = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
    $bytes = New-Object byte[] 32
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $clave = -join ($bytes | ForEach-Object { $letras[$_ % $letras.Length] })
    Consultar "set password_encryption = 'scram-sha-256'; create role $Usuario login nosuperuser nocreatedb nocreaterole noreplication password '$clave';" | Out-Null
    Consultar "create database $Base encoding 'UTF8' template template0;" | Out-Null
    Consultar "revoke all on database $Base from public; grant connect, temporary on database $Base to $Usuario;" | Out-Null
    Consultar "create schema data authorization $Usuario;" $Base | Out-Null
    Bien 'Usuario, base y schema creados'
    # El usuario del sistema solo entra desde este servidor.
    $hba = Consultar 'show hba_file'
    $marca = "# --- Sistema TI: $Usuario solo desde este equipo ---"
    $contenido = [IO.File]::ReadAllText($hba)
    if (-not $contenido.Contains($marca)) {
        Copy-Item $hba "$hba.antes-de-sistema-ti" -Force
        $bloque = @($marca, "host    all    $Usuario    127.0.0.1/32    scram-sha-256", "host    all    $Usuario    ::1/128         scram-sha-256", "host    all    $Usuario    all             reject", '# --- fin Sistema TI ---', '') -join "`r`n"
        [IO.File]::WriteAllText($hba, $bloque + $contenido, (New-Object Text.UTF8Encoding $false))
        if ([int](Consultar 'select count(*) from pg_hba_file_rules where error is not null')) { Copy-Item "$hba.antes-de-sistema-ti" $hba -Force; throw 'PostgreSQL no acepto la regla; se dejo pg_hba.conf como estaba.' }
        Consultar 'select pg_reload_conf()' | Out-Null
    }
    Bien 'Acceso del usuario limitado a este servidor'

    Paso 'Configuracion y llave de cifrado'
    Copy-Item (Join-Path $tmp 'env') (Join-Path $Destino '.env') -Force
    Guardar-Env (Join-Path $Destino '.env') @{ PGHOST = 'localhost'; PGPORT = $PuertoPg; PGDATABASE = $Base; PGUSER = $Usuario; PGPASSWORD = $clave; PGSCHEMA = 'data' }
    New-Item -ItemType Directory -Force (Join-Path $Destino 'storage\files'), (Join-Path $Destino 'logs') | Out-Null
    Copy-Item (Join-Path $tmp 'secret.key') (Join-Path $Destino 'storage\secret.key') -Force
    Bien 'Archivo .env y llave de las cuentas guardadas (correo, Telegram) restaurados'

    Paso 'Restaurando los datos'
    $lista = Join-Path $tmp 'lista.txt'
    & $restore -l (Join-Path $tmp 'base.dump') | Where-Object { $_ -notmatch ' SCHEMA - ' -and $_ -notmatch ' COMMENT - SCHEMA ' } | Set-Content $lista -Encoding ASCII
    Ejecutar $restore @('--exit-on-error', '--no-owner', '--no-privileges', '--role', $Usuario, '-L', $lista, '-h', 'localhost', '-p', "$PuertoPg", '-U', $Administrador, '-d', $Base, (Join-Path $tmp 'base.dump'))
    $env:PGPASSWORD = $clave; $env:PGOPTIONS = '-c search_path=data -c client_min_messages=warning'
    Ejecutar $psql @('-X', '-q', '-v', 'ON_ERROR_STOP=1', '-1', '-h', 'localhost', '-p', "$PuertoPg", '-U', $Usuario, '-d', $Base, '-f', (Join-Path $Destino 'server\schema.sql'))
    $filas = (& $psql -X -tA -h localhost -p $PuertoPg -U $Usuario -d $Base -c 'select count(*) from data.users').Trim()
    Bien "Datos restaurados ($filas usuarios en el sistema)"
    Remove-Item Env:PGPASSWORD, Env:PGOPTIONS, Env:PGCLIENTENCODING -ErrorAction SilentlyContinue

    Paso 'Dependencias (necesita internet)'
    Set-Location $Destino
    Ejecutar 'npm.cmd' @('ci', '--omit=dev', '--no-audit', '--no-fund')
    Bien 'Dependencias instaladas'

    Paso 'Certificado HTTPS'
    $igual = Read-Host '  Este servidor tendra la misma IP y el mismo nombre que el anterior? (S/N) [S]'
    if ($igual -match '^[nN]') {
        if (Test-Path (Join-Path $Destino 'certs\ca.key.sealed')) {
            # La CA viaja con el paquete: solo se emite el certificado del servidor con la IP/nombre nuevos; los equipos no reinstalan nada.
            Ejecutar $node @('server/cert.js', '--renew')
            Bien 'Certificado del servidor renovado con la IP y nombre nuevos; la CA es la misma: los equipos no tienen que reinstalar nada'
        } else {
            Remove-Item (Join-Path $Destino 'certs') -Recurse -Force -ErrorAction SilentlyContinue
            Ejecutar $node @('server/cert.js')
            Aviso 'Se creo un certificado nuevo: hay que instalar certs\ca.crt de nuevo en los equipos que ya confiaban en el anterior.'
        }
    } else { Bien 'Se conserva el certificado del servidor anterior' }

    Paso 'Firewall y arranque automatico'
    $puerto = 3501
    $en = Get-Content (Join-Path $Destino '.env') | Where-Object { $_ -match '^\s*PORT\s*=\s*(\d+)' }
    if ($en) { $puerto = [int]($en -replace '\D', '') }
    Get-NetFirewallRule -DisplayName $ReglaFirewall -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    New-NetFirewallRule -DisplayName $ReglaFirewall -Direction Inbound -Action Allow -Protocol TCP -LocalPort $puerto -RemoteAddress @('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16') -Profile Any | Out-Null
    Bien "Puerto $puerto abierto para redes internas (10.x, 172.16-31.x, 192.168.x). Ajuste la regla si usa otro rango."
    & (Join-Path $Destino 'scripts\instalar-servicio.ps1')
    Start-Sleep -Seconds 10
    $codigo = & curl.exe -sk -o NUL -w '%{http_code}' "https://localhost:$puerto/api/setup"
    if ($codigo -ne '200') { throw "El sistema no respondio (codigo $codigo). Revise $Destino\logs\servidor.log" }
    Bien 'El sistema responde'

    Remove-Item $tmp -Recurse -Force
    Paso 'Listo'
    Bien "Abra https://localhost:$puerto en este servidor: debe pedir el mismo usuario y clave de siempre."
    Aviso 'Borre este paquete y sus copias: contiene todos los datos del sistema.'
    Aviso 'Apague el sistema viejo y apunte a este servidor (DNS, accesos directos).'
    exit 0
} catch {
    Mal $_.Exception.Message
    Write-Host '  La instalacion se detuvo. Lo ya creado no se borra: revise el mensaje, corrijalo y, si es una prueba, quite la base/usuario/carpeta antes de repetir.' -ForegroundColor Yellow
    exit 1
} finally { Remove-Item Env:PGPASSWORD, Env:PGOPTIONS, Env:MIGRACION_FRASE -ErrorAction SilentlyContinue }
