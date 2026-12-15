// Mesa de ayuda: tickets con número, tipo, categoría, prioridad, responsable, plazo (SLA) y un hilo
// de respuestas públicas y notas internas, al estilo de Zendesk o GLPI. Las listas de valores están
// al principio para poder ampliarlas sin tocar el resto.
import { q, tx } from './db.js'
import { fail, allow } from './auth.js'
import { audit } from './audit.js'
import { notifyRequester } from './mail.js'

export const STATUSES = ['nuevo', 'en proceso', 'pendiente', 'resuelto', 'cerrado']
export const OPEN = ['nuevo', 'en proceso', 'pendiente']
export const PRIORITIES = ['baja', 'media', 'alta', 'critica']
export const KINDS = ['incidente', 'requerimiento', 'problema', 'cambio']
export const CHANNELS = ['web', 'correo', 'telefono', 'presencial']
// Horas para resolver según la prioridad; el plazo corre desde que se crea el ticket.
export const SLA_HOURS = { critica: 4, alta: 8, media: 24, baja: 72 }
const MODULE = 'Tickets'

const isStaff = u => ['admin', 'ti'].includes(u.role)
const int = (v, label) => { const n = Number(v); if (!Number.isInteger(n) || n <= 0) throw fail(400, `${label} inválido`); return n }
const oneOf = (v, list, label) => { if (!list.includes(v)) throw fail(400, `${label} inválido`); return v }
const text = (v, max, label, required = false) => {
  const s = String(v ?? '').trim()
  if (required && !s) throw fail(400, `Falta ${label.toLowerCase()}`)
  if (s.length > max) throw fail(400, `${label}: máximo ${max} caracteres`)
  return s || null
}
const tags = v => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(','))
  .map(t => String(t).trim().toLowerCase().replace(/\s+/g, '-').slice(0, 30)).filter(Boolean))].slice(0, 10)

const SELECT = `select t.*, coalesce(p.name, t.source_name, t.source_email) as requester, a.code as asset, c.name as category, coalesce(ap.name, au.username) as assignee,
    (t.status in ('nuevo','en proceso','pendiente') and t.due_at is not null and t.due_at < now()) as overdue
  from tickets t left join people p on p.id = t.requester_id left join assets a on a.id = t.asset_id
  left join ticket_categories c on c.id = t.category_id left join users au on au.id = t.assignee_id left join people ap on ap.id = au.person_id`

// Cada persona ve sus propios tickets; el equipo de TI ve todos.
const visible = (req, alias = 't') => isStaff(req.user) ? '' : ` and ${alias}.requester_id = ${Number(req.user.person_id) || 0}`

async function load(req, id, run = q) {
  const [t] = await run(`${SELECT} where t.id = $1 and t.company_id = $2${visible(req)}`, [id, req.company])
  if (!t) throw fail(404, 'No existe')
  return t
}

async function check(run, table, id, company, label) {
  if (id == null) return null
  const [row] = await run(`select 1 from ${table} where id = $1 and company_id = $2`, [int(id, label), company])
  if (!row) throw fail(400, `${label}: referencia inválida`)
  return Number(id)
}

async function agent(run, id, company) {
  if (id == null) return null
  const [u] = await run("select id from users where id = $1 and company_id = $2 and active and role in ('admin','ti')", [int(id, 'Responsable'), company])
  if (!u) throw fail(400, 'Responsable inválido')
  return u.id
}

const event = (run, req, ticket, kind, body, { internal = false, meta = null } = {}) =>
  run('insert into ticket_events(company_id, ticket_id, kind, internal, user_id, author, body, meta) values ($1,$2,$3,$4,$5,$6,$7,$8)',
    [req.company, ticket, kind, internal, req.user.id, req.user.username, body, meta && JSON.stringify(meta)])

const label = { status: 'Estado', priority: 'Prioridad', kind: 'Tipo', category_id: 'Categoría', assignee_id: 'Responsable', asset_id: 'Equipo', requester_id: 'Solicitante', title: 'Asunto', tags: 'Etiquetas' }

export function ticketRoutes(app, wrap) {
  const IT = allow('admin', 'ti')

  // Datos para los formularios y filtros.
  app.get('/api/helpdesk/meta', wrap(async (req, res) => {
    const staff = isStaff(req.user)
    res.json({
      statuses: STATUSES, priorities: PRIORITIES, kinds: KINDS, channels: CHANNELS, sla: SLA_HOURS,
      categories: await q('select id, name from ticket_categories where company_id = $1 and active order by name', [req.company]),
      agents: staff ? await q(`select u.id, coalesce(p.name, u.username) as name from users u left join people p on p.id = u.person_id
        where u.company_id = $1 and u.active and u.role in ('admin','ti') order by 2`, [req.company]) : []
    })
  }))

  app.get('/api/helpdesk', wrap(async (req, res) =>
    res.json(await q(`${SELECT} where t.company_id = $1${visible(req)} order by t.updated_at desc, t.id desc limit 1000`, [req.company]))))

  app.get('/api/helpdesk/:id', wrap(async (req, res) => {
    const t = await load(req, int(req.params.id, 'Ticket'))
    const events = await q(`select id, at, kind, internal, author, body, meta from ticket_events
      where ticket_id = $1 and company_id = $2${isStaff(req.user) ? '' : ' and not internal'} order by at, id`, [t.id, req.company])
    res.json({ ticket: t, events })
  }))

  app.post('/api/helpdesk', wrap(async (req, res) => {
    const b = req.body, staff = isStaff(req.user)
    const out = await tx(async run => {
      await run('select 1 from companies where id = $1 for update', [req.company]) // numeración sin choques
      const requester = staff && b.requester_id ? await check(run, 'people', b.requester_id, req.company, 'Solicitante') : req.user.person_id
      if (!requester) throw fail(400, staff ? 'Indique quién solicita' : 'Su usuario no está vinculado a una persona')
      const priority = oneOf(b.priority || 'media', PRIORITIES, 'Prioridad')
      const [{ n }] = await run('select coalesce(max(number), 0) + 1 as n from tickets where company_id = $1', [req.company])
      const [t] = await run(`insert into tickets(company_id, number, title, description, kind, priority, category_id, requester_id, asset_id, assignee_id, channel, tags, due_at)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now() + make_interval(hours => $13)) returning id, number`, [
        req.company, n, text(b.title, 200, 'Asunto', true), text(b.description, 5000, 'Descripción'), oneOf(b.kind || 'incidente', KINDS, 'Tipo'), priority,
        await check(run, 'ticket_categories', b.category_id, req.company, 'Categoría'), requester,
        staff ? await check(run, 'assets', b.asset_id, req.company, 'Equipo') : null, staff ? await agent(run, b.assignee_id, req.company) : null,
        staff ? oneOf(b.channel || 'web', CHANNELS, 'Canal') : 'web', staff ? tags(b.tags) : [], SLA_HOURS[priority]])
      await event(run, req, t.id, 'creación', null)
      await audit(req, 'Creó', MODULE, `#${t.number} · ${String(b.title).trim().slice(0, 80)}`, [], run)
      return t
    })
    res.json(out)
  }))

  // Respuesta pública o nota interna (solo TI).
  app.post('/api/helpdesk/:id/reply', wrap(async (req, res) => {
    const staff = isStaff(req.user), id = int(req.params.id, 'Ticket')
    const body = text(req.body.body, 5000, 'Mensaje', true), internal = staff && !!req.body.internal
    await tx(async run => {
      const t = await load(req, id, run)
      if (t.status === 'cerrado') throw fail(400, 'El ticket está cerrado: abra uno nuevo')
      await event(run, req, id, internal ? 'nota' : 'respuesta', body, { internal })
      let status = t.status
      // Quien solicita responde y el ticket vuelve a TI; TI responde y se pone en marcha.
      if (!internal && !staff && ['pendiente', 'resuelto'].includes(t.status)) status = 'en proceso'
      if (!internal && staff && t.status === 'nuevo') status = 'en proceso'
      if (status !== t.status) await event(run, req, id, 'cambio', null, { meta: { field: 'status', name: 'Estado', before: t.status, after: status } })
      await run(`update tickets set status = $1, updated_at = now(), resolved_at = case when $1 = 'en proceso' then null else resolved_at end,
        first_response_at = case when $2 and first_response_at is null then now() else first_response_at end where id = $3`, [status, staff && !internal, id])
    })
    // La respuesta de TI llega también al correo de quien solicitó (si el envío está activado).
    if (staff && !internal) notifyRequester(req.company, id, body)
    res.json({ ok: true })
  }))

  app.put('/api/helpdesk/:id', wrap(async (req, res) => {
    const staff = isStaff(req.user), id = int(req.params.id, 'Ticket'), b = req.body
    let solved = null
    await tx(async run => {
      const t = await load(req, id, run), set = {}
      if (!staff) {
        // Quien solicita solo puede reabrir o cerrar lo que TI ya resolvió.
        if (t.status !== 'resuelto' || !['en proceso', 'cerrado'].includes(b.status)) throw fail(403, 'Sin permiso')
        set.status = b.status
      } else {
        if (t.status === 'cerrado' && b.status === undefined) throw fail(400, 'El ticket está cerrado')
        if (b.status !== undefined) set.status = oneOf(b.status, STATUSES, 'Estado')
        if (b.priority !== undefined) set.priority = oneOf(b.priority, PRIORITIES, 'Prioridad')
        if (b.kind !== undefined) set.kind = oneOf(b.kind, KINDS, 'Tipo')
        if (b.title !== undefined) set.title = text(b.title, 200, 'Asunto', true)
        if (b.category_id !== undefined) set.category_id = await check(run, 'ticket_categories', b.category_id || null, req.company, 'Categoría')
        if (b.assignee_id !== undefined) set.assignee_id = await agent(run, b.assignee_id || null, req.company)
        if (b.asset_id !== undefined) set.asset_id = await check(run, 'assets', b.asset_id || null, req.company, 'Equipo')
        if (b.requester_id !== undefined) set.requester_id = await check(run, 'people', b.requester_id, req.company, 'Solicitante')
        if (b.tags !== undefined) set.tags = tags(b.tags)
        if (b.solution !== undefined) set.solution = text(b.solution, 5000, 'Solución')
      }
      if (set.status === 'resuelto' && !(set.solution ?? t.solution)) throw fail(400, 'Indique la solución para resolver el ticket')
      const changes = Object.keys(set).filter(k => k !== 'solution' && JSON.stringify(set[k] ?? null) !== JSON.stringify(t[k] ?? null))
      if (!changes.length && set.solution === undefined) return
      // La prioridad nueva reinicia el plazo desde ahora.
      const extra = []
      if (set.priority && set.priority !== t.priority) { extra.push('due_at = now() + make_interval(hours => $' + (Object.keys(set).length + 3) + ')') }
      const cols = Object.keys(set)
      const params = [...cols.map(k => set[k]), id, req.company]
      if (extra.length) params.push(SLA_HOURS[set.priority])
      const dueIdx = params.length
      const sql = [...cols.map((k, i) => `${k} = $${i + 1}`), 'updated_at = now()',
        set.status === 'resuelto' ? 'resolved_at = now()' : set.status && set.status !== 'cerrado' ? 'resolved_at = null' : null,
        set.status === 'cerrado' ? 'closed_at = now()' : set.status ? 'closed_at = null' : null,
        extra.length ? `due_at = now() + make_interval(hours => $${dueIdx})` : null].filter(Boolean)
      await run(`update tickets set ${sql.join(', ')} where id = $${cols.length + 1} and company_id = $${cols.length + 2}`, params)
      // Cada cambio queda en el hilo; solo el estado y el responsable los ve también quien solicita.
      const names = async (key, v) => {
        if (v == null) return null
        if (key === 'category_id') return (await run('select name from ticket_categories where id = $1', [v]))[0]?.name
        if (key === 'assignee_id') return (await run('select coalesce(p.name, u.username) as n from users u left join people p on p.id = u.person_id where u.id = $1', [v]))[0]?.n
        if (key === 'asset_id') return (await run('select code from assets where id = $1', [v]))[0]?.code
        if (key === 'requester_id') return (await run('select name from people where id = $1', [v]))[0]?.name
        return Array.isArray(v) ? v.join(', ') : v
      }
      for (const key of changes)
        await event(run, req, id, 'cambio', null, { internal: !['status', 'assignee_id'].includes(key),
          meta: { field: key, name: label[key], before: await names(key, t[key]), after: await names(key, set[key]) } })
      if (set.solution && set.solution !== t.solution) await event(run, req, id, 'solución', set.solution)
      if (staff && set.status === 'resuelto' && t.status !== 'resuelto') solved = set.solution ?? t.solution
      await audit(req, 'Modificó', MODULE, `#${t.number} · ${t.title.slice(0, 80)}`, changes.map(k => ({ field: label[k], before: String(t[k] ?? ''), after: String(set[k] ?? '') })), run)
    })
    if (solved) notifyRequester(req.company, id, solved, 'Su ticket fue resuelto. Solución aplicada:')
    res.json({ ok: true })
  }))

  app.delete('/api/helpdesk/:id', allow('admin'), wrap(async (req, res) => {
    const [t] = await q('delete from tickets where id = $1 and company_id = $2 returning number, title', [int(req.params.id, 'Ticket'), req.company])
    if (t) await audit(req, 'Eliminó', MODULE, `#${t.number} · ${t.title.slice(0, 80)}`)
    res.json({ ok: true })
  }))
}
