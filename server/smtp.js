// Envío de correo por SMTP sin dependencias (Gmail u otro servidor). La cuenta se configura en el sistema
// (ver accounts.js) o, si no, en .env:
//
//   SMTP_USER       cuenta que envía (alertas@gmail.com)
//   SMTP_PASSWORD   en Gmail, una «contraseña de aplicación» (no la contraseña de la cuenta)
//   SMTP_HOST       smtp.gmail.com por defecto
//   SMTP_PORT       465 (TLS directo, por defecto) o 587 (STARTTLS)
//   SMTP_FROM       remitente que se muestra (por defecto, SMTP_USER)
import net from 'node:net'
import tls from 'node:tls'

// Variables de entorno (.env).
const env = process.env
// Servidor y puerto SMTP por defecto (Gmail, 465).
const DEFAULT_HOST = String(env.SMTP_HOST || 'smtp.gmail.com').trim()
const DEFAULT_PORT = Number(env.SMTP_PORT) || 465
// Cuenta configurada en pantalla; tiene prioridad sobre .env.
let own = null // cuenta configurada en el sistema; tiene prioridad sobre .env
// La fija accounts.js cuando carga las cuentas guardadas.
export const setSmtpAccount = account => { own = account }
// Usuario y clave vigentes.
const login = () => own || { user: env.SMTP_USER, password: env.SMTP_PASSWORD }
// ¿Hay usuario y clave válidos para enviar?
export const smtpConfigured = () => !!(login().user && login().password && /^[A-Za-z0-9.-]+$/.test(DEFAULT_HOST))
// Dirección que figura como remitente.
export const smtpFrom = () => String((own ? own.user : env.SMTP_FROM || env.SMTP_USER) || '').replace(/[\r\n]/g, '')

// Quita saltos de línea de un valor para que no se puedan inyectar cabeceras.
const clean = s => String(s).replace(/[\r\n]+/g, ' ').trim()
// Codifica un texto con tildes para una cabecera de correo.
const word = s => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`

// Lector de respuestas SMTP (una respuesta puede venir en varias líneas «250-...»).
// Lector de respuestas del servidor SMTP (códigos de varias líneas).
function reader(sock) {
  let buf = '', waiting = null
  const check = () => {
    const lines = buf.split('\r\n')
    const end = lines.findIndex(l => /^\d{3} /.test(l))
    if (end < 0 || !waiting) return
    const text = lines.slice(0, end + 1).join('\n')
    buf = lines.slice(end + 1).join('\r\n')
    const w = waiting; waiting = null
    w.resolve({ code: Number(text.slice(0, 3)), text })
  }
  sock.on('data', d => { buf += d.toString('utf8'); check() })
  sock.on('error', e => waiting?.reject(e))
  sock.on('close', () => waiting?.reject(new Error('El servidor de correo cerró la conexión')))
  return () => new Promise((resolve, reject) => { waiting = { resolve, reject }; check() })
}

// Con «account» y «server» envía por otra cuenta (el buzón de tickets); «auto» marca el correo como automático
// para que ningún sistema de tickets ni respondedor lo conteste.
// Envía un correo por SMTP con TLS (sin librerías externas).
export async function sendMail({ to, subject, text, auto = true, account: other = null, server = null }) {
  if (!other && !smtpConfigured()) throw new Error('Falta configurar la cuenta de correo en Redes → Alertas')
  const account = other || login()
  const HOST = server?.host || DEFAULT_HOST, PORT = server?.port || DEFAULT_PORT
  const rcpt = [].concat(to).map(clean).filter(Boolean)
  const from = other ? clean(other.user) : smtpFrom()
  let sock = await new Promise((resolve, reject) => {
    const s = PORT === 465 ? tls.connect({ host: HOST, port: PORT, servername: HOST }) : net.connect({ host: HOST, port: PORT })
    s.setTimeout(20_000, () => s.destroy(new Error('El servidor de correo no respondió a tiempo')))
    s.once(PORT === 465 ? 'secureConnect' : 'connect', () => resolve(s)); s.once('error', reject)
  }).catch(e => { throw new Error('No se pudo conectar con el servidor de correo: ' + (e.code || e.message)) })
  try {
    let read = reader(sock)
    const cmd = async (line, ok) => {
      if (line !== null) sock.write(line + '\r\n')
      const r = await read()
      if (!ok.includes(r.code)) throw new Error(`El servidor de correo respondió: ${r.text.split('\n').pop().slice(0, 160)}`)
      return r
    }
    await cmd(null, [220])
    await cmd('EHLO sistema-ti', [250])
    if (PORT !== 465) {
      await cmd('STARTTLS', [220])
      sock.removeAllListeners('data'); sock.removeAllListeners('close'); sock.removeAllListeners('error')
      sock = tls.connect({ socket: sock, servername: HOST }); await new Promise((r, j) => { sock.once('secureConnect', r); sock.once('error', j) })
      read = reader(sock)
      await cmd('EHLO sistema-ti', [250])
    }
    await cmd('AUTH PLAIN ' + Buffer.from(`\0${account.user}\0${account.password}`).toString('base64'), [235])
    await cmd(`MAIL FROM:<${from.replace(/^.*<|>.*$/g, '')}>`, [250])
    for (const r of rcpt) await cmd(`RCPT TO:<${r}>`, [250, 251])
    await cmd('DATA', [354])
    const body = Buffer.from(String(text)).toString('base64').replace(/.{76}/g, '$&\r\n')
    const msg = [`From: ${from}`, `To: ${rcpt.join(', ')}`, `Subject: ${word(clean(subject))}`, `Date: ${new Date().toUTCString()}`,
      'MIME-Version: 1.0', ...(auto ? ['Auto-Submitted: auto-generated'] : []), 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', body].join('\r\n')
    await cmd(msg.replace(/^\./gm, '..') + '\r\n.', [250])
    sock.write('QUIT\r\n')
  } finally { sock.destroy() }
}
