# Paso 2: crea el usuario limitado, la base, el schema y las tablas. Se puede repetir sin perder datos.
# La clave del administrador de PostgreSQL se pide aqui y no se guarda.
param([int]$PuertoPg = 5432, [string]$Administrador = 'postgres', [string]$Base = 'sistema_ti', [string]$Usuario = 'sistema_ti')
. "$PSScriptRoot\comun.ps1"

try {
    Exigir-Administrador
    foreach ($n in $Base, $Usuario) { if ($n -cnotmatch '^[a-z_][a-z0-9_]*$') { throw "Nombre no valido: $n" } }
    $bin = Buscar-PostgreSQL
    if (-not $bin) { throw 'No se encontro PostgreSQL.' }
    $psql = Join-Path $bin 'psql.exe'

    Paso 'Conexion como administrador de PostgreSQL'
    # PGADMIN_PASSWORD permite instalar sin preguntar (instalaciones automatizadas).
    $claveAdmin = $env:PGADMIN_PASSWORD
    if (-not $claveAdmin) {
        $segura = Read-Host "  Clave del usuario '$Administrador' de PostgreSQL" -AsSecureString
        $claveAdmin = (New-Object Net.NetworkCredential('', $segura)).Password
    }
    $env:PGPASSWORD = $claveAdmin
    $env:PGCLIENTENCODING = 'UTF8'
    $admin = @('-X', '-q', '-v', 'ON_ERROR_STOP=1', '-h', 'localhost', '-p', "$PuertoPg", '-U', $Administrador)
    function Consultar($sql, $db = 'postgres') {
        $salida = $sql | & $psql @admin -d $db -tA -f -
        if ($LASTEXITCODE -ne 0) { throw 'La consulta a PostgreSQL fallo.' }
        "$salida".Trim()
    }
    if ((Consultar 'select rolsuper from pg_roles where rolname = current_user') -ne 't') { throw "El usuario $Administrador no es administrador de PostgreSQL." }
    Bien 'Conectado'

    # Crea el usuario sistema_ti sin privilegios de administrador, con una clave aleatoria de 32 caracteres.
    Paso "Usuario $Usuario (sin privilegios de administrador)"
    $actual = Leer-Env
    $clave = if ($actual['PGUSER'] -eq $Usuario) { $actual['PGPASSWORD'] }
    if (-not $clave) {
        # 32 caracteres aleatorios, solo letras y numeros.
        $letras = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
        $bytes = New-Object byte[] 32
        [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
        $clave = -join ($bytes | ForEach-Object { $letras[$_ % $letras.Length] })
    }
    if ($clave -match "['\\]") { throw 'La clave del .env no puede tener comillas simples ni barras invertidas.' }
    $existe = Consultar "select 1 from pg_roles where rolname = '$Usuario'"
    $verbo = if ($existe) { 'alter' } else { 'create' }
    Consultar "set password_encryption = 'scram-sha-256'; $verbo role $Usuario login nosuperuser nocreatedb nocreaterole noreplication password '$clave';" | Out-Null
    Bien $(if ($existe) { 'El usuario ya existia; quedo con la clave del .env' } else { 'Usuario creado' })

    # Crea la base y el schema "data"; el usuario limitado queda como su dueno.
    Paso "Base de datos $Base y schema data"
    if (-not (Consultar "select 1 from pg_database where datname = '$Base'")) {
        Consultar "create database $Base encoding 'UTF8' template template0;" | Out-Null
        Bien 'Base creada'
    } else { Bien 'La base ya existia: no se borra nada' }
    Consultar "revoke all on database $Base from public; grant connect, temporary on database $Base to $Usuario;" | Out-Null
    Consultar "create schema if not exists data authorization $Usuario;" $Base | Out-Null
    Guardar-Env @{ PGHOST = 'localhost'; PGPORT = $PuertoPg; PGDATABASE = $Base; PGUSER = $Usuario; PGPASSWORD = $clave; PGSCHEMA = 'data' }
    Bien 'Datos de conexion guardados en .env'

    # Edita pg_hba.conf: el usuario solo entra desde este servidor (127.0.0.1 / ::1) y se rechaza desde cualquier otra direccion. Deja una copia del original.
    Paso "Acceso de $Usuario solo desde este servidor"
    $hba = Consultar 'show hba_file'
    $marca = "# --- Sistema TI: $Usuario solo desde este equipo ---"
    $contenido = [IO.File]::ReadAllText($hba)
    if ($contenido.Contains($marca)) { Bien 'La regla ya estaba' }
    else {
        Copy-Item $hba "$hba.antes-de-sistema-ti" -Force
        $bloque = @($marca,
            "host    all    $Usuario    127.0.0.1/32    scram-sha-256",
            "host    all    $Usuario    ::1/128         scram-sha-256",
            "host    all    $Usuario    all             reject",
            '# --- fin Sistema TI ---', '') -join "`r`n"
        [IO.File]::WriteAllText($hba, $bloque + $contenido, (New-Object Text.UTF8Encoding $false))
        if ([int](Consultar 'select count(*) from pg_hba_file_rules where error is not null')) {
            Copy-Item "$hba.antes-de-sistema-ti" $hba -Force
            throw 'PostgreSQL no acepto la regla; se dejo pg_hba.conf como estaba.'
        }
        Consultar 'select pg_reload_conf()' | Out-Null
        Bien "Regla agregada en $hba (copia: pg_hba.conf.antes-de-sistema-ti)"
    }

    # Crea las tablas ejecutando server\schema.sql con el usuario limitado y escribe la conexion en .env.
    Paso 'Tablas'
    $env:PGPASSWORD = $clave
    $env:PGOPTIONS = '-c search_path=data -c client_min_messages=warning'
    Ejecutar $psql @('-X', '-q', '-v', 'ON_ERROR_STOP=1', '-1', '-h', 'localhost', '-p', "$PuertoPg", '-U', $Usuario, '-d', $Base, '-f', (Join-Path $Raiz 'server\schema.sql'))
    Bien 'Tablas creadas (vacias si la base es nueva)'
    exit 0
} catch { Mal $_.Exception.Message; exit 1 }
finally { Remove-Item Env:PGPASSWORD, Env:PGOPTIONS, Env:PGCLIENTENCODING -ErrorAction SilentlyContinue }
