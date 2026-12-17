// Paquete de migración: todo lo necesario para instalar el sistema idéntico en otro servidor (base de datos, archivos subidos,
// programa, configuración y la llave que descifra las cuentas guardadas). No es automático: lo crea un administrador cuando va a cambiar de servidor.
// Todo va cifrado (AES-256-GCM) con una frase de contraseña que se elige al crearlo y que el sistema no guarda.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import { q } from './db.js'
import { allow, fail, confirmPassword } from './auth.js'
import { audit } from './audit.js'
import { DIR, ROOT, CODE, UPLOADS, DEMO, stamp, dumpDb, pack, backupRunning, holdBackups } from './backups.js'

// Carpeta donde se dejan los paquetes de migración.
const OUT = path.join(DIR, 'migracion')
// Scripts de instalación que viajan dentro del paquete.
const ASSETS = path.join(import.meta.dirname, 'migracion')
// Llave que descifra las cuentas guardadas (viaja cifrada en el paquete).
const KEY_FILE = path.resolve(DEMO ? 'storage/demo-secret.key' : 'storage/secret.key')
// Windows o no (cambia cómo se comprime).
const WIN = process.platform === 'win32'
// Marca que identifica un archivo de paquete.
const MAGIC = 'STIMIG01'
// Paquete que se está creando ahora (paso actual y desde cuándo).
let job = null // { step, since } mientras se está creando uno

// Cifra el archivo con AES-256-GCM y la frase de contraseña elegida.
async function encrypt(src, dst, pass) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12)
  const header = Buffer.concat([Buffer.from(MAGIC), salt, iv])
  const key = crypto.scryptSync(pass, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 })
  const c = crypto.createCipheriv('aes-256-gcm', key, iv)
  c.setAAD(header)
  fs.writeFileSync(dst, header)
  await pipeline(fs.createReadStream(src), c, fs.createWriteStream(dst, { flags: 'a' }))
  fs.appendFileSync(dst, c.getAuthTag())
}

// Arma el paquete: respaldo de la base, código, archivos, configuración y llave; lo comprime y lo cifra.
async function build(id, pass) {
  const { name } = stamp()
  const work = fs.mkdtempSync(path.join(DIR, '.migracion-'))
  const step = s => { job.step = s }
  try {
    fs.mkdirSync(OUT, { recursive: true })
    const stage = path.join(work, 'dentro', '_migracion'), outer = path.join(work, 'sistema-ti-migracion-' + name)
    fs.mkdirSync(stage, { recursive: true }); fs.mkdirSync(outer, { recursive: true })

    step('Copiando la base de datos')
    await dumpDb(path.join(stage, 'base.dump'))

    step('Reuniendo la configuración')
    const envFile = path.join(ROOT, '.env')
    fs.writeFileSync(path.join(stage, 'env'), fs.existsSync(envFile) ? fs.readFileSync(envFile) : '')
    if (!fs.existsSync(KEY_FILE)) throw new Error('Falta la llave de cifrado (storage/secret.key)')
    fs.copyFileSync(KEY_FILE, path.join(stage, 'secret.key'))
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
    fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify({ app: 'Sistema TI', version: pkg.version, created: new Date().toISOString(), from: os.hostname(), node: process.version, port: Number(process.env.PORT || 3501), schema: process.env.PGSCHEMA || 'data' }, null, 2))

    step('Empaquetando el programa y los archivos subidos')
    fs.mkdirSync(UPLOADS, { recursive: true })
    const items = [...CODE, 'dist', 'certs', 'storage/files'].filter(p => fs.existsSync(path.join(ROOT, p)) || (DEMO && p === 'storage/files'))
    const tar = path.join(work, 'paquete.tar.gz')
    // El instalador espera storage/files; en la demo los archivos viven en otra carpeta.
    const inner = DEMO ? ['-C', path.dirname(UPLOADS), path.basename(UPLOADS)] : []
    await pack(tar, ROOT, items.filter(p => !DEMO || p !== 'storage/files'), 240, ['-C', path.join(work, 'dentro'), '_migracion', ...inner], true)

    step('Cifrando')
    await encrypt(tar, path.join(outer, 'paquete.enc'), pass)
    fs.rmSync(tar, { force: true })

    step('Armando el instalador')
    for (const f of ['decifrar.mjs', 'instalar.bat', 'instalar.ps1', 'LEEME.txt']) if (fs.existsSync(path.join(ASSETS, f))) fs.copyFileSync(path.join(ASSETS, f), path.join(outer, f))
    const file = `sistema-ti-migracion-${name}${WIN ? '.zip' : '.tar.gz'}`
    await pack(path.join(OUT, file), work, [path.basename(outer)], 240)
    const size = fs.statSync(path.join(OUT, file)).size
    await q("update migration_packages set status = 'ok', file = $1, size = $2 where id = $3", [file, size, id])
  } catch (e) {
    await q("update migration_packages set status = 'error', error = $1 where id = $2", [String(e.stderr || e.message).trim().split('\n')[0].slice(0, 300), id])
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
    job = null; holdBackups(false)
  }
}

// Rutas del paquete de migración (solo administradores).
export function migrationRoutes(app, wrap) {
  const ADMIN = allow('admin')
  const list = async () => {
    if (!job) await q("update migration_packages set status = 'error', error = 'Se interrumpió (el servidor se reinició)' where status = 'creando'")
    return q('select id, created_at, username, file, size, status, error from migration_packages order by id desc limit 30')
  }
  // Lista de paquetes y estado del que se está creando.
  app.get('/api/migration', ADMIN, wrap(async (req, res) => res.json({ packages: await list(), job, demo: DEMO })))
  // Crea un paquete nuevo (pide la clave del administrador y una frase de contraseña).
  app.post('/api/migration', ADMIN, wrap(async (req, res) => {
    await confirmPassword(req.user.id, req.body?.admin_password)
    const pass = typeof req.body?.passphrase === 'string' ? req.body.passphrase : ''
    if (pass.length < 12 || pass.length > 200) throw fail(400, 'La frase de contraseña debe tener al menos 12 caracteres')
    if (job || backupRunning()) throw fail(409, 'Hay un respaldo o un paquete en curso')
    holdBackups(true)
    job = { step: 'Iniciando', since: new Date().toISOString(), username: req.user.username }
    let row
    try {
      [row] = await q("insert into migration_packages(username, status) values ($1, 'creando') returning id", [req.user.username])
      await audit(req, 'Creó', 'Respaldos', `Paquete de migración #${row.id}`)
    } catch (e) { job = null; holdBackups(false); throw e }
    build(row.id, pass).catch(e => console.error('Paquete de migración:', e.message)) // sigue en segundo plano; se consulta con GET
    res.status(202).json({ ok: true, id: row.id })
  }))
  // Descarga el paquete.
  app.get('/api/migration/:id/download', ADMIN, wrap(async (req, res) => {
    const [p] = await q("select * from migration_packages where id = $1 and status = 'ok'", [Number(req.params.id) || 0])
    const target = p && path.join(OUT, path.basename(p.file))
    if (!target || !fs.existsSync(target)) throw fail(404, 'No existe')
    await audit(req, 'Descargó', 'Respaldos', `Paquete de migración #${p.id}`)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.download(target, p.file)
  }))
  // Elimina el paquete.
  app.delete('/api/migration/:id', ADMIN, wrap(async (req, res) => {
    const [p] = await q('select * from migration_packages where id = $1', [Number(req.params.id) || 0])
    if (!p) throw fail(404, 'No existe')
    if (p.status === 'creando' && job) throw fail(409, 'Todavía se está creando')
    if (p.file) fs.rmSync(path.join(OUT, path.basename(p.file)), { force: true })
    await q('delete from migration_packages where id = $1', [p.id])
    await audit(req, 'Eliminó', 'Respaldos', `Paquete de migración #${p.id}`)
    res.json({ ok: true })
  }))
}
