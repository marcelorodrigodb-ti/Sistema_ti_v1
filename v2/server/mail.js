// Tickets por correo: lee el buzón conectado de cada empresa y crea un ticket por cada correo nuevo (o agrega
// una respuesta si pertenece a uno existente). El buzón se conecta en Tickets → Correo; el permiso de Microsoft
// o la clave de aplicación de Google se guardan cifrados (ver accounts.js) y nunca se devuelven.
//
// Alternativa para organizaciones que no permiten iniciar sesión con código: una aplicación registrada con
// secreto, solo en .env (MAIL_TENANT_ID, MAIL_CLIENT_ID, MAIL_CLIENT_SECRET, MAIL_MAILBOX y, opcionales,
// MAIL_COMPANY_ID, MAIL_ALLOWED_DOMAINS, MAIL_ACCEPT_UNKNOWN, MAIL_ACK, MAIL_REPLIES).
import { q, tx } from './db.js'
import { fail, allow, confirmPassword } from './auth.js'
import { audit } from './audit.js'
import { seal, unseal } from './accounts.js'
import { announce, announceChange } from './alerts.js'
import { smtpFrom, smtpConfigured, sendMail } from './smtp.js'
import { saveAttachment } from './attachments.js'
import { slaFor } from './tickets.js'
import { microsoftBox, googleBox, testGoogle, microsoftPost, graphCall, MS_SCOPES } from './mailbox.js'

// Variables de entorno (.env).
const env = process.env
// Cada cuántos segundos se revisa el buzón.
const POLL = Math.max(30, Number(env.MAIL_POLL_SECONDS) || 120)
// Un remitente no puede llenar el sistema de tickets: tope por hora.
const PER_SENDER_HOUR = 10
// Forma válida de una dirección de correo.
const EMAIL = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/
// Forma válida del identificador de aplicación de Microsoft.
const CLIENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// Forma válida del inquilino (tenant) de Microsoft.
const TENANT = /^[A-Za-z0-9.-]{1,100}$/

// Lista de dominios permitidos escrita por el administrador.
const domainList = v => String(v || '').split(/[,;\s]+/).map(d => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean)
// Escapa texto para HTML.
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])

// Contadores desde el último arranque, por empresa.
// Contadores de la empresa desde el último arranque (leídos, creados, ignorados).
const stats = new Map()
const stat = company => {
  if (!stats.has(company)) stats.set(company, { last_run: null, last_ok: null, last_error: null, created: 0, replied: 0, skipped: 0, sent: 0 })
  return stats.get(company)
}

// ---------- Cuentas ----------
// ¿Hay una aplicación de Microsoft configurada solo con variables de .env?
const envConfigured = () => !!(env.MAIL_TENANT_ID && env.MAIL_CLIENT_ID && env.MAIL_CLIENT_SECRET && env.MAIL_MAILBOX)
// Cuenta armada con las variables de .env.
async function envAccount() {
  if (!envConfigured()) return null
  const company = Number(env.MAIL_COMPANY_ID) || (await q('select id from companies order by id limit 1'))[0]?.id
  return company ? {
    company_id: company, provider: 'env', email: String(env.MAIL_MAILBOX).trim().toLowerCase(), enabled: true, domains: env.MAIL_ALLOWED_DOMAINS || '',
    accept_unknown: env.MAIL_ACCEPT_UNKNOWN === '1', ack: env.MAIL_ACK === '1', replies: env.MAIL_REPLIES === '1', since: null
  } : null
}
// Cuenta guardada en la tabla mail_accounts.
const stored = async company => (await q('select * from mail_accounts where company_id = $1', [company]))[0]
// Lo conectado en pantalla manda sobre lo de .env.
// Cuenta de una empresa (la conectada en pantalla manda sobre .env).
async function accountFor(company) {
  const own = await stored(company)
  if (own) return own
  const e = await envAccount()
  return e?.company_id === company ? e : null
}
// Todas las cuentas a revisar.
async function allAccounts() {
  const list = await q('select * from mail_accounts where enabled')
  const e = await envAccount()
  if (e && !(await stored(e.company_id))) list.push(e)
  return list
}

const tokens = new Map() // empresa → token de acceso vigente
// Token de acceso de Microsoft vigente; lo renueva si venció.
async function microsoftToken(a) {
  const cached = tokens.get(a.company_id)
  if (cached && cached.until > Date.now() + 60_000 && cached.email === a.email) return cached.value
  const fromEnv = a.provider === 'env'
  if (fromEnv && !TENANT.test(env.MAIL_TENANT_ID || '')) throw new Error('MAIL_TENANT_ID no es válido')
  const current = fromEnv ? a : await stored(a.company_id)
  if (!current) throw new Error('El buzón ya no está conectado')
  const r = await microsoftPost(fromEnv ? env.MAIL_TENANT_ID : current.tenant, 'token', fromEnv
    ? { client_id: env.MAIL_CLIENT_ID, client_secret: env.MAIL_CLIENT_SECRET, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }
    : { client_id: current.client_id, grant_type: 'refresh_token', refresh_token: unseal(current.secret), scope: MS_SCOPES })
  if (!r.ok) throw new Error(`Microsoft rechazó ${fromEnv ? 'las credenciales' : 'el permiso guardado (vuelva a conectar el buzón)'}: ${r.body.error_description?.split('\r')[0] || r.status}`)
  // Microsoft entrega un permiso de renovación nuevo cada cierto tiempo: hay que guardar el último.
  if (!fromEnv && r.body.refresh_token) await q('update mail_accounts set secret = $1 where company_id = $2 and email = $3', [seal(r.body.refresh_token), a.company_id, current.email])
  tokens.set(a.company_id, { value: r.body.access_token, email: a.email, until: Date.now() + (r.body.expires_in || 3600) * 1000 })
  return r.body.access_token
}

// Abre el buzón de una cuenta con el proveedor que corresponda (Microsoft o Google).
function openBox(a) {
  if (a.provider === 'google') return googleBox(a.email, unseal(a.secret))
  const base = a.provider === 'env' ? `/users/${encodeURIComponent(a.email)}` : '/me'
  return microsoftBox(() => microsoftToken(a), base)
}

// ---------- Envío ----------
// La misma conexión sirve para los avisos y para los tickets. Sale por el buzón de la empresa; si no tiene,
// por la cuenta de Gmail configurada antes (o en .env) y, si tampoco, por cualquier buzón conectado.
// Devuelve un objeto con send() para enviar correos desde el buzón de la empresa (avisos y respuestas).
export async function mailSender(company) {
  let a = await accountFor(company)
  if (!a && smtpConfigured()) return { email: smtpFrom(), send: sendMail }
  a ||= (await q('select * from mail_accounts order by company_id limit 1'))[0] || await envAccount()
  if (!a) return null
  return { email: a.email, send: async message => {
    const box = openBox(a)
    try { await box.send(message) } finally { await box.close().catch(() => {}) }
  } }
}

// ---------- Lectura ----------
// Respuestas automáticas, rebotes, listas y correos del propio sistema: no generan tickets (evita bucles).
// Detecta respuestas automáticas, rebotes y listas para no crear tickets con ellos.
function automatic(m, sender, own) {
  const h = Object.fromEntries((m.headers || []).map(x => [String(x.name).toLowerCase(), String(x.value).toLowerCase()]))
  return own.includes(sender) || /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster)@/.test(sender)
    || (h['auto-submitted'] && h['auto-submitted'] !== 'no') || /bulk|junk|list/.test(h.precedence || '') || 'x-auto-response-suppress' in h
}
// El proveedor comprobó que el remitente está suplantado. Solo vale la cabecera de más arriba (la que puso él).
// ¿El proveedor marcó el remitente como suplantado (DMARC fallido)?
const forged = m => /\bdmarc=fail\b/i.test((m.headers || []).find(h => String(h.name).toLowerCase() === 'authentication-results')?.value || '')

// Asunto limpio: sin «RE:», «RV:», «FW:» repetidos.
// Quita los «RE:» y «RV:» repetidos del asunto.
const cleanSubject = s => String(s || '').replace(/^(\s*(re|rv|fw|fwd|enc)\s*:\s*)+/i, '').replace(/\[#\d+\]\s*/g, '').trim().slice(0, 200) || '(sin asunto)'
// Solo el mensaje nuevo: se corta donde empieza la cita del correo anterior.
// Se queda solo con el mensaje nuevo, sin el correo citado.
function newText(body) {
  const t = String(body || '').replace(/\r\n/g, '\n')
  const cut = t.search(/\n(?:-{2,}\s*(?:original message|mensaje original)|_{5,}|(?:from|de):\s|(?:el|on) .{5,120}(?:escribió|wrote):)/i)
  return (cut > 40 ? t.slice(0, cut) : t).replace(/\n{3,}/g, '\n\n').trim().slice(0, 5000)
}

// En un ticket solo escriben quien lo pidió y el equipo de TI: el número en el asunto no da permiso a nadie más.
// ¿Puede este remitente escribir en el ticket? Solo quien lo pidió y el equipo de TI.
async function mayReply(run, company, ticket, sender) {
  if (String(ticket.source_email || '').toLowerCase() === sender) return true
  const [ok] = await run(`select 1 where exists (select 1 from people where id = $2 and company_id = $1 and lower(email) = $3)
    or exists (select 1 from users u left join people p on p.id = u.person_id
      where u.company_id = $1 and u.active and u.role in ('admin','ti') and u.profile_id is null and (lower(u.email) = $3 or lower(p.email) = $3))`,
    [company, ticket.requester_id, sender])
  return !!ok
}

// Convierte un correo en ticket nuevo o en respuesta de uno existente, con sus adjuntos y límites por remitente.
async function ingest(a, m, own) {
  const company = a.company_id
  const sender = String(m.from || '').trim().toLowerCase()
  const name = String(m.name || '').trim().slice(0, 120) || sender
  const sys = { company, user: { id: null, username: 'Correo' } }
  const mark = (status, run = q) => run('insert into mail_seen(company_id, message_id, status) values ($1,$2,$3) on conflict do nothing', [company, m.key, status])

  const [seen] = await q('select status from mail_seen where company_id = $1 and message_id = $2', [company, m.key])
  if (seen) return seen.status === 'remitente no autorizado' ? 'omitido' : 'visto'
  if (!EMAIL.test(sender) || automatic(m, sender, own)) { await mark('automático'); return 'automático' }

  const [person] = await q('select id, name from people where company_id = $1 and lower(email) = $2 and active limit 1', [company, sender])
  const domainOk = domainList(a.domains).includes(sender.split('@')[1])
  if (forged(m) || (!person && !domainOk && !a.accept_unknown)) { await mark('remitente no autorizado'); stat(company).skipped++; return 'omitido' }

  const subject = cleanSubject(m.subject), body = newText(m.text) || '(correo sin texto)'
  const ref = String(m.subject || '').match(/\[#(\d+)\]/)?.[1]
  let result = null
  await tx(async run => {
    await run('select 1 from companies where id = $1 for update', [company])
    const columns = 'id, number, status, title, source_email, requester_id'
    const candidates = ref ? await run(`select ${columns} from tickets where company_id = $1 and number = $2`, [company, Number(ref)])
      : m.conversation ? await run(`select ${columns} from tickets where company_id = $1 and mail_conversation = $2 order by id desc limit 10`, [company, m.conversation]) : []
    let t = null
    for (const c of candidates) if (await mayReply(run, company, c, sender)) { t = c; break }
    if (t && t.status !== 'cerrado') {
      await run("insert into ticket_events(company_id, ticket_id, kind, author, body) values ($1,$2,'respuesta',$3,$4)", [company, t.id, name, body])
      const reopen = ['pendiente', 'resuelto'].includes(t.status)
      if (reopen) await run("insert into ticket_events(company_id, ticket_id, kind, author, meta) values ($1,$2,'cambio',$3,$4)", [company, t.id, name, JSON.stringify({ field: 'status', name: 'Estado', before: t.status, after: 'en proceso' })])
      await run(`update tickets set updated_at = now()${reopen ? ", status = 'en proceso', resolved_at = null" : ''} where id = $1`, [t.id])
      await mark('respuesta', run)
      result = { kind: 'respuesta', id: t.id, number: t.number, subject: t.title }
      return
    }
    const [{ n }] = await run("select count(*)::int as n from tickets where company_id = $1 and lower(source_email) = $2 and created_at > now() - interval '1 hour'", [company, sender])
    if (n >= PER_SENDER_HOUR) { await mark('limitado', run); result = { kind: 'limitado' }; return }
    const [{ next }] = await run('select coalesce(max(number), 0) + 1 as next from tickets where company_id = $1', [company])
    const [row] = await run(`insert into tickets(company_id, number, title, description, kind, priority, requester_id, channel, due_at, source_email, source_name, mail_conversation)
      values ($1,$2,$3,$4,'incidente','media',$5,'correo', now() + make_interval(hours => $6),$7,$8,$9) returning id, number`,
      [company, next, subject, body, person?.id || null, (await slaFor(company, run)).media, sender, name, m.conversation || null])
    await run("insert into ticket_events(company_id, ticket_id, kind, author) values ($1,$2,'creación',$3)", [company, row.id, name])
    await mark('ticket', run)
    await audit(sys, 'Creó', 'Tickets', `#${row.number} · ${subject.slice(0, 80)} (correo)`, [], run)
    result = { kind: 'ticket', id: row.id, number: row.number, subject }
  })
  if (!result.id) return result.kind
  m.number = result.number

  // Un adjunto que falle no deshace el ticket: el correo original sigue en el buzón.
  try {
    for (const f of await m.attachments()) await saveAttachment({ company, ticket: result.id, name: f.name, data: f.data, author: name })
  } catch (e) { console.error(`Correo: no se pudieron guardar los adjuntos del ticket #${result.number}:`, e.message) }

  const isNew = result.kind === 'ticket'
  stat(company)[isNew ? 'created' : 'replied']++
  announce(isNew ? 'ticket_new' : 'ticket_reply',
    `${isNew ? '🎫 <b>Ticket nuevo</b>' : '💬 <b>Respuesta en un ticket</b>'} #${result.number}\n${esc(result.subject)}\nDe: ${esc(name)} (${esc(sender)})`,
    `${isNew ? '🎫 Ticket nuevo' : '💬 Respuesta en'} #${result.number}: ${result.subject}`, `#${result.number} · ${result.subject}`, company)
    .catch(e => console.error('No se pudo avisar el ticket:', e.message))
  return result.kind
}

// Correo de respuesta automática al recibir un ticket nuevo (opcional).
// Respuesta automática al recibir un ticket nuevo (opcional).
const acknowledge = (box, m, number) => box.send({ to: m.from.trim().toLowerCase(), auto: true,
  subject: `[#${number}] Recibimos su solicitud: ${cleanSubject(m.subject)}`,
  text: `Hola ${m.name || ''},\n\nRegistramos su solicitud con el número #${number}. Para agregar información responda este correo sin cambiar el asunto.\n\nEquipo de TI` })

// Avisa por correo a quien solicitó: una respuesta pública de TI o la solución. Nunca notas internas.
// Corre aparte de la petición: si el envío falla, el ticket ya quedó guardado y el error solo se registra.
// Avisa por correo a quien pidió el ticket cuando TI responde o lo resuelve.
export async function notifyRequester(company, ticketId, text, heading = null) {
  try {
    const a = await accountFor(company)
    if (!a?.enabled || !a.replies) return
    const [t] = await q(`select t.number, t.title, coalesce(t.source_email, p.email) as to_email, coalesce(p.name, t.source_name) as to_name
      from tickets t left join people p on p.id = t.requester_id where t.id = $1 and t.company_id = $2`, [ticketId, company])
    const to = String(t?.to_email || '').trim().toLowerCase()
    if (!t || !EMAIL.test(to) || to === a.email) return
    const box = openBox(a)
    await box.send({ to, keep: true, auto: false, subject: `[#${t.number}] ${t.title}`.slice(0, 250),
      text: `Hola ${t.to_name || ''},\n\n${heading ? heading + '\n\n' : ''}${String(text).slice(0, 5000)}\n\n—\nTicket #${t.number}. Para agregar información responda este correo sin cambiar el asunto.` })
    stat(company).sent++
  } catch (e) { console.error('Correo: no se pudo avisar al solicitante:', e.message) }
}

// Cuentas que se están revisando ahora (evita dos revisiones simultáneas de la misma).
const running = new Set()
// Revisa el buzón de una cuenta: lee los correos nuevos, los procesa y los marca como leídos.
export async function checkMail(account) {
  const company = account.company_id
  if (running.has(company)) return { busy: true }
  running.add(company)
  const s = stat(company)
  s.last_run = new Date().toISOString()
  let box = null
  try {
    box = openBox(account)
    // Direcciones propias: un correo que sale del sistema no puede volver a entrar como ticket.
    const own = [account.email, smtpFrom().replace(/^.*<|>.*$/g, ''), ...(await q('select email from mail_accounts')).map(r => r.email)].filter(Boolean).map(x => x.toLowerCase())
    const known = async key => !!(await q('select 1 from mail_seen where company_id = $1 and message_id = $2', [company, key])).length
    const found = await box.list(account.since, known)
    for (const m of found) {
      try {
        const r = await ingest(account, m, own)
        // Solo se marcan como leídos los que se atendieron; lo rechazado queda a la vista de una persona.
        if (r !== 'omitido') await m.markRead()
        if (r === 'ticket' && account.ack) {
          await acknowledge(box, m, m.number).catch(e => console.error('Correo: no se pudo enviar el acuse:', e.message))
        }
      } catch (e) { console.error('Correo: no se pudo procesar un mensaje:', e.message) }
    }
    s.last_ok = new Date().toISOString(); s.last_error = null
    return { read: found.length }
  } catch (e) {
    s.last_error = e.message
    console.error(`Correo (${account.email}):`, e.message)
    return { error: e.message }
  } finally {
    await box?.close().catch(() => {})
    running.delete(company)
  }
}

// Arranca la revisión periódica de todos los buzones.
export function startMail() {
  const round = async () => { for (const a of await allAccounts()) await checkMail(a) }
  const safe = () => round().catch(e => console.error('Correo:', e.message))
  setTimeout(safe, 5000).unref()
  setInterval(safe, POLL * 1000).unref()
}

// ---------- Conexión desde la pantalla ----------
// Inicios de sesión de Microsoft en curso por empresa.
const pending = new Map() // empresa → inicio de sesión de Microsoft en curso

// Guarda la cuenta conectada desde la pantalla y la prueba.
async function connect(req, data) {
  const [taken] = await q('select company_id from mail_accounts where lower(email) = $1 and company_id <> $2', [data.email, req.company])
  if (taken) throw fail(400, 'Ese buzón ya está conectado a otra empresa')
  const before = await stored(req.company)
  const change = { field: 'Buzón de correo', before: before?.email || '(ninguno)', after: data.email }
  // Solo entran los correos que lleguen desde ahora: los antiguos sin leer no se convierten en tickets.
  await announceChange(req.user.username, [change], async () => {
  await q(`insert into mail_accounts(company_id, provider, email, secret, client_id, tenant, since) values ($1,$2,$3,$4,$5,$6, now())
    on conflict (company_id) do update set provider = excluded.provider, email = excluded.email, secret = excluded.secret,
      client_id = excluded.client_id, tenant = excluded.tenant, since = now(), enabled = true`,
    [req.company, data.provider, data.email, data.secret, data.client_id || null, data.tenant || null])
  tokens.delete(req.company)
  stats.delete(req.company)
  })
  await audit(req, 'Modificó', 'Alertas de red', 'Buzón de correo', [change])
}

// Espera a que la persona escriba el código en la página de Microsoft.
// Espera a que la persona ingrese el código en la página de Microsoft.
async function waitForMicrosoft(req, flow) {
  let wait = flow.interval
  while (pending.get(req.company) === flow && Date.now() < flow.expires) {
    await new Promise(r => setTimeout(r, wait * 1000).unref())
    if (pending.get(req.company) !== flow) return
    const r = await microsoftPost(flow.tenant, 'token', { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', client_id: flow.client_id, device_code: flow.device_code })
    if (r.ok) {
      if (!r.body.refresh_token) throw new Error('Microsoft no entregó el permiso permanente (offline_access)')
      const me = await graphCall(r.body.access_token, '/me?$select=mail,userPrincipalName')
      const email = String(me.mail || me.userPrincipalName || '').toLowerCase()
      if (!EMAIL.test(email)) throw new Error('No se pudo saber qué buzón inició sesión')
      await connect(req, { provider: 'microsoft', email, secret: seal(r.body.refresh_token), client_id: flow.client_id, tenant: flow.tenant })
      return void pending.delete(req.company)
    }
    if (r.body.error === 'slow_down') wait += 5
    else if (r.body.error !== 'authorization_pending') throw new Error(r.body.error_description?.split('\r')[0] || r.body.error || 'Microsoft rechazó el inicio de sesión')
  }
  if (pending.get(req.company) === flow) throw new Error('El código venció sin usarse')
}

// Rutas de Tickets → Correo (solo administradores).
export function mailRoutes(app, wrap) {
  const ADMIN = allow('admin')

  // Estado de la conexión y contadores.
  app.get('/api/helpdesk-mail', ADMIN, wrap(async (req, res) => {
    const a = await accountFor(req.company)
    const p = pending.get(req.company)
    const last = await q('select client_id, tenant from mail_accounts where client_id is not null order by company_id = $1 desc limit 1', [req.company])
    res.json({
      account: a && { provider: a.provider, email: a.email, enabled: a.enabled, domains: a.domains || '', accept_unknown: a.accept_unknown, ack: a.ack, replies: a.replies },
      defaults: { client_id: last[0]?.client_id || '', tenant: last[0]?.tenant || '' },
      pending: p ? { code: p.user_code, url: p.url, error: p.error || null } : null,
      every: POLL, running: running.has(req.company), ...stat(req.company)
    })
  }))

  // Inicia la conexión con Microsoft (devuelve el código que se debe ingresar).
  app.post('/api/helpdesk-mail/microsoft', ADMIN, wrap(async (req, res) => {
    await confirmPassword(req.user.id, req.body?.password)
    const client_id = String(req.body.client_id || '').trim(), tenant = String(req.body.tenant || '').trim() || 'common'
    if (!CLIENT_ID.test(client_id)) throw fail(400, 'El ID de aplicación debe tener la forma 00000000-0000-0000-0000-000000000000')
    if (!TENANT.test(tenant)) throw fail(400, 'El inquilino no es válido')
    const r = await microsoftPost(tenant, 'devicecode', { client_id, scope: MS_SCOPES }).catch(() => { throw fail(400, 'No se pudo conectar con Microsoft') })
    if (!r.ok) throw fail(400, 'Microsoft: ' + (r.body.error_description?.split('\r')[0] || r.status))
    const flow = { client_id, tenant, device_code: r.body.device_code, user_code: r.body.user_code, url: r.body.verification_uri,
      interval: Number(r.body.interval) || 5, expires: Date.now() + (r.body.expires_in || 900) * 1000 }
    pending.set(req.company, flow)
    const who = { company: req.company, user: req.user, ip: req.ip, headers: req.headers, socket: req.socket }
    waitForMicrosoft(who, flow).catch(e => { if (pending.get(who.company) === flow) flow.error = e.message })
    res.json({ code: flow.user_code, url: flow.url })
  }))

  app.delete('/api/helpdesk-mail/microsoft', ADMIN, wrap(async (req, res) => { pending.delete(req.company); res.json({ ok: true }) }))

  // Conecta una cuenta de Google con su clave de aplicación.
  app.post('/api/helpdesk-mail/google', ADMIN, wrap(async (req, res) => {
    await confirmPassword(req.user.id, req.body?.password)
    const email = String(req.body.email || '').trim().toLowerCase()
    const pass = String(req.body.app_password || '').replace(/\s+/g, '') // Google la muestra con espacios
    if (!EMAIL.test(email) || email.length > 120) throw fail(400, 'Indica la dirección de Gmail o Workspace')
    if (!pass || pass.length > 200) throw fail(400, 'Escribe la contraseña de aplicación de esa cuenta')
    await testGoogle(email, pass).catch(e => { throw fail(400, e.message) })
    pending.delete(req.company)
    await connect(req, { provider: 'google', email, secret: seal(pass) })
    res.json({ ok: true })
  }))

  // Cambia las opciones del buzón (dominios permitidos, respuesta automática...).
  app.put('/api/helpdesk-mail', ADMIN, wrap(async (req, res) => {
    const before = await stored(req.company)
    if (!before) throw fail(400, 'Primero conecte un buzón')
    const b = req.body || {}
    const domains = [...new Set(domainList(b.domains))]
    if (domains.length > 20 || domains.some(d => !/^[a-z0-9.-]{3,100}$/.test(d) || !d.includes('.'))) throw fail(400, 'Revisa los dominios (p. ej. suempresa.cl)')
    const now = { enabled: !!b.enabled, domains: domains.join(', '), accept_unknown: !!b.accept_unknown, ack: !!b.ack, replies: !!b.replies }
    // Al reactivar la lectura no se cargan los correos que llegaron mientras estuvo apagada.
    await q(`update mail_accounts set enabled = $1, domains = $2, accept_unknown = $3, ack = $4, replies = $5, since = case when $1 and not enabled then now() else since end where company_id = $6`,
      [now.enabled, now.domains, now.accept_unknown, now.ack, now.replies, req.company])
    const labels = { enabled: 'Leer el buzón', domains: 'Dominios permitidos', accept_unknown: 'Aceptar a cualquiera', ack: 'Acuse de recibo', replies: 'Enviar respuestas por correo' }
    const show = v => typeof v === 'boolean' ? (v ? 'Sí' : 'No') : String(v || '') || '(vacío)'
    const changes = Object.keys(labels).filter(k => show(before[k]) !== show(now[k])).map(k => ({ field: labels[k], before: show(before[k]), after: show(now[k]) }))
    if (changes.length) await audit(req, 'Modificó', 'Tickets', 'Buzón de correo', changes)
    res.json({ ok: true })
  }))

  // Desconecta el buzón.
  app.delete('/api/helpdesk-mail', ADMIN, wrap(async (req, res) => {
    await confirmPassword(req.user.id, req.body?.password)
    const before = await stored(req.company)
    pending.delete(req.company)
    if (before) {
      const change = { field: 'Buzón de correo', before: before.email, after: '(ninguno)' }
      await announceChange(req.user.username, [change], async () => {
        await q('delete from mail_accounts where company_id = $1', [req.company])
        tokens.delete(req.company)
      })
      await audit(req, 'Modificó', 'Alertas de red', 'Buzón de correo', [change])
    }
    res.json({ ok: true })
  }))

  // Revisa el buzón ahora mismo.
  app.post('/api/helpdesk-mail/check', ADMIN, wrap(async (req, res) => {
    const a = await accountFor(req.company)
    if (!a?.enabled) throw fail(400, 'No hay un buzón activo')
    res.json(await checkMail(a))
  }))
}
