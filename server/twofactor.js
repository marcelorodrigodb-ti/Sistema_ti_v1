// Verificación en dos pasos por Telegram: tras la clave correcta se envía un código de 6 dígitos al Telegram vinculado del usuario.
// Vincular: el usuario recibe un código de vinculación y se lo escribe al bot; así queda probado que el chat es suyo.
// Un administrador puede exigirla a ciertos usuarios; si pierden el Telegram, un administrador restablece el vínculo.
import crypto from 'node:crypto'
import { q } from './db.js'
import { fail, createSession, confirmPassword, revoke } from './auth.js'
import { audit, sessionEvent, clientIp } from './audit.js'
import { telegramReady, sendHtml, botUpdates, botName } from './alerts.js'

// Hash SHA-256 de los códigos (en memoria nunca queda el código en claro).
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex')
// Vigencia del código, intentos permitidos, espera entre reenvíos y vigencia del código de vinculación.
const CODE_MIN = 5, MAX_TRIES = 5, RESEND_SECONDS = 20, LINK_MIN = 10
// Códigos enviados que esperan ser ingresados.
const challenges = new Map() // id -> { userId, username, hash, exp, tries, ip }
// Códigos de vinculación pendientes.
const links = new Map()      // código de vinculación -> { userId, exp }
// Cuándo se envió el último código a cada usuario (para limitar reenvíos).
const lastSent = new Map()   // userId -> ms

// Elimina lo vencido de los tres mapas anteriores.
const prune = () => {
  const now = Date.now()
  for (const [k, v] of challenges) if (v.exp < now) challenges.delete(k)
  for (const [k, v] of links) if (v.exp < now) links.delete(k)
  if (lastSent.size > 2000) for (const [k, t] of lastSent) if (now - t > 3_600_000) lastSent.delete(k)
}
// Escapa texto para HTML.
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])

// Segundo paso del ingreso: envía el código y devuelve el identificador de la verificación.
// Genera y envía por Telegram el código del segundo paso; devuelve el identificador del desafío.
export async function start(u, req) {
  prune()
  const now = Date.now()
  if (now - (lastSent.get(u.id) || 0) < RESEND_SECONDS * 1000) throw fail(429, `Espere ${RESEND_SECONDS} segundos antes de pedir otro código.`)
  if (!u.tg_chat_id) throw fail(403, 'Su verificación no está vinculada a Telegram. Pida a un administrador que la restablezca.')
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
  try {
    await sendHtml(u.tg_chat_id, `🔐 <b>Código de acceso a Sistema TI</b>\n<code>${code}</code>\nVence en ${CODE_MIN} minutos. Lo pidieron desde ${esc(clientIp(req))}.\nSi no fuiste tú, cambia tu clave de inmediato.`)
  } catch {
    await sessionEvent(req, u.username, 'Intento fallido', 'No se pudo enviar el código por Telegram')
    throw fail(503, 'No se pudo enviar el código por Telegram. Pida a un administrador que revise su verificación.')
  }
  lastSent.set(u.id, now)
  for (const [k, v] of challenges) if (v.userId === u.id) challenges.delete(k)
  const id = crypto.randomBytes(24).toString('hex')
  challenges.set(id, { userId: u.id, username: u.username, hash: sha(code), exp: now + CODE_MIN * 60_000, tries: 0, ip: clientIp(req) })
  return id
}

// Verifica el código ingresado y, si es correcto, crea la sesión.
export async function finishLogin(req) {
  prune()
  const id = String(req.body?.challenge || ''), code = String(req.body?.code || '').replace(/\s/g, '')
  const c = challenges.get(id)
  if (!c || c.exp < Date.now() || c.ip !== clientIp(req)) throw fail(401, 'La verificación venció. Ingrese nuevamente.')
  if (++c.tries > MAX_TRIES) { challenges.delete(id); throw fail(429, 'Demasiados intentos. Ingrese nuevamente.') }
  const a = Buffer.from(sha(code)), b = Buffer.from(c.hash)
  if (!/^\d{6}$/.test(code) || !crypto.timingSafeEqual(a, b)) {
    await sessionEvent(req, c.username, 'Intento fallido', 'Código de Telegram incorrecto')
    if (c.tries >= MAX_TRIES) { challenges.delete(id); throw fail(429, 'Demasiados intentos. Ingrese nuevamente.') }
    throw fail(401, `Código incorrecto. Le quedan ${MAX_TRIES - c.tries} intentos.`)
  }
  challenges.delete(id)
  // El usuario pudo ser desactivado mientras tanto.
  const [u] = await q('select id, username from users where id = $1 and active and (valid_until is null or valid_until >= current_date)', [c.userId])
  if (!u) throw fail(401, 'La verificación venció. Ingrese nuevamente.')
  return createSession(u.id, u.username, req, 'Con verificación en dos pasos')
}

// Muestra solo los últimos 3 dígitos del chat de Telegram.
const mask = id => id ? '••••' + String(id).slice(-3) : null

// Rutas de la verificación en dos pasos (cada usuario gestiona la suya).
export function twoFactorRoutes(app, wrap) {
  // Estado de la verificación del usuario.
  app.get('/api/2fa', wrap(async (req, res) => {
    const [u] = await q('select tg_chat_id, tg_2fa, tg_required from users where id = $1', [req.user.id])
    let bot = null
    if (telegramReady()) bot = await botName().catch(() => null)
    res.json({ configured: telegramReady(), bot, linked: !!u.tg_chat_id, chat: mask(u.tg_chat_id), enabled: u.tg_2fa, required: u.tg_required })
  }))

  // 1) Pide un código de vinculación que el usuario le escribe al bot.
  // Genera el código de vinculación que el usuario escribe al bot de Telegram.
  app.post('/api/2fa/link', wrap(async (req, res) => {
    if (!telegramReady()) throw fail(400, 'El bot de Telegram no está configurado. Pida a un administrador configurarlo en Redes → Alertas.')
    prune()
    for (const [k, v] of links) if (v.userId === req.user.id) links.delete(k)
    const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
    const code = Array.from({ length: 8 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('')
    links.set(code, { userId: req.user.id, exp: Date.now() + LINK_MIN * 60_000 })
    res.json({ code, bot: await botName().catch(() => null), minutes: LINK_MIN })
  }))
  // 2) Busca ese código entre los mensajes que recibió el bot.
  // Comprueba si el bot ya recibió el código y vincula el chat.
  app.post('/api/2fa/link/check', wrap(async (req, res) => {
    prune()
    const mine = [...links].find(([, v]) => v.userId === req.user.id)
    if (!mine) throw fail(400, 'El código venció. Pida uno nuevo.')
    let chat = null
    for (const upd of await botUpdates()) {
      const m = upd.message
      if (m?.chat?.type !== 'private' || !m.text) continue
      const text = m.text.toUpperCase().replace(/^\/START\s+/, '').replace(/[\s-]/g, '')
      if (text === mine[0]) chat = String(m.chat.id)
    }
    if (!chat) throw fail(404, 'Aún no llega el mensaje al bot. Envíe el código por Telegram y pulse de nuevo.')
    const [other] = await q('select username from users where tg_chat_id = $1 and id <> $2', [chat, req.user.id])
    if (other) throw fail(400, 'Ese Telegram ya está vinculado a otro usuario.')
    await q('update users set tg_chat_id = $1 where id = $2', [chat, req.user.id])
    links.delete(mine[0])
    await sendHtml(chat, `✅ Telegram vinculado a <b>${esc(req.user.username)}</b> en Sistema TI.`).catch(() => {})
    await audit(req, 'Modificó', 'Seguridad', req.user.username, [{ field: 'Telegram', before: 'sin vincular', after: 'vinculado' }])
    res.json({ ok: true, chat: mask(chat) })
  }))
  // Activa la verificación en dos pasos.
  app.post('/api/2fa/enable', wrap(async (req, res) => {
    await confirmPassword(req.user.id, req.body?.password)
    const [u] = await q('select tg_chat_id from users where id = $1', [req.user.id])
    if (!u.tg_chat_id) throw fail(400, 'Primero vincule su Telegram')
    await q('update users set tg_2fa = true where id = $1', [req.user.id])
    await audit(req, 'Modificó', 'Seguridad', req.user.username, [{ field: 'Verificación en dos pasos', before: 'desactivada', after: 'activada' }])
    res.json({ ok: true })
  }))
  // La desactiva (pide la clave).
  app.post('/api/2fa/disable', wrap(async (req, res) => {
    await confirmPassword(req.user.id, req.body?.password)
    const [u] = await q('select tg_required from users where id = $1', [req.user.id])
    if (u.tg_required) throw fail(400, 'Un administrador exige la verificación en dos pasos para su usuario')
    await q('update users set tg_2fa = false, tg_chat_id = null where id = $1', [req.user.id])
    await audit(req, 'Modificó', 'Seguridad', req.user.username, [{ field: 'Verificación en dos pasos', before: 'activada', after: 'desactivada' }])
    res.json({ ok: true })
  }))

  // Administrador: exigirla a un usuario o restablecer su vínculo (si perdió el Telegram).
  // Un administrador la exige o la restablece para otro usuario.
  app.post('/api/users/:id/2fa', wrap(async (req, res) => {
    if (req.user.role !== 'admin' || req.user.readonly) throw fail(403, 'Solo un administrador puede hacerlo')
    const id = Number(req.params.id) || 0
    const [t] = await q('select id, username from users where id = $1 and (company_id = $2 or company_id is null)', [id, req.company])
    if (!t) throw fail(404, 'No existe')
    const changes = []
    if (typeof req.body?.required === 'boolean') {
      await q('update users set tg_required = $1 where id = $2', [req.body.required, id])
      changes.push({ field: 'Verificación exigida', before: req.body.required ? 'no' : 'sí', after: req.body.required ? 'sí' : 'no' })
    }
    if (req.body?.reset) {
      await q('update users set tg_chat_id = null, tg_2fa = false where id = $1', [id])
      changes.push({ field: 'Vínculo de Telegram', before: 'vinculado', after: 'restablecido' })
      await revoke(id, '')
    }
    if (!changes.length) throw fail(400, 'No hay nada que cambiar')
    await audit(req, 'Modificó', 'Seguridad', t.username, changes)
    res.json({ ok: true })
  }))
}
