// Respaldos del sistema: base de datos (pg_dump), código fuente y archivos subidos. Automático según la programación y manual.
// Los archivos quedan en BACKUP_DIR (por defecto «backups/» junto al proyecto), fuera de lo que sirve el sitio web.
import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { q } from './db.js'
import { allow, fail } from './auth.js'
import { audit } from './audit.js'
import { announceBackup } from './alerts.js'
import { config as offsiteConfig, sendToServer, removeFromServer, offsiteRoutes } from './offsite.js'

// execFile convertido a promesa: se usa para llamar a pg_dump y a tar.
const exec = promisify(execFile)
// Carpeta raíz del proyecto.
export const ROOT = path.resolve(import.meta.dirname, '..')
// Carpeta donde se guardan los respaldos (BACKUP_DIR; por defecto backups/sistema).
export const DIR = path.resolve(process.env.BACKUP_DIR || path.join(ROOT, 'backups', 'sistema'))
// Hora, retención y zona horaria por defecto (se cambian en la pantalla Respaldos).
const HOUR = Math.min(23, Math.max(0, Number(process.env.BACKUP_HOUR ?? 6)))
const KEEP_DAYS = Math.max(1, Number(process.env.BACKUP_KEEP_DAYS || 30))
const TZ = process.env.APP_TZ || 'America/Santiago'
// En modo demo no hay pg_dump ni respaldos automáticos.
export const DEMO = process.env.DB_DRIVER === 'pglite'
// Windows usa bsdtar para crear .zip; en otros sistemas sale .tar.gz.
const WIN = process.platform === 'win32'
// Adjuntos (actas firmadas, documentos, fotos): la misma carpeta que usan el resto de los módulos.
export const UPLOADS = path.resolve(DEMO ? 'storage/demo-files' : 'storage/files')

// Qué entra en el respaldo del código: solo el código y la configuración de ejemplo, nunca secretos ni datos.
export const CODE = ['server', 'web/src', 'web/public', 'web/index.html', 'scripts', 'instalador', 'instalar.bat', '.gitignore', '.gitattributes', 'CHANGELOG.md', 'package.json', 'package-lock.json', 'vite.config.js', 'README.md', '.env.example', 'LICENSE']

// Fecha y hora local en partes (año, mes, día, hora...) para nombrar y programar respaldos.
export const stamp = (date = new Date()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(date).map(x => [x.type, x.value]))
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), name: `${p.year}${p.month}${p.day}-${p.hour}${p.minute}${p.second}` }
}

// Frecuencia, hora y retención se cambian desde la pantalla Respaldos; mientras nadie lo haga rigen los valores de .env.
// Frecuencias de respaldo automático elegibles.
const FREQUENCIES = { 6: 'Cada 6 horas', 12: 'Cada 12 horas', 24: 'Todos los días', 48: 'Cada 2 días', 168: 'Una vez por semana' }
// Lee la configuración guardada (frecuencia, hora y días de retención).
async function settings() {
  const [s] = await q('select every_hours, hour, keep_days from backup_settings where id = 1')
  return s || { every_hours: 24, hour: HOUR, keep_days: KEEP_DAYS }
}
// Número de día de una fecha, para comparar días sin zonas horarias.
const localDay = day => Date.parse(day + 'T00:00:00Z') / 86_400_000
// ¿Toca un respaldo automático en el instante «now», si el último fue «last»?
export function due(cfg, last, now = new Date()) {
  const t = stamp(now)
  if (cfg.every_hours < 24) {
    // Turnos a partir de la hora elegida (p. ej. 06, 12, 18, 00).
    const since = (t.hour - cfg.hour + 24) % cfg.every_hours
    return !last || new Date(last).getTime() < Math.floor(now.getTime() / 3_600_000) * 3_600_000 - since * 3_600_000
  }
  return t.hour >= cfg.hour && (!last || localDay(t.day) - localDay(stamp(new Date(last)).day) >= cfg.every_hours / 24)
}
// Fecha del último respaldo automático.
const lastAuto = async () => (await q("select max(created_at) as at from system_backups where mode = 'auto'"))[0].at
// Calcula cuándo toca el próximo respaldo automático.
async function nextRun(cfg) {
  const last = await lastAuto(), now = Date.now()
  if (due(cfg, last, new Date(now))) return new Date(now).toISOString()
  for (let t = Math.floor(now / 3_600_000 + 1) * 3_600_000; t < now + 9 * 86_400_000; t += 3_600_000)
    if (due(cfg, last, new Date(t))) return new Date(t).toISOString()
  return null
}

// Busca el programa pg_dump (PGDUMP_PATH o la instalación de PostgreSQL).
function pgDump() {
  if (process.env.PGDUMP_PATH) return process.env.PGDUMP_PATH
  if (!WIN) return 'pg_dump'
  const base = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'PostgreSQL')
  const versions = fs.existsSync(base) ? fs.readdirSync(base).filter(v => /^\d+$/.test(v)).sort((a, b) => b - a) : []
  for (const v of versions) { const p = path.join(base, v, 'bin', 'pg_dump.exe'); if (fs.existsSync(p)) return p }
  return 'pg_dump'
}

// Vuelca la base de datos a un archivo .dump con pg_dump.
export async function dumpDb(file) {
  if (DEMO && !process.env.PGDUMP_PATH) throw new Error('La base de la demo no se respalda con pg_dump')
  // Conexión por las variables PG* del entorno; la clave no pasa por la línea de comandos.
  await exec(pgDump(), ['--format=custom', '--no-owner', '--file', file], { env: process.env, timeout: 30 * 60_000, windowsHide: true })
}

// bsdtar (Windows 10+) crea el .zip con -a; en Linux/macOS sale como .tar.gz.
// «more» son argumentos extra de tar (otros -C con sus elementos); «gz» fuerza .tar.gz aunque sea Windows.
// Comprime carpetas o archivos con tar.
export const pack = (file, base, items, minutes, more = [], gz = false) => exec(WIN ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar',
  [WIN && !gz ? '-a' : '-z', '-cf', file, '-C', base, ...items, ...more], { timeout: minutes * 60_000, windowsHide: true })
// Comprime el código (sin secretos) en un .zip.
const zipCode = file => pack(file, ROOT, CODE.filter(p => fs.existsSync(path.join(ROOT, p))), 10)
// Comprime los archivos subidos.
async function zipUploads(file) {
  fs.mkdirSync(UPLOADS, { recursive: true }) // sin adjuntos todavía: queda la carpeta vacía
  await pack(file, path.dirname(UPLOADS), [path.basename(UPLOADS)], 60)
}
// Envío al servidor externo (si está configurado). Con «solo servidor externo», la copia local se borra cuando todo llegó bien.
// Envía los archivos al servidor externo si está configurado.
async function toOffsite(names) {
  const c = await offsiteConfig()
  if (!c?.enabled || !names.length) return {}
  try {
    await sendToServer(names.map(n => ({ path: path.join(DIR, n), name: n })))
    if (c.dest === 'remote') names.forEach(n => fs.rmSync(path.join(DIR, n), { force: true }))
    return { status: 'ok', only: c.dest === 'remote' }
  } catch (e) { return { status: 'error', error: e.message } }
}
// Nombres de las tres partes de un respaldo.
const PARTS = { db: 'Base de datos', code: 'Código', files: 'Archivos subidos' }

// Evita dos respaldos al mismo tiempo.
let running = false
// ¿Hay un respaldo en curso?
export const backupRunning = () => running
// Pausa o reanuda los respaldos (lo usa la restauración).
export const holdBackups = on => { running = on }
// Hace un respaldo completo: base, código y archivos; lo registra, lo envía fuera y aplica la retención.
export async function runBackup(mode, username = null) {
  if (running) throw fail(409, 'Ya hay un respaldo en curso')
  running = true
  try {
    fs.mkdirSync(DIR, { recursive: true })
    const { name } = stamp(), ext = WIN ? '.zip' : '.tar.gz', errors = []
    const out = { db_file: null, db_size: null, code_file: null, code_size: null, files_file: null, files_size: null }
    for (const [file, kind, make] of [[`base-${name}.dump`, 'db', dumpDb], [`codigo-${name}${ext}`, 'code', zipCode], [`archivos-${name}${ext}`, 'files', zipUploads]]) {
      const target = path.join(DIR, file)
      try {
        await make(target)
        const size = fs.statSync(target).size
        if (!size) throw new Error('el archivo quedó vacío')
        out[kind + '_file'] = file; out[kind + '_size'] = size
      } catch (e) {
        fs.rmSync(target, { force: true })
        errors.push(`${PARTS[kind]}: ${String(e.stderr || e.message).trim().split('\n')[0].slice(0, 200)}`)
      }
    }
    const remote = await toOffsite([out.db_file, out.code_file, out.files_file].filter(Boolean))
    const status = errors.length === 0 ? 'ok' : errors.length === 3 ? 'error' : 'parcial'
    const [row] = await q(`insert into system_backups(mode, db_file, db_size, code_file, code_size, status, error, username, files_file, files_size, remote_status, remote_error, remote_only) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning *`,
      [mode, out.db_file, out.db_size, out.code_file, out.code_size, status, errors.join(' · ') || null, username, out.files_file, out.files_size, remote.status || null, remote.error || null, !!remote.only])
    await retain()
    announceBackup(row).catch(e => console.error('No se pudo avisar el respaldo:', e.message)) // el aviso nunca debe afectar al respaldo
    return row
  } finally { running = false }
}

// Los automáticos más antiguos que la retención se borran; los manuales se conservan hasta que alguien los elimine.
// El último automático correcto nunca se borra, aunque ya haya vencido.
// Borra los respaldos automáticos que superan la retención.
async function retain() {
  const { keep_days } = await settings()
  const old = await q(`select * from system_backups where mode = 'auto' and created_at < now() - ($1 || ' days')::interval
    and id is distinct from (select id from system_backups where mode = 'auto' and status = 'ok' order by id desc limit 1)`, [String(keep_days)])
  for (const b of old) await discard(b)
}
// Nombres de los archivos de un respaldo.
const fileNames = b => [b.db_file, b.code_file, b.files_file].filter(Boolean)
// Borra del disco los archivos de un respaldo.
const removeFiles = b => fileNames(b).forEach(f => fs.rmSync(path.join(DIR, path.basename(f)), { force: true }))
// Quita un respaldo: sus archivos locales, su copia en el servidor externo (si la hay) y su fila.
async function discard(b) {
  removeFiles(b)
  if (b.remote_status === 'ok') await removeFromServer(fileNames(b).map(f => path.basename(f)))
  await q('delete from system_backups where id = $1', [b.id])
}

// Revisa cada minuto si ya toca (así un reinicio del servidor justo a la hora programada no pierde el respaldo).
// Arranca el reloj que revisa cada minuto si toca un respaldo automático.
export function startBackups() {
  if (DEMO) return
  const tick = async () => {
    try {
      if (due(await settings(), await lastAuto())) await runBackup('auto')
    } catch (e) { if (e.status !== 409) console.error('Respaldo automático:', e.message) }
  }
  setInterval(tick, 60_000).unref()
  setTimeout(tick, 30_000).unref()
}

// Rutas de Respaldos (solo administradores).
export function backupRoutes(app, wrap) {
  const ADMIN = allow('admin')
  offsiteRoutes(app, wrap)
  // Lista de respaldos y su configuración.
  app.get('/api/system-backups', ADMIN, wrap(async (req, res) => {
    const rows = await q('select * from system_backups order by id desc limit 200')
    const bytes = rows.reduce((t, r) => t + Number(r.db_size || 0) + Number(r.code_size || 0) + Number(r.files_size || 0), 0)
    const cfg = await settings()
    res.json({ rows, bytes, running, ...cfg, next: await nextRun(cfg), frequencies: Object.entries(FREQUENCIES).map(([id, text]) => ({ id, text })), dir: DIR, demo: DEMO })
  }))
  // Hace un respaldo manual ahora.
  app.post('/api/system-backups', ADMIN, wrap(async (req, res) => {
    const row = await runBackup('manual', req.user.username)
    await audit(req, 'Creó', 'Respaldos', `Respaldo manual #${row.id} (${row.status})`)
    res.json(row)
  }))
  // Cambia frecuencia, hora y retención.
  app.put('/api/system-backups/settings', ADMIN, wrap(async (req, res) => {
    const every = Number(req.body?.every_hours), hour = Number(req.body?.hour), keep = Number(req.body?.keep_days)
    if (!FREQUENCIES[every]) throw fail(400, 'Frecuencia no válida')
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) throw fail(400, 'La hora debe estar entre 0 y 23')
    if (!Number.isInteger(keep) || keep < 1 || keep > 3650) throw fail(400, 'La retención debe estar entre 1 y 3650 días')
    const before = await settings()
    await q(`insert into backup_settings(id, every_hours, hour, keep_days) values (1,$1,$2,$3)
      on conflict (id) do update set every_hours = excluded.every_hours, hour = excluded.hour, keep_days = excluded.keep_days, updated_at = now()`, [every, hour, keep])
    const changes = [['every_hours', 'Frecuencia', v => FREQUENCIES[v]], ['hour', 'Hora', v => String(v).padStart(2, '0') + ':00'], ['keep_days', 'Retención (días)', String]]
      .filter(([k]) => before[k] !== { every_hours: every, hour, keep_days: keep }[k])
      .map(([k, field, show]) => ({ field, before: show(before[k]), after: show({ every_hours: every, hour, keep_days: keep }[k]) }))
    if (changes.length) await audit(req, 'Modificó', 'Respaldos', 'Programación', changes)
    res.json({ ok: true })
  }))
  // Descarga una parte del respaldo (base, código o archivos).
  app.get('/api/system-backups/:id/:kind', ADMIN, wrap(async (req, res) => {
    const [b] = await q('select * from system_backups where id = $1', [Number(req.params.id) || 0])
    const file = b && { db: b.db_file, code: b.code_file, files: b.files_file }[req.params.kind]
    if (!file) throw fail(404, 'No existe')
    if (b.remote_only) throw fail(404, 'Este respaldo está solo en el servidor externo')
    const target = path.join(DIR, path.basename(file))
    if (!fs.existsSync(target)) throw fail(404, 'El archivo ya no está en el servidor')
    await audit(req, 'Descargó', 'Respaldos', file)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.download(target, file)
  }))
  // Reintenta el envío de un respaldo que quedó solo en este servidor (por ejemplo, porque el otro estaba apagado).
  app.post('/api/system-backups/:id/send', ADMIN, wrap(async (req, res) => {
    if (running) throw fail(409, 'Ya hay un respaldo en curso')
    const [b] = await q('select * from system_backups where id = $1', [Number(req.params.id) || 0])
    if (!b) throw fail(404, 'No existe')
    if (b.remote_only || b.remote_status === 'ok') throw fail(400, 'Este respaldo ya está en el servidor externo')
    if (!(await offsiteConfig())?.enabled) throw fail(400, 'El envío a un servidor externo no está activado')
    const names = fileNames(b).map(f => path.basename(f))
    if (!names.length || names.some(n => !fs.existsSync(path.join(DIR, n)))) throw fail(400, 'Los archivos ya no están en este servidor')
    running = true
    let r
    try { r = await toOffsite(names) } finally { running = false }
    await q('update system_backups set remote_status = $1, remote_error = $2, remote_only = $3 where id = $4', [r.status || null, r.error || null, !!r.only, b.id])
    await audit(req, 'Envió', 'Respaldos', `Respaldo #${b.id} al servidor externo (${r.status === 'ok' ? 'correcto' : 'falló'})`)
    if (r.status !== 'ok') throw fail(502, r.error || 'No se pudo enviar')
    res.json({ ok: true })
  }))
  // Elimina un respaldo (local y en el servidor externo).
  app.delete('/api/system-backups/:id', ADMIN, wrap(async (req, res) => {
    const [b] = await q('select * from system_backups where id = $1', [Number(req.params.id) || 0])
    if (!b) throw fail(404, 'No existe')
    await discard(b)
    await audit(req, 'Eliminó', 'Respaldos', `Respaldo #${b.id}`)
    res.json({ ok: true })
  }))
}
