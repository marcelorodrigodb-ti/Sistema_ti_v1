// Entregas: el área es obligatoria y la persona opcional. Los insumos y periféricos
// se entregan con una hoja de entrega; las actas quedan solo para equipos.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { q, tx } from './db.js'
import { allow, fail } from './auth.js'
import { audit } from './audit.js'
import { addEvent } from './crud.js'

// Carpeta de archivos subidos (actas firmadas).
const UPLOADS = path.resolve(process.env.DB_DRIVER === 'pglite' ? 'storage/demo-files' : 'storage/files')
// Valida que el valor sea un entero positivo.
const whole = (v, label) => {
  const n = Number(v)
  if (!Number.isInteger(n) || n <= 0) throw fail(400, `${label}: valor inválido`)
  return n
}

// Área que recibe y, si se indicó, la persona (que debe ser de esa área).
export async function recipient(run, company, body, { leaving = false } = {}) {
  if (!body.area_id) throw fail(400, 'Seleccione el área')
  const [area] = await run('select id, name, manager_id from areas where id = $1 and company_id = $2', [whole(body.area_id, 'Área'), company])
  if (!area) throw fail(400, 'Área inválida')
  if (!body.person_id) return { area, person: null }
  const [person] = await run(`select p.*, c.name as position from people p left join positions c on c.id = p.position_id
    where p.id = $1 and p.company_id = $2`, [whole(body.person_id, 'Persona'), company])
  // En una devolución la persona puede estar inactiva, o no tener área registrada todavía.
  if (!person || (!person.active && !leaving)) throw fail(400, 'Persona inválida o inactiva')
  if (person.area_id !== area.id && !(leaving && !person.area_id)) throw fail(400, `${person.name} no pertenece al área ${area.name}`)
  return { area, person }
}

// Quién hace la entrega o la recibe de vuelta: la persona vinculada a su usuario.
export async function author(run, req) {
  const [p] = await run(`select p.name, p.doc, c.name as position from users u join people p on p.id = u.person_id
    left join positions c on c.id = p.position_id where u.id = $1`, [req.user.id])
  return p || null
}

// Por un área firma siempre su jefatura.
export async function areaHead(run, area) {
  const [head] = await run(`select p.id, p.name, p.doc, c.name as position from people p left join positions c on c.id = p.position_id
    where p.id = $1 and p.active`, [area.manager_id || 0])
  if (!head) throw fail(400, `El área ${area.name} no tiene jefatura: asígnela en Mantenedores antes de entregar`)
  return head
}

// Documentos de la empresa mostrando quién anuló con el nombre de su persona vinculada (si la tiene).
export const listDocs = async (table, company, order) => (await q(`select d.*, p.name as voided_name from ${table} d
    left join users u on u.username = d.voided_by left join people p on p.id = u.person_id
    where d.company_id = $1 order by d.${order} desc`, [company]))
  .map(({ voided_name, ...d }) => ({ ...d, voided_by: voided_name || d.voided_by }))

// Bloquea el documento y comprueba que se pueda anular. El motivo queda registrado.
export async function voidable(run, req, table, label) {
  const reason = String(req.body.reason || '').trim().slice(0, 300)
  if (!reason) throw fail(400, 'Indique el motivo de la anulación')
  await run('select 1 from companies where id = $1 for update', [req.company]) // nadie mueve lo mismo a la vez
  const [doc] = await run(`select * from ${table} where id = $1 and company_id = $2`, [whole(req.params.id, label), req.company])
  if (!doc) throw fail(404, 'No existe')
  if (doc.voided_at) throw fail(400, `El documento N° ${doc.number} ya está anulado`)
  return { doc, reason }
}
// Marca un documento como anulado: quién, cuándo y por qué.
export const markVoided = async (run, req, table, id, reason) =>
  (await run(`update ${table} set voided_at = now(), voided_by = $1, void_reason = $2 where id = $3 returning *`, [req.user.username, reason, id]))[0]

// Un acta se anula solo si sus equipos siguen como ella los dejó; si no, hay que anular primero lo posterior.
async function voidActa(run, req) {
  const { doc: acta, reason } = await voidable(run, req, 'actas', 'Acta')
  for (const line of acta.snapshot.lines) {
    if (!line.asset_id) continue
    const [a] = await run('select * from assets where id = $1 and company_id = $2 for update', [line.asset_id, req.company])
    if (!a) continue
    const [later] = await run(`select number from actas where company_id = $1 and voided_at is null and number > $2
      and snapshot->'lines' @> $3::jsonb order by number desc limit 1`, [req.company, acta.number, JSON.stringify([{ asset_id: a.id }])])
    if (later) throw fail(400, `${a.code} tiene un acta posterior (N° ${later.number}): anúlela primero`)
    const prev = line.prev
    if (acta.kind === 'entrega') {
      if (a.status !== 'asignado' || a.person_id !== acta.person_id) throw fail(400, `${a.code} ya no está como lo dejó esta acta`)
      await run('update assets set status = $1, person_id = $2, owner_area_id = $3, cost_center_id = $4 where id = $5',
        ['disponible', null, prev ? prev.owner_area_id : a.owner_area_id, prev ? prev.cost_center_id : a.cost_center_id, a.id])
    } else if (acta.kind === 'devolucion') {
      if (a.status !== 'disponible') throw fail(400, `${a.code} ya no está disponible: no se puede anular la devolución`)
      await run("update assets set status = 'asignado', person_id = $1, owner_area_id = $2 where id = $3",
        [acta.person_id, prev ? prev.owner_area_id : acta.area_id, a.id])
    } else if (prev) await run('update assets set renewal_date = $1 where id = $2', [prev.renewal_date, a.id])
    // El movimiento original queda marcado como anulado y no cuenta en los indicadores.
    await run("update asset_events set kind = kind || ' anulada' where asset_id = $1 and kind = $2 and detail like $3", [a.id, acta.kind, `Acta N° ${acta.number} - %`])
    await addEvent(run, req, a.id, 'anulación', `Acta N° ${acta.number} anulada: ${reason}`, acta.person_id)
  }
  const saved = await markVoided(run, req, 'actas', acta.id, reason)
  await audit(req, 'Anuló', 'Actas', `N° ${acta.number} · ${acta.kind} · ${reason}`, [], run)
  return saved
}

// Anular una hoja devuelve cada artículo al stock y deja sus movimientos como anulados.
async function voidDelivery(run, req) {
  const { doc: sheet, reason } = await voidable(run, req, 'deliveries', 'Hoja de entrega')
  const moves = await run('select * from stock_moves where delivery_id = $1 and company_id = $2 and not voided', [sheet.id, req.company])
  for (const m of moves) await run('update consumables set stock = stock - $1 where id = $2 and company_id = $3', [m.qty, m.consumable_id, req.company])
  await run('update stock_moves set voided = true where delivery_id = $1 and company_id = $2', [sheet.id, req.company])
  const saved = await markVoided(run, req, 'deliveries', sheet.id, reason)
  await audit(req, 'Anuló', 'Entregas', `N° ${sheet.number} · ${sheet.snapshot.area} · ${reason}`, [], run)
  return saved
}

// Borra entregas y movimientos de insumos para partir de cero. No se puede deshacer; queda en la auditoría.
async function reset(run, req) {
  const { stock, intakes, confirm } = req.body
  if (!['devolver', 'mantener', 'cero'].includes(stock)) throw fail(400, 'Indique qué hacer con el stock')
  await run('select 1 from companies where id = $1 for update', [req.company])
  const [company] = await run('select name from companies where id = $1', [req.company])
  if (String(confirm || '').trim() !== company.name) throw fail(400, 'El nombre de la empresa no coincide')
  // Lo que no viene de un ingreso es una entrega. Las anuladas ya habían devuelto su stock.
  if (stock === 'devolver') await run(`update consumables c set stock = c.stock - m.total from (
      select consumable_id, sum(qty) as total from stock_moves where company_id = $1 and guide_id is null and not voided group by consumable_id
    ) m where c.id = m.consumable_id`, [req.company])
  if (stock === 'cero') await run('update consumables set stock = 0 where company_id = $1', [req.company])
  const moves = await run(`delete from stock_moves where company_id = $1${intakes ? '' : ' and guide_id is null'} returning id`, [req.company])
  const sheets = await run('delete from deliveries where company_id = $1 returning id', [req.company])
  // Los ingresos que además trajeron equipos se conservan: son el origen de esos equipos.
  const guides = intakes ? await run('delete from guides g where g.company_id = $1 and not exists (select 1 from assets a where a.guide_id = g.id) returning id', [req.company]) : []
  const done = `${sheets.length} entregas, ${moves.length} movimientos, ${guides.length} ingresos`
  await audit(req, 'Eliminó', 'Entregas', `Reinicio: ${done} · stock: ${stock}`, [], run)
  return { done }
}

// Elimina para siempre un documento ya anulado (el administrador, uno por uno). Queda en la auditoría.
export async function removeVoided(run, req, table, label, module) {
  await run('select 1 from companies where id = $1 for update', [req.company])
  const [doc] = await run(`select * from ${table} where id = $1 and company_id = $2`, [whole(req.params.id, label), req.company])
  if (!doc) throw fail(404, 'No existe')
  if (!doc.voided_at) throw fail(400, 'Solo se pueden eliminar los documentos anulados')
  await run(`delete from ${table} where id = $1`, [doc.id])
  if (doc.signed_file) fs.rmSync(path.join(UPLOADS, doc.signed_file), { force: true })
  await audit(req, 'Eliminó', module, `N° ${doc.number} · anulado: ${doc.void_reason || ''}`.slice(0, 200), [], run)
  return { ok: true }
}

// Borra para siempre los movimientos de un equipo (entregas, renovaciones, devoluciones y anulaciones) y lo saca de
// sus actas. El acta que solo tenía ese equipo se elimina; la que tiene otros se conserva sin él.
async function clearMovements(run, req, files) {
  await run('select 1 from companies where id = $1 for update', [req.company])
  const [asset] = await run('select * from assets where id = $1 and company_id = $2 for update', [whole(req.params.id, 'Equipo'), req.company])
  if (!asset) throw fail(404, 'No existe')
  if (String(req.body.confirm || '').trim().toLowerCase() !== asset.code.toLowerCase()) throw fail(400, 'El código del equipo no coincide')
  const actas = await run('select * from actas where company_id = $1 and snapshot->\'lines\' @> $2::jsonb order by number for update',
    [req.company, JSON.stringify([{ asset_id: asset.id }])])
  const events = await run(`delete from asset_events where asset_id = $1 and (kind in ('entrega', 'devolucion', 'renovacion',
    'entrega anulada', 'devolucion anulada', 'renovacion anulada') or (kind = 'anulación' and detail like 'Acta N° %')) returning id`, [asset.id])
  if (!actas.length && !events.length) throw fail(400, `${asset.code} no tiene movimientos para eliminar`)

  const removed = [], edited = []
  for (const acta of actas) {
    const lines = acta.snapshot.lines.filter(l => l.asset_id !== asset.id)
    if (lines.length) {
      await run('update actas set snapshot = $1 where id = $2', [JSON.stringify({ ...acta.snapshot, lines }), acta.id])
      edited.push(acta.number)
    } else {
      await run('delete from actas where id = $1', [acta.id])
      if (acta.signed_file) files.push(acta.signed_file)
      removed.push(acta.number)
    }
  }
  // El equipo vuelve a como estaba antes de su primera acta.
  const prev = actas[0]?.snapshot.lines.find(l => l.asset_id === asset.id)?.prev
  await run(`update assets set status = case when status = 'asignado' then 'disponible' else status end, person_id = null where id = $1`, [asset.id])
  if (prev) await run(`update assets set owner_area_id = (select id from areas where id = $1), cost_center_id = (select id from cost_centers where id = $2),
    renewal_date = $3 where id = $4`, [prev.owner_area_id, prev.cost_center_id, prev.renewal_date, asset.id])
  const done = `${events.length} movimientos, ${removed.length} actas eliminadas, ${edited.length} actas editadas`
  await audit(req, 'Eliminó', 'Actas', `Movimientos de ${asset.code}: ${done} (N° ${[...removed, ...edited].join(', ') || '—'})`.slice(0, 200), [], run)
  return { done }
}

// Rutas de actas y hojas de entrega: anular, eliminar, subir el acta firmada, listar y crear entregas.
export function deliveryRoutes(app, IT, wrap) {
  // Elimina para siempre un acta ya anulada (solo administradores).
  app.delete('/api/actas/:id', allow('admin'), wrap(async (req, res) => res.json(await tx(run => removeVoided(run, req, 'actas', 'Acta', 'Actas')))))
  // Elimina para siempre una hoja de entrega ya anulada.
  app.delete('/api/deliveries/:id', allow('admin'), wrap(async (req, res) => res.json(await tx(run => removeVoided(run, req, 'deliveries', 'Hoja de entrega', 'Entregas')))))
  // Elimina los movimientos de un equipo (solo administradores; no se puede deshacer).
  app.post('/api/assets/:id/movements/delete', allow('admin'), wrap(async (req, res) => {
    const files = []
    const out = await tx(run => clearMovements(run, req, files))
    for (const f of files) fs.rmSync(path.join(UPLOADS, f), { force: true })
    res.json(out)
  }))
  // Borra todas las entregas para partir de cero (administrador, no se puede deshacer).
  app.post('/api/deliveries/reset', allow('admin'), wrap(async (req, res) => res.json(await tx(run => reset(run, req)))))
  // Acta firmada: se sube el escaneo (PDF o imagen) con la fecha de firma; desde esa fecha corre la vigencia.
  // Sube el acta firmada (PDF o imagen) y la deja asociada al acta.
  app.post('/api/actas/:id/signed', IT, wrap(async (req, res) => {
    const date = String(req.query.date || ''), name = path.basename(String(req.query.name || 'acta-firmada')).slice(0, 200)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw fail(400, 'Fecha de firma inválida')
    if (date > new Date().toISOString().slice(0, 10)) throw fail(400, 'La fecha de firma no puede ser futura')
    const chunks = []; let size = 0
    for await (const c of req) { if ((size += c.length) > 20 * 1048576) throw fail(413, 'El archivo supera los 20 MB'); chunks.push(c) }
    const buf = Buffer.concat(chunks)
    const kind = buf.subarray(0, 4).toString('latin1') === '%PDF' ? 'pdf' : buf[0] === 0x89 && buf.subarray(1, 4).toString() === 'PNG' ? 'png' : buf[0] === 0xff && buf[1] === 0xd8 ? 'jpg' : null
    if (!kind) throw fail(400, 'Suba un PDF, PNG o JPG')
    fs.mkdirSync(UPLOADS, { recursive: true })
    const stored = crypto.randomUUID()
    fs.writeFileSync(path.join(UPLOADS, stored), buf)
    try {
      const out = await tx(async run => {
        const [a] = await run('select * from actas where id = $1 and company_id = $2 for update', [whole(req.params.id, 'Acta'), req.company])
        if (!a) throw fail(404, 'No existe')
        if (a.voided_at) throw fail(400, 'El acta está anulada')
        if (a.signed_at) throw fail(400, 'El acta ya tiene su firma registrada')
        if (date < String(a.date).slice(0, 10)) throw fail(400, 'La firma no puede ser anterior a la emisión')
        const [u] = await run('update actas set signed_at = $1, signed_file = $2, signed_name = $3 where id = $4 returning *', [date, stored, name, a.id])
        await audit(req, 'Firmó', 'Actas', `N° ${a.number} · firmada el ${date} · ${name}`.slice(0, 200), [], run)
        return u
      })
      res.json(out)
    } catch (e) { fs.rmSync(path.join(UPLOADS, stored), { force: true }); throw e }
  }))
  // Comprobante de ingreso manual escaneado (PDF o imagen). Se puede reemplazar si se escaneó mal.
  app.post('/api/guides/:id/signed', IT, wrap(async (req, res) => {
    const name = path.basename(String(req.query.name || 'ingreso-escaneado')).slice(0, 200)
    const chunks = []; let size = 0
    for await (const c of req) { if ((size += c.length) > 20 * 1048576) throw fail(413, 'El archivo supera los 20 MB'); chunks.push(c) }
    const buf = Buffer.concat(chunks)
    const pdf = buf.subarray(0, 4).toString('latin1') === '%PDF', png = buf[0] === 0x89 && buf.subarray(1, 4).toString() === 'PNG', jpg = buf[0] === 0xff && buf[1] === 0xd8
    if (!pdf && !png && !jpg) throw fail(400, 'Suba un PDF, PNG o JPG')
    fs.mkdirSync(UPLOADS, { recursive: true })
    const stored = crypto.randomUUID()
    fs.writeFileSync(path.join(UPLOADS, stored), buf)
    try {
      const old = await tx(async run => {
        const [g] = await run("select * from guides where id = $1 and company_id = $2 and kind = 'manual' for update", [whole(req.params.id, 'Ingreso'), req.company])
        if (!g) throw fail(404, 'No existe')
        if (g.voided_at) throw fail(400, 'El ingreso está anulado')
        await run('update guides set signed_at = current_date, signed_file = $1, signed_name = $2 where id = $3', [stored, name, g.id])
        await audit(req, 'Subió', 'Ingreso manual', `${g.number} · escaneado · ${name}`.slice(0, 200), [], run)
        return g.signed_file
      })
      if (old) fs.rmSync(path.join(UPLOADS, old), { force: true })
      res.json({ ok: true })
    } catch (e) { fs.rmSync(path.join(UPLOADS, stored), { force: true }); throw e }
  }))
  // Descarga el comprobante de ingreso escaneado.
  app.get('/api/guides/:id/signed', IT, wrap(async (req, res) => {
    const [g] = await q('select number, signed_file, signed_name from guides where id = $1 and company_id = $2', [whole(req.params.id, 'Ingreso'), req.company])
    if (!g?.signed_file) throw fail(404, 'No hay documento escaneado')
    await audit(req, 'Descargó', 'Ingreso manual', `${g.number} · escaneado`)
    res.download(path.join(UPLOADS, g.signed_file), g.signed_name || 'ingreso-escaneado')
  }))
  // Descarga el acta firmada.
  app.get('/api/actas/:id/signed', allow('admin', 'ti', 'rrhh'), wrap(async (req, res) => {
    const [a] = await q('select number, signed_file, signed_name from actas where id = $1 and company_id = $2', [whole(req.params.id, 'Acta'), req.company])
    if (!a?.signed_file) throw fail(404, 'No hay acta firmada')
    await audit(req, 'Descargó', 'Actas', `N° ${a.number} · acta firmada`)
    res.download(path.join(UPLOADS, a.signed_file), a.signed_name || 'acta-firmada')
  }))
  // Anula un acta (si sus equipos siguen como ella los dejó).
  app.post('/api/actas/:id/void', IT, wrap(async (req, res) => res.json(await tx(run => voidActa(run, req)))))
  // Anula una hoja de entrega y devuelve los artículos al stock.
  app.post('/api/deliveries/:id/void', IT, wrap(async (req, res) => res.json(await tx(run => voidDelivery(run, req)))))

  // Lista las hojas de entrega de insumos y periféricos.
  app.get('/api/deliveries', allow('admin', 'ti', 'rrhh'), wrap(async (req, res) =>
    res.json(await listDocs('deliveries', req.company, 'number'))))

  // Crea una hoja de entrega: descuenta stock y deja los movimientos.
  app.post('/api/deliveries', IT, wrap(async (req, res) => {
    const { items = [], notes } = req.body
    if (!Array.isArray(items) || !items.length) throw fail(400, 'Agregue al menos un artículo')
    if (items.length > 100) throw fail(400, 'Demasiados artículos en una hoja')
    const out = await tx(async run => {
      await run('select 1 from companies where id = $1 for update', [req.company]) // numeración sin choques
      const { area, person } = await recipient(run, req.company, req.body)
      const [{ n }] = await run('select coalesce(max(number), 0) + 1 as n from deliveries where company_id = $1', [req.company])
      const [sheet] = await run('insert into deliveries(company_id, number, area_id, person_id, snapshot) values ($1,$2,$3,$4,$5) returning *',
        [req.company, n, area.id, person?.id || null, '{}'])
      const head = person ? null : await areaHead(run, area)
      const lines = []
      for (const i of items) {
        const id = whole(i.id, 'Artículo'), qty = whole(i.qty, 'Cantidad')
        const [c] = await run('update consumables set stock = stock - $1 where id = $2 and company_id = $3 and stock >= $1 returning *', [qty, id, req.company])
        if (!c) throw fail(400, 'Stock insuficiente')
        await run(`insert into stock_moves(company_id, consumable_id, qty, person_id, area_id, delivery_id, cost_center_id, note, username)
          values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [req.company, id, -qty, person?.id || null, area.id, sheet.id, person?.cost_center_id || null, 'Entrega', req.user.username])
        lines.push({ name: c.name, category: c.category, unit: c.unit, qty })
      }
      const snapshot = { area: area.name, boss: head && { name: head.name, doc: head.doc, position: head.position }, person: person && { name: person.name, doc: person.doc, position: person.position },
        lines, notes: String(notes || '').trim().slice(0, 300), by: req.user.username, by_person: await author(run, req) }
      const [saved] = await run('update deliveries set snapshot = $1 where id = $2 returning *', [JSON.stringify(snapshot), sheet.id])
      await audit(req, 'Creó', 'Entregas', `N° ${n} · ${area.name}${person ? ' · ' + person.name : ''}`, [], run)
      return saved
    })
    res.json(out)
  }))
}
