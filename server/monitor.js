// Monitoreo continuo: ping según la frecuencia de cada host, resumen diario por equipo y registro de cada falla.
import { q } from './db.js'
import { allow } from './auth.js'
import { search } from './audit.js'
import { beat, evaluate, purgeAlertLog } from './alerts.js'
import { latest, measure, minutes, monitored } from './netstatus.js'

// Cada cuántos segundos corre una vuelta de monitoreo.
const SECONDS = Math.max(10, Number(process.env.PING_SECONDS) || 60)
// Días que se conservan las fallas y el resumen diario.
const ERROR_DAYS = 90, DAILY_DAYS = 365

// Qué equipo es cada host: lo escrito en el host; si no, el activo o el switch ligados.
// Datos de cada host con el nombre del equipo o switch ligado.
const describe = company => q(`select h.id, h.ip, h.hostname,
    coalesce(h.device, t.name, case when s.id is not null then 'Switch' end) as device,
    coalesce(h.brand, a.brand) as brand, coalesce(h.model, a.model, s.model) as model
  from hosts h left join assets a on a.id = h.asset_id left join asset_types t on t.id = a.type_id
  left join lateral (select id, model from switches where host_id = h.id limit 1) s on true
  where h.company_id = $1`, [company])

// Mide los hosts de una empresa, guarda el resumen diario y las fallas y avisa por las alertas.
async function record(company) {
  // Solo los que ya cumplieron su intervalo (con 5 s de holgura para no saltarse una vuelta).
  const due = (await monitored(company)).filter(h => {
    const last = latest.get(h.id)
    return !last || last.ip !== h.ip || Date.now() - last.at >= minutes(h) * 60_000 - 5000
  })
  if (!due.length) return
  const result = await measure(due)
  const rows = await describe(company)
  for (const h of rows) {
    const r = result[h.id]
    if (!r) continue
    const who = [h.device, h.brand, h.model, h.hostname, h.ip]
    await q(`insert into ping_daily(company_id, host_id, day, device, brand, model, name, ip, ok, bad, ms_sum, ms_count, last_ping)
      values ($1,$2,current_date,$3,$4,$5,$6,$7,$8,$9,$10,$11, now())
      on conflict (company_id, host_id, day) do update set device = excluded.device, brand = excluded.brand, model = excluded.model,
        name = excluded.name, ip = excluded.ip, last_ping = now(), ok = ping_daily.ok + excluded.ok, bad = ping_daily.bad + excluded.bad,
        ms_sum = ping_daily.ms_sum + excluded.ms_sum, ms_count = ping_daily.ms_count + excluded.ms_count`,
      [company, h.id, ...who, r.up ? 1 : 0, r.up ? 0 : 1, r.ms ?? 0, r.ms === null ? 0 : 1])
    if (!r.up) await q('insert into ping_errors(company_id, host_id, device, brand, model, name, ip) values ($1,$2,$3,$4,$5,$6,$7)', [company, h.id, ...who])
  }
  await evaluate(company, rows, result).catch(e => console.error('No se pudieron evaluar las alertas:', e.message))
}

// Evita que dos vueltas se pisen.
let running = false
// Una vuelta completa: todas las empresas, solo los hosts que ya les toca.
async function round() {
  if (running) return // con muchos equipos caídos una vuelta puede tardar más que el intervalo
  running = true
  try {
    for (const c of await q('select id from companies')) {
      await record(c.id)
      await beat(c.id).catch(e => console.error('No se pudo enviar el reporte de estado:', e.message))
    }
    await q('delete from ping_errors where at < now() - make_interval(days => $1)', [ERROR_DAYS])
    await purgeAlertLog()
    await q('delete from ping_daily where day < current_date - $1::int', [DAILY_DAYS])
  } catch (e) {
    console.error('No se pudo registrar el monitoreo:', e.message)
  } finally { running = false }
}

// Arranca el monitoreo continuo.
export function startMonitor() {
  setTimeout(round, 3000).unref()
  setInterval(round, SECONDS * 1000).unref()
}

// Rutas de Redes → Monitoreo.
export function monitorRoutes(app, wrap) {
  const IT = allow('admin', 'ti')
  // Resumen diario de disponibilidad por host.
  app.get('/api/monitor/daily', IT, wrap(async (req, res) =>
    res.json(await search('ping_daily', req.query, ['name', 'device'], ['name', 'ip', 'device', 'brand', 'model'], { company: req.company, date: 'day', order: 'day desc, lower(name)' }))))
  // Últimas fallas registradas.
  app.get('/api/monitor/errors', IT, wrap(async (req, res) =>
    res.json(await search('ping_errors', req.query, ['name', 'device'], ['name', 'ip', 'device', 'brand', 'model'], { company: req.company }))))
}
