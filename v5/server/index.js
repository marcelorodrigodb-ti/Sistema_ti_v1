// Servidor principal de Sistema TI.
// Orden de este archivo: 1) conexión a la base y tareas periódicas, 2) cabeceras de seguridad y compresión,
// 3) primera configuración y rutas públicas (login, certificado), 4) middleware de sesión (desde aquí todo exige usuario),
// 5) rutas propias (empresas, panel, ingresos, actas, archivos, auditoría), 6) CRUD genérico (crud.js),
// 7) archivos estáticos de la interfaz (dist/) y manejo de errores, 8) arranque HTTP/HTTPS en un solo puerto.
import express from 'express'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import https from 'node:https'
import http from 'node:http'
import zlib from 'node:zlib'
import { promisify } from 'node:util'
import { init, q, tx } from './db.js'
import * as auth from './auth.js'
import { audit, sessionEvent, search, browser, purgeLogs } from './audit.js'
import { entities } from './entities.js'
import { intakeRoutes } from './intake.js'
import { knowledgeRoutes } from './knowledge.js'
import { statusRoutes, latest, monitored } from './netstatus.js'
import { switchRoutes } from './switches.js'
import { reportRoutes } from './reports.js'
import { documentRoutes } from './documents.js'
import { backupRoutes, startBackups } from './backups.js'
import { migrationRoutes } from './migration.js'
import { deliveryRoutes, removeVoided, recipient, voidable, markVoided, author, areaHead, listDocs } from './deliveries.js'
import { monitorRoutes, startMonitor } from './monitor.js'
import { ticketRoutes, OPEN } from './tickets.js'
import { mailRoutes, startMail } from './mail.js'
import { UPLOADS } from './attachments.js'
import { alertRoutes, announceAuditPurge, announceSessionsClosed, announce } from './alerts.js'
import { exportRoutes } from './export.js'
import { userRoutes } from './users.js'
import * as certs from './certs.js'
import { dualPort } from './dualport.js'
import { twoFactorRoutes, start as startSecondFactor, finishLogin } from './twofactor.js'
import { profileRoutes } from './permissions.js'
import { startReports, sendReport, REPORTS } from './weekly.js'
import { restartRoutes } from './restart.js'
import { loadAccounts, importEnvAccounts } from './accounts.js'
import { ACCESSORIES, cleanAccessories, COPIES } from './accessories.js'
import { crud, checkRef, addEvent, createRow, teamSql } from './crud.js'

// Utilidades de autenticación usadas en todas las rutas.
const { fail, allow, session, newPasswordHash } = auth
// Middleware: solo administradores y personal de TI.
const IT = allow('admin', 'ti')
// Envuelve un manejador async para que cualquier error llegue al manejador de errores del final.
const wrap = fn => (req, res, next) => fn(req, res).catch(next)
// Valida que el valor sea un entero (400 si no).
const int = (v, label) => { const n = Number(v); if (!Number.isInteger(n)) throw fail(400, `${label} inválido`); return n }

// Conecta a la base y aplica el esquema; si falla, el servidor no arranca.
await init().catch(e => {
  console.error(`No se pudo conectar a la base de datos: ${e.message}\nRevise PGHOST, PGUSER y PGPASSWORD en el archivo .env`)
  process.exit(1)
})
fs.mkdirSync(UPLOADS, { recursive: true })

// Limpieza al arrancar y luego una vez al día.
// Limpieza de auditoría vencida.
const purge = () => purgeLogs().catch(e => console.error('No se pudo limpiar la auditoría:', e.message))
await purge()
setInterval(purge, 24 * 60 * 60_000).unref()

// Las sesiones vencidas se cierran cada minuto, aunque nadie vuelva a usarlas.
// Cierra las sesiones vencidas.
const sweep = () => auth.closeExpired().catch(e => console.error('No se pudieron cerrar sesiones:', e.message))
await sweep()
setInterval(sweep, 60_000).unref()

// Aplicación de Express: todas las rutas cuelgan de ella.
const app = express()
app.disable('x-powered-by')
// Cabeceras de seguridad: solo se ejecuta y carga contenido del propio servidor.
// Cabeceras de seguridad: solo se ejecuta y carga contenido del propio servidor (CSP), sin marcos ni sniffing.
const HEADERS = {
  'Content-Security-Policy': "default-src 'self'; connect-src 'self' http://127.0.0.1:9100 https://127.0.0.1:9101; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin'
}
// Con HTTPS, el navegador recuerda que este sitio solo se abre cifrado.
// El mismo puerto atiende HTTP y HTTPS, asi que no se fuerza el cifrado: si un navegador guardo esa orden antes, se le retira.
app.use((req, res, next) => { res.set(HEADERS); if (req.secure) res.set('Strict-Transport-Security', 'max-age=0'); next() })
app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next() })
// Respuestas JSON de más de 1 KB comprimidas (listas de tickets, equipos, auditoría...): menos datos por la red, sobre todo en celulares.
// Compresión gzip de las respuestas JSON grandes.
const gzip = promisify(zlib.gzip)
app.use('/api', (req, res, next) => {
  const send = res.json.bind(res)
  res.json = body => {
    if (!req.acceptsEncodings('gzip') || res.headersSent) return send(body)
    const text = JSON.stringify(body)
    if (text === undefined || text.length < 1024) return send(body)
    gzip(text).then(data => res.set({ 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' }).type('json').send(data), next)
    return res
  }
  next()
})
// Antes de iniciar sesión solo se aceptan cuerpos pequeños.
// Lectores de JSON con límite de tamaño: pequeño para login, mayor para el resto de la API.
const smallJson = express.json({ limit: '20kb' }), bigJson = express.json({ limit: '3mb' })

// ---------- Configuración inicial y sesión ----------
// ¿Todavía no existe ningún usuario? Entonces falta la primera configuración.
const needsSetup = async () => !(await q('select 1 from users limit 1')).length

// Versión instalada, leída de package.json.
const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
// Versión instalada (la usan estado.bat y el actualizador).
app.get('/api/version', (req, res) => res.json({ version: VERSION }))
// Indica si falta la primera configuración.
// Vencimiento de la asignación actual: corre desde la firma del acta de entrega o renovación, igual que en Actas.
async function assignmentDue(company, asset) {
  const actas = await q(`select kind, signed_at::text as signed, snapshot from actas where company_id = $1 and voided_at is null
    and snapshot->'lines' @> jsonb_build_array(jsonb_build_object('asset_id', $2::int)) order by number desc`, [company, asset])
  for (const a of actas) {
    if (a.kind === 'devolucion') break
    if (!a.signed) continue
    const months = a.snapshot.validity_months || Math.min(...a.snapshot.lines.map(l => l.renewal_months).filter(Boolean), Infinity)
    if (!Number.isFinite(months)) return null
    const [y, m, d] = a.signed.slice(0, 10).split('-').map(Number)
    return new Date(Date.UTC(y, m - 1 + months, d)).toISOString().slice(0, 10)
  }
  return actas.length && actas[0].kind !== 'devolucion' ? 'pendiente' : null
}

// Ficha pública del equipo (lo que se ve al leer el QR sin ingresar): solo estos datos, nunca el historial.
// Con tope de consultas por equipo de origen, para que no se pueda recorrer el inventario probando códigos.
const lookups = new Map()
app.get('/api/public/asset/:code', wrap(async (req, res) => {
  const now = Date.now()
  if (lookups.size > 5000) lookups.clear()
  let hits = lookups.get(req.ip)
  if (!hits || hits.until < now) lookups.set(req.ip, hits = { n: 0, until: now + 60_000 })
  if (++hits.n > 30) throw fail(429, 'Demasiadas consultas. Espere un minuto.')
  const found = await q(`select a.id, a.company_id, c.name as company, a.code, t.name as type, a.brand, a.model, a.serial, a.status,
      case when a.status = 'asignado' then p.name end as person,
      case when a.status = 'asignado' then ar.name end as area
    from assets a join companies c on c.id = a.company_id
    left join asset_types t on t.id = a.type_id
    left join people p on p.id = a.person_id
    left join areas ar on ar.id = coalesce(p.area_id, a.owner_area_id)
    where lower(a.code) = lower($1) or lower(a.serial) = lower($1)
    order by c.name limit 5`, [req.params.code])
  res.json(await Promise.all(found.map(async ({ id, company_id, ...a }) => ({ ...a, expires: a.status === 'asignado' ? await assignmentDue(company_id, id) : null }))))
}))

app.get('/api/setup', wrap(async (req, res) => res.json({ needed: await needsSetup() })))

// Primera configuración: crea la empresa y el administrador. Solo desde el propio servidor y solo si no hay usuarios.
app.post('/api/setup', smallJson, wrap(async (req, res) => {
  // Solo desde el propio servidor, para que nadie de la red tome la instalación.
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) throw fail(403, 'Configure el sistema desde el propio servidor')
  if (!await needsSetup()) throw fail(409, 'Ya está configurado')
  const { company, username, password } = req.body || {}
  if (!company?.trim() || !username?.trim()) throw fail(400, 'Complete todos los campos')
  const hash = await newPasswordHash(password)
  const userId = await tx(async run => {
    const [c] = await run('insert into companies(name) values ($1) returning id', [company.trim()])
    const [u] = await run("insert into users(company_id, username, pass_hash, role) values ($1,$2,$3,'admin') returning id", [c.id, username.trim(), hash])
    return u.id
  })
  res.json({ token: await auth.createSession(userId, username.trim(), req, 'Primera configuración') })
}))

// Certificado raíz (solo la parte pública) para instalar en los equipos cliente.
// Certificado raíz (parte pública) que los equipos cliente deben instalar.
const CA = path.join(certs.DIR, 'ca.crt')
// Hay HTTPS si existe certs/server.key (y no es modo demo).
const useTls = process.env.DB_DRIVER !== 'pglite' && fs.existsSync(path.join(certs.DIR, 'server.key'))

// Huella y vencimiento del certificado raíz.
app.get('/api/cert/info', (req, res) => {
  if (!fs.existsSync(CA)) return res.json({ available: false })
  const c = new crypto.X509Certificate(fs.readFileSync(CA))
  res.json({ available: true, fingerprint: c.fingerprint256, expires: new Date(c.validTo).toISOString() })
})
// Descarga el certificado raíz (.crt).
app.get('/api/cert', (req, res, next) => {
  if (!fs.existsSync(CA)) return next(fail(404, 'No hay certificado'))
  res.type('application/x-x509-ca-cert').download(path.resolve(CA), 'sistema-ti-ca.crt')
})

// Con verificación en dos pasos devuelve el identificador del segundo paso; si no, la sesión.
// Valida el ingreso; si el usuario tiene segundo factor devuelve el desafío en vez de la sesión.
async function signIn(req) {
  const r = await auth.login(req.body?.username, req.body?.password, req)
  return r.pending ? { second_factor: true, challenge: await startSecondFactor(r.pending, req), via: 'Telegram' } : r
}
// Ingreso con usuario y clave.
app.post('/api/login', smallJson, wrap(async (req, res) =>
  res.json(await signIn(req))))
// Segundo paso: código recibido por Telegram.
app.post('/api/login/verify', smallJson, wrap(async (req, res) => res.json({ token: await finishLogin(req) })))

// DESDE AQUÍ todas las rutas /api exigen una sesión válida (token) y aplican el perfil de permisos.
app.use('/api', session)
// Certificado SSL: estado y renovación (solo administradores).
// Estado del certificado del servidor (administradores).
app.get('/api/cert/status', auth.allow('admin'), (req, res) => res.json(certs.status()))
// Renueva el certificado del servidor y lo carga en caliente.
app.post('/api/cert/renew', auth.allow('admin'), wrap(async (req, res) => {
  await auth.confirmPassword(req.user.id, req.body?.admin_password)
  const r = await certs.renew({ full: !!req.body?.full })
  if (useTls) certs.reload(server)
  await audit(req, 'Modificó', 'Seguridad', 'Certificado SSL', [{ field: 'Certificado', before: '', after: r.caChanged ? 'renovado con CA nueva' : 'renovado (misma CA)' }])
  announce('cert_renewed', `🔐 Un administrador renovó el certificado SSL. ${r.caChanged ? 'Se creó una CA nueva: hay que reinstalar el certificado en los equipos.' : 'La CA no cambió: no hay que hacer nada en los equipos.'}`, 'Certificado SSL', 'Certificado SSL').catch(() => {})
  res.json({ ...r, ...certs.status() })
}))
// La subida de backups recibe el archivo tal cual: un .json no debe pasar por el lector de JSON.
// La subida de archivos recibe el archivo tal cual; el resto de las peticiones usa el lector de JSON.
app.use('/api', (req, res, next) => req.method === 'POST' && /^\/(files|helpdesk\/\d+\/attachments)\/?$/i.test(req.path) ? next() : bigJson(req, res, next))
// Asegura que req.body siempre exista.
app.use('/api', (req, res, next) => { req.body ??= {}; next() })

// Cierra la sesión.
app.post('/api/logout', wrap(async (req, res) => { await auth.logout(req.token); res.json({ ok: true }) }))
// La pantalla avisa que hay actividad (la sesión ya se renovó al autenticar) y consulta cuánto lleva inactiva.
// El navegador avisa actividad del usuario (la sesión se renueva en el middleware).
app.post('/api/session/activity', (req, res) => res.json({ ok: true }))
// El navegador consulta si la sesión sigue activa (no cuenta como actividad).
app.get('/api/session/status', (req, res) => res.json({ idle: req.user.idle }))

// Datos del usuario, su empresa, sus permisos y las empresas disponibles.
app.get('/api/me', wrap(async (req, res) => {
  const companies = req.user.role === 'admin'
    ? await q('select id, name, ruc, address, logo, favicon, acta_text, acta_return_text, acta_renewal_text, renewal_warn_days from companies order by name')
    : await q('select id, name, ruc, address, logo, favicon, acta_text, acta_return_text, acta_renewal_text, renewal_warn_days from companies where id = $1', [req.company])
  res.json({ user: req.user, company: req.company, companies, entities })
}))

// ---------- Empresas y usuarios ----------
// Valida y limpia los datos de una empresa.
function companyData(b) {
  if (!b.name?.trim()) throw fail(400, 'Falta el nombre de la empresa')
  if (b.logo && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(b.logo)) throw fail(400, 'El logo debe ser PNG, JPG o WEBP')
  if (b.favicon) {
    const m = /^data:image\/(png|jpeg|webp|svg\+xml|x-icon|vnd\.microsoft\.icon);base64,([A-Za-z0-9+/=]+)$/.exec(b.favicon)
    if (!m || b.favicon.length > 400_000) throw fail(400, 'El icono debe ser PNG, JPG, WEBP, SVG o ICO de hasta 256 KB')
    // Un SVG no puede traer código: se descarta si contiene scripts, manejadores o referencias externas.
    if (m[1] === 'svg+xml' && /<script|<!DOCTYPE|<!ENTITY|\son\w+\s*=|javascript:|<foreignObject|href\s*=\s*["'](?!#)/i.test(Buffer.from(m[2], 'base64').toString('utf8'))) throw fail(400, 'El SVG contiene elementos no permitidos')
  }
  return [b.name.trim(), b.ruc || null, b.address || null, b.logo || null, b.favicon || null]
}
// Crea una empresa (administradores).
app.post('/api/companies', allow('admin'), wrap(async (req, res) => {
  const data = companyData(req.body)
  const [row] = await q('insert into companies(name, ruc, address, logo, favicon) values ($1,$2,$3,$4,$5) returning id', data)
  await audit(req, 'Creó', 'Empresas', data[0])
  res.json(row)
}))
// Modifica una empresa.
app.put('/api/companies/:id', allow('admin'), wrap(async (req, res) => {
  const id = int(req.params.id, 'id'), data = companyData(req.body)
  const [old] = await q('select name, ruc, address, logo, favicon from companies where id = $1', [id])
  if (!old) throw fail(404, 'No existe')
  await q('update companies set name=$1, ruc=$2, address=$3, logo=$4, favicon=$5 where id=$6', [...data, id])
  const changes = [['name', 'Nombre'], ['ruc', 'RUC'], ['address', 'Dirección'], ['logo', 'Logo'], ['favicon', 'Icono de pestaña']]
    .map(([key, field], i) => (old[key] ?? '') === (data[i] ?? '') ? null
      : ['logo', 'favicon'].includes(key) ? { field, before: '', after: 'actualizado' } : { field, before: old[key] || '', after: data[i] || '' })
    .filter(Boolean)
  if (changes.length) await audit(req, 'Modificó', 'Empresas', data[0], changes)
  res.json({ ok: true })
}))

// Textos legales de las actas (mantenedor propio, para no mezclarlos con los datos de la empresa).
// Textos configurables del acta (entrega, devolución, renovación).
// ---------- Versiones de documentos ----------
const DOC_TYPES = { acta_entrega: 'Acta de entrega', acta_devolucion: 'Acta de devolución', acta_renovacion: 'Acta de renovación',
  entrega_insumos: 'Entrega de insumos', ingreso: 'Comprobante de ingreso' }
// Valida los datos de una versión.
const docVersionData = body => {
  const text = (k, label, max) => {
    const v = String(body[k] ?? '').trim()
    if (!v || v.length > max) throw fail(400, `${label}: obligatorio, hasta ${max} caracteres`)
    return v
  }
  if (!Object.hasOwn(DOC_TYPES, body.doc_type)) throw fail(400, 'Tipo de documento inválido')
  const from = String(body.valid_from ?? '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || new Date(from + 'T00:00:00Z').toJSON()?.slice(0, 10) !== from) throw fail(400, 'Fecha de implementación inválida')
  return [body.doc_type, text('code', 'Código', 40), text('version', 'Versión', 20), from]
}
const docLabel = ([type, code, version, from]) => `${DOC_TYPES[type]} · ${code} v${version} desde ${from}`
const DOC_COLUMNS = 'id, doc_type, code, version, valid_from::text as valid_from'
app.get('/api/doc-versions', wrap(async (req, res) =>
  res.json(await q(`select ${DOC_COLUMNS} from doc_versions where company_id = $1`, [req.company]))))
app.post('/api/doc-versions', allow('admin'), wrap(async (req, res) => {
  const data = docVersionData(req.body)
  const [row] = await q(`insert into doc_versions(company_id, doc_type, code, version, valid_from) values ($1, $2, $3, $4, $5) returning ${DOC_COLUMNS}`, [req.company, ...data])
  await audit(req, 'Creó', 'Versiones de documentos', docLabel(data))
  res.json(row)
}))
app.put('/api/doc-versions/:id', allow('admin'), wrap(async (req, res) => {
  const data = docVersionData(req.body)
  const [row] = await q(`update doc_versions set doc_type = $3, code = $4, version = $5, valid_from = $6 where id = $1 and company_id = $2 returning ${DOC_COLUMNS}`,
    [int(req.params.id, 'id'), req.company, ...data])
  if (!row) throw fail(404, 'No existe')
  await audit(req, 'Modificó', 'Versiones de documentos', docLabel(data))
  res.json(row)
}))
app.delete('/api/doc-versions/:id', allow('admin'), wrap(async (req, res) => {
  const [row] = await q(`delete from doc_versions where id = $1 and company_id = $2 returning ${DOC_COLUMNS}`, [int(req.params.id, 'id'), req.company])
  if (!row) throw fail(404, 'No existe')
  await audit(req, 'Eliminó', 'Versiones de documentos', docLabel([row.doc_type, row.code, row.version, row.valid_from]))
  res.json({ ok: true })
}))

const ACTA_TEXTS = [['acta_text', 'Texto del acta de entrega'], ['acta_return_text', 'Texto del acta de devolución'], ['acta_renewal_text', 'Texto del acta de renovación']]
// Guarda los textos del acta (por defecto vienen vacíos).
app.put('/api/companies/:id/acta-texts', allow('admin'), wrap(async (req, res) => {
  const id = int(req.params.id, 'id')
  const data = ACTA_TEXTS.map(([key]) => {
    const v = req.body[key]
    if (v != null && (typeof v !== 'string' || v.length > 20000)) throw fail(400, 'Texto demasiado largo')
    return v?.trim() || null
  })
  const [old] = await q('select name, acta_text, acta_return_text, acta_renewal_text, renewal_warn_days from companies where id = $1', [id])
  if (!old) throw fail(404, 'No existe')
  const warn = req.body.renewal_warn_days === undefined ? old.renewal_warn_days : Number(req.body.renewal_warn_days)
  if (!Number.isInteger(warn) || warn < 1 || warn > 365) throw fail(400, 'Los días de aviso deben estar entre 1 y 365')
  await q('update companies set acta_text=$1, acta_return_text=$2, acta_renewal_text=$3, renewal_warn_days=$4 where id=$5', [...data, warn, id])
  const changes = ACTA_TEXTS.filter(([key], i) => (old[key] ?? null) !== data[i]).map(([, field]) => ({ field, before: '', after: 'actualizado' }))
  if (old.renewal_warn_days !== warn) changes.push({ field: 'Días de aviso de renovación', before: String(old.renewal_warn_days), after: String(warn) })
  if (changes.length) await audit(req, 'Modificó', 'Empresas', old.name, changes)
  res.json({ ok: true })
}))

userRoutes(app, wrap)
twoFactorRoutes(app, wrap)
profileRoutes(app, wrap, allow, fail)

// ---------- Avisos de la campana (consulta liviana, se pide al cambiar de pantalla) ----------
// Alertas del encabezado: hosts caídos y otros avisos.
app.get('/api/alerts', IT, wrap(async (req, res) => {
  // Hosts monitoreados que hoy no responden (última medición del monitoreo).
  const ids = (await monitored(req.company)).filter(h => { const l = latest.get(h.id); return l && l.ip === h.ip && !l.up }).map(h => h.id)
  const hosts = ids.length ? await q('select id, hostname, ip from hosts where company_id = $1 and id = any($2::int[]) order by hostname', [req.company, ids]) : []
  const assets = await q(`select id, code, brand, model, renewal_date, renewal_date < current_date as expired from assets
    where company_id = $1 and status <> 'baja' and renewal_date <= current_date + (select renewal_warn_days from companies where id = $1) order by renewal_date`, [req.company])
  const stock = await q('select id, name, stock, min_stock from consumables where company_id = $1 and stock < min_stock order by name', [req.company])
  res.json({ count: hosts.length + assets.length + stock.length, down: hosts.length, hosts, assets, stock })
}))

// ---------- Panel ----------
// Datos del panel principal.
app.get('/api/dashboard', IT, wrap(async (req, res) => {
  const c = [req.company]
  const [{ days: warnDays }] = await q('select renewal_warn_days as days from companies where id = $1', c)
  const [assets] = await q(`select count(*)::int as total,
      count(*) filter (where status = 'asignado')::int as delivered,
      count(*) filter (where status <> 'baja' and renewal_date >= current_date and renewal_date <= current_date + $2::int)::int as expiring,
      count(*) filter (where status <> 'baja' and renewal_date < current_date)::int as expired
    from assets where company_id = $1`, [...c, warnDays])
  const [{ n: deliveredWeek }] = await q(`select count(*)::int as n from asset_events
    where company_id = $1 and kind = 'entrega' and at >= date_trunc('week', now())`, c)
  const weekly = await q(`select to_char(w, 'DD/MM') as label, coalesce(sum(-m.qty), 0)::int as value
    from generate_series(date_trunc('week', now()) - interval '7 weeks', date_trunc('week', now()), interval '1 week') w
    left join stock_moves m on m.company_id = $1 and m.qty < 0 and not m.voided and date_trunc('week', m.at) = w
    group by w order by w`, c)
  res.json({
    ...assets, deliveredWeek, weekly, warnDays,
    areas: await q(`select coalesce(a.name, 'Sin área') as label, sum(-m.qty)::int as value from stock_moves m
      left join people p on p.id = m.person_id left join areas a on a.id = coalesce(m.area_id, p.area_id)
      where m.company_id = $1 and m.qty < 0 and not m.voided and m.at >= date_trunc('week', now())
      group by 1 order by 2 desc limit 5`, c),
    renewals: await q(`select id, code, brand, model, renewal_date from assets where company_id=$1 and status<>'baja'
      and renewal_date <= current_date + $2::int order by renewal_date limit 50`, [...c, warnDays]),
    lowStock: await q('select name, stock, min_stock from consumables where company_id=$1 and stock < min_stock order by name', c),
    tickets: (await q('select count(*)::int as n from tickets where company_id=$1 and status = any($2)', [...c, OPEN]))[0].n
  })
}))

// ---------- Guías de ingreso ----------
// Carga de activos y stock. Las tres formas de ingreso comparten tabla y se distinguen por «kind».
// Tipos de ingreso de equipos: guía de ingreso y registro manual.
const INTAKES = { guia: { module: 'Guías de ingreso' }, manual: { module: 'Ingreso manual', prefix: 'I-MAN', digits: 6 }, inicial: { module: 'Stock inicial', prefix: 'INI' } }
// Motivos de ingreso permitidos.
const REASONS = ['Compra directa', 'Donación', 'Traspaso desde otra empresa', 'Reposición por garantía', 'Ajuste de inventario', 'Normalización de equipo', 'Otro']

intakeRoutes(app, IT, wrap)
knowledgeRoutes(app, wrap)
ticketRoutes(app, wrap)
mailRoutes(app, wrap)
await importEnvAccounts().catch(e => console.error('No se pudieron copiar las cuentas de .env:', e.message))
await loadAccounts()
alertRoutes(app, wrap)
// Lista de accesorios que se pueden marcar.
app.get('/api/accessories', wrap(async (req, res) => res.json(ACCESSORIES)))
// Copias del acta (cada una con su marca de agua).
app.get('/api/acta-copies', wrap(async (req, res) => res.json(COPIES)))
statusRoutes(app, IT, wrap)
switchRoutes(app, IT, wrap)
deliveryRoutes(app, IT, wrap)
reportRoutes(app)
documentRoutes(app)
backupRoutes(app, wrap)
migrationRoutes(app, wrap)
monitorRoutes(app, wrap)
startMonitor()
startBackups()
startReports()
startMail()

// Lista de guías de ingreso.
app.get('/api/guides', IT, wrap(async (req, res) =>
  res.json(await q(`select g.*, (select count(*)::int from assets a where a.guide_id=g.id) as assets,
      (select coalesce(sum(m.qty), 0)::int from stock_moves m where m.guide_id=g.id) as units,
      coalesce((select p.name from users u join people p on p.id=u.person_id where u.username=g.voided_by), g.voided_by) as voided_by
    from guides g where company_id=$1 and kind=$2 order by id desc`, [req.company, INTAKES[req.query.kind] ? req.query.kind : 'guia']))))

// Una guía con sus equipos.
app.get('/api/guides/:id', IT, wrap(async (req, res) => {
  const id = int(req.params.id, 'id')
  const [guide] = await q('select * from guides where id=$1 and company_id=$2', [id, req.company])
  if (!guide) throw fail(404, 'No existe')
  if (guide.voided_by) guide.voided_by = (await q('select p.name from users u join people p on p.id=u.person_id where u.username=$1', [guide.voided_by]))[0]?.name || guide.voided_by
  // Nombre de quien lo registró, para el comprobante impreso.
  guide.registered_by = (await q('select p.name from users u join people p on p.id=u.person_id where u.username=$1', [guide.username]))[0]?.name || guide.username
  res.json({
    guide,
    assets: await q(`select a.code, t.name as type, a.brand, a.model, a.serial, a.cost, a.warranty_until, ar.name as area from assets a
      left join asset_types t on t.id=a.type_id left join areas ar on ar.id=a.bought_area_id where a.guide_id=$1 order by a.id`, [id]),
    items: await q('select c.name, c.unit, m.qty from stock_moves m join consumables c on c.id=m.consumable_id where m.guide_id=$1 order by m.id', [id])
  })
}))

// Crea una guía de ingreso: registra los equipos y su trazabilidad en una sola transacción.
app.post('/api/guides', IT, wrap(async (req, res) => {
  const { kind = 'guia', date, notes, invoice, purchase_order, reason, area_id, assets = [], items = [] } = req.body
  const intake = INTAKES[kind]
  if (!intake) throw fail(400, 'Tipo de ingreso inválido')
  if (!date) throw fail(400, 'Falta la fecha')
  if (!Array.isArray(assets) || !Array.isArray(items) || (!assets.length && !items.length)) throw fail(400, 'El ingreso no tiene líneas')
  if (assets.length > 500 || items.length > 500) throw fail(400, 'Máximo 500 líneas por ingreso')
  let number = String(req.body.number || '').trim()
  let supplier = null
  const supplierId = kind === 'inicial' ? null : Number(req.body.supplier_id) || null
  if (supplierId) {
    const [row] = await q('select name from suppliers where id=$1 and company_id=$2', [supplierId, req.company])
    if (!row) throw fail(400, 'Proveedor: referencia inválida')
    supplier = row.name
  }
  if (kind === 'guia') {
    if (!number || !supplier) throw fail(400, 'El proveedor y el número de guía son obligatorios')
    const [same] = await q("select 1 from guides where company_id=$1 and kind='guia' and supplier_id=$2 and lower(number)=lower($3) and voided_at is null", [req.company, supplierId, number])
    if (same) throw fail(400, `La guía ${number} de ${supplier} ya está ingresada`)
  }
  if (kind === 'manual' && !REASONS.includes(reason)) throw fail(400, 'Indique el motivo del ingreso')
  // Validar todo antes de escribir, para no dejar ingresos a medias.
  const errors = []
  const line = async (list, i, check) => {
    try { await check() } catch (e) {
      if (!e.status) throw e
      errors.push({ list, i, text: e.message })
    }
  }
  const serials = new Set(), codes = new Set()
  for (const [index, a] of assets.entries()) await line('assets', index, async () => {
    if (!a.type_id) throw fail(400, 'Cada equipo necesita un tipo')
    await checkRef('asset_types', int(a.type_id, 'Tipo'), req.company, 'Tipo')
    const serial = String(a.serial || '').trim().toLowerCase(), code = kind === 'inicial' ? String(a.code || '').trim() : ''
    if (serial) {
      const key = a.type_id + '/' + serial
      const [same] = await q("select code from assets where company_id=$1 and type_id=$2 and lower(serial)=$3 and status <> 'baja'", [req.company, int(a.type_id, 'Tipo'), serial])
      if (same || serials.has(key)) throw fail(400, `La serie ${a.serial} ya está ${same ? 'registrada en ' + same.code : 'repetida en este ingreso'}`)
      serials.add(key)
    }
    if (code) {
      const [same] = await q('select 1 from assets where company_id=$1 and code=$2', [req.company, code])
      if (same || codes.has(code)) throw fail(400, `El código ${code} ya existe`)
      codes.add(code)
    }
  })
  const seen = new Set()
  for (const [index, i] of items.entries()) await line('items', index, async () => {
    const id = int(i.id || undefined, 'Artículo')
    await checkRef('consumables', id, req.company, 'Artículo')
    if (!(int(i.qty || 0, 'Cantidad') > 0)) throw fail(400, 'La cantidad debe ser mayor que cero')
    if (kind !== 'inicial') return
    const [moved] = await q('select c.name from stock_moves m join consumables c on c.id=m.consumable_id where m.consumable_id=$1 and not m.voided limit 1', [id])
    if (moved || seen.has(id)) throw fail(400, moved ? `«${moved.name}» ya tiene movimientos: corríjalo con un ingreso manual (ajuste de inventario)` : 'Hay un artículo repetido')
    seen.add(id)
  })
  if (req.body.check) return res.json({ errors })
  if (errors.length) throw fail(400, errors[0].text)
  const id = await tx(async run => {
    if (intake.prefix) {
      await run('select 1 from companies where id=$1 for update', [req.company])
      const [{ n }] = await run("select coalesce(max(nullif(regexp_replace(number, '\\D', '', 'g'), '')::int), 0) + 1 as n from guides where company_id=$1 and kind=$2", [req.company, kind])
      number = `${intake.prefix}-${String(n).padStart(intake.digits || 4, '0')}`
    }
    const [g] = await run(`insert into guides(company_id, kind, number, date, supplier_id, supplier, invoice, purchase_order, reason, notes, username)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
      [req.company, kind, number, date, supplierId, supplier, invoice || null, purchase_order || null, kind === 'manual' ? reason : null, notes || null, req.user.username])
    const detail = kind === 'guia' ? `Guía ${number} - ${supplier}` : kind === 'manual' ? `Ingreso manual ${number}: ${reason}` : `Stock inicial ${number}`
    for (const a of assets) {
      const row = await createRow('assets', {
        type_id: a.type_id, model_id: a.model_id, serial: String(a.serial || '').trim(),
        code: kind === 'inicial' ? String(a.code || '').trim() : '',
        status: kind === 'inicial' && a.status === 'reparacion' ? 'reparacion' : 'disponible',
        ...(kind === 'inicial' ? { owner_area_id: a.area_id || area_id } : { bought_area_id: area_id, supplier_id: supplierId, cost: a.cost, warranty_until: a.warranty_until }),
        purchase_date: kind === 'guia' || reason === 'Compra directa' ? date : null
      }, req, run)
      await run('update assets set guide_id=$1 where id=$2', [g.id, row.id])
      await addEvent(run, req, row.id, 'ingreso', detail)
    }
    for (const i of items) {
      await run('update consumables set stock = stock + $1 where id=$2', [Number(i.qty), Number(i.id)])
      await run('insert into stock_moves(company_id, consumable_id, qty, note, username, guide_id) values ($1,$2,$3,$4,$5,$6)',
        [req.company, Number(i.id), Number(i.qty), detail, req.user.username, g.id])
    }
    await audit(req, 'Creó', intake.module, `${number} · ${assets.length} equipos, ${items.length} artículos`, [], run)
    return g.id
  })
  res.json({ id, number })
}))

// Anular un ingreso: los artículos salen del stock y los equipos quedan de baja. Solo si nada de eso se usó todavía.
// Elimina una guía ya anulada (administradores).
app.delete('/api/guides/:id', allow('admin'), wrap(async (req, res) => res.json(await tx(async run => {
  const r = await removeVoided(run, req, 'guides', 'Ingreso', 'Ingresos')
  return r
}))))
// Anula una guía (si sus equipos no han tenido movimientos).
app.post('/api/guides/:id/void', IT, wrap(async (req, res) => res.json(await tx(async run => {
  const { doc: guide, reason } = await voidable(run, req, 'guides', 'Ingreso')
  const note = `Ingreso ${guide.number} anulado: ${reason}`
  for (const a of await run('select * from assets where guide_id = $1 and company_id = $2 for update', [guide.id, req.company])) {
    const [acta] = await run('select number from actas where company_id = $1 and voided_at is null and snapshot->\'lines\' @> $2::jsonb limit 1',
      [req.company, JSON.stringify([{ asset_id: a.id }])])
    if (acta) throw fail(400, `${a.code} está en el acta N° ${acta.number}: anúlela primero`)
    if (a.status === 'asignado') throw fail(400, `${a.code} está asignado: no se puede anular el ingreso`)
    // El código de un sticker queda libre para ingresar bien el equipo.
    await run("update assets set status = 'baja', code = $1 where id = $2", [guide.kind === 'inicial' ? `${a.code} (anulado ${guide.number})` : a.code, a.id])
    await addEvent(run, req, a.id, 'anulación', note)
  }
  for (const m of await run('select * from stock_moves where guide_id = $1 and company_id = $2 and not voided', [guide.id, req.company])) {
    const [left] = await run('update consumables set stock = stock - $1 where id = $2 and company_id = $3 and stock >= $1 returning id', [m.qty, m.consumable_id, req.company])
    if (!left) {
      const [c] = await run('select name, stock from consumables where id = $1', [m.consumable_id])
      throw fail(400, `De «${c.name}» quedan ${c.stock} y este ingreso sumó ${m.qty}: anule primero las entregas`)
    }
    await run('update stock_moves set voided = true where id = $1', [m.id])
  }
  const saved = await markVoided(run, req, 'guides', guide.id, reason)
  await audit(req, 'Anuló', INTAKES[guide.kind].module, `${guide.number} · ${reason}`, [], run)
  return saved
}))))

// ---------- Actas ----------
// Tipos de acta.
const KINDS = ['entrega', 'devolucion', 'renovacion']

// Lista de actas.
app.get('/api/actas', allow('admin', 'ti', 'rrhh'), wrap(async (req, res) =>
  res.json(await listDocs('actas', req.company, 'number'))))

// Las actas son solo de equipos: para un área y, si corresponde, una persona de ella.
// Crea un acta de entrega, devolución o renovación: mueve los equipos y deja su trazabilidad.
app.post('/api/actas', IT, wrap(async (req, res) => {
  const { kind, notes, assets = [], items = [], accessories = {}, validity_months } = req.body
  if (!KINDS.includes(kind)) throw fail(400, 'Tipo de acta inválido')
  if (items.length) throw fail(400, 'Los insumos y periféricos se entregan con una hoja de entrega, no con acta')
  if (!Array.isArray(assets) || !assets.length) throw fail(400, 'Seleccione equipos')
  const validity = validity_months === undefined || validity_months === null || validity_months === '' ? undefined : Number(validity_months)
  if (validity !== undefined && !(Number.isInteger(validity) && validity >= 1 && validity <= 120)) throw fail(400, 'La vigencia debe ser de 1 a 120 meses')

  const out = await tx(async run => {
    const { area, person } = await recipient(run, req.company, req.body, { leaving: kind !== 'entrega' })
    const person_id = person?.id || null
    const who = person ? person.name : `Área ${area.name}`
    // Firma la jefatura del área. Solo si quien recibe es la propia jefatura, autoriza otro firmante habilitado.
    const head = await areaHead(run, area)
    const own = head.id === person_id
    const signer_id = own ? int(req.body.signer_id, 'Firmante') : head.id
    const [signer] = await run(`select p.*, c.name as position from people p left join positions c on c.id = p.position_id
      where p.company_id = $1 and p.id = $2`, [req.company, signer_id])
    if (!signer || !signer.active || (own && !signer.can_sign)) throw fail(400, 'El firmante no está autorizado a firmar')
    if (signer.id === person_id) throw fail(400, 'Nadie puede autorizar su propia acta')

    const lines = []
    for (const raw of assets) {
      const [a] = await run(`select a.*, t.name as type, t.renewal_months from assets a join asset_types t on t.id=a.type_id
        where a.id=$1 and a.company_id=$2 for update of a`, [int(raw, 'Equipo'), req.company])
      if (!a) throw fail(400, 'Equipo inválido')
      if (kind === 'entrega' && a.status !== 'disponible') throw fail(400, `${a.code} no está disponible`)
      const held = person ? a.person_id === person_id : a.status === 'asignado' && !a.person_id && a.owner_area_id === area.id
      if (kind !== 'entrega' && !held) throw fail(400, `${a.code} no está asignado a ${who}`)
      if (kind === 'entrega') await run("update assets set status='asignado', person_id=$1, owner_area_id=$2, cost_center_id=coalesce($3, cost_center_id) where id=$4",
        [person_id, area.id, person?.cost_center_id || null, a.id])
      if (kind === 'devolucion') await run("update assets set status='disponible', person_id=null where id=$1", [a.id])
      if (kind === 'renovacion') {
        if (!a.renewal_months) throw fail(400, `El tipo de ${a.code} no tiene renovación configurada`)
        await run('update assets set renewal_date = (current_date + make_interval(months => $1))::date where id=$2', [a.renewal_months, a.id])
      }
      // Los accesorios marcados en esta acta quedan en la línea y también en la ficha del equipo.
      const accs = cleanAccessories(accessories && typeof accessories === 'object' ? accessories[a.id] : [], fail)
      if (accs.join('|') !== (a.accessories || []).join('|')) await run('update assets set accessories = $1 where id = $2', [accs, a.id])
      lines.push({ asset_id: a.id, code: a.code, type: a.type, brand: a.brand, model: a.model, serial: a.serial, qty: 1, accessories: accs, renewal_months: a.renewal_months || null,
        prev: { owner_area_id: a.owner_area_id, cost_center_id: a.cost_center_id, renewal_date: a.renewal_date } })
    }

    await run('select 1 from companies where id = $1 for update', [req.company]) // numeración sin choques
    const [{ n }] = await run('select coalesce(max(number),0)+1 as n from actas where company_id=$1', [req.company])
    const pick = p => p && { name: p.name, doc: p.doc, position: p.position, area: area.name }
    const column = { entrega: 'acta_text', devolucion: 'acta_return_text', renovacion: 'acta_renewal_text' }[kind]
    const [{ text }] = await run(`select ${column} as text from companies where id = $1`, [req.company])
    const snapshot = { area: area.name, person: pick(person), signer: { name: signer.name, doc: signer.doc, position: signer.position },
      lines, by_head: !person, notes: notes || '', ...(validity ? { validity_months: validity } : {}), by: req.user.username, by_person: await author(run, req), text }
    const [acta] = await run('insert into actas(company_id, number, kind, person_id, area_id, snapshot) values ($1,$2,$3,$4,$5,$6) returning *',
      [req.company, n, kind, person_id, area.id, JSON.stringify(snapshot)])
    for (const l of lines) await addEvent(run, req, l.asset_id, kind, `Acta N° ${n} - ${who}`, person_id)
    await audit(req, 'Creó', 'Actas', `N° ${n} · ${kind} · ${who}`, [], run)
    return acta
  })
  res.json(out)
}))

// ---------- Trazabilidad (se llega aquí escaneando el sticker) ----------
// Historial completo de un equipo por su código.
app.get('/api/trace/:code', IT, wrap(async (req, res) => {
  const [asset] = await q(`select a.*, t.name as type, p.name as person, ar.name as area from assets a
    left join asset_types t on t.id=a.type_id left join people p on p.id=a.person_id left join areas ar on ar.id=a.owner_area_id
    where a.company_id=$1 and (lower(a.code)=lower($2) or lower(a.serial)=lower($2)) limit 1`, [req.company, req.params.code])
  if (!asset) throw fail(404, 'No se encontró el equipo en esta empresa')
  res.json({ asset, events: await q('select * from asset_events where asset_id=$1 order by at desc, id desc', [asset.id]) })
}))

// ---------- Quién tiene qué (RR.HH. y jefes) ----------
// Lo que tiene cada persona (equipos e insumos), según el rol del que consulta.
app.get('/api/holdings', allow('admin', 'ti', 'rrhh', 'jefe', 'usuario'), wrap(async (req, res) => {
  const { role, person_id } = req.user
  const params = [req.company]
  let filter = ''
  if (role === 'jefe') { filter = ` and p.id in (${teamSql})`; params.push(person_id || 0) }
  if (role === 'usuario') { filter = ' and p.id = $2'; params.push(person_id || 0) }
  res.json(await q(`select p.id, p.name, p.doc, p.active, ar.name as area, boss.name as manager, po.name as position,
      coalesce((select json_agg(json_build_object('code', a.code, 'brand', a.brand, 'model', a.model, 'serial', a.serial) order by a.code)
        from assets a where a.person_id = p.id), '[]') as assets,
      coalesce((select json_agg(json_build_object('name', c.name, 'qty', -m.qty, 'at', m.at) order by m.at desc)
        from stock_moves m join consumables c on c.id = m.consumable_id where m.person_id = p.id and m.qty < 0 and not m.voided), '[]') as items
    from people p left join areas ar on ar.id=p.area_id left join positions po on po.id=p.position_id
      left join people boss on boss.id=ar.manager_id
    where p.company_id=$1${filter} order by p.name`, params))
}))

// Lo que es de un área y no está en manos de una persona: equipos e insumos. Un jefe ve sus áreas.
// Lo que tiene cada área.
app.get('/api/holdings/areas', allow('admin', 'ti', 'rrhh', 'jefe'), wrap(async (req, res) => {
  const params = [req.company]
  let mine = ''
  if (req.user.role === 'jefe') { mine = ' and ar.manager_id = $2'; params.push(req.user.person_id || 0) }
  const assets = await q(`select a.code, a.brand, a.model, a.status, ar.name as area, m.name as manager from assets a
    join areas ar on ar.id = a.owner_area_id left join people m on m.id = ar.manager_id
    where a.company_id = $1 and a.person_id is null and a.status <> 'baja'${mine} order by a.code`, params)
  const items = await q(`select c.name as item, -s.qty as qty, ar.name as area, m.name as manager from stock_moves s
    join consumables c on c.id = s.consumable_id join areas ar on ar.id = s.area_id left join people m on m.id = ar.manager_id
    where s.company_id = $1 and s.person_id is null and s.qty < 0 and not s.voided${mine} order by s.at desc`, params)
  res.json([...assets, ...items])
}))

// Organigrama de áreas y personas.
app.get('/api/org', allow('admin', 'ti', 'rrhh', 'jefe'), wrap(async (req, res) => {
  const c = [req.company]
  res.json({
    areas: await q('select id, name, parent_id, manager_id from areas where company_id=$1 order by name', c),
    positions: await q('select id, name, parent_id from positions where company_id=$1 order by name', c),
    people: await q('select id, name, area_id, position_id, can_sign from people where company_id=$1 and active order by name', c)
  })
}))

// ---------- Etiquetas y diagramas ----------
// Rutas simples para plantillas de etiquetas y de topologías: listar, crear, modificar y eliminar.
for (const [route, table, cols] of [['labels', 'label_templates', ['name', 'width_mm', 'height_mm', 'elements']], ['diagrams', 'diagrams', ['name', 'data']]]) {
  const valid = route === 'labels'
    ? b => Array.isArray(b.elements) && b.elements.length <= 100 && b.elements.every(e => e && typeof e === 'object') && [b.width_mm, b.height_mm].every(v => typeof v === 'number' && Number.isFinite(v) && v >= 5 && v <= 1000)
    : b => Array.isArray(b.data?.nodes) && b.data.nodes.length <= 500 && b.data.nodes.every(n => n && typeof n === 'object') && Array.isArray(b.data.links) && b.data.links.length <= 2000 && b.data.links.every(Array.isArray) && (b.data.shapes === undefined || (Array.isArray(b.data.shapes) && b.data.shapes.length <= 300 && b.data.shapes.every(s => s && typeof s === 'object')))
  const values = b => cols.map(k => {
    if (!valid(b)) throw fail(400, 'Diseño inválido')
    if (b[k] === undefined || b[k] === '') throw fail(400, `Falta ${k}`)
    return typeof b[k] === 'object' ? JSON.stringify(b[k]) : b[k]
  })
  app.get(`/api/${route}`, IT, wrap(async (req, res) => res.json(await q(`select * from ${table} where company_id=$1 order by name`, [req.company]))))
  const label = route === 'labels' ? 'Etiquetas' : 'Topologías'
  app.post(`/api/${route}`, IT, wrap(async (req, res) => {
    const [row] = await q(`insert into ${table}(company_id, ${cols}) values ($1, ${cols.map((_, i) => '$' + (i + 2))}) returning *`, [req.company, ...values(req.body)])
    await audit(req, 'Creó', label, row.name)
    res.json(row)
  }))
  app.put(`/api/${route}/:id`, IT, wrap(async (req, res) => {
    const [row] = await q(`update ${table} set ${cols.map((k, i) => `${k}=$${i + 3}`)} where id=$1 and company_id=$2 returning *`, [int(req.params.id, 'id'), req.company, ...values(req.body)])
    if (!row) throw fail(404, 'No existe')
    await audit(req, 'Modificó', label, row.name)
    res.json(row)
  }))
  app.delete(`/api/${route}/:id`, IT, wrap(async (req, res) => {
    const [gone] = await q(`delete from ${table} where id=$1 and company_id=$2 returning name`, [int(req.params.id, 'id'), req.company])
    if (gone) await audit(req, 'Eliminó', label, gone.name)
    res.json({ ok: true })
  }))
}

// Medidas de etiqueta definidas por la empresa (milímetros, con decimales).
// Valida el tamaño de una etiqueta (milímetros).
const sizeOf = b => {
  const name = String(b?.name ?? '').trim().slice(0, 60), w = Number(b?.width_mm), h = Number(b?.height_mm)
  if (!name) throw fail(400, 'Falta el nombre de la medida')
  if (![w, h].every(v => Number.isFinite(v) && v >= 5 && v <= 1000)) throw fail(400, 'Ancho y alto deben estar entre 5 y 1000 mm')
  return [name, Math.round(w * 10) / 10, Math.round(h * 10) / 10]
}
// Tamaños de etiqueta guardados.
app.get('/api/label-sizes', IT, wrap(async (req, res) => res.json(await q('select id, name, width_mm, height_mm from label_sizes where company_id = $1 order by width_mm, height_mm, name', [req.company]))))
// Guarda un tamaño de etiqueta.
app.post('/api/label-sizes', IT, wrap(async (req, res) => {
  const [name, w, h] = sizeOf(req.body)
  const [row] = await q('insert into label_sizes(company_id, name, width_mm, height_mm) values ($1,$2,$3,$4) on conflict (company_id, name) do update set width_mm = excluded.width_mm, height_mm = excluded.height_mm returning id, name, width_mm, height_mm', [req.company, name, w, h])
  await audit(req, 'Guardó', 'Etiquetas', 'Medida ' + name)
  res.json(row)
}))
// Elimina un tamaño de etiqueta.
app.delete('/api/label-sizes/:id', IT, wrap(async (req, res) => {
  const [gone] = await q('delete from label_sizes where id = $1 and company_id = $2 returning name', [int(req.params.id, 'id'), req.company])
  if (gone) await audit(req, 'Eliminó', 'Etiquetas', 'Medida ' + gone.name)
  res.json({ ok: true })
}))

// ---------- Repositorio de backups ----------
// Lista de archivos subidos (Backups de documentos de TI).
app.get('/api/files', IT, wrap(async (req, res) =>
  res.json(await q('select id, name, description, size, created_at, username from files where company_id=$1 order by id desc', [req.company]))))

// Sube un archivo (límite de tamaño y nombre aleatorio en disco).
app.post('/api/files', IT, wrap(async (req, res) => {
  const name = path.basename(String(req.query.name || '')).slice(0, 200)
  if (!name) throw fail(400, 'Falta el nombre del archivo')
  const stored = crypto.randomUUID()
  const target = path.join(UPLOADS, stored)
  const { pipeline } = await import('node:stream/promises')
  const limit = Number(process.env.MAX_UPLOAD_MB || 2048) * 1024 * 1024
  let size = 0
  try {
    await pipeline(req, async function* (source) {
      for await (const chunk of source) {
        if ((size += chunk.length) > limit) throw fail(413, 'Archivo demasiado grande')
        yield chunk
      }
    }, fs.createWriteStream(target))
  } catch (e) { fs.rmSync(target, { force: true }); throw e }
  await q('insert into files(company_id, name, description, size, stored, username) values ($1,$2,$3,$4,$5,$6)',
    [req.company, name, String(req.query.description || '').slice(0, 500) || null, size, stored, req.user.username])
  await audit(req, 'Subió', 'Backups', name)
  res.json({ ok: true })
}))

// Busca un archivo de la empresa activa.
const fileRow = async req => {
  const [f] = await q('select * from files where id=$1 and company_id=$2', [int(req.params.id, 'id'), req.company])
  if (!f) throw fail(404, 'No existe')
  return f
}
// Descarga un archivo.
app.get('/api/files/:id', IT, wrap(async (req, res) => {
  // Un respaldo puede traer la base completa: ver la lista no autoriza a llevarse el archivo.
  if (req.user.readonly) throw fail(403, 'El perfil de solo lectura no puede descargar backups')
  const f = await fileRow(req)
  await audit(req, 'Descargó', 'Backups', f.name)
  res.download(path.join(UPLOADS, f.stored), f.name)
}))
// Elimina un archivo.
app.delete('/api/files/:id', IT, wrap(async (req, res) => {
  const f = await fileRow(req)
  await q('delete from files where id=$1', [f.id])
  fs.rmSync(path.join(UPLOADS, f.stored), { force: true })
  await audit(req, 'Eliminó', 'Backups', f.name)
  res.json({ ok: true })
}))

// ---------- Auditoría ----------
// Registra en la auditoría que un usuario imprimió un acta o etiquetas.
app.post('/api/print', wrap(async (req, res) => {
  const { acta_id, labels } = req.body
  if (acta_id) {
    if (!['admin', 'ti', 'rrhh'].includes(req.user.role)) throw fail(403, 'Sin permiso')
    const [a] = await q('select number, kind from actas where id=$1 and company_id=$2', [int(acta_id, 'Acta'), req.company])
    if (!a) throw fail(404, 'No existe')
    await audit(req, 'Imprimió', 'Actas', `N° ${a.number} · ${a.kind}`)
  } else {
    if (!['admin', 'ti'].includes(req.user.role)) throw fail(403, 'Sin permiso')
    await audit(req, 'Imprimió', 'Etiquetas', `${int(labels, 'Cantidad')} etiquetas`)
  }
  res.json({ ok: true })
}))

// Cantidad de registros de auditoría y de sesiones.
app.get('/api/audit/totals', allow('admin'), wrap(async (req, res) => res.json((await q(
  'select (select count(*)::int from audit_log) as changes, (select count(*)::int from session_log) as sessions'))[0])))
// Limpieza de la auditoría: solo administrador y con su clave. Queda constancia de quién la hizo (esa constancia
// no la borra una limpieza posterior) y se avisa por Telegram/correo.
// Qué se puede purgar de la auditoría.
const PURGE = { changes: 'Modificaciones', sessions: 'Sesiones' }
// Cierra todas las sesiones menos la del administrador.
app.post('/api/audit/sessions/close', allow('admin'), wrap(async (req, res) => {
  await auth.confirmPassword(req.user.id, req.body?.password)
  await auth.closeExpired() // las ya vencidas se anotan con su propio motivo y no se cuentan
  const [{ n }] = await q('select count(*)::int as n from sessions where token_hash <> $1', [auth.tokenHash(req.token)])
  await auth.closeOthers(req.token, req.user.username)
  await audit(req, 'Cerró', 'Auditoría', `${n} sesión(es) abiertas`)
  announceSessionsClosed(req.user.username, n).catch(e => console.error('No se pudo avisar el cierre de sesiones:', e.message))
  res.json({ closed: n })
}))
// Elimina registros de auditoría (pide la clave) y lo avisa.
app.post('/api/audit/purge', allow('admin'), wrap(async (req, res) => {
  const { what, password } = req.body
  const days = Number(req.body.older_days)
  if (!PURGE[what]) throw fail(400, 'Indica qué quieres limpiar')
  if (![0, 7, 30, 60].includes(days)) throw fail(400, 'Antigüedad no válida')
  await auth.confirmPassword(req.user.id, password)
  const gone = what === 'changes'
    ? await q("delete from audit_log where at <= now() - make_interval(days => $1) and module <> 'Auditoría' returning id", [days])
    // Las sesiones abiertas no se tocan: su registro se completa al cerrarse.
    : await q('delete from session_log where at <= now() - make_interval(days => $1) and id not in (select log_id from sessions where log_id is not null) returning id', [days])
  const scope = days ? `anteriores a ${days} días` : 'todo el historial'
  await audit(req, 'Limpió', 'Auditoría', `${PURGE[what]}: ${gone.length} registro(s), ${scope}`)
  announceAuditPurge(req.user.username, PURGE[what], gone.length, scope).catch(e => console.error('No se pudo avisar la limpieza:', e.message))
  res.json({ deleted: gone.length })
}))
// Historial de modificaciones con filtros.
app.get('/api/audit/changes', allow('admin'), wrap(async (req, res) =>
  res.json(await search('audit_log', req.query, ['username', 'module', 'action'], ['record', 'username', 'module']))))
// Historial de inicios y cierres de sesión.
app.get('/api/audit/sessions', allow('admin'), wrap(async (req, res) => {
  await auth.closeExpired()
  const open = await q(`select s.log_id as id, u.username, s.created_at, s.last_seen, s.expires, s.ip, s.agent from sessions s
    join users u on u.id = s.user_id order by s.created_at desc`)
  const found = await search('session_log', req.query, ['username', 'event', 'end_reason'], ['username', 'ip', 'detail', 'end_reason'])
  const live = new Set(open.map(s => s.id))
  res.json({
    ...found,
    rows: found.rows.map(({ agent, ...r }) => ({ ...r, open: live.has(r.id), browser: agent ? browser(agent) : null })),
    open: open.map(({ agent, expires, ...s }) => {
      const idle = new Date(new Date(s.last_seen).getTime() + auth.IDLE_MINUTES * 60_000)
      return { ...s, browser: browser(agent), closes: idle < new Date(expires) ? idle : expires }
    })
  })
}))

exportRoutes(app, wrap)
restartRoutes(app, wrap)
// «Enviar ahora»: el reporte del lunes, a pedido y solo para la empresa activa.
// Envía de inmediato un reporte semanal (administradores).
app.post('/api/alert-settings/report', allow('admin'), wrap(async (req, res) => {
  const event = String(req.body?.event || '')
  if (!Object.hasOwn(REPORTS, event)) throw fail(400, 'Reporte desconocido')
  if (!await sendReport(event, req.company)) throw fail(400, 'No se envió: revisa que las alertas estén activas y el aviso tenga un canal encendido')
  res.json({ ok: true })
}))
// CRUD genérico: atiende cualquier módulo definido en entities.js.
app.use('/api', crud)
// Cualquier otra ruta /api no existe.
app.use('/api', (req, res) => res.status(404).json({ error: 'No existe' }))
// Los archivos de dist/assets llevan un hash en el nombre: se comprimen una vez y el navegador los guarda.
// Los archivos de la interfaz se sirven comprimidos con Brotli y se guardan ya comprimidos en memoria.
const brotli = promisify(zlib.brotliCompress)
const packed = new Map()
// Los archivos con hash en el nombre no cambian nunca: el navegador puede guardarlos un año.
const forever = res => res.set('Cache-Control', 'public, max-age=31536000, immutable')
// Entrega un archivo de la interfaz comprimido si el navegador lo admite.
app.get('/assets/:file', async (req, res, next) => {
  const { file } = req.params
  const source = path.join('dist', 'assets', file)
  if (file !== path.basename(file) || !/\.(js|css)$/.test(file) || !req.acceptsEncodings('br') || !fs.existsSync(source)) return next()
  if (!packed.has(file)) packed.set(file, brotli(await fs.promises.readFile(source)))
  forever(res).set({ 'Content-Encoding': 'br', Vary: 'Accept-Encoding' }).type(path.extname(file)).send(await packed.get(file))
})
// Respaldo: archivos estáticos sin comprimir.
app.use('/assets', express.static('dist/assets', { setHeaders: forever }))
// Página principal y demás archivos de la interfaz compilada (carpeta dist).
app.use(express.static('dist'))

// Manejador general de errores: traduce errores de PostgreSQL y de validación a mensajes claros; los 500 no revelan detalles.
app.use((err, req, res, next) => {
  const known = { '22P02': 'Dato con formato inválido', 22003: 'Número fuera de rango', 23505: 'Ya existe un registro con ese valor', 23503: 'El registro está en uso y no se puede eliminar', 23001: 'El registro está en uso y no se puede eliminar', 23514: 'Valor fuera de rango', 22007: 'Fecha inválida', 22008: 'Fecha inválida' }
  const status = err.status || (known[err.code] ? 400 : 500)
  if (status === 500) console.error(err)
  const message = err.type === 'entity.parse.failed' ? 'Datos mal formados' : err.type === 'entity.too.large' ? 'Demasiados datos' : err.message
  res.status(status).json({ error: known[err.code] || (status < 500 ? message : 'Error interno') })
})

// Puerto de escucha (3501 por defecto).
const port = Number(process.env.PORT || 3501)
// Servidor HTTPS (con certificado) o la propia app (sin certificado).
const server = useTls
  ? https.createServer({ key: fs.readFileSync(path.join(certs.DIR, 'server.key')), cert: fs.readFileSync(path.join(certs.DIR, 'server.crt')), minVersion: 'TLSv1.2' }, app)
  : app
// Los backups grandes pueden tardar más que el límite normal de 5 minutos.
if (useTls) {
  server.requestTimeout = 60 * 60_000
  // Renovación automática del certificado del servidor (se carga en caliente, sin reiniciar).
  certs.watch(server, html => announce('cert_renewed', html, 'Certificado SSL', 'Certificado SSL').catch(() => {}))
}
// Sin certificado no hay cifrado: solo se atiende al propio equipo.
// Con certificado, el puerto responde HTTPS y tambien HTTP (HTTP_PLAIN=0 lo desactiva y deja solo HTTPS).
const plainToo = useTls && process.env.HTTP_PLAIN !== '0'
const plain = plainToo ? http.createServer(app) : null
if (plain) plain.requestTimeout = 60 * 60_000
const front = plainToo ? dualPort(server, plain) : server
const host = useTls ? undefined : '127.0.0.1'
front.listen(port, host, () => console.log(`Sistema TI v${VERSION} en ${useTls ? (plainToo ? 'https y http' : 'https') : 'http'}://localhost:${port}${useTls ? '' : ' (solo este equipo; para la red ejecute: npm run cert)'}`))
