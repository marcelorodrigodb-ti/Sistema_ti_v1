// Base de conocimiento: cada artículo es «solo yo», «mi área» o público.
import { q } from './db.js'
import { fail } from './auth.js'
import { audit } from './audit.js'

const VISIBILITY = { yo: 'Solo yo', area: 'Área', publica: 'Pública' }
const MODULE = 'Base de conocimiento'

// Qué puede ver y publicar quien consulta.
async function reader(req) {
  const [person] = req.user.person_id
    ? await q('select area_id from people where id = $1 and company_id = $2', [req.user.person_id, req.company]) : []
  const managed = req.user.person_id
    ? await q('select id from areas where manager_id = $1 and company_id = $2', [req.user.person_id, req.company]) : []
  const mine = [...new Set([person?.area_id, ...managed.map(a => a.id)].filter(Boolean))]
  const admin = req.user.role === 'admin'
  return { id: req.user.id, admin, staff: admin || req.user.role === 'ti', area: person?.area_id ?? mine[0] ?? null, mine }
}

// Lo privado es solo de su autor, ni el administrador lo ve.
const sees = (me, a) => a.owner_id === me.id || a.visibility === 'publica'
  || (a.visibility === 'area' && (me.admin || me.mine.includes(a.area_id)))
const edits = (me, a) => a.owner_id === me.id || (me.admin && a.visibility !== 'yo') || (me.staff && a.visibility === 'publica')

async function find(req, me) {
  const [a] = await q('select * from articles where id = $1 and company_id = $2', [Number(req.params.id) || 0, req.company])
  // Lo que no se puede ver responde igual que lo que no existe.
  if (!a || !sees(me, a)) throw fail(404, 'No existe')
  if (!edits(me, a)) throw fail(403, 'Solo su autor puede cambiar este artículo')
  return a
}

async function clean(req, me, before) {
  const b = req.body
  const text = (value, max, label) => {
    const v = String(value ?? '').trim()
    if (v.length > max) throw fail(400, `${label}: demasiado largo`)
    return v || null
  }
  const out = {
    title: text(b.title, 200, 'Título'), category: text(b.category, 80, 'Categoría'),
    tags: text(b.tags, 300, 'Etiquetas'), body: text(b.body, 50000, 'Contenido'),
    visibility: String(b.visibility || 'yo'), area_id: null
  }
  if (!out.title) throw fail(400, 'Falta: Título')
  if (!Object.hasOwn(VISIBILITY, out.visibility)) throw fail(400, 'Visibilidad inválida')
  if (out.visibility === 'publica' && !me.staff) throw fail(403, 'Solo TI puede publicar para toda la empresa')
  if (out.visibility === 'yo' && before && before.owner_id !== me.id) throw fail(403, 'Solo su autor puede dejarlo privado')
  if (out.visibility === 'area') {
    out.area_id = Number(b.area_id) || me.area
    if (!out.area_id) throw fail(400, 'Indique el área')
    const [area] = await q('select 1 from areas where id = $1 and company_id = $2', [out.area_id, req.company])
    if (!area) throw fail(400, 'Área inválida')
    if (!me.staff && !me.mine.includes(out.area_id) && out.area_id !== before?.area_id) throw fail(403, 'Solo puede publicar en su área')
  }
  return out
}

// De lo privado se registra que hubo un cambio, nunca su título ni su contenido.
async function log(req, action, before, after) {
  const a = after || before
  if (a.visibility === 'yo') return audit(req, action, MODULE, 'Artículo privado')
  const changes = []
  if (before && after) {
    if (before.title !== after.title) changes.push({ field: 'Título', before: before.title, after: after.title })
    if (before.visibility !== after.visibility) changes.push({ field: 'Visible para', before: VISIBILITY[before.visibility] || '', after: VISIBILITY[after.visibility] })
    if (before.body !== after.body) changes.push({ field: 'Contenido', before: '', after: 'actualizado' })
  } else if (after) changes.push({ field: 'Visible para', before: '', after: VISIBILITY[after.visibility] })
  await audit(req, action, MODULE, a.title, changes)
}

export function knowledgeRoutes(app, wrap) {
  app.get('/api/articles', wrap(async (req, res) => {
    const me = await reader(req)
    const rows = await q(`select a.*, ar.name as area, u.username as author from articles a
      left join areas ar on ar.id = a.area_id left join users u on u.id = a.owner_id
      where a.company_id = $1 order by lower(a.title)`, [req.company])
    const areas = await q('select id, name from areas where company_id = $1 and active order by name', [req.company])
    res.json({
      rows: rows.filter(a => sees(me, a)).map(({ owner_id, company_id, ...a }) => ({ ...a, can_edit: edits(me, { ...a, owner_id }), own: owner_id === me.id })),
      areas: me.staff ? areas : areas.filter(a => me.mine.includes(a.id)),
      area: me.area, publish: me.staff
    })
  }))
  app.post('/api/articles', wrap(async (req, res) => {
    const a = await clean(req, await reader(req))
    const [row] = await q(`insert into articles(company_id, owner_id, title, category, tags, body, visibility, area_id)
      values ($1,$2,$3,$4,$5,$6,$7,$8) returning *`, [req.company, req.user.id, a.title, a.category, a.tags, a.body, a.visibility, a.area_id])
    await log(req, 'Creó', null, row)
    res.json({ id: row.id })
  }))
  app.put('/api/articles/:id', wrap(async (req, res) => {
    const me = await reader(req)
    const before = await find(req, me)
    const a = await clean(req, me, before)
    const [row] = await q(`update articles set title=$1, category=$2, tags=$3, body=$4, visibility=$5, area_id=$6, updated_at=now()
      where id=$7 returning *`, [a.title, a.category, a.tags, a.body, a.visibility, a.area_id, before.id])
    await log(req, 'Modificó', before, row)
    res.json({ id: row.id })
  }))
  app.delete('/api/articles/:id', wrap(async (req, res) => {
    const a = await find(req, await reader(req))
    await q('delete from articles where id = $1', [a.id])
    await log(req, 'Eliminó', a, null)
    res.json({ ok: true })
  }))
}
