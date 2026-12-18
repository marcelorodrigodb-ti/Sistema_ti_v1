// Base de conocimiento (estilo GLPI): artículos con categorías en árbol, estado (borrador, publicado, archivado), vigencia,
// destacados, valoración «¿te sirvió?», contador de lecturas, historial de versiones y uso dentro de los tickets.
// Cada artículo es «solo yo», «mi área» o público. Lo privado es solo de su autor, ni el administrador lo ve.
import { q } from './db.js'
import { fail, allow } from './auth.js'
import { audit } from './audit.js'
import { categoryPath, categoryIds, categoryActive } from './entities.js'

// Quién puede ver un artículo: solo su autor, su área o todos.
const VISIBILITY = { yo: 'Solo yo', area: 'Área', publica: 'Pública' }
// Estados de un artículo.
const STATUSES = { borrador: 'Borrador', publicado: 'Publicado', archivado: 'Archivado' }
// Nombre del módulo en la auditoría.
const MODULE = 'Base de conocimiento'
// Versiones anteriores que se conservan por artículo.
const KEEP_VERSIONS = 30

// Qué puede ver y publicar quien consulta.
// Qué puede ver y publicar quien consulta (rol, área, si es admin o TI).
async function reader(req) {
  const [person] = req.user.person_id
    ? await q('select area_id from people where id = $1 and company_id = $2', [req.user.person_id, req.company]) : []
  const managed = req.user.person_id
    ? await q('select id from areas where manager_id = $1 and company_id = $2', [req.user.person_id, req.company]) : []
  const mine = [...new Set([person?.area_id, ...managed.map(a => a.id)].filter(Boolean))]
  const admin = req.user.role === 'admin'
  return { id: req.user.id, admin, staff: admin || req.user.role === 'ti', area: person?.area_id ?? mine[0] ?? null, mine }
}

// Fecha de hoy (AAAA-MM-DD).
const today = () => new Date().toISOString().slice(0, 10)
// ¿Está al aire? Publicado y dentro de su vigencia.
// ¿Está al aire? Publicado y dentro de su vigencia.
const live = a => a.status === 'publicado' && (!a.valid_from || String(a.valid_from) <= today()) && (!a.valid_until || String(a.valid_until) >= today())
// ¿Pertenece el lector a la audiencia del artículo (pública, su área)?
const byAudience = (me, a) => a.visibility === 'publica' || (a.visibility === 'area' && (me.admin || me.mine.includes(a.area_id)))
// Borradores, archivados y vencidos los ve solo su autor (y el administrador, salvo lo privado).
// ¿Puede el lector ver este artículo?
const sees = (me, a) => a.owner_id === me.id || (live(a) ? byAudience(me, a) : me.admin && a.visibility !== 'yo')
// ¿Puede el lector modificar o borrar este artículo?
const edits = (me, a) => a.owner_id === me.id || (me.admin && a.visibility !== 'yo') || (me.staff && a.visibility === 'publica')

// Busca un artículo y comprueba que el lector pueda verlo (o editarlo con write).
async function find(req, me, { write = true } = {}) {
  const [a] = await q('select * from articles where id = $1 and company_id = $2', [Number(req.params.id) || 0, req.company])
  // Lo que no se puede ver responde igual que lo que no existe.
  if (!a || !sees(me, a)) throw fail(404, 'No existe')
  if (write && !edits(me, a)) throw fail(403, 'Solo su autor puede cambiar este artículo')
  return a
}

// Valida una fecha de vigencia.
const date = (v, label) => {
  if (v == null || v === '') return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v)) || Number.isNaN(Date.parse(v))) throw fail(400, `${label}: fecha inválida`)
  return String(v)
}

// Valida los datos del artículo y arma lo que se guarda.
async function clean(req, me, before) {
  const b = req.body
  const text = (value, max, label) => {
    const v = String(value ?? '').trim()
    if (v.length > max) throw fail(400, `${label}: demasiado largo`)
    return v || null
  }
  const out = {
    title: text(b.title, 200, 'Título'), summary: text(b.summary, 400, 'Resumen'),
    tags: text(b.tags, 300, 'Etiquetas'), body: text(b.body, 50000, 'Contenido'),
    visibility: String(b.visibility || 'yo'), area_id: null, status: String(b.status || before?.status || 'publicado'),
    valid_from: date(b.valid_from, 'Visible desde'), valid_until: date(b.valid_until, 'Visible hasta'), featured: !!b.featured, category_id: null
  }
  if (!out.title) throw fail(400, 'Falta: Título')
  if (!Object.hasOwn(VISIBILITY, out.visibility)) throw fail(400, 'Visibilidad inválida')
  if (!Object.hasOwn(STATUSES, out.status)) throw fail(400, 'Estado inválido')
  if (out.valid_from && out.valid_until && out.valid_until < out.valid_from) throw fail(400, '«Visible hasta» no puede ser anterior a «Visible desde»')
  if (out.featured && !me.staff) out.featured = before?.featured ?? false // destacar es cosa de TI
  if (b.category_id) {
    const [c] = await q('select id from kb_categories where id = $1 and company_id = $2', [Number(b.category_id) || 0, req.company])
    if (!c) throw fail(400, 'Categoría inválida')
    out.category_id = c.id
  }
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
// Deja el movimiento en la auditoría (de lo privado solo que hubo un cambio).
async function log(req, action, before, after) {
  const a = after || before
  if (a.visibility === 'yo') return audit(req, action, MODULE, 'Artículo privado')
  const changes = []
  if (before && after) {
    if (before.title !== after.title) changes.push({ field: 'Título', before: before.title, after: after.title })
    if (before.visibility !== after.visibility) changes.push({ field: 'Visible para', before: VISIBILITY[before.visibility] || '', after: VISIBILITY[after.visibility] })
    if (before.status !== after.status) changes.push({ field: 'Estado', before: STATUSES[before.status], after: STATUSES[after.status] })
    if (before.body !== after.body) changes.push({ field: 'Contenido', before: '', after: 'actualizado' })
  } else if (after) changes.push({ field: 'Visible para', before: '', after: VISIBILITY[after.visibility] })
  await audit(req, action, MODULE, a.title, changes)
}

// Guarda el estado anterior (título, resumen y contenido) antes de cambiarlo; se conservan las últimas versiones.
// Guarda la versión anterior del artículo antes de cambiarlo.
async function snapshot(article, who) {
  const [{ n }] = await q('select coalesce(max(version), 0) + 1 as n from article_versions where article_id = $1', [article.id])
  await q('insert into article_versions(article_id, version, title, summary, body, changed_by) values ($1,$2,$3,$4,$5,$6)', [article.id, n, article.title, article.summary, article.body, who])
  await q('delete from article_versions where article_id = $1 and version <= $2', [article.id, n - KEEP_VERSIONS])
}

// Consulta base para listar artículos con su categoría, autor y valoraciones.
const LIST = `select a.id, a.company_id, a.owner_id, a.title, a.summary, a.tags, a.body, a.visibility, a.area_id, a.status, a.featured, a.valid_from, a.valid_until,
    a.views, a.helpful, a.not_helpful, a.category_id, a.updated_at, ar.name as area, u.username as author,
    ${categoryPath('c', 'kb_categories')} as category, ${categoryIds('c', 'kb_categories')} as category_ids,
    (select count(*)::int from ticket_articles t where t.article_id = a.id) as tickets
  from articles a left join areas ar on ar.id = a.area_id left join users u on u.id = a.owner_id left join kb_categories c on c.id = a.category_id`

// Da forma a cada fila para el navegador (sin datos internos) y calcula lo que puede hacer el lector.
const shape = (me, rows, votes = new Map()) => rows.map(({ owner_id, company_id, ...a }) => ({
  ...a, valid_from: a.valid_from || null, valid_until: a.valid_until || null, live: live(a), my_vote: votes.get(a.id) ?? null,
  can_edit: edits(me, { ...a, owner_id }), own: owner_id === me.id
}))

// Rutas de la base de conocimiento y de los artículos usados desde la mesa de ayuda.
export function knowledgeRoutes(app, wrap) {
  const IT = allow('admin', 'ti')
  // Lista los artículos que el lector puede ver, con filtros.
  app.get('/api/articles', wrap(async (req, res) => {
    const me = await reader(req)
    const rows = await q(`${LIST} where a.company_id = $1 order by lower(a.title)`, [req.company])
    const areas = await q('select id, name from areas where company_id = $1 and active order by name', [req.company])
    const categories = await q(`select id, parent_id, name, ${categoryPath('k', 'kb_categories')} as path from kb_categories k
      where company_id = $1 and active order by 4`, [req.company])
    const votes = new Map((await q('select article_id, helpful from article_votes where user_id = $1', [me.id])).map(v => [v.article_id, v.helpful]))
    res.json({
      rows: shape(me, rows.filter(a => sees(me, a)), votes), categories,
      areas: me.staff ? areas : areas.filter(a => me.mine.includes(a.id)),
      area: me.area, publish: me.staff
    })
  }))
  // Crea un artículo.
  app.post('/api/articles', wrap(async (req, res) => {
    const a = await clean(req, await reader(req))
    const [row] = await q(`insert into articles(company_id, owner_id, title, summary, category_id, tags, body, visibility, area_id, status, featured, valid_from, valid_until)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning *`,
      [req.company, req.user.id, a.title, a.summary, a.category_id, a.tags, a.body, a.visibility, a.area_id, a.status, a.featured, a.valid_from, a.valid_until])
    await log(req, 'Creó', null, row)
    res.json({ id: row.id })
  }))
  // Modifica un artículo (guardando antes su versión anterior).
  app.put('/api/articles/:id', wrap(async (req, res) => {
    const me = await reader(req)
    const before = await find(req, me)
    const a = await clean(req, me, before)
    if (before.title !== a.title || before.summary !== a.summary || before.body !== a.body) await snapshot(before, req.user.username)
    const [row] = await q(`update articles set title=$1, summary=$2, category_id=$3, tags=$4, body=$5, visibility=$6, area_id=$7, status=$8, featured=$9,
        valid_from=$10, valid_until=$11, updated_at=now() where id=$12 returning *`,
      [a.title, a.summary, a.category_id, a.tags, a.body, a.visibility, a.area_id, a.status, a.featured, a.valid_from, a.valid_until, before.id])
    await log(req, 'Modificó', before, row)
    res.json({ id: row.id })
  }))
  // Elimina un artículo.
  app.delete('/api/articles/:id', wrap(async (req, res) => {
    const a = await find(req, await reader(req))
    await q('delete from articles where id = $1', [a.id])
    await log(req, 'Eliminó', a, null)
    res.json({ ok: true })
  }))

  // Lectura: cuenta una vez por persona cada hora (abrir y cerrar no infla el contador) y no cuenta al autor.
  const seen = new Map()
  // Suma una lectura al contador.
  app.post('/api/articles/:id/view', wrap(async (req, res) => {
    const me = await reader(req), a = await find(req, me, { write: false })
    const key = `${me.id}:${a.id}`, now = Date.now()
    if (seen.size > 5000) for (const [k, t] of seen) if (now - t > 3_600_000) seen.delete(k)
    if (a.owner_id !== me.id && live(a) && !(seen.get(key) > now - 3_600_000)) {
      seen.set(key, now)
      await q('update articles set views = views + 1 where id = $1', [a.id])
    }
    res.json({ ok: true })
  }))

  // «¿Te sirvió?»: un voto por persona, se puede cambiar. El autor no vota su propio artículo.
  // Registra el voto «¿te sirvió?» de quien lo lee.
  app.post('/api/articles/:id/vote', wrap(async (req, res) => {
    const me = await reader(req), a = await find(req, me, { write: false })
    if (a.owner_id === me.id) throw fail(400, 'No puede valorar su propio artículo')
    if (!live(a)) throw fail(400, 'El artículo no está publicado')
    if (typeof req.body?.helpful !== 'boolean') throw fail(400, 'Valoración inválida')
    await q(`insert into article_votes(article_id, user_id, helpful) values ($1,$2,$3)
      on conflict (article_id, user_id) do update set helpful = excluded.helpful, at = now()`, [a.id, me.id, req.body.helpful])
    const [t] = await q(`select count(*) filter (where helpful)::int as yes, count(*) filter (where not helpful)::int as no from article_votes where article_id = $1`, [a.id])
    await q('update articles set helpful = $1, not_helpful = $2 where id = $3', [t.yes, t.no, a.id])
    res.json({ helpful: t.yes, not_helpful: t.no, my_vote: req.body.helpful })
  }))

  // Historial: quién y cuándo cambió el contenido; se puede volver a una versión anterior.
  // Historial de versiones del artículo.
  app.get('/api/articles/:id/versions', wrap(async (req, res) => {
    const a = await find(req, await reader(req))
    res.json(await q('select id, version, title, summary, body, changed_by, at from article_versions where article_id = $1 order by version desc', [a.id]))
  }))
  // Vuelve el artículo a una versión anterior.
  app.post('/api/articles/:id/restore/:version', wrap(async (req, res) => {
    const me = await reader(req), a = await find(req, me)
    const [v] = await q('select * from article_versions where id = $1 and article_id = $2', [Number(req.params.version) || 0, a.id])
    if (!v) throw fail(404, 'No existe esa versión')
    await snapshot(a, req.user.username)
    await q('update articles set title = $1, summary = $2, body = $3, updated_at = now() where id = $4', [v.title, v.summary, v.body, a.id])
    await log(req, 'Modificó', a, { ...a, title: v.title, body: v.body })
    res.json({ ok: true })
  }))

  // Tickets ↔ conocimiento (solo personal de TI con acceso a Tickets).
  // Artículos publicados que TI puede sugerir al responder un ticket.
  app.get('/api/helpdesk-articles', wrap(async (req, res) => {
    const me = await reader(req)
    if (!me.staff) throw fail(403, 'Sin permiso')
    const needle = String(req.query.q || '').trim().toLowerCase().slice(0, 80)
    const rows = (await q(`${LIST} where a.company_id = $1 and a.status = 'publicado'`, [req.company])).filter(a => live(a) && sees(me, a) && a.visibility !== 'yo')
      .filter(a => !needle || [a.title, a.summary, a.tags, a.body, a.category].join(' ').toLowerCase().includes(needle))
      .sort((x, y) => Number(y.featured) - Number(x.featured) || y.helpful - x.helpful || x.title.localeCompare(y.title, 'es')).slice(0, 30)
    res.json(rows.map(a => ({ id: a.id, title: a.title, summary: a.summary, category: a.category, body: a.body, helpful: a.helpful })))
  }))
  // Anota que un artículo se usó en un ticket.
  app.post('/api/helpdesk-articles/:id/use', IT, wrap(async (req, res) => {
    const me = await reader(req), a = await find(req, me, { write: false })
    const [t] = await q('select id from tickets where id = $1 and company_id = $2', [Number(req.body?.ticket_id) || 0, req.company])
    if (!t) throw fail(404, 'No existe el ticket')
    await q('insert into ticket_articles(ticket_id, article_id, username) values ($1,$2,$3) on conflict do nothing', [t.id, a.id, req.user.username])
    res.json({ ok: true })
  }))
  // «Crear artículo desde este ticket»: queda en borrador, para que TI lo revise antes de publicarlo.
  // Crea un artículo a partir de la solución de un ticket.
  app.post('/api/helpdesk-articles/from-ticket', IT, wrap(async (req, res) => {
    const [t] = await q('select id, number, title, description, solution, category_id from tickets where id = $1 and company_id = $2', [Number(req.body?.ticket_id) || 0, req.company])
    if (!t) throw fail(404, 'No existe el ticket')
    const [cat] = t.category_id ? await q('select 1 from kb_categories where id = $1', [t.category_id]) : []
    const body = [t.solution && `Solución\n${t.solution}`, t.description && `Problema\n${t.description}`].filter(Boolean).join('\n\n') || null
    const [row] = await q(`insert into articles(company_id, owner_id, title, summary, body, visibility, status, category_id)
      values ($1,$2,$3,$4,$5,'publica','borrador',$6) returning *`, [req.company, req.user.id, t.title.slice(0, 200), `Creado desde el ticket #${t.number}`, body?.slice(0, 50000), cat ? t.category_id : null])
    await q('insert into ticket_articles(ticket_id, article_id, username) values ($1,$2,$3) on conflict do nothing', [t.id, row.id, req.user.username])
    await log(req, 'Creó', null, row)
    res.json({ id: row.id })
  }))
}
