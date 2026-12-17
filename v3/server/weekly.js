// Reportes semanales: los insumos entregados la semana anterior (lunes a domingo) y el stock del inventario.
// El día, la hora y los canales se eligen en Redes → Alertas (por defecto, lunes 07:00 y 07:15).
import { q } from './db.js'
import { announce, reportSchedule } from './alerts.js'

// Zona horaria de los reportes.
const TZ = process.env.APP_TZ || 'America/Santiago'
// Margen en minutos: si el servidor estaba apagado a la hora del reporte, aún se envía.
const LATE = 5 * 60 // si el servidor estaba apagado a la hora, todavía se envía hasta 5 horas después, ese mismo día
// Escapa texto para HTML.
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])

// Telegram admite unos 4000 caracteres por mensaje: un reporte largo se parte por líneas.
// Parte un reporte largo en mensajes que quepan en Telegram.
function chunks(title, lines) {
  const out = []
  let text = title
  for (const line of lines) {
    if (text.length + line.length > 3500) { out.push(text); text = title + ' (continuación)' }
    text += '\n' + line
  }
  return [...out, text]
}

// Reporte de insumos entregados la semana anterior.
async function deliveries(company) {
  const monday = "date_trunc('week', now() at time zone $2)"
  const [range] = await q(`select to_char(${monday.replace('$2', '$1')} - interval '7 days', 'DD/MM') as "from", to_char(${monday.replace('$2', '$1')} - interval '1 day', 'DD/MM') as "to"`, [TZ])
  const rows = await q(`select coalesce(a.name, 'Sin área') as area, c.name as item, c.unit, sum(-m.qty)::int as qty
    from stock_moves m join consumables c on c.id = m.consumable_id
    left join people p on p.id = m.person_id left join areas a on a.id = coalesce(m.area_id, p.area_id)
    where m.company_id = $1 and m.qty < 0 and not m.voided and (m.at at time zone $2) >= ${monday} - interval '7 days' and (m.at at time zone $2) < ${monday}
    group by 1, 2, 3 order by 1, 2`, [company, TZ])
  const lines = []
  let area = null
  for (const r of rows) {
    if (r.area !== area) lines.push(`\n<b>${esc(area = r.area)}</b>`)
    lines.push(`• ${esc(r.item)}: ${r.qty} ${esc(r.unit)}`)
  }
  if (!rows.length) lines.push('No se entregaron insumos.')
  else lines.push(`\nTotal entregado: <b>${rows.reduce((t, r) => t + r.qty, 0)}</b> unidades`)
  return { heading: `Insumos entregados del ${range.from} al ${range.to}`, lines }
}

// Reporte del stock actual de insumos.
async function stock(company) {
  const items = await q('select name, unit, stock, min_stock from consumables where company_id = $1 and active order by (stock < min_stock) desc, name', [company])
  const spare = await q(`select t.name, count(*)::int as n from assets a join asset_types t on t.id = a.type_id
    where a.company_id = $1 and a.status = 'disponible' group by t.name order by t.name`, [company])
  const low = items.filter(i => i.stock < i.min_stock)
  const line = i => `• ${esc(i.name)}: ${i.stock} ${esc(i.unit)}${i.min_stock ? ` (mínimo ${i.min_stock})` : ''}`
  const lines = []
  if (low.length) lines.push(`\n⚠️ <b>Bajo el mínimo (${low.length})</b>`, ...low.map(line))
  lines.push('\n<b>Insumos</b>', ...(items.length ? items.filter(i => i.stock >= i.min_stock).map(line) : ['Sin insumos registrados.']))
  lines.push('\n<b>Equipos disponibles para entregar</b>', ...(spare.length ? spare.map(s => `• ${esc(s.name)}: ${s.n}`) : ['Ninguno.']))
  return { heading: 'Stock del inventario', lines }
}

// Los reportes que se envían (clave -> función que los arma).
export const REPORTS = {
  weekly_deliveries: { icon: '📦', build: deliveries },
  weekly_stock: { icon: '📋', build: stock }
}

// Devuelve true si salió por algún canal.
// Arma un reporte y lo envía por los canales configurados.
export async function sendReport(event, company) {
  const { icon, build } = REPORTS[event]
  const [c] = await q('select name from companies where id = $1', [company])
  const { heading, lines } = await build(company)
  let sent = false
  for (const html of chunks(`${icon} <b>${esc(heading)}</b>\n${esc(c.name)}`, lines))
    sent = await announce(event, html, `${icon} ${heading} · ${c.name}`, heading, company) || sent
  return sent
}

// Fecha y hora local descompuestas en partes (día de la semana, hora, minuto).
const local = now => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  .formatToParts(now).map(p => [p.type, p.value]))
// Fecha de hoy si el reporte ya debe salir según su programación; si no, null.
// ¿Ya toca enviar este reporte según su día y hora?
export function reportDue(schedule, now = new Date()) {
  const t = local(now), minutes = Number(t.hour) * 60 + Number(t.minute)
  const [hour, minute] = schedule.time.split(':').map(Number), at = hour * 60 + minute
  return ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(t.weekday) + 1 === schedule.weekday && minutes >= at && minutes < at + LATE
    ? `${t.year}-${t.month}-${t.day}` : null
}

// Reportes ya enviados o intentados hoy, para no repetirlos.
const tries = new Map()
// Cada minuto revisa qué reportes tocan.
async function tick() {
  for (const event of Object.keys(REPORTS)) {
    const targets = await q('select company_id from alert_settings where enabled and (chat_id is not null or emails is not null)')
    for (const { company_id } of targets) {
      const day = reportDue(await reportSchedule(company_id, event))
      if (!day) continue
      const key = `${event} ${company_id} ${day}`
      if ((tries.get(key) || 0) >= 3) continue // un canal caído no se reintenta sin fin
      // Se reserva antes de enviar: así no sale dos veces, ni con un reinicio de por medio.
      const [claim] = await q('insert into report_log(company_id, report, day) values ($1,$2,$3) on conflict do nothing returning day', [company_id, event, day])
      if (!claim) continue
      if (await sendReport(event, company_id).catch(e => { console.error('Reporte semanal:', e.message); return false })) continue
      tries.set(key, (tries.get(key) || 0) + 1)
      await q('delete from report_log where company_id = $1 and report = $2 and day = $3', [company_id, event, day])
    }
  }
}

// Arranca el reloj de los reportes.
export function startReports() {
  if (process.env.DB_DRIVER === 'pglite') return
  setInterval(() => tick().catch(e => console.error('Reporte semanal:', e.message)), 60_000).unref()
}
