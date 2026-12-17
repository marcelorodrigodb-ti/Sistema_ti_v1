// Alertas de red por Telegram: avisa cuando un host monitoreado deja de responder y cuando vuelve.
// El token nunca se devuelve en las respuestas de la API:
//
//   El token del bot se configura en Redes → Alertas (cifrado) o en .env como TELEGRAM_BOT_TOKEN.
//   TELEGRAM_API_URL     solo para pruebas (por defecto https://api.telegram.org)
//
// También puede avisar por correo (Gmail u otro SMTP; ver smtp.js).
// Las alertas de una misma vuelta de monitoreo se agrupan en un solo mensaje para no inundar el chat.
import { q } from './db.js'
import { fail, allow, confirmPassword } from './auth.js'
import { account, saveAccounts } from './accounts.js'
import { audit } from './audit.js'
import { latest, monitored } from './netstatus.js'
import { mailSender } from './mail.js'

const env = process.env
// Forma válida de un token de bot de Telegram (número:clave).
const TOKEN_FORMAT = /^\d{3,}:[\w-]{20,}$/
// Dirección de la API de Telegram (cambiable solo para pruebas).
const API = (env.TELEGRAM_API_URL || 'https://api.telegram.org').replace(/\/$/, '')
const TZ = env.APP_TZ || 'America/Santiago'
// Envíos que se conservan en el registro por empresa y máximo de líneas por mensaje.
const LOG_KEEP = 100, MAX_LINES = 25 // LOG_KEEP: envíos que se conservan por empresa

// ¿Hay un bot de Telegram configurado con un token de formato válido?
export const alertsConfigured = () => TOKEN_FORMAT.test(account().token)

// Usados por la verificación en dos pasos (twofactor.js).
export const telegramReady = alertsConfigured
export const sendHtml = (chat, html) => tg('sendMessage', { chat_id: chat, text: html, parse_mode: 'HTML', disable_web_page_preview: true })
export const botUpdates = () => tg('getUpdates', { limit: 100, timeout: 0 })
export const botName = async () => (await tg('getMe')).username

// Llama a un método de la API de Telegram; lanza un error legible si falla.
async function tg(method, body = {}, token = account().token) {
  if (!TOKEN_FORMAT.test(token)) throw fail(400, 'Falta configurar el token del bot de Telegram')
  let res
  try {
    res = await fetch(`${API}/bot${token}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000)
    })
  } catch { throw new Error('No se pudo conectar con Telegram') } // el mensaje original podría traer el token en la URL
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.ok) throw new Error(`Telegram respondió: ${data.description || res.status}`)
  return data.result
}

// Escapa texto para el modo HTML de Telegram.
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])
// Fecha y hora en la zona horaria del sistema.
const clock = d => new Date(d).toLocaleString('es-CL', { timeZone: TZ, dateStyle: 'short', timeStyle: 'short' })
// Duración legible ("12 min", "2 h 5 min") entre dos instantes.
const span = ms => {
  const m = Math.max(1, Math.round(ms / 60_000))
  return m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} d ${Math.floor(m % 1440 / 60)} h`
}

// Convierte el HTML del aviso en texto plano para el correo.
const plain = html => html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
// Separa una lista de correos escrita con comas, puntos y coma o espacios.
const emailList = v => String(v || '').split(/[,;\s]+/).filter(Boolean)
// ¿Hay una cuenta de correo configurada para enviar avisos?
const mailReady = async company => !!await mailSender(company)

// Envía por cada canal configurado; cuenta como enviada si al menos uno lo logró.
async function deliver(company, cfg, kind, html, detail, subject) {
  const jobs = []
  if (alertsConfigured() && cfg.chat_id) jobs.push(['telegram', () => tg('sendMessage', { chat_id: cfg.chat_id, text: html, parse_mode: 'HTML', disable_web_page_preview: true })])
  const mailer = emailList(cfg.emails).length ? await mailSender(company) : null
  if (mailer) jobs.push(['correo', () => mailer.send({ to: emailList(cfg.emails), subject, text: plain(html) })])
  let any = false
  for (const [channel, send] of jobs) {
    try {
      await send(); any = true
      await q('insert into alert_log(company_id, kind, detail, channel) values ($1,$2,$3,$4)', [company, kind, detail.slice(0, 500), channel])
    } catch (e) {
      await q('insert into alert_log(company_id, kind, detail, ok, error, channel) values ($1,$2,$3,false,$4,$5)', [company, kind, detail.slice(0, 500), e.message.slice(0, 300), channel]).catch(() => {})
      console.error('No se pudo enviar la alerta por ' + channel + ':', e.message)
    }
  }
  if (jobs.length) await purgeAlertLog().catch(e => console.error('No se pudo limpiar el registro de envíos:', e.message))
  return any
}

// Estado por host: fallas seguidas, desde cuándo está caído y cuándo se avisó por última vez.
// Memoria por host: fallas seguidas, desde cuándo está caído y cuándo se avisó por última vez.
const state = new Map()

// Recibe el resultado de una vuelta de monitoreo y decide qué avisar: caídos, siguen caídos y recuperados.
export async function evaluate(company, hosts, result) {
  if (!alertsConfigured() && !await mailReady(company)) return
  const [cfg] = await q(`select a.chat_id, a.emails, a.after_fails, a.repeat_minutes, a.notify_up, c.name from alert_settings a
    join companies c on c.id = a.company_id where a.company_id = $1 and a.enabled and (a.chat_id is not null or a.emails is not null)`, [company])
  if (!cfg) return
  const down = [], again = [], up = [], commit = []
  for (const h of hosts) {
    const r = result[h.id]
    if (!r) continue
    const key = company + ':' + h.id
    const s = state.get(key) || { fails: 0 }
    const name = `${esc(h.hostname || h.ip)} (${esc(h.ip)})${h.device ? ' · ' + esc(h.device) : ''}`
    if (r.up) {
      if (s.alerted) {
        if (cfg.notify_up) up.push(`• ${name} — caído ${span(Date.now() - s.since)}`)
        commit.push(() => state.delete(key))
      } else state.delete(key)
      continue
    }
    s.fails++
    s.since ??= Date.now()
    state.set(key, s)
    if (!s.alerted && s.fails >= cfg.after_fails) {
      down.push(`• ${name}`)
      commit.push(() => Object.assign(s, { alerted: true, sent: Date.now() }))
    } else if (s.alerted && cfg.repeat_minutes && Date.now() - s.sent >= cfg.repeat_minutes * 60_000) {
      again.push(`• ${name} — caído hace ${span(Date.now() - s.since)}`)
      commit.push(() => { s.sent = Date.now() })
    }
  }
  const part = (title, lines) => lines.length ? `${title}\n${lines.slice(0, MAX_LINES).join('\n')}${lines.length > MAX_LINES ? `\n… y ${lines.length - MAX_LINES} más` : ''}` : ''
  const text = [part('🔴 <b>Sin respuesta</b>', down), part('🟠 <b>Siguen sin respuesta</b>', again), part('🟢 <b>Volvieron a responder</b>', up)].filter(Boolean).join('\n\n')
  if (!text) { commit.forEach(f => f()); return }
  const sent = await deliver(company, cfg, 'red', `<b>${esc(cfg.name)}</b> · ${clock(Date.now())}\n\n${text}`,
    `${down.length} caídos, ${again.length} reiterados, ${up.length} recuperados`,
    `${down.length || again.length ? '🔴 Sin respuesta' : '🟢 Recuperado'} · ${cfg.name}`)
  // Si Telegram falló, el estado no avanza y se reintenta en la siguiente vuelta.
  if (sent) commit.forEach(f => f())
}

// Reporte periódico («latido»): confirma por Telegram que el monitoreo sigue vivo y cómo está la red.
// Si un día deja de llegar, es la señal de que el servidor o el monitoreo se detuvo.
// Reporte periódico que confirma que el monitoreo sigue vivo.
export async function beat(company) {
  if (!alertsConfigured()) return
  const [cfg] = await q(`select a.chat_id, a.heartbeat_minutes, c.name from alert_settings a join companies c on c.id = a.company_id
    where a.company_id = $1 and a.enabled and a.chat_id is not null and a.heartbeat_minutes > 0
      and (a.heartbeat_last is null or a.heartbeat_last <= now() - make_interval(mins => a.heartbeat_minutes))`, [company])
  if (!cfg) return
  const watched = (await monitored(company)).filter(h => latest.get(h.id)?.ip === h.ip)
  if (!watched.length) return // aún no hay mediciones: no se afirma nada
  const bad = watched.filter(h => !latest.get(h.id).up)
  let text = `${bad.length ? '🟠' : '🟢'} <b>${esc(cfg.name)}</b> · ${clock(Date.now())}\n`
  if (!bad.length) text += `Sistema operativo sin incidencias.\n${watched.length} equipos monitoreados responden.`
  else {
    const names = new Map((await q('select id, hostname, ip from hosts where company_id = $1', [company])).map(h => [h.id, h]))
    const lines = bad.map(h => `• ${esc(names.get(h.id)?.hostname || h.ip)} (${esc(h.ip)})`)
    text += `Con incidencias: ${bad.length} de ${watched.length} sin respuesta.\n${lines.slice(0, MAX_LINES).join('\n')}${lines.length > MAX_LINES ? `\n… y ${lines.length - MAX_LINES} más` : ''}`
  }
  // Solo por Telegram: un correo cada hora sería ruido.
  if (await deliver(company, { chat_id: cfg.chat_id }, 'estado', text, bad.length ? `${bad.length} de ${watched.length} sin respuesta` : `${watched.length} equipos OK`, ''))
    await q('update alert_settings set heartbeat_last = now() where company_id = $1', [company])
}

// Avisos que no dependen del ping. Cada uno se enciende o apaga por canal (por defecto, ambos encendidos).
export const EVENTS = {
  backup_auto: { label: 'Respaldo automático realizado', help: 'Cuando el sistema termina un respaldo programado.' },
  backup_manual: { label: 'Un usuario creó un respaldo', help: 'Cuando un administrador pulsa «Crear respaldo ahora».' },
  login_failed: { label: 'Intento fallido de inicio de sesión', help: 'Alguien escribió mal el usuario o la clave, o fue bloqueado por insistir. Llega un aviso por cada intento; si hay una avalancha (más de 15 por minuto) se resume.' },
  audit_purge: { label: 'Se limpió la auditoría', help: 'Un administrador borró registros de modificaciones o de sesiones.' },
  alert_config: { label: 'Cambiaron las alertas de red', help: 'Alguien modificó la configuración de alertas o encendió/apagó un aviso. Muestra el valor anterior, el nuevo y el usuario.' },
  sessions_closed: { label: 'Se cerraron las sesiones abiertas', help: 'Un administrador sacó del sistema a los demás usuarios.' },
  cert_renewed: { label: 'Se renovó el certificado SSL', help: 'Cuando el sistema (o un administrador) renueva el certificado propio, y si hay que reinstalarlo en los equipos.' },
  restart: { label: 'Se reinició el servicio', help: 'Un administrador reinició el sistema desde la pantalla.' },
  weekly_deliveries: { label: 'Reporte semanal · insumos entregados', weekday: 1, time: '07:00', help: 'Resumen por área de lo entregado la semana anterior.', email: false, report: true },
  weekly_stock: { label: 'Reporte semanal · stock del inventario', weekday: 1, time: '07:15', help: 'Insumos (primero los que están bajo el mínimo) y equipos disponibles.', email: false, report: true },
  backup_error: { label: 'Un respaldo falló o quedó incompleto', help: 'Automático o manual: avisa si la base de datos o el código no se pudieron respaldar.' },
  ticket_new: { label: 'Ticket nuevo', help: 'Cuando entra un ticket por correo o lo crea alguien que no es de TI.' },
  ticket_reply: { label: 'Respuesta de quien solicita', help: 'Cuando quien pidió ayuda agrega un mensaje a su ticket.', email: false },
  ticket_overdue: { label: 'Ticket vencido', help: 'Cuando un ticket nuevo o en proceso pasa su plazo.' }
}

// Día (1 = lunes … 7 = domingo) y hora de cada reporte en una empresa; sin cambios rigen los de EVENTS.
export const WEEKDAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
export async function reportSchedule(company, event) {
  const [s] = await q('select weekday, time from report_schedule where company_id = $1 and report = $2', [company, event])
  return s || { weekday: EVENTS[event].weekday, time: EVENTS[event].time }
}

// Respaldos y otros avisos del sistema van a todas las empresas con alertas activas que tengan ese aviso encendido.
// Regla por defecto de un aviso: Telegram siempre; correo salvo que el evento diga lo contrario.
const ruleDefault = event => ({ telegram: true, email: EVENTS[event]?.email !== false })

// Con «company» va solo a esa empresa. Devuelve true si salió por algún canal.
export async function announce(event, html, subject, detail, company = null) {
  if (!EVENTS[event] || (!alertsConfigured() && !await mailReady(company))) return false
  let sent = false
  const all = await q(`select a.company_id, a.chat_id, a.emails from alert_settings a where a.enabled and (a.chat_id is not null or a.emails is not null)`)
  for (const cfg of all) {
    if (company && cfg.company_id !== company) continue
    const [r] = await q('select telegram, email from alert_rules where company_id = $1 and event = $2', [cfg.company_id, event])
    const rule = r || ruleDefault(event)
    const target = { chat_id: rule.telegram ? cfg.chat_id : null, emails: rule.email ? cfg.emails : null }
    if ((target.chat_id || target.emails) && await deliver(cfg.company_id, target, event, html, detail, subject)) sent = true
  }
  return sent
}

// Cada intento fallido se avisa al instante. Solo si hay una avalancha (más de MAX_PER_MIN en un minuto)
// el resto se junta en un resumen, porque Telegram corta a los bots que envían demasiado seguido.
// Tope de avisos de ingreso fallido por minuto antes de agruparlos.
const MAX_PER_MIN = 15
// Ventana de conteo del último minuto para los ingresos fallidos.
let win = null
// Envía el resumen de los ingresos fallidos que se agruparon.
function flushWindow(w) {
  if (!w.extra) return
  announce('login_failed', `🚨 <b>Posible ataque</b>: ${w.extra} intentos fallidos más en el último minuto\nDesde: ${[...w.ips].slice(0, 10).map(esc).join(', ')}${w.ips.size > 10 ? ` y ${w.ips.size - 10} más` : ''}`,
    '🚨 Posible ataque: avalancha de intentos fallidos', `${w.extra} intentos agrupados`).catch(() => {})
}
// Avisa un intento de ingreso fallido o un equipo bloqueado.
export async function loginFailed({ ip, known, username, blocked }) {
  const now = Date.now()
  if (!win || now - win.start >= 60_000) win = { start: now, sent: 0, extra: 0, ips: new Set(), timer: null }
  const w = win
  if (w.sent >= MAX_PER_MIN) {
    w.extra++; w.ips.add(ip)
    if (!w.timer) w.timer = setTimeout(() => flushWindow(w), w.start + 60_000 - now + 500).unref()
    return
  }
  w.sent++
  // Si el usuario no existe no se muestra lo escrito: podría ser una clave puesta en el campo equivocado.
  const who = blocked ? 'Equipo <b>bloqueado</b> temporalmente por demasiados intentos'
    : known ? `Usuario: <b>${esc(username)}</b> (clave incorrecta)` : 'Usuario inexistente o inactivo'
  await announce('login_failed', `🚨 <b>${blocked ? 'Intento bloqueado' : 'Intento fallido de inicio de sesión'}</b> · ${clock(now)}\n${who}\nDesde: ${esc(ip)}`,
    blocked ? '🛑 Intento de inicio de sesión bloqueado' : '🚨 Intento fallido de inicio de sesión', `Desde ${ip}${blocked ? ' (bloqueado)' : known ? ' (usuario existente)' : ''}`)
}

export const announceAuditPurge = (username, what, n, scope) => announce('audit_purge',
  `🧹 <b>Se limpió la auditoría</b> · ${clock(Date.now())}\n${esc(username)} borró ${n} registro(s) de ${esc(what)} (${esc(scope)}).`, '🧹 Se limpió la auditoría', `${what}: ${n} registro(s)`)

// Cambios en la configuración de alertas. Se avisa al destino ANTERIOR y al nuevo, y con la regla anterior o la nueva:
// así, apagar las alertas, cambiar el chat o desactivar este mismo aviso no sirve para hacerlo en silencio.
// Texto "Telegram y Correo" según los canales activos.
const channels = r => [r.telegram && 'Telegram', r.email && 'Correo'].filter(Boolean).join(' y ') || 'ninguno'
// Regla de un evento para una empresa (si no hay una propia, la por defecto).
const ruleOf = async (company, event) =>
  (await q('select telegram, email from alert_rules where company_id = $1 and event = $2', [company, event]))[0] || ruleDefault(event)

// Avisa los cambios de la configuración de alertas, al destino anterior y al nuevo.
async function announceConfig(company, user, configs, rules, changes) {
  if (!alertsConfigured() && !await mailReady(company)) return
  const chats = rules.some(r => r.telegram) ? [...new Set(configs.map(c => c.chat_id).filter(Boolean))] : []
  const emails = rules.some(r => r.email) ? [...new Set(configs.flatMap(c => emailList(c.emails)))].join(', ') : ''
  if (!chats.length && !emails) return
  const [c] = await q('select name from companies where id = $1', [company])
  const lines = changes.map(x => `• <b>${esc(x.field)}</b>\n   Antes: ${esc(x.before)}\n   Después: ${esc(x.after)}`)
  const html = `⚙️ <b>Cambiaron las alertas de red</b> · ${clock(Date.now())}\n${esc(c.name)}\nUsuario: <b>${esc(user)}</b>\n\n${lines.join('\n')}`
  const detail = `${user}: ${changes.map(x => x.field).join(', ')}`
  const subject = '⚙️ Cambiaron las alertas de red · ' + c.name
  for (let i = 0; i < Math.max(chats.length, 1); i++)
    await deliver(company, { chat_id: chats[i], emails: i ? '' : emails }, 'alert_config', html, detail, subject)
}
// Igual que announceConfig, pero un error al avisar nunca rompe el guardado.
const notifyConfig = (...args) => announceConfig(...args).catch(e => console.error('No se pudo avisar el cambio de alertas:', e.message))

// Cambio de una cuenta de envío (bot o correo): se avisa a todas las empresas ANTES de reemplazarla, así no
// se puede desviar en silencio; si no había ningún canal, se avisa después con el nuevo.
// Avisa el cambio de una cuenta de envío ANTES de aplicarlo, para que no se pueda desviar en silencio.
export async function announceChange(user, changes, apply) {
  const targets = await q('select company_id, chat_id, emails, enabled from alert_settings where chat_id is not null or emails is not null')
  const tell = async () => {
    for (const t of targets) await notifyConfig(t.company_id, user, [t], [await ruleOf(t.company_id, 'alert_config')], changes)
  }
  const hadChannel = alertsConfigured() || await mailReady()
  if (hadChannel) await tell()
  await apply()
  if (!hadChannel) await tell()
}

export const announceSessionsClosed = (username, n) => announce('sessions_closed',
  `🔒 <b>Sesiones cerradas</b> · ${clock(Date.now())}\n${esc(username)} cerró ${n} sesión(es) abiertas.`, '🔒 Sesiones cerradas', username + ': ' + n + ' sesión(es)')

export const announceRestart = username => announce('restart',
  `🔄 <b>Reinicio del servicio</b> · ${clock(Date.now())}\nSolicitado por ${esc(username)}.`, '🔄 Reinicio del servicio', 'Reinicio pedido por ' + username)

// Tamaño en MB con un decimal.
const mb = n => n ? (n / 1048576).toFixed(1) + ' MB' : '—'
// Avisa el resultado de un respaldo (y si no se pudo enviar al servidor externo).
export async function announceBackup(b) {
  const when = clock(b.created_at || Date.now())
  const unsent = b.remote_status === 'error' ? `Servidor externo: ${b.remote_error || 'no se pudo enviar'}` : ''
  if (b.status !== 'ok' || unsent) {
    const head = b.status === 'error' ? 'No se pudo respaldar nada.' : b.status === 'parcial' ? 'Quedó incompleto.' : 'El respaldo se hizo, pero no se pudo enviar al servidor externo.'
    return announce('backup_error', `⚠️ <b>Respaldo ${b.mode === 'auto' ? 'automático' : 'manual'} con errores</b> · ${when}\n${head}\n${esc([b.error, unsent].filter(Boolean).join(' · '))}${b.username ? `\nCreado por ${esc(b.username)}` : ''}`,
      '⚠️ Respaldo con errores', [b.error, unsent].filter(Boolean).join(' · ') || b.status)
  }
  const files = `Base de datos: ${mb(b.db_size)}\nCódigo: ${mb(b.code_size)}\nArchivos subidos: ${mb(b.files_size)}`
  return b.mode === 'auto'
    ? announce('backup_auto', `💾 <b>Respaldo automático realizado</b> · ${when}\n${files}`, '💾 Respaldo automático realizado', 'Respaldo automático')
    : announce('backup_manual', `💾 <b>Respaldo manual creado por ${esc(b.username || 'un usuario')}</b> · ${when}\n${files}`, '💾 Respaldo manual creado', 'Respaldo manual de ' + (b.username || '—'))
}

export const purgeAlertLog = () => q(`delete from alert_log where id in (
  select id from (select id, row_number() over (partition by company_id order by id desc) as n from alert_log) t where n > $1)`, [LOG_KEEP])

// Rutas de Redes → Alertas. Ver: admin y TI; cambiar configuración y cuentas: solo admin.
export function alertRoutes(app, wrap) {
  const IT = allow('admin', 'ti'), ADMIN = allow('admin')
  const view = async company => {
    const [s] = await q('select enabled, chat_id, emails, heartbeat_minutes, after_fails, repeat_minutes, notify_up from alert_settings where company_id = $1', [company])
    return s || { enabled: false, chat_id: '', emails: '', heartbeat_minutes: 0, after_fails: 2, repeat_minutes: 0, notify_up: true }
  }
  // Configuración de alertas de la empresa activa.
  app.get('/api/alert-settings', IT, wrap(async (req, res) => {
    let bot = null, error = null
    if (alertsConfigured()) await tg('getMe').then(b => { bot = b.username }).catch(e => { error = e.message })
    const v = await view(req.company)
    const saved = Object.fromEntries((await q('select event, telegram, email from alert_rules where company_id = $1', [req.company])).map(r => [r.event, r]))
    const rules = Object.entries(EVENTS).map(([event, e]) => ({ event, ...e, telegram: saved[event]?.telegram ?? true, email: saved[event]?.email ?? e.email !== false }))
    for (const r of rules) if (r.report) Object.assign(r, await reportSchedule(req.company, r.event))
    const a = account()
    const accounts = { telegram: a.tokenFrom, smtp: a.smtpFrom, smtp_user: a.smtpFrom ? a.smtpUser : '', error: a.error }
    const mailer = await mailSender(req.company)
    res.json({ ...v, rules, emails: v.emails || '', configured: alertsConfigured(), bot, error, email_configured: !!mailer, email_from: mailer?.email || null, accounts })
  }))
  // Guarda chat, correos, tiempos y avisos de la empresa; avisa el cambio.
  app.put('/api/alert-settings', ADMIN, wrap(async (req, res) => {
    const b = req.body || {}
    const chat = String(b.chat_id ?? '').trim()
    if (chat && !/^(-?\d{1,20}|@[A-Za-z0-9_]{5,32})$/.test(chat)) throw fail(400, 'El chat debe ser un número (o @canal)')
    const mails = [...new Set(emailList(b.emails).map(m => m.toLowerCase()))]
    if (mails.length > 10 || mails.some(m => m.length > 120 || !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(m))) throw fail(400, 'Revisa los correos (hasta 10, separados por coma)')
    const fails = Number(b.after_fails), repeat = Number(b.repeat_minutes)
    if (!Number.isInteger(fails) || fails < 1 || fails > 10) throw fail(400, 'Las fallas seguidas deben estar entre 1 y 10')
    if (!Number.isInteger(repeat) || repeat < 0 || repeat > 1440) throw fail(400, 'El recordatorio debe estar entre 0 y 1440 minutos')
    if (b.enabled && !chat && !mails.length) throw fail(400, 'Indica un chat de Telegram o al menos un correo de destino')
    const beatMin = Number(b.heartbeat_minutes ?? 0)
    if (!Number.isInteger(beatMin) || (beatMin !== 0 && (beatMin < 5 || beatMin > 1440))) throw fail(400, 'El reporte de estado debe ser 0 (apagado) o entre 5 y 1440 minutos')
    const before = await view(req.company)
    await q(`insert into alert_settings(company_id, enabled, chat_id, emails, after_fails, repeat_minutes, notify_up, heartbeat_minutes) values ($1,$2,$3,$7,$4,$5,$6,$8)
      on conflict (company_id) do update set enabled = excluded.enabled, chat_id = excluded.chat_id, emails = excluded.emails, heartbeat_minutes = excluded.heartbeat_minutes, after_fails = excluded.after_fails,
        repeat_minutes = excluded.repeat_minutes, notify_up = excluded.notify_up, updated_at = now()`,
      [req.company, !!b.enabled, chat || null, fails, repeat, !!b.notify_up, mails.join(', ') || null, beatMin])
    const now = { enabled: !!b.enabled, chat_id: chat, emails: mails.join(', '), heartbeat_minutes: beatMin, after_fails: fails, repeat_minutes: repeat, notify_up: !!b.notify_up }
    const labels = { enabled: 'Alertas activas', chat_id: 'Chat', emails: 'Correos', heartbeat_minutes: 'Reporte de estado (min)', after_fails: 'Fallas seguidas', repeat_minutes: 'Recordatorio (min)', notify_up: 'Avisar recuperación' }
    const show = v => typeof v === 'boolean' ? (v ? 'Sí' : 'No') : String(v ?? '') || '(vacío)'
    const changes = Object.keys(labels).filter(k => show(before[k]) !== show(now[k])).map(k => ({ field: labels[k], before: show(before[k]), after: show(now[k]) }))
    if (changes.length) {
      await audit(req, 'Modificó', 'Alertas de red', 'Configuración', changes)
      notifyConfig(req.company, req.user.username, [before, now], [await ruleOf(req.company, 'alert_config')], changes)
    }
    res.json({ ok: true })
  }))
  // Enciende o apaga cada tipo de aviso por canal.
  app.put('/api/alert-settings/rules', ADMIN, wrap(async (req, res) => {
    const { event, telegram, email } = req.body || {}
    if (!EVENTS[event]) throw fail(400, 'Aviso desconocido')
    const before = await ruleOf(req.company, event), own = await ruleOf(req.company, 'alert_config')
    await q(`insert into alert_rules(company_id, event, telegram, email) values ($1,$2,$3,$4)
      on conflict (company_id, event) do update set telegram = excluded.telegram, email = excluded.email`, [req.company, event, !!telegram, !!email])
    const change = { field: 'Canales', before: channels(before), after: channels({ telegram, email }) }
    if (change.before !== change.after) {
      await audit(req, 'Modificó', 'Alertas de red', EVENTS[event].label, [change])
      notifyConfig(req.company, req.user.username, [await view(req.company)], [own, await ruleOf(req.company, 'alert_config')],
        [{ ...change, field: `Aviso «${EVENTS[event].label}»` }])
    }
    res.json({ ok: true })
  }))
  // Día y hora de los reportes periódicos.
  app.put('/api/alert-settings/schedule', ADMIN, wrap(async (req, res) => {
    const { event, time } = req.body || {}, weekday = Number(req.body?.weekday)
    if (!EVENTS[event]?.report) throw fail(400, 'Reporte desconocido')
    if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) throw fail(400, 'Día no válido')
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw fail(400, 'Hora no válida')
    const before = await reportSchedule(req.company, event)
    await q(`insert into report_schedule(company_id, report, weekday, time) values ($1,$2,$3,$4)
      on conflict (company_id, report) do update set weekday = excluded.weekday, time = excluded.time`, [req.company, event, weekday, time])
    // Guardar una hora de hoy que ya pasó no dispara un envío atrasado: el de hoy se da por hecho (para mandarlo está «Enviar ahora»).
    const { reportDue } = await import('./weekly.js') // diferido: weekly.js ya importa este módulo
    const passed = reportDue({ weekday, time })
    if (passed) await q('insert into report_log(company_id, report, day) values ($1,$2,$3) on conflict do nothing', [req.company, event, passed])
    const show = s => `${WEEKDAYS[s.weekday - 1]} ${s.time}`
    const change = { field: 'Día y hora', before: show(before), after: show({ weekday, time }) }
    if (change.before !== change.after) {
      await audit(req, 'Modificó', 'Alertas de red', EVENTS[event].label, [change])
      const own = await ruleOf(req.company, 'alert_config')
      notifyConfig(req.company, req.user.username, [await view(req.company)], [own], [{ ...change, field: EVENTS[event].label }])
    }
    res.json({ ok: true })
  }))
  // Bot y cuenta de correo (valen para todo el sistema). Pide la clave del administrador y nunca devuelve los secretos.
  app.put('/api/alert-settings/accounts', ADMIN, wrap(async (req, res) => {
    const b = req.body || {}
    await confirmPassword(req.user.id, b.password)
    const a = account(), update = {}, changes = []
    const token = String(b.telegram_token || '').trim()
    const user = String(b.smtp_user || '').trim().toLowerCase()
    const pass = String(b.smtp_password || '').replace(/\s+/g, '') // Google muestra la clave de aplicación con espacios
    if (b.remove_telegram) {
      update.token = null
      changes.push({ field: 'Bot de Telegram', before: 'configurado', after: 'quitado' })
    } else if (token) {
      if (!TOKEN_FORMAT.test(token)) throw fail(400, 'El token no tiene el formato de @BotFather (números, dos puntos y letras)')
      const bot = await tg('getMe', {}, token).catch(e => { throw fail(400, e.message) })
      update.token = token
      changes.push({ field: 'Bot de Telegram', before: a.tokenFrom ? 'configurado' : '(vacío)', after: 'token nuevo de @' + bot.username })
    }
    if (b.remove_smtp) {
      Object.assign(update, { smtpUser: null, smtpPassword: null })
      changes.push({ field: 'Cuenta de correo', before: a.smtpUser || '(vacío)', after: 'quitada' })
    } else if (pass || (user && user !== (a.smtpFrom === 'sistema' ? a.smtpUser : ''))) {
      if (!/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(user) || user.length > 120) throw fail(400, 'Indica la cuenta de correo que envía')
      if (!pass || pass.length > 200) throw fail(400, 'Escribe la contraseña de aplicación de esa cuenta')
      Object.assign(update, { smtpUser: user, smtpPassword: pass })
      changes.push({ field: 'Cuenta de correo', before: a.smtpUser || '(vacío)', after: user + ' (clave nueva)' })
    }
    if (!changes.length) throw fail(400, 'No hay nada que cambiar')
    // El aviso sale con las cuentas ANTERIORES, antes de reemplazarlas: así no se puede desviar en silencio.
    await announceChange(req.user.username, changes, () => saveAccounts(update))
    await audit(req, 'Modificó', 'Alertas de red', 'Cuentas de envío', changes)
    res.json({ ok: true })
  }))
  // Chats que le han escrito al bot (sirve para encontrar el número del chat o del grupo).
  app.get('/api/alert-settings/chats', ADMIN, wrap(async (req, res) => {
    const seen = new Map()
    for (const u of await tg('getUpdates', { limit: 100, timeout: 0 })) {
      const c = u.message?.chat || u.my_chat_member?.chat || u.channel_post?.chat
      if (c) seen.set(c.id, { id: String(c.id), name: c.title || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.username || String(c.id), type: c.type })
    }
    res.json([...seen.values()])
  }))
  // Envía un mensaje de prueba por los canales configurados.
  app.post('/api/alert-settings/test', ADMIN, wrap(async (req, res) => {
    const cfg = await view(req.company)
    if (!cfg.chat_id && !cfg.emails) throw fail(400, 'Primero guarda un chat o un correo de destino')
    const [c] = await q('select name from companies where id = $1', [req.company])
    const html = `✅ <b>${esc(c.name)}</b>\nPrueba de alertas de red enviada por ${esc(req.user.username)}.`
    if (!await deliver(req.company, cfg, 'prueba', html, 'Mensaje de prueba', 'Prueba de alertas · ' + c.name)) {
      const [e] = await q('select channel, error from alert_log where company_id = $1 order by id desc limit 1', [req.company])
      throw fail(400, e?.error || 'No hay ningún canal configurado en el servidor (revisa el archivo .env)')
    }
    res.json({ ok: true })
  }))
  // Últimos envíos (qué, por qué canal y si salió).
  app.get('/api/alert-settings/log', IT, wrap(async (req, res) =>
    res.json(await q('select id, at, kind, channel, detail, ok, error from alert_log where company_id = $1 order by id desc limit $2', [req.company, LOG_KEEP]))))
}
