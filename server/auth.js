// Autenticación y sesiones.
// - Claves con scrypt; freno de fuerza bruta por IP y por usuario.
// - Sesión = token aleatorio de 256 bits; en la base solo se guarda su hash SHA-256.
// - Middleware "session": identifica al usuario, aplica su perfil de permisos y fija la empresa activa.
// - "allow": exige uno de varios roles en una ruta.
import { permitted } from './permissions.js'
import crypto from 'node:crypto'
import os from 'node:os'
import { promisify } from 'node:util'
import { q } from './db.js'
import { sessionEvent, clientIp } from './audit.js'

// Hash SHA-256 en hexadecimal (se usa para los tokens de sesión).
const sha = s => crypto.createHash('sha256').update(s).digest('hex')

// scrypt asíncrono: verificar una clave no detiene al resto de las peticiones.
const scrypt = promisify(crypto.scrypt)

// Hash de clave para claves ya existentes (mínimo 8 caracteres).
export async function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 200) throw fail(400, 'La clave debe tener entre 8 y 200 caracteres')
  const salt = crypto.randomBytes(16)
  return salt.toString('hex') + ':' + (await scrypt(password, salt, 32)).toString('hex')
}

// Política para toda clave nueva. Las que ya existían siguen sirviendo hasta que se cambien.
// Hash de una clave NUEVA: exige 10+ caracteres con minúscula, mayúscula y número.
export function newPasswordHash(password) {
  if (typeof password !== 'string' || password.length < 10 || password.length > 200 || !/[a-záéíóúñ]/.test(password) || !/[A-ZÁÉÍÓÚÑ]/.test(password) || !/\d/.test(password))
    throw fail(400, 'La clave debe tener al menos 10 caracteres, con mayúsculas, minúsculas y números')
  return hashPassword(password)
}

// Compara una clave con su hash en tiempo constante.
async function verify(password, stored) {
  const [salt, hash] = stored.split(':')
  const got = await scrypt(password, Buffer.from(salt, 'hex'), 32)
  return crypto.timingSafeEqual(got, Buffer.from(hash, 'hex'))
}

// Crea un error con código HTTP; el manejador general lo convierte en la respuesta JSON.
export const fail = (status, message) => Object.assign(new Error(message), { status })

// Freno de fuerza bruta: se cuenta ANTES de verificar, para que las peticiones simultáneas no lo salten.
// Tras LOGIN_MAX_ATTEMPTS fallos (3 por defecto) el equipo queda bloqueado LOGIN_LOCK_MINUTES minutos (5 por defecto)
// y la pantalla de ingreso dice cuánto falta.
const MAX_TRIES = Math.max(1, Number(process.env.LOGIN_MAX_ATTEMPTS) || 3)
const LOCK_MIN = Math.max(1, Number(process.env.LOGIN_LOCK_MINUTES) || 5)
// Intentos fallidos en memoria, por clave "ip ..." o "user ...".
const attempts = new Map()
const wait = ms => { const s = Math.max(1, Math.ceil(ms / 1000)), m = Math.floor(s / 60); return m ? `${m} min ${s % 60} s` : `${s} s` }
const locked = a => fail(429, `Demasiados intentos fallidos. Intente nuevamente en ${wait(a.lock - Date.now())}.`)
// Suma un intento ANTES de verificar la clave y lanza 429 si ya está bloqueado.
function count(key, max, minutes) {
  const now = Date.now()
  if (attempts.size > 5000) for (const [k, v] of attempts) if (v.until < now && v.lock < now) attempts.delete(k)
  let a = attempts.get(key)
  if (a && a.lock > now) throw locked(a)
  if (!a || a.until < now) attempts.set(key, a = { n: 0, until: now + minutes * 60_000, lock: 0 })
  if (++a.n > max) { a.lock = now + minutes * 60_000; throw locked(a) }
}
// Al llegar al máximo de fallos, el bloqueo parte de inmediato (el propio último intento ya lo ve).
// Marca un fallo; devuelve true si con este se alcanzó el bloqueo.
function strike(key, max, minutes) {
  const a = attempts.get(key)
  if (!a || a.n < max) return false
  a.lock = Date.now() + minutes * 60_000
  return true
}

// Pide de nuevo la clave para acciones delicadas, con su propio freno de intentos.
// Pide otra vez la clave del usuario para acciones delicadas (con su propio freno).
export async function confirmPassword(userId, password) {
  const key = 'confirm ' + userId
  count(key, 5, 10)
  const [u] = await q('select pass_hash from users where id = $1 and active', [userId])
  if (!u || typeof password !== 'string' || password.length > 200 || !await verify(password, u.pass_hash)) throw fail(400, 'La clave no es correcta')
  attempts.delete(key)
}

// ¿La conexión viene del propio servidor? (loopback o una de sus direcciones; se mira el socket, no cabeceras que alguien pueda falsear)
const own = new Set()
// True si la conexión llega desde el propio servidor.
const isLocal = req => {
  const ip = clientIp(req)
  if (ip === '127.0.0.1' || ip === '::1') return true
  own.clear()
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) own.add(a.address.replace(/%.*$/, ''))
  return own.has(ip)
}

// Si el usuario no existe se verifica igual, para que el tiempo de respuesta no lo delate.
// Hash de relleno: si el usuario no existe igual se verifica algo, para no delatar usuarios por el tiempo de respuesta.
const dummy = hashPassword(crypto.randomBytes(16).toString('hex'))

// Valida usuario y clave. Devuelve la sesión, o {pending} si el usuario tiene segundo factor.
export async function login(username, password, req) {
  if (typeof username !== 'string' || typeof password !== 'string' || username.length > 60 || password.length > 200)
    throw fail(401, 'Usuario o clave incorrectos')
  const byIp = 'ip ' + req.ip, byUser = 'user ' + username.toLowerCase()
  try { count(byIp, MAX_TRIES, LOCK_MIN); count(byUser, 40, 15) } catch (e) {
    if (e.status === 429) import('./alerts.js').then(m => m.loginFailed({ ip: req.ip, blocked: true })).catch(() => {})
    throw e
  }
  const [u] = await q(`select * from users where username = $1 and ${VALID}`, [username])
  const ok = await verify(password, u ? u.pass_hash : await dummy)
  if (!u || !ok) {
    await sessionEvent(req, username, 'Intento fallido', !u ? 'Usuario inexistente, inactivo o sin vigencia' : 'Clave incorrecta')
    // El aviso (Telegram/correo) nunca debe demorar ni romper el inicio de sesión.
    import('./alerts.js').then(m => m.loginFailed({ ip: req.ip, known: !!u, username })).catch(() => {})
    if (strike(byIp, MAX_TRIES, LOCK_MIN)) throw fail(429, `Usuario o clave incorrectos. Demasiados intentos: este equipo queda bloqueado por ${LOCK_MIN} minutos.`)
    throw fail(401, 'Usuario o clave incorrectos')
  }
  // Un ingreso correcto no cuenta, pero tampoco borra los fallos anteriores desde ese equipo:
  // si no, con una cuenta propia se podría reiniciar el freno y seguir probando claves ajenas.
  const mine = attempts.get(byIp)
  if (mine) mine.n--
  attempts.delete(byUser)
  await closeExpired()
  // Usuarios marcados «solo desde el servidor»: la clave correcta no basta si no se entra desde ese equipo.
  if (u.local_only && !isLocal(req)) {
    await sessionEvent(req, username, 'Intento fallido', 'Usuario restringido al servidor: ingreso desde otro equipo')
    import('./alerts.js').then(m => m.loginFailed({ ip: req.ip, known: true, username })).catch(() => {})
    throw fail(403, 'Este usuario solo puede iniciar sesión desde el propio servidor.')
  }
  // Con verificación en dos pasos, la sesión se entrega recién tras el código de Telegram (twofactor.js).
  if (u.tg_2fa) return { pending: u }
  return { token: await createSession(u.id, u.username, req) }
}

// Sin actividad durante este tiempo, la sesión se cierra. Además dura como máximo 12 horas.
// Minutos de inactividad tras los cuales se cierra la sesión.
export const IDLE_MINUTES = 30
const IDLE = `interval '${IDLE_MINUTES} minutes'`

// Cada inicio de sesión queda en session_log; su id es el ID de la sesión.
// Crea la sesión: guarda el hash del token y registra el inicio en session_log.
export async function createSession(userId, username, req, detail = null) {
  const token = crypto.randomBytes(32).toString('hex')
  const agent = String(req.headers['user-agent'] || '').slice(0, 300)
  const [{ id }] = await sessionEvent(req, username, 'Inicio de sesión', detail)
  await q('update session_log set agent = $1 where id = $2', [agent, id])
  await q("insert into sessions(token_hash, user_id, expires, ip, agent, log_id) values ($1, $2, now() + interval '12 hours', $3, $4, $5)",
    [sha(token), userId, clientIp(req), agent, id])
  return token
}

// Hash del token (para buscarlo en la tabla sessions).
export const tokenHash = sha

// Borra las sesiones que cumplan la condición y anota en el historial cuándo y por qué terminaron.
// Borra sesiones según una condición y deja en session_log cuándo y por qué terminaron.
async function close(where, params, ending) {
  const rows = await q(`delete from sessions where ${where} returning log_id, last_seen, expires`, params)
  for (const row of rows) {
    const [at, reason] = ending(row)
    if (row.log_id) await q('update session_log set ended_at = $1, end_reason = $2 where id = $3', [at, reason, row.log_id])
  }
}

// Usuario que puede entrar: activo y dentro de su vigencia (el último día inclusive).
// Condición SQL: usuario activo y dentro de su vigencia.
const VALID = 'active and (valid_until is null or valid_until >= current_date)'

// Cierra las sesiones vencidas o inactivas.
export const closeExpired = () => close(`expires <= now() or last_seen <= now() - ${IDLE}`, [], row => {
  // La hora de término es la del vencimiento, aunque la limpieza ocurra después.
  const idle = new Date(new Date(row.last_seen).getTime() + IDLE_MINUTES * 60_000)
  return idle <= new Date(row.expires) ? [idle, 'Sistema: inactividad'] : [row.expires, 'Sistema: duración máxima']
}).then(() => close(`user_id in (select id from users where not (${VALID}))`, [], () => [new Date(), 'Sistema: usuario sin vigencia']))

// Cierra la sesión de un token.
export const logout = token => close('token_hash = $1', [sha(token)], () => [new Date(), 'Usuario'])

// Cambio de clave o desactivación: se cierran las demás sesiones de ese usuario.
// Cierra las sesiones de un usuario (cambio de clave o desactivación).
export const revoke = (userId, keepToken) =>
  close('user_id = $1 and token_hash <> $2', [userId, sha(keepToken)], () => [new Date(), 'Sistema: clave o usuario modificado'])

// Un administrador cierra todas las sesiones menos la suya.
// Cierra todas las sesiones menos la del administrador que lo pide.
export const closeOthers = (keepToken, by) =>
  close('token_hash <> $1', [sha(keepToken)], () => [new Date(), 'Administrador: ' + by])

// POST permitidos al rol de solo lectura.
const READONLY_POSTS = ['/logout', '/session/activity', '/print', '/password', '/profile']
// Con la clave temporal solo se puede cambiarla o salir.
// Rutas permitidas mientras el usuario tenga clave temporal.
const BEFORE_PASSWORD = ['/me', '/logout', '/session/status', '/session/activity', '/password']

// Autentica y fija la empresa activa (solo admin puede cambiar de empresa).
export async function session(req, res, next) {
  try {
    const token = (req.headers.authorization || '').replace('Bearer ', '')
    const [u] = await q(`select u.id, u.username, u.role, u.company_id, u.person_id, u.must_change_password as must_change, u.tg_required, u.tg_2fa, (u.tg_chat_id is not null) as tg_linked, (u.tg_required and not u.tg_2fa) as must_2fa, concat_ws(' ', nullif(u.first_names, ''), nullif(u.last_name, ''), nullif(u.second_last_name, '')) as full_name,
        u.profile_id, pr.name as profile, pr.perms,
        floor(extract(epoch from now() - s.last_seen))::int as idle
      from sessions s join users u on u.id = s.user_id left join profiles pr on pr.id = u.profile_id
      where s.token_hash = $1 and s.expires > now() and s.last_seen > now() - ${IDLE} and u.active
        and (u.valid_until is null or u.valid_until >= current_date)`, [sha(token)])
    if (!u) {
      await closeExpired()
      throw fail(401, 'Sesión expirada')
    }
    if (u.must_change && !BEFORE_PASSWORD.includes(req.path)) throw fail(403, 'Debe cambiar su clave antes de continuar')
    if (u.must_2fa && !BEFORE_PASSWORD.includes(req.path) && !req.path.startsWith('/2fa')) throw fail(403, 'Debe activar la verificación en dos pasos antes de continuar')
    // «lectura» ve todo como el administrador, pero no puede cambiar nada. Solo se permite
    // cerrar su sesión, avisar actividad y registrar que imprimió.
    // Con perfil manda el perfil: actúa como TI, limitado a lo que el perfil permite (y solo en su empresa).
    if (u.profile_id && u.role !== 'admin') {
      if (!permitted(req.method, req.path, u.perms)) throw fail(403, 'Su perfil no permite esta acción')
      u.role = 'ti'
    } else if (u.role === 'lectura') {
      if (!['GET', 'HEAD'].includes(req.method) && !(req.method === 'POST' && (READONLY_POSTS.includes(req.path) || req.path.startsWith('/2fa'))))
        throw fail(403, 'Perfil de solo lectura: no puede hacer cambios')
      u.readonly = true
      u.role = 'admin'
    }
    // Consultar el estado no cuenta como actividad; cualquier otra petición sí.
    // (se escribe como mucho cada 15 s por sesión: no hace falta una escritura en la base por cada petición)
    if (req.path !== '/session/status') await q("update sessions set last_seen = now() where token_hash = $1 and last_seen < now() - interval '15 seconds'", [sha(token)])
    req.user = u
    req.token = token
    req.company = u.role === 'admin' ? Number(req.headers['x-company']) || u.company_id : u.company_id
    next()
  } catch (e) { next(e) }
}

// Middleware: deja pasar solo a los roles indicados (403 si no).
export const allow = (...roles) => (req, res, next) =>
  next(roles.includes(req.user.role) ? undefined : fail(403, 'Sin permiso'))
