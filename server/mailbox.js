// Conexión con los buzones: Microsoft (365, Outlook.com, Hotmail) por Microsoft Graph y Google (Gmail y
// Workspace) por IMAP/SMTP con clave de aplicación. Cada proveedor entrega los correos con la misma forma:
//   { id, key, date, subject, from, name, text, conversation, headers, attachments(), markRead() }
import { ImapFlow } from 'imapflow'
import { simpleParser } from 'mailparser'
import { sendMail } from './smtp.js'
import { MAX_ATTACHMENT } from './attachments.js'

const env = process.env
export const GRAPH = (env.MAIL_GRAPH_URL || 'https://graph.microsoft.com/v1.0').replace(/\/$/, '')
const LOGIN = (env.MAIL_LOGIN_URL || 'https://login.microsoftonline.com').replace(/\/$/, '')
export const MS_SCOPES = 'offline_access User.Read Mail.ReadWrite Mail.Send'
// Los servidores de Google son fijos; solo el modo demo permite apuntar a un servidor de prueba.
const test = env.DB_DRIVER === 'pglite'
const IMAP = { host: (test && env.MAIL_IMAP_HOST) || 'imap.gmail.com', port: (test && Number(env.MAIL_IMAP_PORT)) || 993, secure: !(test && env.MAIL_IMAP_HOST) }
const MAX_FILES = 10
const MAX_MESSAGE = 35 * 1024 * 1024

// Las imágenes pequeñas pegadas en el cuerpo son casi siempre logos de firma.
const wanted = a => a.size > 0 && a.size <= MAX_ATTACHMENT && !(a.inline && a.size < 20 * 1024)

export async function microsoftPost(tenant, endpoint, params) {
  const res = await fetch(`${LOGIN}/${tenant}/oauth2/v2.0/${endpoint}`, { method: 'POST', signal: AbortSignal.timeout(15_000), body: new URLSearchParams(params) })
  return { ok: res.ok, status: res.status, body: await res.json().catch(() => ({})) }
}

export async function graphCall(token, path, options = {}) {
  const res = await fetch(GRAPH + path, {
    ...options, signal: AbortSignal.timeout(30_000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Prefer: 'outlook.body-content-type="text"', ...options.headers }
  })
  if (!res.ok) throw new Error(`Microsoft respondió ${res.status}: ${(await res.json().catch(() => ({}))).error?.message || 'sin detalle'}`)
  return res.status === 202 || res.status === 204 ? null : res.json()
}

// base: '/me' (cuenta que inició sesión) o '/users/<buzón>' (aplicación registrada con secreto, en .env).
export function microsoftBox(getToken, base) {
  const graph = async (path, options) => graphCall(await getToken(), path, options)
  return {
    async list(since) {
      const filter = 'isRead eq false' + (since ? ` and receivedDateTime ge ${new Date(since).toISOString()}` : '')
      const res = await graph(`${base}/mailFolders/inbox/messages?$filter=${encodeURIComponent(filter)}&$top=25&$select=id,subject,from,body,receivedDateTime,internetMessageId,conversationId,internetMessageHeaders,hasAttachments`)
      return (res.value || []).sort((a, b) => String(a.receivedDateTime).localeCompare(String(b.receivedDateTime))).map(m => ({
        key: m.internetMessageId || m.id, subject: m.subject || '', from: m.from?.emailAddress?.address || '', name: m.from?.emailAddress?.name || '',
        text: m.body?.content || '', conversation: m.conversationId || null, headers: m.internetMessageHeaders || [],
        // Las imágenes incrustadas no cuentan en hasAttachments: también se buscan si el texto las menciona.
        attachments: async () => {
          if (!m.hasAttachments && !/\[cid:/i.test(m.body?.content || '')) return []
          const list = await graph(`${base}/messages/${encodeURIComponent(m.id)}/attachments`)
          return (list.value || []).filter(a => a.contentBytes && wanted({ size: a.size, inline: a.isInline }))
            .slice(0, MAX_FILES).map(a => ({ name: a.name, data: Buffer.from(a.contentBytes, 'base64') }))
        },
        markRead: () => graph(`${base}/messages/${encodeURIComponent(m.id)}`, { method: 'PATCH', body: JSON.stringify({ isRead: true }) })
      }))
    },
    send: ({ to, subject, text, keep }) => graph(`${base}/sendMail`, { method: 'POST', body: JSON.stringify({ message: { subject,
      body: { contentType: 'Text', content: text }, toRecipients: [].concat(to).map(address => ({ emailAddress: { address } })) }, saveToSentItems: !!keep }) }),
    close: async () => {}
  }
}

const imapError = e => new Error(e.authenticationFailed ? 'Google rechazó la cuenta o la clave de aplicación' : 'No se pudo conectar con Gmail: ' + (e.responseText || e.code || e.message))

async function imapOpen(user, pass) {
  const client = new ImapFlow({ ...IMAP, auth: { user, pass }, logger: false, socketTimeout: 60_000 })
  client.on('error', () => {}) // el error llega por la operación en curso
  try { await client.connect() } catch (e) { client.close(); throw imapError(e) }
  return client
}

export async function testGoogle(user, pass) {
  const client = await imapOpen(user, pass)
  await client.logout().catch(() => {})
}

export function googleBox(user, pass) {
  let client = null, lock = null
  const header = (parsed, name) => parsed.headerLines.filter(h => h.key === name).map(h => ({ name, value: h.line.slice(h.line.indexOf(':') + 1).trim() }))
  return {
    async list(since, seen = async () => false) {
      client = await imapOpen(user, pass)
      lock = await client.getMailboxLock('INBOX')
      // IMAP filtra por día: la hora exacta se comprueba después con la fecha de llegada.
      const uids = await client.search({ seen: false, ...(since ? { since: new Date(since) } : {}) }, { uid: true }) || []
      const heads = []
      if (uids.length) for await (const m of client.fetch(uids.slice(-50), { uid: true, envelope: true, size: true, internalDate: true }, { uid: true })) heads.push(m)
      const out = []
      for (const h of heads.sort((a, b) => a.uid - b.uid)) {
        if (since && new Date(h.internalDate) < new Date(since)) continue
        const key = h.envelope?.messageId || `uid-${h.uid}`
        if (await seen(key)) continue
        const huge = h.size > MAX_MESSAGE
        const parsed = huge ? null : await simpleParser((await client.fetchOne(h.uid, { source: true }, { uid: true })).source, { skipImageLinks: true })
        const sender = parsed?.from?.value?.[0] || h.envelope?.from?.[0] || {}
        const refs = [].concat(parsed?.references || [])
        out.push({
          key, subject: parsed?.subject ?? h.envelope?.subject ?? '', from: sender.address || '', name: sender.name || '',
          text: huge ? '(El correo es demasiado grande: revíselo en el buzón)' : parsed.text || '',
          conversation: refs[0] || parsed?.inReplyTo || key,
          headers: parsed ? ['auto-submitted', 'precedence', 'x-auto-response-suppress', 'authentication-results'].flatMap(n => header(parsed, n)) : [],
          attachments: async () => (parsed?.attachments || []).filter(a => wanted({ size: a.size, inline: a.related || a.contentDisposition === 'inline' }))
            .slice(0, MAX_FILES).map(a => ({ name: a.filename || 'adjunto', data: a.content })),
          markRead: () => client.messageFlagsAdd(h.uid, ['\\Seen'], { uid: true })
        })
      }
      return out
    },
    send: ({ to, subject, text, auto }) => sendMail({ to, subject, text, auto, account: { user, password: pass }, server: { host: 'smtp.gmail.com', port: 465 } }),
    async close() {
      lock?.release()
      await client?.logout().catch(() => client.close())
      client = lock = null
    }
  }
}
