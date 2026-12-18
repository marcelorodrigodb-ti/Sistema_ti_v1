// Mesa de ayuda: tickets con número, tipo, categoría, prioridad, responsable, plazo (SLA) y un hilo
// de respuestas públicas y notas internas, al estilo de Zendesk o GLPI. Las listas de valores están
// al principio para poder ampliarlas sin tocar el resto.
import { q, tx } from './db.js'
import { fail, allow } from './auth.js'
import { audit } from './audit.js'
import fs from 'node:fs'
import path from 'node:path'
import { notifyRequester } from './mail.js'
import { announce } from './alerts.js'
import { categoryPath, categoryIds, categoryActive } from './entities.js'
import { UPLOADS, MAX_ATTACHMENT, MAX_PER_TICKET, cleanName, countAttachments, saveAttachment, removeFiles } from './attachments.js'

// Estados posibles de un ticket.
export const STATUSES = ['nuevo', 'en proceso', 'pendiente', 'resuelto', 'cerrado']
// Estados que cuentan como abiertos.
export const OPEN = ['nuevo', 'en proceso', 'pendiente']
// Prioridades.
export const PRIORITIES = ['baja', 'media', 'alta', 'critica']
// Tipos de ticket.
export const KINDS = ['incidente', 'requerimiento', 'problema', 'cambio']
// Por dónde llegó el ticket.
export const CHANNELS = ['web', 'correo', 'telefono', 'presencial']
// Horas para resolver según la prioridad; el plazo corre desde que se crea el ticket.
// Plazo de resolución por defecto (horas) según la prioridad; se puede cambiar en Mantenedores → Mesa de ayuda.
export const SLA_HOURS = { critica: 4, alta: 8, media: 24, baja: 72 }
// Nombre del módulo en la auditoría.
const MODULE = 'Tickets'

// Plazos de la empresa (Mantenedores → Mesa de ayuda); lo que no se ha cambiado usa SLA_HOURS.
// Plazos vigentes de una empresa (los guardados, o los por defecto).
export const slaFor = async (company, run = q) => ({ ...SLA_HOURS,
  ...Object.fromEntries((await run('select priority, hours from ticket_sla where company_id = $1', [company])).map(r => [r.priority, r.hours])) })

// Admin y TI atienden tickets; los demás solo ven los suyos.
const isStaff = u => ['admin', 'ti'].includes(u.role)
// Valida un entero positivo.
const int = (v, label) => { const n = Number(v); if (!Number.isInteger(n) || n <= 0) throw fail(400, `${label} inválido`); return n }
// Valida que el valor esté en la lista permitida.
const oneOf = (v, list, label) => { if (!list.includes(v)) throw fail(400, `${label} inválido`); return v }
// Limpia y valida un texto (largo máximo y obligatoriedad).
const text = (v, max, label, required = false) => {
  const s = String(v ?? '').trim()
  if (required && !s) throw fail(400, `Falta ${label.toLowerCase()}`)
  if (s.length > max) throw fail(400, `${label}: máximo ${max} caracteres`)
  return s || null
}
// Normaliza las etiquetas (sin repetidas).
const tags = v => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(','))
  .map(t => String(t).trim().toLowerCase().replace(/\s+/g, '-').slice(0, 30)).filter(Boolean))].slice(0, 10)

// Consulta base de un ticket con su grupo, solicitante, responsable y categoría.
const SELECT = `select t.*, g.name as group_name, coalesce(p.name, t.source_name, t.source_email) as requester, a.code as asset, ${categoryPath('c')} as category, ${categoryIds('c')} as category_ids, coalesce(ap.name, au.username) as assignee,
    (t.status in ('nuevo','en proceso','pendiente') and t.due_at is not null and t.due_at < now()) as overdue
  from tickets t left join people p on p.id = t.requester_id left join assets a on a.id = t.asset_id
  left join ticket_groups g on g.id = t.group_id left join ticket_categories c on c.id = t.category_id left join users au on au.id = t.assignee_id left join people ap on ap.id = au.person_id`

// Cada persona ve sus propios tickets; el equipo de TI ve todos.
// Fragmento SQL: quien no es de TI solo ve los tickets que pidió.
const visible = (req, alias = 't') => isStaff(req.user) ? '' : ` and ${alias}.requester_id = ${Number(req.user.person_id) || 0}`

// Carga un ticket y comprueba que el usuario pueda verlo.
async function load(req, id, run = q) {
  const [t] = await run(`${SELECT} where t.id = $1 and t.company_id = $2${visible(req)}`, [id, req.company])
  if (!t) throw fail(404, 'No existe')
  return t
}

// Comprueba que un id referenciado exista en la empresa.
async function check(run, table, id, company, label) {
  if (id == null) return null
  const [row] = await run(`select 1 from ${table} where id = $1 and company_id = $2`, [int(id, label), company])
  if (!row) throw fail(400, `${label}: referencia inválida`)
  return Number(id)
}

// Quién puede atender tickets: TI, o un usuario con un perfil que incluya Tickets.
// Condición SQL: usuarios que pueden ser responsables de tickets (admin, TI o perfil con acceso a Tickets).
const AGENT = "(u.role in ('admin','ti') or exists (select 1 from profiles pr where pr.id = u.profile_id and pr.perms ? 'tickets'))"
// Integrantes de un grupo de atención.
const members = async (run, group) => (await run('select user_id from ticket_group_members where group_id = $1', [group])).map(r => r.user_id)

// Con un grupo elegido, el responsable debe ser de ese grupo.
// Comprueba que el responsable elegido sea un agente válido (y del grupo, si se indicó).
async function agent(run, id, company, group = null) {
  if (id == null) return null
  const [u] = await run(`select u.id from users u where u.id = $1 and u.company_id = $2 and u.active and ${AGENT}`, [int(id, 'Responsable'), company])
  if (!u) throw fail(400, 'Responsable inválido')
  if (group && !(await members(run, group)).includes(u.id)) throw fail(400, 'El responsable no pertenece al grupo')
  return u.id
}

// Comprueba que el grupo exista y esté activo.
const activeGroup = async (run, id, company) => {
  if (id == null || id === '') return null
  const [g] = await run('select id from ticket_groups where id = $1 and company_id = $2 and active', [int(id, 'Grupo'), company])
  if (!g) throw fail(400, 'Grupo: referencia inválida')
  return g.id
}

// Agrega un evento al historial del ticket (respuesta, nota interna, cambio de estado...).
const event = (run, req, ticket, kind, body, { internal = false, meta = null } = {}) =>
  run('insert into ticket_events(company_id, ticket_id, kind, internal, user_id, author, body, meta) values ($1,$2,$3,$4,$5,$6,$7,$8)',
    [req.company, ticket, kind, internal, req.user.id, req.user.username, body, meta && JSON.stringify(meta)])

// Escapa texto para HTML.
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])
// Aviso a TI de lo que hace quien solicita; el envío corre aparte y no demora la respuesta.
// Avisa por Telegram o correo un hecho del ticket (nuevo, vencido, resuelto).
const tell = (req, event, title, number, subject) => announce(event, `${title} #${number}\n${esc(subject)}\nDe: ${esc(req.user.username)}`,
  `${title.replace(/<[^>]+>/g, '')} #${number}: ${subject}`, `#${number} · ${subject}`, req.company).catch(e => console.error('No se pudo avisar el ticket:', e.message))

// Avisa una sola vez cada ticket que se pasa del plazo (solo los vencidos en las últimas 24 horas).
// Revisa los tickets con plazo vencido y avisa una sola vez.
async function overdueRound() {
  const late = await q(`update tickets set overdue_notified_at = now() where status in ('nuevo','en proceso') and due_at < now() and due_at > now() - interval '1 day'
    and (overdue_notified_at is null or overdue_notified_at < due_at) returning id`)
  for (const { id } of late) {
    const [t] = await q(`${SELECT} where t.id = $1`, [id])
    if (!t) continue
    const prio = { baja: '🟢 Baja', media: '🟡 Media', alta: '🟠 Alta', critica: '🔴 Crítica' }[t.priority] || t.priority
    const due = new Date(t.due_at).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short', timeZone: process.env.TZ || 'America/Santiago' })
    const lines = [['Solicitante', t.requester || 'Sin solicitante'], ['Gravedad', prio], ['Estado', t.status], ['Responsable', t.assignee || 'Sin asignar'], ['Venció', due]]
    await announce('ticket_overdue', `⏰ <b>Ticket vencido #${t.number}</b>\n<b>${esc(t.title)}</b>\n\n${lines.map(([k, v]) => `<b>${k}:</b> ${esc(v)}`).join('\n')}`,
      `⏰ Ticket vencido #${t.number}: ${t.title} · Solicitante: ${t.requester || '-'} · Gravedad: ${t.priority}`, `#${t.number} · ${t.title}`, t.company_id)
  }
}

// Nombres legibles de los campos para el historial de cambios.
const label = { status: 'Estado', priority: 'Prioridad', kind: 'Tipo', category_id: 'Categoría', assignee_id: 'Responsable', group_id: 'Grupo', asset_id: 'Equipo', requester_id: 'Solicitante', title: 'Asunto', tags: 'Etiquetas' }

// Lista de agentes de la empresa.
const agents = (company, run = q) => run(`select u.id, coalesce(p.name, u.username) as name from users u left join people p on p.id = u.person_id
  where u.company_id = $1 and u.active and ${AGENT} order by 2`, [company])
// Lista de grupos de atención.
const groups = (company, onlyActive = false) => q(`select g.id, g.name, g.active, coalesce(array_agg(m.user_id) filter (where m.user_id is not null), '{}') as members,
    (select count(*)::int from tickets t where t.group_id = g.id and t.status in ('nuevo','en proceso','pendiente')) as open
  from ticket_groups g left join ticket_group_members m on m.group_id = g.id where g.company_id = $1${onlyActive ? ' and g.active' : ''} group by g.id order by g.name`, [company])

// Rutas de la mesa de ayuda. Cualquier usuario crea y ve lo suyo; TI atiende todo.
export function ticketRoutes(app, wrap) {
  const IT = allow('admin', 'ti')

  const sweep = () => overdueRound().catch(e => console.error('No se pudieron avisar los tickets vencidos:', e.message))
  setTimeout(sweep, 30_000).unref()
  setInterval(sweep, 5 * 60_000).unref()

  // Datos para los formularios y filtros.
  // Datos para los formularios: categorías, agentes, grupos, plazos y listas.
  app.get('/api/helpdesk/meta', wrap(async (req, res) => {
    const staff = isStaff(req.user)
    res.json({
      statuses: STATUSES, priorities: PRIORITIES, kinds: KINDS, channels: CHANNELS,
      replies: staff ? await q('select id, name, body from ticket_replies where company_id = $1 and active order by name', [req.company]) : [],
      categories: await q(`select id, name from (select c.id, ${categoryPath('c')} as name, ${categoryActive('c')} as ok from ticket_categories c where c.company_id = $1) x where ok order by name`, [req.company]),
      agents: staff ? await agents(req.company) : [],
      groups: staff ? await groups(req.company, true) : [],
      my_groups: staff ? (await q('select group_id from ticket_group_members where user_id = $1', [req.user.id])).map(r => r.group_id) : []
    })
  }))

  // Grupos de trabajo (Mantenedores → Mesa de ayuda → Grupos). Un usuario puede estar en varios.
  const groupData = async (req, run, id = 0) => {
    const name = text(req.body.name, 80, 'Nombre', true)
    if ((await run('select 1 from ticket_groups where company_id = $1 and lower(name) = lower($2) and id <> $3', [req.company, name, id])).length) throw fail(400, 'Ya hay un grupo con ese nombre')
    const ids = [...new Set((Array.isArray(req.body.members) ? req.body.members : []).map(Number))]
    const valid = new Set((await agents(req.company, run)).map(a => a.id))
    if (ids.length > 200 || ids.some(i => !valid.has(i))) throw fail(400, 'Integrantes: usuario inválido')
    return { name, ids, active: req.body.active !== false }
  }
  const saveMembers = async (run, group, ids) => {
    await run('delete from ticket_group_members where group_id = $1', [group])
    for (const u of ids) await run('insert into ticket_group_members(group_id, user_id) values ($1,$2)', [group, u])
  }
  // Lista de grupos de atención.
  app.get('/api/helpdesk-groups', IT, wrap(async (req, res) => res.json({ groups: await groups(req.company), agents: await agents(req.company) })))
  // Crea un grupo.
  app.post('/api/helpdesk-groups', IT, wrap(async (req, res) => {
    await tx(async run => {
      const d = await groupData(req, run)
      const [g] = await run('insert into ticket_groups(company_id, name, active) values ($1,$2,$3) returning id', [req.company, d.name, d.active])
      await saveMembers(run, g.id, d.ids)
      await audit(req, 'Creó', MODULE, `Grupo ${d.name}`, [{ field: 'Integrantes', before: '', after: String(d.ids.length) }], run)
    })
    res.json({ ok: true })
  }))
  // Modifica un grupo y sus integrantes.
  app.put('/api/helpdesk-groups/:id', IT, wrap(async (req, res) => {
    await tx(async run => {
      const id = int(req.params.id, 'Grupo')
      const [old] = await run('select name, active from ticket_groups where id = $1 and company_id = $2', [id, req.company])
      if (!old) throw fail(404, 'No existe')
      const before = await members(run, id), d = await groupData(req, run, id)
      await run('update ticket_groups set name = $1, active = $2 where id = $3', [d.name, d.active, id])
      await saveMembers(run, id, d.ids)
      const names = new Map((await agents(req.company, run)).map(a => [a.id, a.name]))
      const list = ids => ids.map(i => names.get(i) || '(usuario)').join(', ') || '(ninguno)'
      const changes = [old.name !== d.name && { field: 'Nombre', before: old.name, after: d.name }, old.active !== d.active && { field: 'Activo', before: old.active ? 'Sí' : 'No', after: d.active ? 'Sí' : 'No' },
        [...before].sort().join() !== [...d.ids].sort().join() && { field: 'Integrantes', before: list(before), after: list(d.ids) }].filter(Boolean)
      if (changes.length) await audit(req, 'Modificó', MODULE, `Grupo ${d.name}`, changes, run)
    })
    res.json({ ok: true })
  }))
  // Elimina un grupo (si no tiene tickets abiertos).
  app.delete('/api/helpdesk-groups/:id', IT, wrap(async (req, res) => {
    // Los tickets del grupo quedan sin grupo; su historial no se pierde.
    const [g] = await q('delete from ticket_groups where id = $1 and company_id = $2 returning name', [int(req.params.id, 'Grupo'), req.company])
    if (g) await audit(req, 'Eliminó', MODULE, `Grupo ${g.name}`)
    res.json({ ok: true })
  }))

  // Plazos de resolución vigentes.
  app.get('/api/helpdesk-sla', IT, wrap(async (req, res) => res.json(await slaFor(req.company))))
  // Cambia los plazos.
  app.put('/api/helpdesk-sla', IT, wrap(async (req, res) => {
    const hours = PRIORITIES.map(p => Number(req.body?.[p]))
    if (hours.some(h => !Number.isInteger(h) || h < 1 || h > 2160)) throw fail(400, 'Cada plazo debe ser de 1 a 2160 horas')
    const before = await slaFor(req.company)
    for (const [i, p] of PRIORITIES.entries())
      await q('insert into ticket_sla(company_id, priority, hours) values ($1,$2,$3) on conflict (company_id, priority) do update set hours = excluded.hours', [req.company, p, hours[i]])
    const changes = PRIORITIES.map((p, i) => before[p] !== hours[i] && { field: 'Prioridad ' + p, before: before[p] + ' h', after: hours[i] + ' h' }).filter(Boolean)
    if (changes.length) await audit(req, 'Modificó', MODULE, 'Plazos de atención', changes)
    res.json({ ok: true })
  }))

  // Lista los tickets que el usuario puede ver, con filtros.
  app.get('/api/helpdesk', wrap(async (req, res) =>
    res.json(await q(`${SELECT} where t.company_id = $1${visible(req)} order by t.updated_at desc, t.id desc limit 1000`, [req.company]))))

  // Un ticket con su historial.
  app.get('/api/helpdesk/:id', wrap(async (req, res) => {
    const t = await load(req, int(req.params.id, 'Ticket'))
    const events = await q(`select id, at, kind, internal, author, body, meta from ticket_events
      where ticket_id = $1 and company_id = $2${isStaff(req.user) ? '' : ' and not internal'} order by at, id`, [t.id, req.company])
    const files = await q(`select id, name, size, internal, author, created_at from ticket_attachments
      where ticket_id = $1 and company_id = $2${isStaff(req.user) ? '' : ' and not internal'} order by id`, [t.id, req.company])
    const articles = isStaff(req.user) ? await q('select a.id, a.title from ticket_articles x join articles a on a.id = x.article_id where x.ticket_id = $1 order by x.at', [t.id]) : []
    res.json({ ticket: t, events, files, articles })
  }))

  // El archivo llega tal cual en el cuerpo (ver index.js: estas rutas no pasan por el lector de JSON).
  // Sube un adjunto al ticket.
  app.post('/api/helpdesk/:id/attachments', wrap(async (req, res) => {
    const t = await load(req, int(req.params.id, 'Ticket'))
    if (t.status === 'cerrado') throw fail(400, 'El ticket está cerrado')
    const name = cleanName(req.query.name)
    const limit = `Cada adjunto puede pesar hasta ${MAX_ATTACHMENT / 1048576} MB`
    if (Number(req.headers['content-length']) > MAX_ATTACHMENT) throw fail(413, limit)
    if (await countAttachments(t.id) >= MAX_PER_TICKET) throw fail(400, `Un ticket admite hasta ${MAX_PER_TICKET} adjuntos`)
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      if ((size += chunk.length) > MAX_ATTACHMENT) throw fail(413, limit)
      chunks.push(chunk)
    }
    if (!size) throw fail(400, 'El archivo está vacío')
    await saveAttachment({ company: req.company, ticket: t.id, name, data: Buffer.concat(chunks), internal: isStaff(req.user) && req.query.internal === '1', userId: req.user.id, author: req.user.username })
    await q('update tickets set updated_at = now() where id = $1', [t.id])
    await audit(req, 'Subió', MODULE, `#${t.number} · ${name}`)
    res.json({ ok: true })
  }))

  // Descarga un adjunto (siempre como archivo).
  app.get('/api/helpdesk/:id/attachments/:file', wrap(async (req, res) => {
    const t = await load(req, int(req.params.id, 'Ticket'))
    const [f] = await q(`select name, stored from ticket_attachments where id = $1 and ticket_id = $2 and company_id = $3${isStaff(req.user) ? '' : ' and not internal'}`,
      [int(req.params.file, 'Adjunto'), t.id, req.company])
    if (!f || !fs.existsSync(path.join(UPLOADS, f.stored))) throw fail(404, 'No existe')
    res.type('application/octet-stream').download(path.join(UPLOADS, f.stored), f.name)
  }))

  // Crea un ticket.
  app.post('/api/helpdesk', wrap(async (req, res) => {
    const b = req.body, staff = isStaff(req.user)
    const out = await tx(async run => {
      await run('select 1 from companies where id = $1 for update', [req.company]) // numeración sin choques
      const requester = staff && b.requester_id ? await check(run, 'people', b.requester_id, req.company, 'Solicitante') : req.user.person_id
      if (!requester) throw fail(400, staff ? 'Indique quién solicita' : 'Su usuario no está vinculado a una persona')
      const priority = oneOf(b.priority || 'media', PRIORITIES, 'Prioridad')
      const group = staff ? await activeGroup(run, b.group_id, req.company) : null
      const [{ n }] = await run('select coalesce(max(number), 0) + 1 as n from tickets where company_id = $1', [req.company])
      const [t] = await run(`insert into tickets(company_id, number, title, description, kind, priority, category_id, requester_id, asset_id, assignee_id, channel, tags, due_at, group_id)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now() + make_interval(hours => $13), $14) returning id, number`, [
        req.company, n, text(b.title, 200, 'Asunto', true), text(b.description, 5000, 'Descripción'), oneOf(b.kind || 'incidente', KINDS, 'Tipo'), priority,
        await check(run, 'ticket_categories', b.category_id, req.company, 'Categoría'), requester,
        staff ? await check(run, 'assets', b.asset_id, req.company, 'Equipo') : null, staff ? await agent(run, b.assignee_id, req.company, group) : null,
        staff ? oneOf(b.channel || 'web', CHANNELS, 'Canal') : 'web', staff ? tags(b.tags) : [], (await slaFor(req.company, run))[priority], group])
      await event(run, req, t.id, 'creación', null)
      await audit(req, 'Creó', MODULE, `#${t.number} · ${String(b.title).trim().slice(0, 80)}`, [], run)
      return t
    })
    if (!staff) tell(req, 'ticket_new', '🎫 <b>Ticket nuevo</b>', out.number, String(b.title).trim().slice(0, 200))
    res.json(out)
  }))

  // Respuesta pública o nota interna (solo TI).
  // Responde al ticket (público o nota interna) y avisa al solicitante.
  app.post('/api/helpdesk/:id/reply', wrap(async (req, res) => {
    const staff = isStaff(req.user), id = int(req.params.id, 'Ticket')
    const body = text(req.body.body, 5000, 'Mensaje', true), internal = staff && !!req.body.internal
    let ticket = null
    await tx(async run => {
      const t = ticket = await load(req, id, run)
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
    if (!staff) tell(req, 'ticket_reply', '💬 <b>Respuesta en un ticket</b>', ticket.number, ticket.title)
    res.json({ ok: true })
  }))

  // Cambia estado, prioridad, responsable, categoría... y deja cada cambio en el historial.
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
        if (b.group_id !== undefined) set.group_id = await activeGroup(run, b.group_id, req.company)
        const group = 'group_id' in set ? set.group_id : t.group_id
        if (b.assignee_id !== undefined) set.assignee_id = await agent(run, b.assignee_id || null, req.company, group)
        // Si el grupo cambia y quien atendía no es de él, el ticket queda sin responsable.
        else if ('group_id' in set && group && t.assignee_id && !(await members(run, group)).includes(t.assignee_id)) set.assignee_id = null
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
      if (extra.length) params.push((await slaFor(req.company, run))[set.priority])
      const dueIdx = params.length
      const sql = [...cols.map((k, i) => `${k} = $${i + 1}`), 'updated_at = now()',
        set.status === 'resuelto' ? 'resolved_at = now()' : set.status && set.status !== 'cerrado' ? 'resolved_at = null' : null,
        set.status === 'cerrado' ? 'closed_at = now()' : set.status ? 'closed_at = null' : null,
        extra.length ? `due_at = now() + make_interval(hours => $${dueIdx})` : null].filter(Boolean)
      await run(`update tickets set ${sql.join(', ')} where id = $${cols.length + 1} and company_id = $${cols.length + 2}`, params)
      // Cada cambio queda en el hilo; solo el estado y el responsable los ve también quien solicita.
      const names = async (key, v) => {
        if (v == null) return null
        if (key === 'category_id') return (await run(`select ${categoryPath('c')} as name from ticket_categories c where c.id = $1`, [v]))[0]?.name
        if (key === 'group_id') return (await run('select name from ticket_groups where id = $1', [v]))[0]?.name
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

  // Elimina un ticket y sus adjuntos (solo administradores).
  app.delete('/api/helpdesk/:id', allow('admin'), wrap(async (req, res) => {
    const id = int(req.params.id, 'Ticket')
    const files = await q('select stored from ticket_attachments where ticket_id = $1 and company_id = $2', [id, req.company])
    const [t] = await q('delete from tickets where id = $1 and company_id = $2 returning number, title', [id, req.company])
    if (t) removeFiles(files)
    if (t) await audit(req, 'Eliminó', MODULE, `#${t.number} · ${t.title.slice(0, 80)}`)
    res.json({ ok: true })
  }))
}
