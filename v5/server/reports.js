// Reportes: cada pestaña devuelve tarjetas (kpis) y bloques (sections) ya calculados; la pantalla solo los dibuja.
import { q } from './db.js'
import { allow, fail } from './auth.js'

// Nombres cortos de los meses para los gráficos.
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic']
// Formatea un monto en pesos chilenos.
const clp = n => '$' + Math.round(n).toLocaleString('es-CL')

// Serie mensual completa (con ceros) desde hace `n` meses hasta el mes actual.
// Completa los meses sin datos para que la serie sea continua.
const series = (n, rows) => {
  const got = new Map(rows.map(r => [r.m, Number(r.v)])), now = new Date(), out = []
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1), key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    out.push({ label: `${MONTHS[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`, value: got.get(key) || 0 })
  }
  return out
}
// Suma meses a una fecha ISO.
const addMonths = (iso, n) => {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number), t = new Date(y, m - 1 + n, d)
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`
}
// Convierte a número el valor de cada fila (PostgreSQL devuelve texto en los sumas).
const num = r => r.map(x => ({ ...x, value: Number(x.value) }))

// Una función por pestaña de Reportes; cada una consulta la base y devuelve tarjetas y bloques ya calculados.
const TABS = {
  async activos(c) {
    const [k] = await q(`select
      count(*) filter (where status <> 'baja')::int as operating,
      count(*) filter (where status <> 'baja' and owner_area_id is null)::int as no_area,
      count(*) filter (where status <> 'baja' and coalesce(serial, '') = '')::int as no_serial,
      count(*) filter (where status = 'asignado' and person_id is not null)::int as assigned,
      count(*) filter (where status = 'disponible')::int as stock,
      count(*) filter (where status = 'reparacion')::int as repair,
      count(*) filter (where status = 'reparacion' and warranty_until < current_date)::int as repair_expired,
      coalesce(sum(cost) filter (where status <> 'baja'), 0)::bigint as value from assets where company_id = $1`, [c])
    const label = { disponible: 'En stock', asignado: 'Asignado', reparacion: 'En reparación', baja: 'Dado de baja' }
    const status = num(await q('select status as label, count(*) as value from assets where company_id = $1 group by 1', [c]))
    return {
      kpis: [
        { label: 'Activos en operación', value: k.operating, sub: `${k.no_area} sin área · ${k.no_serial} sin serie`, tone: 'indigo', icon: 'boxes' },
        { label: 'Asignados a personal', value: k.assigned, sub: `${k.stock} en stock`, tone: 'green', icon: 'laptop' },
        { label: 'En reparación', value: k.repair, sub: `${k.repair_expired} con garantía vencida`, tone: 'orange', icon: 'wrench' },
        { label: 'Valor del inventario', value: clp(k.value), sub: 'Suma del costo registrado', tone: 'pink', icon: 'dollar' }],
      sections: [
        { key: 'areas', type: 'bars', title: 'Áreas con más activos', sub: 'Equipos en operación por área', data: num(await q(`select coalesce(a.name, 'Sin área') as label, count(*) as value
          from assets s left join areas a on a.id = s.owner_area_id where s.company_id = $1 and s.status <> 'baja' group by 1 order by 2 desc limit 8`, [c])) },
        { key: 'estado', type: 'donut', title: 'Estado de los activos', caption: 'activos', data: ['disponible', 'asignado', 'reparacion', 'baja'].map(s => ({ label: label[s], value: status.find(x => x.label === s)?.value || 0 })) },
        { key: 'tipo', type: 'donut', title: 'Por tipo de activo', caption: 'en operación', data: num(await q(`select coalesce(t.name, 'Sin tipo') as label, count(*) as value
          from assets s left join asset_types t on t.id = s.type_id where s.company_id = $1 and s.status <> 'baja' group by 1 order by 2 desc limit 8`, [c])) },
        { key: 'marcas', type: 'bars', title: 'Marcas más frecuentes', data: num(await q(`select brand as label, count(*) as value from assets
          where company_id = $1 and status <> 'baja' and coalesce(brand, '') <> '' group by 1 order by 2 desc limit 8`, [c])) }]
    }
  },

  async actas(c, n) {
    const acts = await q(`select a.id, a.kind, a.number, a.date, a.signed_at, a.snapshot, a.person_id, p.name as person from actas a left join people p on p.id = a.person_id
      where a.company_id = $1 and a.voided_at is null order by a.number`, [c])
    const last = new Map()  // cuál es la última acta que toca cada equipo
    for (const a of acts) for (const l of a.snapshot.lines) last.set(l.asset_id, a.number)
    const months = a => {
      if (a.kind === 'devolucion') return null
      if (a.snapshot.validity_months) return a.snapshot.validity_months
      const m = Math.min(...a.snapshot.lines.map(l => l.renewal_months).filter(Boolean), Infinity)
      return Number.isFinite(m) ? m : null
    }
    const [{ days }] = await q('select renewal_warn_days as days from companies where id = $1', [c])
    const today = new Date().toISOString().slice(0, 10), soon = new Date(Date.now() + days * 864e5).toISOString().slice(0, 10)
    let valid = 0, expiring = 0, expired = 0, pending = 0, held = 0
    const attention = []
    for (const a of acts) {
      if (a.kind === 'devolucion' || !a.snapshot.lines.some(l => last.get(l.asset_id) === a.number)) continue
      if (!a.signed_at) { pending++; continue }
      const m = months(a), due = m ? addMonths(a.signed_at, m) : null
      const live = a.snapshot.lines.filter(l => last.get(l.asset_id) === a.number).length
      if (due && due < today) { expired++; attention.push([a, due, 'Vencida']) }
      else if (due && due <= soon) { expiring++; held += live; attention.push([a, due, 'Por vencer']) }
      else { valid++; held += live }
    }
    const [{ n: inPower }] = await q("select count(*)::int as n from assets where company_id = $1 and status = 'asignado' and person_id is not null", [c])
    return {
      kpis: [
        { label: 'Actas vigentes', value: valid + expiring, sub: `${inPower} equipos en poder del personal`, tone: 'green', icon: 'check' },
        { label: 'Por vencer', value: expiring, sub: `En los próximos ${days} días`, tone: 'orange', icon: 'clock' },
        { label: 'Vencidas', value: expired, sub: 'Requieren renovación', tone: 'red', icon: 'alert' },
        { label: 'Pendientes de firma', value: pending, sub: 'Generadas, sin escaneo firmado', tone: 'indigo', icon: 'sign' }],
      sections: [
        { key: 'mes', type: 'months', title: 'Entregas por mes', sub: 'Equipos entregados en el período', data: series(n, (await q(`select to_char(a.date, 'YYYY-MM') as m, sum(jsonb_array_length(a.snapshot->'lines')) as v from actas a
          where a.company_id = $1 and a.voided_at is null and a.kind = 'entrega' and a.date >= (date_trunc('month', now()) - make_interval(months => $2))::date group by 1`, [c, n - 1]))) },
        { key: 'quien', type: 'bars', title: 'Quién tiene más equipos', sub: 'Equipos asignados actualmente', data: num(await q(`select p.name as label, count(*) as value, coalesce(ar.name, '') as note from assets s
          join people p on p.id = s.person_id left join areas ar on ar.id = p.area_id where s.company_id = $1 and s.status = 'asignado' group by p.id, p.name, ar.name order by 3 desc, 1 limit 8`, [c])) },
        { key: 'atencion', type: 'table', wide: true, title: 'Actas que requieren atención', sub: 'Vencidas y por vencer, ordenadas por fecha', empty: 'No hay actas vencidas ni por vencer.',
          head: ['Acta', 'Tipo', 'Trabajador', 'Vence', 'Estado'],
          rows: attention.sort((x, y) => x[1].localeCompare(y[1])).map(([a, due, st]) => [{ acta: a.id, kind: a.kind, number: a.number, date: String(a.date).slice(0, 10) }, a.kind === 'renovacion' ? 'Renovación' : 'Entrega', a.person || a.snapshot.area || '—', due, st]) }]
    }
  },

  async insumos(c, n) {
    const since = "m.at >= date_trunc('month', now()) - make_interval(months => $2)"
    const args = [c, n - 1]
    const [k] = await q(`select coalesce(sum(-m.qty), 0)::int as units from stock_moves m where m.company_id = $1 and m.qty < 0 and not m.voided and ${since}`, args)
    const byArea = num(await q(`select coalesce(a.name, 'Sin área') as label, sum(-m.qty) as value from stock_moves m left join people p on p.id = m.person_id
      left join areas a on a.id = coalesce(m.area_id, p.area_id) where m.company_id = $1 and m.qty < 0 and not m.voided and ${since} group by 1 order by 2 desc limit 8`, args))
    const low = await q(`select name, unit, stock, min_stock from consumables where company_id = $1 and active and stock < min_stock order by stock, name`, [c])
    return {
      kpis: [
        { label: 'Unidades entregadas', value: k.units, sub: `En los últimos ${n} meses`, tone: 'orange', icon: 'truck' },
        { label: 'Área que más consume', value: byArea[0]?.label || '—', sub: byArea[0] ? `${byArea[0].value} unidades` : 'Sin consumos', tone: 'blue', icon: 'printer', text: true },
        { label: 'Insumos con stock bajo', value: low.length, sub: 'En o bajo su stock mínimo', tone: 'pink', icon: 'alert' }],
      sections: [
        { key: 'area', type: 'bars', title: 'Consumo por área', data: byArea },
        { key: 'tipo', type: 'donut', title: 'Por tipo de insumo', caption: 'unidades', data: num(await q(`select initcap(c.category) as label, sum(-m.qty) as value from stock_moves m join consumables c on c.id = m.consumable_id
          where m.company_id = $1 and m.qty < 0 and not m.voided and ${since} group by 1 order by 2 desc`, args)) },
        { key: 'mes', type: 'months', title: 'Consumo por mes', data: series(n, await q(`select to_char(m.at, 'YYYY-MM') as m, sum(-m.qty) as v from stock_moves m
          where m.company_id = $1 and m.qty < 0 and not m.voided and ${since} group by 1`, args)) },
        { key: 'top', type: 'bars', title: 'Insumos más consumidos', data: num(await q(`select c.name as label, sum(-m.qty) as value from stock_moves m join consumables c on c.id = m.consumable_id
          where m.company_id = $1 and m.qty < 0 and not m.voided and ${since} group by c.id, c.name order by 2 desc limit 8`, args)) },
        { key: 'low', type: 'table', title: 'Stock bajo o agotado', empty: 'Todo el stock está sobre su mínimo.', head: ['Insumo', 'Stock', 'Mínimo'], rows: low.slice(0, 30).map(r => [r.name, `${r.stock} ${r.unit}`, r.min_stock]) }]
    }
  },

  async tickets(c, n) {
    const since = "t.created_at >= date_trunc('month', now()) - make_interval(months => $2)"
    const args = [c, n - 1]
    const [k] = await q(`select count(*)::int as created,
      count(*) filter (where t.status in ('nuevo', 'en proceso', 'pendiente'))::int as pending,
      count(*) filter (where t.status in ('resuelto', 'cerrado'))::int as solved,
      avg(extract(epoch from (t.resolved_at - t.created_at)) / 3600) filter (where t.resolved_at is not null) as hours
      from tickets t where t.company_id = $1 and ${since}`, args)
    const by = async col => num(await q(`select t.${col} as label, count(*) as value from tickets t where t.company_id = $1 and ${since} group by 1`, args))
    const status = await by('status'), prio = await by('priority')
    const fix = (order, names, rows) => order.map(s => ({ label: names[s] || s, value: rows.find(x => x.label === s)?.value || 0 }))
    return {
      kpis: [
        { label: 'Tickets creados', value: k.created, sub: `Últimos ${n} meses`, tone: 'indigo', icon: 'ticket' },
        { label: 'Pendientes', value: k.pending, sub: 'Nuevos, en proceso o en espera', tone: 'orange', icon: 'inbox' },
        { label: 'Resueltos', value: k.solved, sub: 'Resueltos o cerrados', tone: 'green', icon: 'check' },
        { label: 'Tiempo promedio', value: k.hours == null ? '—' : `${Number(k.hours).toFixed(1)} h`, sub: 'Hasta la resolución', tone: 'pink', icon: 'timer' }],
      sections: [
        { key: 'mes', type: 'months', title: 'Tickets por mes', data: series(n, await q(`select to_char(t.created_at, 'YYYY-MM') as m, count(*) as v from tickets t where t.company_id = $1 and ${since} group by 1`, args)) },
        { key: 'estado', type: 'donut', title: 'Por estado', caption: 'tickets', data: fix(['nuevo', 'en proceso', 'pendiente', 'resuelto', 'cerrado'], { nuevo: 'Nuevo', 'en proceso': 'En proceso', pendiente: 'Pendiente', resuelto: 'Resuelto', cerrado: 'Cerrado' }, status) },
        { key: 'prio', type: 'donut', title: 'Por prioridad', caption: 'tickets', data: fix(['baja', 'media', 'alta', 'critica'], { baja: 'Baja', media: 'Media', alta: 'Alta', critica: 'Crítica' }, prio) },
        { key: 'equipos', type: 'bars', title: 'Equipos con más tickets', sub: 'Qué equipos dan más problemas', data: num(await q(`select a.code || coalesce(' · ' || nullif(trim(coalesce(a.brand, '') || ' ' || coalesce(a.model, '')), ''), '') as label, count(*) as value
          from tickets t join assets a on a.id = t.asset_id where t.company_id = $1 and ${since} group by a.id, a.code, a.brand, a.model order by 2 desc limit 8`, args)) }]
    }
  }
}

// Ruta de Reportes (admin y TI).
export function reportRoutes(app) {
  // Devuelve el reporte de la pestaña pedida.
  app.get('/api/reports/:tab', allow('admin', 'ti'), async (req, res, next) => {
    try {
      const tab = TABS[req.params.tab]
      if (!tab) throw fail(404, 'Reporte inexistente')
      const n = [3, 6, 12, 24].includes(Number(req.query.months)) ? Number(req.query.months) : 12
      res.json(await tab(req.company, n))
    } catch (e) { next(e) }
  })
}
