// Envío de los respaldos del sistema a otro servidor (SFTP, FTP, FTPS o carpeta de red SMB), además o en lugar de dejarlos locales.
// La clave se guarda cifrada (la misma llave que el resto de las credenciales) y nunca vuelve al navegador.
// SFTP fija la huella del servidor la primera vez que el administrador la confirma: si después cambia, no se envía nada.
import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { Client as SshClient } from 'ssh2'
import * as ftp from 'basic-ftp'
import { q } from './db.js'
import { fail, allow, confirmPassword } from './auth.js'
import { audit } from './audit.js'
import { seal, unseal } from './accounts.js'

// execFile como promesa (se usa para llamar a PowerShell en el modo carpeta de red SMB).
const exec = promisify(execFile)
// Windows o no: la carpeta de red SMB solo existe en Windows.
const WIN = process.platform === 'win32'
// Protocolos admitidos para enviar respaldos.
export const PROTOCOLS = { sftp: 'SFTP (SSH)', ftps: 'FTPS (FTP con TLS)', ftp: 'FTP (sin cifrar)', smb: 'Carpeta de red (SMB / Windows)' }
// Puerto por defecto de cada protocolo.
const PORTS = { sftp: 22, ftp: 21, ftps: 21 }
// Dónde queda el respaldo: local y externo, o solo externo.
const DESTINATIONS = { both: 'Local y servidor externo', remote: 'Solo servidor externo' }

// Configuración guardada del servidor externo (una sola fila).
export const config = async () => (await q('select * from backup_remote where id = 1'))[0] || null

// Lo que ve el navegador: todo menos la clave.
// Configuración para mostrar en pantalla: nunca incluye la clave.
const view = c => c ? { enabled: c.enabled, dest: c.dest, protocol: c.protocol, host: c.host, port: c.port, dir: c.dir, username: c.username, has_password: !!c.secret, fingerprint: c.fingerprint, trust_tls: c.trust_tls } : null

// Valida un texto de la configuración (largo y obligatoriedad).
const clean = (v, max, label, required = true) => {
  const s = String(v ?? '').trim()
  if (required && !s) throw fail(400, `${label}: obligatorio`)
  if (s.length > max || /[\0\r\n]/.test(s)) throw fail(400, `${label}: no válido`)
  return s
}
// Valida lo que llega del formulario y lo mezcla con lo guardado (la clave en blanco conserva la anterior).
function readConfig(b, old) {
  const protocol = String(b.protocol)
  if (!PROTOCOLS[protocol]) throw fail(400, 'Protocolo no válido')
  if (protocol === 'smb' && !WIN) throw fail(400, 'Las carpetas de red SMB solo funcionan si el sistema corre en Windows')
  const host = clean(b.host, 253, 'Servidor')
  if (!/^[A-Za-z0-9._:-]+$/.test(host)) throw fail(400, 'Servidor: use una IP o un nombre de host, sin espacios ni https://')
  const port = protocol === 'smb' ? null : b.port === '' || b.port == null ? PORTS[protocol] : Number(b.port)
  if (port !== null && (!Number.isInteger(port) || port < 1 || port > 65535)) throw fail(400, 'Puerto no válido')
  const dir = clean(b.dir, 300, 'Ruta', protocol === 'smb').replace(/\\/g, '/')
  if (dir.split('/').includes('..')) throw fail(400, 'Ruta: no puede contener «..»')
  if (protocol === 'smb' && !dir.replace(/^\/+/, '')) throw fail(400, 'Para SMB la ruta empieza con el recurso compartido, por ejemplo respaldos/ti')
  const username = clean(b.username, 100, 'Usuario')
  const password = typeof b.password === 'string' && b.password ? clean(b.password, 200, 'Clave') : null
  const stored = old?.secret ? unseal(old.secret) : null
  if (!password && !stored) throw fail(400, 'Clave: obligatoria')
  const dest = DESTINATIONS[b.dest] ? b.dest : 'both'
  return { enabled: b.enabled !== false, dest, protocol, host, port, dir, username, password: password ?? stored, trust_tls: protocol === 'ftps' && !!b.trust_tls,
    fingerprint: protocol === 'sftp' ? (typeof b.fingerprint === 'string' ? b.fingerprint.trim() : '') || null : null }
}

// Normaliza una ruta remota con barras.
const POSIX = d => d.replace(/\/+$/, '') || '.'

// ── SFTP ────────────────────────────────────────────────────────────────────────────
// Conexión SFTP; fija la huella del servidor la primera vez que el administrador la confirma.
async function sftpOpen(c) {
  let seen = null
  const conn = new SshClient()
  const sftp = await new Promise((resolve, reject) => {
    conn.on('error', e => reject(new Error(/verification|Host denied|hostVerifier/i.test(e.message) ? 'La huella del servidor cambió: podría no ser el mismo equipo. Vuelva a probar la conexión y confirme la nueva huella.' : /authentication/i.test(e.message) ? 'Usuario o clave incorrectos' : e.message)))
    conn.on('ready', () => conn.sftp((e, s) => e ? reject(e) : resolve(s)))
    conn.connect({ host: c.host, port: c.port, username: c.username, password: c.password, readyTimeout: 20_000, tryKeyboard: false, hostHash: 'sha256',
      hostVerifier: hex => { seen = 'SHA256:' + Buffer.from(hex, 'hex').toString('base64').replace(/=+$/, ''); return !c.fingerprint || c.fingerprint === seen } })
  })
  const call = (fn, ...a) => new Promise((resolve, reject) => sftp[fn](...a, (e, r) => e ? reject(e) : resolve(r)))
  const mkdirp = async dir => {
    let cur = dir.startsWith('/') ? '/' : ''
    for (const part of dir.split('/').filter(p => p && p !== '.')) {
      cur = cur === '/' ? '/' + part : cur ? cur + '/' + part : part
      try { await call('stat', cur) } catch { await call('mkdir', cur) }
    }
  }
  const base = POSIX(c.dir || '')
  return {
    fingerprint: seen,
    check: async () => { await mkdirp(base) },
    put: async (file, name) => {
      await mkdirp(base)
      const target = base + '/' + name
      await call('fastPut', file, target + '.part')
      try { await call('unlink', target) } catch { /* no existía */ }
      await call('rename', target + '.part', target)
    },
    remove: name => call('unlink', base + '/' + name),
    close: () => conn.end()
  }
}

// ── FTP / FTPS ──────────────────────────────────────────────────────────────────────
// Conexión FTP o FTPS.
async function ftpOpen(c) {
  const client = new ftp.Client(30_000)
  try {
    await client.access({ host: c.host, port: c.port, user: c.username, password: c.password, secure: c.protocol === 'ftps', secureOptions: { rejectUnauthorized: !c.trust_tls, servername: /^[\d.:]+$/.test(c.host) ? undefined : c.host } })
  } catch (e) { client.close(); throw new Error(/530|login/i.test(e.message) ? 'Usuario o clave incorrectos' : /self.signed|certificate|CERT_/i.test(e.message) ? 'El certificado del servidor no es de confianza (si es autofirmado, marque «Confiar en certificado autofirmado»)' : e.message) }
  const base = POSIX(c.dir || '')
  const home = await client.pwd()
  const enter = async () => { await client.cd(home); if (base !== '.') await client.ensureDir(base) }
  return {
    check: enter,
    put: async (file, name) => { await enter(); await client.uploadFrom(file, name + '.part'); try { await client.remove(name, true) } catch { /* no existía */ } await client.rename(name + '.part', name) },
    remove: async name => { await enter(); await client.remove(name) },
    close: () => client.close()
  }
}

// ── SMB (solo Windows): se conecta al recurso con las credenciales, copia y se desconecta ────────────
// La clave viaja por variable de entorno del proceso, nunca en la línea de comandos.
// Script de PowerShell que copia archivos a una carpeta de red SMB.
const PS = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public class OffsiteNet {
  [StructLayout(LayoutKind.Sequential)] public class NR { public int Scope; public int Type; public int DisplayType; public int Usage; public string LocalName; public string RemoteName; public string Comment; public string Provider; }
  [DllImport("mpr.dll", CharSet = CharSet.Unicode)] public static extern int WNetAddConnection2(NR n, string pw, string user, int flags);
  [DllImport("mpr.dll", CharSet = CharSet.Unicode)] public static extern int WNetCancelConnection2(string name, int flags, bool force);
}
'@
$share = $env:OS_SHARE
$n = New-Object OffsiteNet+NR; $n.Type = 1; $n.RemoteName = $share
$r = [OffsiteNet]::WNetAddConnection2($n, $env:OS_PASS, $env:OS_USER, 0)
if ($r -eq 1326) { throw 'Usuario o clave incorrectos' }
if ($r -eq 1219) { throw 'Windows ya tiene una conexión abierta con ese servidor con otro usuario' }
if ($r -ne 0) { throw ('No se pudo conectar al recurso compartido (error ' + $r + ')') }
try {
  $dir = $share; if ($env:OS_SUB) { $dir = Join-Path $share $env:OS_SUB }
  if ($env:OS_OP -ne 'remove' -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  if ($env:OS_OP -eq 'put') {
    $t = Join-Path $dir $env:OS_NAME
    Copy-Item -LiteralPath $env:OS_SRC -Destination ($t + '.part') -Force
    Move-Item -LiteralPath ($t + '.part') -Destination $t -Force
  } elseif ($env:OS_OP -eq 'remove') {
    Remove-Item -LiteralPath (Join-Path $dir $env:OS_NAME) -Force -ErrorAction SilentlyContinue
  }
} finally { [void][OffsiteNet]::WNetCancelConnection2($share, 0, $true) }
`
// Argumentos para ejecutar PowerShell sin perfil ni interacción.
const PS_ARGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(PS, 'utf16le').toString('base64')]
// "Conexión" a una carpeta de red SMB (solo Windows).
function smbOpen(c) {
  const [share, ...rest] = c.dir.replace(/^\/+|\/+$/g, '').split('/')
  const env = { ...process.env, OS_SHARE: `\\\\${c.host}\\${share}`, OS_SUB: rest.join('\\'), OS_USER: c.username, OS_PASS: c.password }
  const run = async (op, extra = {}) => {
    try {
      await exec(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), PS_ARGS, { env: { ...env, OS_OP: op, ...extra }, timeout: 4 * 3600_000, windowsHide: true })
    } catch (e) { throw new Error(String(e.stderr || e.message).match(/(Usuario o clave[^\r\n]*|No se pudo conectar[^\r\n]*|Windows ya tiene[^\r\n]*)/)?.[1] || String(e.stderr || e.message).trim().split('\n')[0].slice(0, 200)) }
  }
  return { check: () => run('check'), put: (file, name) => run('put', { OS_SRC: file, OS_NAME: name }), remove: name => run('remove', { OS_NAME: name }), close: () => {} }
}

// Abre la conexión que corresponde a cada protocolo.
const OPEN = { sftp: sftpOpen, ftp: ftpOpen, ftps: ftpOpen, smb: smbOpen }
// Resume un error en una línea corta.
const reason = e => String(e?.message || e).replace(/\s+/g, ' ').slice(0, 220)
// Abre la conexión, ejecuta el trabajo y siempre la cierra.
const withServer = async (c, work) => {
  let s
  try { s = await OPEN[c.protocol](c); return await work(s) } finally { try { s?.close() } catch { /* ya cerrada */ } }
}
// Prepara la configuración guardada descifrando la clave.
const open = c => ({ ...c, password: typeof c.password === 'string' ? c.password : unseal(c.secret) })

// Sube los archivos (todos o ninguno cuenta como correcto). Lanza un Error con el motivo si algo falla.
// Sube los archivos de un respaldo al servidor externo.
export async function sendToServer(files) {
  const c = await config()
  if (!c?.enabled) return false
  try { await withServer(open(c), async s => { for (const f of files) await s.put(f.path, f.name) }) } catch (e) { throw new Error(reason(e)) }
  return true
}
// Borra copias del servidor externo; nunca falla (queda registrado y el respaldo local sigue su curso).
// Borra del servidor externo los archivos de un respaldo.
export async function removeFromServer(names) {
  if (!names.length) return
  try {
    const c = await config()
    if (c) await withServer(open(c), async s => { for (const n of names) await s.remove(n).catch(() => {}) })
  } catch (e) { console.error('No se pudieron borrar copias del servidor externo:', reason(e)) }
}

// Rutas de Respaldos → Servidor externo (solo administradores).
export function offsiteRoutes(app, wrap) {
  const ADMIN = allow('admin')
  // Configuración actual (sin la clave).
  app.get('/api/backup-remote', ADMIN, wrap(async (req, res) => res.json({ config: view(await config()), protocols: Object.entries(PROTOCOLS).map(([id, text]) => ({ id, text })), destinations: Object.entries(DESTINATIONS).map(([id, text]) => ({ id, text })), ports: PORTS, windows: WIN })))

  // Prueba la conexión sin guardar nada. Con SFTP devuelve la huella para que el administrador la confirme.
  // Prueba la conexión con los datos del formulario.
  app.post('/api/backup-remote/test', ADMIN, wrap(async (req, res) => {
    const c = readConfig(req.body || {}, await config())
    try { res.json({ ok: true, fingerprint: await withServer(c, async s => { await s.check(); return s.fingerprint || null }) }) } catch (e) { throw fail(400, reason(e)) }
  }))

  // Guarda la configuración (pide la clave del administrador).
  app.put('/api/backup-remote', ADMIN, wrap(async (req, res) => {
    await confirmPassword(req.user.id, req.body?.admin_password)
    const old = await config(), c = readConfig(req.body || {}, old)
    if (c.protocol === 'sftp' && !c.fingerprint) throw fail(400, 'Pruebe la conexión y confirme la huella del servidor antes de guardar')
    try { await withServer(c, s => s.check()) } catch (e) { throw fail(400, 'No se guardó: ' + reason(e)) }
    await q(`insert into backup_remote(id, enabled, dest, protocol, host, port, dir, username, secret, fingerprint, trust_tls) values (1,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      on conflict (id) do update set enabled = excluded.enabled, dest = excluded.dest, protocol = excluded.protocol, host = excluded.host, port = excluded.port, dir = excluded.dir,
        username = excluded.username, secret = excluded.secret, fingerprint = excluded.fingerprint, trust_tls = excluded.trust_tls, updated_at = now()`,
      [c.enabled, c.dest, c.protocol, c.host, c.port, c.dir, c.username, seal(c.password), c.fingerprint, c.trust_tls])
    const show = { enabled: v => v ? 'Sí' : 'No', dest: v => DESTINATIONS[v], protocol: v => PROTOCOLS[v] }
    const changes = [['enabled', 'Enviar a servidor externo'], ['dest', 'Dónde se guardan'], ['protocol', 'Protocolo'], ['host', 'Servidor'], ['port', 'Puerto'], ['dir', 'Ruta'], ['username', 'Usuario'], ['trust_tls', 'Confiar en certificado autofirmado']]
      .filter(([k]) => (old?.[k] ?? null) !== c[k]).map(([k, field]) => ({ field, before: old?.[k] == null ? '' : (show[k] || String)(old[k]), after: c[k] == null ? '' : (show[k] || String)(c[k]) }))
    if (c.password !== (old?.secret ? unseal(old.secret) : null)) changes.push({ field: 'Clave', before: '', after: 'cambiada' })
    if (changes.length) await audit(req, old ? 'Modificó' : 'Creó', 'Respaldos', 'Servidor externo', changes)
    res.json({ ok: true })
  }))

  // Quita la configuración.
  app.delete('/api/backup-remote', ADMIN, wrap(async (req, res) => {
    await confirmPassword(req.user.id, req.body?.admin_password)
    if ((await q('delete from backup_remote where id = 1 returning id')).length) await audit(req, 'Eliminó', 'Respaldos', 'Servidor externo')
    res.json({ ok: true })
  }))
}
