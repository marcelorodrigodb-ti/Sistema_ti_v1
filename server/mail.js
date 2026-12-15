// Tickets por correo: lee el buzón de Microsoft 365 con Microsoft Graph y crea un ticket por cada
// correo nuevo (o agrega una respuesta si el correo pertenece a uno existente). Las credenciales
// van solo en .env; nada de esto se guarda en la base de datos.
//
//   MAIL_TENANT_ID, MAIL_CLIENT_ID, MAIL_CLIENT_SECRET   aplicación registrada en Microsoft Entra
//   MAIL_MAILBOX                                         buzón que se lee (soporte@empresa.cl)
//   MAIL_COMPANY_ID                                      empresa dueña de los tickets (por defecto, la primera)
//   MAIL_POLL_SECONDS                                    cada cuánto se revisa (120 por defecto, mínimo 30)
//   MAIL_ALLOWED_DOMAINS                                 dominios aceptados aunque el remitente no esté en Personas
//   MAIL_ACCEPT_UNKNOWN=1                                acepta a cualquier remitente (no recomendado)
//   MAIL_ACK=1                                           responde con el número de ticket (requiere Mail.Send)
//   MAIL_REPLIES=1                                       envía por correo las respuestas de TI y la solución (requiere Mail.Send)
import { q, tx } from './db.js'
import { fail, allow } from './auth.js'
import { audit } from './audit.js'
import { SLA_HOURS } from './tickets.js'

const env = process.env
const GRAPH = (env.MAIL_GRAPH_URL || 'https://graph.microsoft.com/v1.0').replace(/\/$/, '')
const LOGIN = (env.MAIL_LOGIN_URL || 'https://login.microsoftonline.com').replace(/\/$/, '')
const POLL = Math.max(30, Number(env.MAIL_POLL_SECONDS) || 120)
const MAILBOX = String(env.MAIL_MAILBOX || '').trim().toLowerCase()
const DOMAINS = String(env.MAIL_ALLOWED_DOMAINS || '').split(',').map(d => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean)
// Un remitente no puede llenar el sistema de tickets: tope por hora.
const PER_SENDER_HOUR = 10

export const mailConfigured = () => !!(env.MAIL_TENANT_ID && env.MAIL_CLIENT_ID && env.MAIL_CLIENT_SECRET && MAILBOX)

const state = { configured: mailConfigured(), mailbox: MAILBOX || null, every: POLL, replies: env.MAIL_REPLIES === '1', ack: env.MAIL_ACK === '1', last_run: null, last_ok: null, last_error: null, created: 0, replied: 0, skipped: 0, sent: 0 }
const valid = () => /^[A-Za-z0-9.-]+$/.test(env.MAIL_TENANT_ID || '') && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(MAILBOX)

let token = null
async function accessToken() {
  if (token && token.until > Date.now() + 60_000) return token.value
  const res = await fetch(`${LOGIN}/${env.MAIL_TENANT_ID}/oauth2/v2.0/token`, {
    method: 'POST', signal: AbortSignal.timeout(15_000),
    body: new URLSearchParams({ client_id: env.MAIL_CLIENT_ID, client_secret: env.MAIL_CLIENT_SECRET, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' })
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`Microsoft rechazó las credenciales (${body.error_description?.split('\r')[0] || res.status})`)
  token = { value: body.access_token, until: Date.now() + (body.expires_in || 3600) * 1000 }
  return token.value
}

async function graph(path, options = {}) {
  const res = await fetch(GRAPH + path, {
    ...options, signal: AbortSignal.timeout(20_000),
    headers: { Authorization: 'Bearer ' + await accessToken(), 'Content-Type': 'application/json', Prefer: 'outlook.body-content-type="text"', ...options.headers }
  })
  if (res.status === 401) token = null
  if (!res.ok) throw new Error(`Graph respondió ${res.status}: ${(await res.json().catch(() => ({}))).error?.message || 'sin detalle'}`)
  return res.status === 204 ? null : res.json()
}
const box = `/users/${encodeURIComponent(MAILBOX)}`

// Respuestas automáticas, rebotes y listas: no generan tickets (evita bucles entre buzones).
function automatic(m, sender) {
  const h = Object.fromEntries((m.internetMessageHeaders || []).map(x => [String(x.name).toLowerCase(), String(x.value).toLowerCase()]))
  return sender === MAILBOX || /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster)@/.test(sender)
    || (h['auto-submitted'] && h['auto-submitted'] !== 'no') || /bulk|junk|list/.test(h.precedence || '') || 'x-auto-response-suppress' in h
}

// Asunto limpio: sin «RE:», «RV:», «FW:» repetidos.
const cleanSubject = s => String(s || '').replace(/^(\s*(re|rv|fw|fwd|enc)\s*:\s*)+/i, '').replace(/\[#\d+\]\s*/g, '').trim().slice(0, 200) || '(sin asunto)'
// Solo el mensaje nuevo: se corta donde empieza la cita del correo anterior.
function newText(body) {
  const t = String(body || '').replace(/\r\n/g, '\n')
  const cut = t.search(/\n(?:-{2,}\s*(?:original message|mensaje original)|_{5,}|(?:from|de|el .{5,60} escribió):\s)/i)
  return (cut > 40 ? t.slice(0, cut) : t).replace(/\n{3,}/g, '\n\n').trim().slice(0, 5000)
}

async function ingest(company, m) {
  const sender = String(m.from?.emailAddress?.address || '').trim().toLowerCase()
  const name = String(m.from?.emailAddress?.name || '').trim().slice(0, 120) || sender
  const sys = { company, user: { id: null, username: 'Correo' } }
  const done = status => q('insert into mail_seen(company_id, message_id, status) values ($1,$2,$3) on conflict do nothing', [company, m.internetMessageId || m.id, status])

  const [seen] = await q('select status from mail_seen where company_id = $1 and message_id = $2', [company, m.internetMessageId || m.id])
  if (seen) return seen.status === 'remitente no autorizado' ? 'omitido' : 'visto'
  if (!sender || automatic(m, sender)) { await done('automático'); return 'automático' }

  const [person] = await q('select id, name from people where company_id = $1 and lower(email) = $2 and active limit 1', [company, sender])
  const domainOk = DOMAINS.includes(sender.split('@')[1])
  if (!person && !domainOk && env.MAIL_ACCEPT_UNKNOWN !== '1') { await done('remitente no autorizado'); state.skipped++; return 'omitido' }

  const subject = cleanSubject(m.subject), body = newText(m.body?.content) || '(correo sin texto)'
  const ref = String(m.subject || '').match(/\[#(\d+)\]/)?.[1]
  let result = null
  await tx(async run => {
    await run('select 1 from companies where id = $1 for update', [company])
    let [t] = ref ? await run('select id, number, status, title from tickets where company_id = $1 and number = $2', [company, Number(ref)])
      : m.conversationId ? await run('select id, number, status, title from tickets where company_id = $1 and mail_conversation = $2 order by id desc limit 1', [company, m.conversationId]) : []
    if (t && t.status !== 'cerrado') {
      await run("insert into ticket_events(company_id, ticket_id, kind, author, body) values ($1,$2,'respuesta',$3,$4)", [company, t.id, name, body])
      const reopen = ['pendiente', 'resuelto'].includes(t.status)
      if (reopen) await run("insert into ticket_events(company_id, ticket_id, kind, author, meta) values ($1,$2,'cambio',$3,$4)", [company, t.id, name, JSON.stringify({ field: 'status', name: 'Estado', before: t.status, after: 'en proceso' })])
      await run(`update tickets set updated_at = now()${reopen ? ", status = 'en proceso', resolved_at = null" : ''} where id = $1`, [t.id])
      await run("insert into mail_seen(company_id, message_id, status) values ($1,$2,'respuesta') on conflict do nothing", [company, m.internetMessageId || m.id])
      result = { kind: 'respuesta', number: t.number }
      return
    }
    const [{ n }] = await run('select count(*)::int as n from tickets where company_id = $1 and lower(source_email) = $2 and created_at > now() - interval \'1 hour\'', [company, sender])
    if (n >= PER_SENDER_HOUR) { await run("insert into mail_seen(company_id, message_id, status) values ($1,$2,'limitado') on conflict do nothing", [company, m.internetMessageId || m.id]); result = { kind: 'limitado' }; return }
    const [{ next }] = await run('select coalesce(max(number), 0) + 1 as next from tickets where company_id = $1', [company])
    const [row] = await run(`insert into tickets(company_id, number, title, description, kind, priority, requester_id, channel, due_at, source_email, source_name, mail_conversation)
      values ($1,$2,$3,$4,'incidente','media',$5,'correo', now() + make_interval(hours => $6),$7,$8,$9) returning id, number`,
      [company, next, subject, body, person?.id || null, SLA_HOURS.media, sender, name, m.conversationId || null])
    await run("insert into ticket_events(company_id, ticket_id, kind, author) values ($1,$2,'creación',$3)", [company, row.id, name])
    await run("insert into mail_seen(company_id, message_id, status) values ($1,$2,'ticket') on conflict do nothing", [company, m.internetMessageId || m.id])
    await audit(sys, 'Creó', 'Tickets', `#${row.number} · ${subject.slice(0, 80)} (correo)`, [], run)
    result = { kind: 'ticket', number: row.number, subject }
  })
  if (result?.kind === 'ticket') state.created++
  if (result?.kind === 'respuesta') state.replied++
  // Acuse de recibo (opcional) y correo marcado como leído para que no vuelva a aparecer.
  if (result?.kind === 'ticket' && env.MAIL_ACK === '1') {
    await graph(`${box}/sendMail`, { method: 'POST', body: JSON.stringify({ message: { subject: `[#${result.number}] Recibimos su solicitud: ${result.subject}`,
      body: { contentType: 'Text', content: `Hola ${name},\n\nRegistramos su solicitud con el número #${result.number}. Para agregar información responda este correo sin cambiar el asunto.\n\nEquipo de TI` },
      toRecipients: [{ emailAddress: { address: sender } }] }, saveToSentItems: false }) }).catch(e => console.error('Correo: no se pudo enviar el acuse:', e.message))
  }
  return result?.kind || 'omitido'
}

// Avisa por correo a quien solicitó: una respuesta pública de TI o la solución. Nunca notas internas.
// Corre aparte de la petición: si el envío falla, el ticket ya quedó guardado y el error solo se registra.
export async function notifyRequester(company, ticketId, text, heading = null) {
  if (!state.configured || !state.replies || !valid()) return
  try {
    const [t] = await q(`select t.number, t.title, coalesce(t.source_email, p.email) as to_email, coalesce(p.name, t.source_name) as to_name
      from tickets t left join people p on p.id = t.requester_id where t.id = $1 and t.company_id = $2`, [ticketId, company])
    const to = String(t?.to_email || '').trim().toLowerCase()
    if (!t || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || to === MAILBOX) return
    await graph(`${box}/sendMail`, { method: 'POST', body: JSON.stringify({ message: { subject: `[#${t.number}] ${t.title}`.slice(0, 250),
      body: { contentType: 'Text', content: `Hola ${t.to_name || ''},\n\n${heading ? heading + '\n\n' : ''}${String(text).slice(0, 5000)}\n\n—\nTicket #${t.number}. Para agregar información responda este correo sin cambiar el asunto.` },
      toRecipients: [{ emailAddress: { address: to } }] }, saveToSentItems: true }) })
    state.sent++
  } catch (e) { console.error('Correo: no se pudo avisar al solicitante:', e.message) }
}

let running = false
export async function checkMail() {
  if (running) return { busy: true }
  running = true
  state.last_run = new Date().toISOString()
  try {
    if (!state.configured) throw new Error('Falta configurar MAIL_TENANT_ID, MAIL_CLIENT_ID, MAIL_CLIENT_SECRET y MAIL_MAILBOX en .env')
    if (!valid()) throw new Error('MAIL_TENANT_ID o MAIL_MAILBOX no son válidos')
    const company = Number(env.MAIL_COMPANY_ID) || (await q('select id from companies order by id limit 1'))[0]?.id
    if (!company) throw new Error('No hay empresa para asignar los tickets')
    const list = await graph(`${box}/mailFolders/inbox/messages?$filter=${encodeURIComponent('isRead eq false')}&$top=25&$select=id,subject,from,body,receivedDateTime,internetMessageId,conversationId,internetMessageHeaders`)
    const found = (list.value || []).sort((a, b) => String(a.receivedDateTime).localeCompare(String(b.receivedDateTime)))
    for (const m of found) {
      try {
        const r = await ingest(company, m)
        // Solo se marcan como leídos los que se atendieron; lo rechazado queda a la vista de una persona.
        if (['ticket', 'respuesta', 'automático', 'visto', 'limitado'].includes(r))
          await graph(`${box}/messages/${encodeURIComponent(m.id)}`, { method: 'PATCH', body: JSON.stringify({ isRead: true }) })
      } catch (e) { console.error('Correo: no se pudo procesar un mensaje:', e.message) }
    }
    state.last_ok = new Date().toISOString(); state.last_error = null
    return { read: found.length }
  } catch (e) {
    state.last_error = e.message
    console.error('Correo:', e.message)
    return { error: e.message }
  } finally { running = false }
}

export function startMail() {
  if (!state.configured) return
  console.log(`Correo: leyendo ${MAILBOX} cada ${POLL} s`)
  setTimeout(checkMail, 5000).unref()
  setInterval(checkMail, POLL * 1000).unref()
}

export function mailRoutes(app, wrap) {
  app.get('/api/helpdesk-mail', allow('admin'), wrap(async (req, res) => res.json({ ...state, running })))
  app.post('/api/helpdesk-mail/check', allow('admin'), wrap(async (req, res) => {
    if (!state.configured) throw fail(400, 'El correo no está configurado en .env')
    res.json(await checkMail())
  }))
}
