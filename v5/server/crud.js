// CRUD genérico: un solo conjunto de rutas (/api/:entity) atiende todos los módulos descritos en entities.js.
// Aquí se validan los datos según los campos de cada módulo, se aplican las reglas propias de algunos módulos
// (personas, proveedores, equipos...), se limita lo que ve cada rol y se deja auditoría de cada cambio.
import express from 'express'
import { q } from './db.js'
import { fail } from './auth.js'
import { entities, display } from './entities.js'
import { audit, auditRow } from './audit.js'
import { revoke } from './auth.js'
import { cleanAccessories } from './accessories.js'

// Router de Express montado en /api (después del middleware de sesión).
export const crud = express.Router()
// Admin y TI ven y editan todo; los demás roles quedan limitados por scope().
const isStaff = u => ['admin', 'ti'].includes(u.role)

// Personas de las áreas (y subáreas) que dirige un jefe.
// Consulta recursiva: las personas de las áreas (y subáreas) que dirige un jefe.
export const teamSql = `with recursive t as (
  select id from areas where manager_id = $2 and company_id = $1
  union select a.id from areas a join t on a.parent_id = t.id)
  select id from people where company_id = $1 and (area_id in (select id from t) or id = $2)`

// Comprueba que el id referenciado exista y sea de la misma empresa (evita enlazar datos de otra empresa).
export async function checkRef(table, id, company, label, run = q) {
  if (id == null) return
  const [row] = await run(`select 1 from ${table} where id = $1 and company_id = $2`, [id, company])
  if (!row) throw fail(400, `${label}: referencia inválida`)
}

// Datos pedidos por un tipo de equipo, en orden.
// Valida el formulario de datos que pide un tipo de equipo (lista, texto, obligatorio...).
async function cleanForm(value, company, run) {
  if (!Array.isArray(value) || value.length > 60) throw fail(400, 'Formulario inválido')
  const out = []
  for (const item of value) {
    if (!item || typeof item !== 'object') throw fail(400, 'Formulario inválido')
    const base = { kind: item.kind, required: !!item.required }
    if (item.kind === 'list') {
      await checkRef('lists', Number(item.list_id), company, 'Lista', run)
      if (!item.list_id) throw fail(400, 'Formulario: falta la lista')
      out.push({ ...base, key: String(Number(item.list_id)), list_id: Number(item.list_id) })
    } else {
      const label = String(item.label ?? '').trim().slice(0, 80)
      if (!['text', 'number', 'date', 'bool'].includes(item.kind) || !label || !/^f[a-z0-9]{1,20}$/.test(item.key)) throw fail(400, 'Formulario: dato inválido')
      out.push({ ...base, key: item.key, label, unit: item.kind === 'number' ? String(item.unit ?? '').trim().slice(0, 20) : '' })
    }
  }
  if (new Set(out.map(i => i.key)).size !== out.length) throw fail(400, 'Formulario: hay datos repetidos')
  return out
}

// Datos del equipo: { id de lista: id de opción } o { clave del dato: valor escrito }.
// Valida las características de un equipo contra las listas y datos de su tipo.
async function cleanAttrs(value, company, run) {
  const out = {}
  for (const [list, option] of Object.entries(value)) {
    if (option === '' || option === null || option === undefined || option === false) continue
    if (/^f[a-z0-9]{1,20}$/.test(list)) {
      out[list] = String(option).trim().slice(0, 200)
      continue
    }
    const [row] = await run('select 1 from list_options where id = $1 and list_id = $2 and company_id = $3', [Number(option), Number(list), company])
    if (!row) throw fail(400, 'Listas: opción inválida')
    out[Number(list)] = Number(option)
  }
  return out
}

// Exige las características que el tipo de equipo marca como obligatorias.
async function requireAttrs(typeId, attrs, company) {
  const [type] = await q('select form from asset_types where id = $1 and company_id = $2', [typeId, company])
  for (const item of type?.form || []) {
    if (!item.required || item.kind === 'bool' || attrs[item.key]) continue
    const [list] = item.list_id ? await q('select name from lists where id = $1', [item.list_id]) : []
    throw fail(400, `Falta: ${list?.name ?? item.label}`)
  }
}

// Toma del cuerpo de la petición solo los campos del módulo, los convierte al tipo correcto y rechaza lo inválido.
async function clean(def, body, req, run = q) {
  const out = {}
  for (const f of def.fields) {
    if (f.readonly || (f.staff && !isStaff(req.user)) || !(f.name in body)) continue
    let v = body[f.name]
    if (v === '' || v === undefined) v = null
    if (v !== null) {
      if (f.type === 'ids') {
        v = [...new Set([].concat(v).map(Number))]
        const [{ n }] = await run(`select count(*)::int as n from ${f.to} where company_id = $1 and id = any($2::int[])`, [req.company, v])
        if (n !== v.length) throw fail(400, `${f.label}: referencia inválida`)
      } else if (f.type === 'attrs') v = await cleanAttrs(v, req.company, run)
      else if (f.type === 'form') v = JSON.stringify(await cleanForm(v, req.company, run))
      else if (f.type === 'number' || f.type === 'ref') {
        v = Number(v)
        if (!Number.isInteger(v)) throw fail(400, `${f.label}: número inválido`)
      } else if (f.type === 'bool') v = !!v
      else if (f.type === 'accs') v = cleanAccessories(v, fail)
      else v = String(v).trim() || null
    }
    if (f.type === 'color' && v !== null && !/^#[0-9a-f]{6}$/i.test(v)) throw fail(400, `${f.label}: color inválido`)
    if (f.type === 'select' && v !== null && !f.options.includes(v)) throw fail(400, `${f.label}: valor inválido`)
    if (f.type === 'ref') await checkRef(f.to, v, req.company, f.label, run)
    if (v === null && (f.default !== undefined || ['bool', 'ids', 'attrs', 'form', 'accs'].includes(f.type))) continue
    out[f.name] = v
  }
  return out
}

// Busca la definición del módulo pedido en la URL y comprueba que el rol pueda leerlo o escribirlo.
function def(req) {
  const d = Object.hasOwn(entities, req.params.entity) && entities[req.params.entity]
  if (!d) throw fail(404, 'Módulo no existe')
  const allowed = req.method === 'GET' ? d.read : d.write
  if (!allowed.includes(req.user.role)) throw fail(403, 'Sin permiso')
  return d
}

// Restricciones de filas según el rol.
// Punto único donde limitar las filas visibles según el rol. Hoy devuelve '' (sin restricción) porque el acceso por rol
// ya se decide en def() con los permisos de entities.js; se deja aquí para agregar filtros por fila sin tocar las rutas.
function scope(entity, user) {
  if (isStaff(user)) return ''
  return ''
}

// Envuelve un manejador async para que sus errores lleguen al manejador general de errores.
const wrap = fn => (req, res, next) => fn(req, res).catch(next)

// Lista los registros del módulo (ya filtrados por empresa y por el alcance del rol).
crud.get('/:entity', wrap(async (req, res) => {
  def(req)
  const t = req.params.entity
  const rows = await q(`select * from ${t} where company_id = $1${scope(t, req.user)} order by id desc`, [req.company])
  // Un equipo está donde está quien lo tiene; sin asignar, lo tiene TI.
  if (t === 'assets') {
    const places = new Map((await q('select id, location from people where company_id = $1', [req.company])).map(p => [p.id, p.location]))
    const areas = new Map((await q('select id, name from areas where company_id = $1', [req.company])).map(a => [a.id, a.name]))
    for (const a of rows) a.location = a.person_id ? places.get(a.person_id) || null : a.status === 'asignado' ? areas.get(a.owner_area_id) || null : 'TI'
  }
  res.json(rows)
}))

// id -> texto, para los combos y columnas de referencia.
// Lista corta id -> texto para combos y columnas que referencian este módulo.
crud.get('/:entity/options', wrap(async (req, res) => {
  const t = req.params.entity
  if (!Object.hasOwn(display, t)) throw fail(404, 'Sin opciones')
  let where = ''
  const own = t === 'assets' || t === 'people'
  if (!own && !entities[t].read.includes(req.user.role)) return res.json([])
  if (!isStaff(req.user) && req.user.role !== 'rrhh') {
    if (t === 'assets') where = ` and person_id = ${Number(req.user.person_id) || 0}`
    else if (t === 'people') where = ` and id = ${Number(req.user.person_id) || 0}`
  }
  res.json(await q(`select id, ${display[t]} as text from ${t} where company_id = $1${where} order by 2`, [req.company]))
}))

// RUT chileno: valida el dígito verificador y lo deja como 12.345.678-5.
// Valida un RUT chileno (dígito verificador) y lo devuelve con formato 12.345.678-5.
export function formatRut(value) {
  const raw = value.replace(/[.\s-]/g, '').toUpperCase()
  if (raw === 'PENDIENTE') return null
  if (!/^\d{6,8}[0-9K]$/.test(raw)) throw fail(400, 'RUT inválido')
  const body = raw.slice(0, -1)
  const sum = [...body].reverse().reduce((t, d, i) => t + Number(d) * (2 + i % 6), 0)
  const check = 11 - sum % 11
  if (raw.slice(-1) !== (check === 11 ? '0' : check === 10 ? 'K' : String(check))) throw fail(400, 'RUT inválido: revise el dígito verificador')
  return body.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + '-' + raw.slice(-1)
}

// Reglas de personas: RUT válido y único, fechas coherentes, nombre completo y estado de vinculación.
async function preparePerson(data, req, before) {
  if (data.doc) data.doc = formatRut(data.doc)
  if (data.doc) {
    const [other] = await q('select name from people where company_id = $1 and doc = $2 and id <> $3', [req.company, data.doc, before?.id || 0])
    if (other) throw fail(400, `Ese RUT ya está registrado (${other.name})`)
  }
  if (data.location_id) data.location = (await q(`select ${display.locations} as name from locations where id = $1`, [data.location_id]))[0].name
  else if ('location_id' in data) data.location = null
  const person = { ...before, ...data }
  if (person.birth_date && new Date(person.birth_date) > new Date()) throw fail(400, 'La fecha de nacimiento no puede ser futura')
  if (person.birth_date && person.hire_date && person.hire_date <= person.birth_date)
    throw fail(400, 'La fecha de ingreso debe ser posterior a la de nacimiento')
  if (person.termination_date && person.hire_date && person.termination_date < person.hire_date)
    throw fail(400, 'La desvinculación no puede ser anterior al ingreso')
  if (data.status) data.active = data.status !== 'desvinculado'
  if (person.first_names || person.last_names) data.name = [person.first_names, person.last_names].filter(Boolean).join(' ')
}

// El RUT identifica al proveedor: validado y sin repetir. El ID interno es libre, para cruzar con otros sistemas.
// Reglas de proveedores: RUT válido y sin repetir.
async function prepareSupplier(data, req, before) {
  if (data.rut) data.rut = formatRut(data.rut)
  if (before && 'rut' in data && !data.rut) throw fail(400, 'Falta: RUT')
  for (const [key, label] of [['rut', 'Ese RUT'], ['code', 'Ese ID interno']]) {
    if (!data[key]) continue
    const [other] = await q(`select name from suppliers where company_id = $1 and ${key} = $2 and id <> $3`, [req.company, data[key], before?.id || 0])
    if (other) throw fail(400, `${label} ya está registrado (${other.name})`)
  }
}

// Marca, modelo y ubicación se copian del mantenedor para que actas y etiquetas los lean directo.
// Copia marca, modelo y ubicación desde los mantenedores para que actas y etiquetas los lean directo.
async function prepareAsset(data, run) {
  if (data.model_id) {
    const [m] = await run('select m.name, m.specs, b.name as brand from models m join brands b on b.id = m.brand_id where m.id = $1', [data.model_id])
    data.brand = m.brand
    data.model = m.name
  }
  if (data.location_id) data.location = (await run(`select ${display.locations} as name from locations where id = $1`, [data.location_id]))[0].name
}

// Preparación previa a crear un registro según su módulo (personas, proveedores, equipos).
async function beforeCreate(entity, data, req, run) {
  if (entity === 'people') await preparePerson(data, req)
  if (entity === 'suppliers') await prepareSupplier(data, req)
  if (entity === 'assets') {
    await prepareAsset(data, run)
    if (data.model_id && !data.specs) {
      const [m] = await run('select specs from models where id = $1', [data.model_id])
      if (m.specs) data.specs = m.specs
    }
    const [type] = await run('select * from asset_types where id = $1', [data.type_id])
    if (!type) throw fail(400, 'Falta: Tipo')
    if (!data.code) {
      const [{ n }] = await run("select nextval(pg_get_serial_sequence('assets', 'id')) as n")
      data.id = Number(n)
      data.code = `${type.prefix}-${String(n).padStart(5, '0')}`
    }
    if (!data.renewal_date && data.purchase_date && type.renewal_months) {
      const [{ d }] = await run('select ($1::date + make_interval(months => $2))::date as d', [data.purchase_date, type.renewal_months])
      data.renewal_date = d
    }
  }
}

// Agrega un movimiento al historial de trazabilidad de un equipo.
export async function addEvent(run, req, assetId, kind, detail, personId = null) {
  await run('insert into asset_events(company_id, asset_id, kind, detail, person_id, username) values ($1,$2,$3,$4,$5,$6)',
    [req.company, assetId, kind, detail, personId, req.user.username])
}

// Nombres que no pueden repetirse: por modulo, la columna que se compara y las columnas que definen "donde" (la misma marca, la misma lista...).
// Se compara sin distinguir mayusculas ni espacios de mas: "iPhone", "Iphone" y " iphone  " son el mismo nombre.
const UNIQUE = {
  brands: { col: 'name', label: 'La marca', within: [] },
  models: { col: 'name', label: 'El modelo', within: ['brand_id'] },
  asset_types: { col: 'name', label: 'El tipo de equipo', within: [] },
  areas: { col: 'name', label: 'El área', within: ['parent_id'] },
  positions: { col: 'name', label: 'El cargo', within: ['area_id'] },
  cost_centers: { col: 'name', label: 'El centro de costo', within: [] },
  suppliers: { col: 'name', label: 'El proveedor', within: [] },
  locations: { col: 'name', label: 'La ubicación', within: ['parent_id'] },
  lists: { col: 'name', label: 'La lista', within: [] },
  list_options: { col: 'name', label: 'La opción', within: ['list_id'] },
  ticket_categories: { col: 'name', label: 'La categoría', within: ['parent_id'] },
  kb_categories: { col: 'name', label: 'La categoría', within: ['parent_id'] },
}
// Texto normalizado para comparar (minusculas y espacios simples).
const norm = v => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase()

// Impide crear o renombrar un registro con un nombre que ya existe en el mismo lugar.
// "before" es el registro actual al editar: si no cambio nombre ni lugar no se revisa (asi no se bloquean datos antiguos repetidos).
async function ensureUnique(entity, data, req, before = null, run = q) {
  const rule = UNIQUE[entity]
  if (!rule) return
  const next = { ...(before || {}), ...data }
  const watched = [rule.col, ...rule.within]
  if (before && !watched.some(k => k in data && String(data[k] ?? '') !== String(before[k] ?? ''))) return
  if (next[rule.col] == null) return
  const params = [req.company, norm(next[rule.col])]
  const where = rule.within.map(k => { params.push(next[k] ?? null); return `${k} is not distinct from $${params.length}` })
  if (before) { params.push(before.id); where.push(`id <> $${params.length}`) }
  const [dup] = await run(`select ${rule.col} as name from ${entity} where company_id = $1
    and lower(regexp_replace(btrim(${rule.col}), '\\s+', ' ', 'g')) = $2 ${where.map(w => 'and ' + w).join(' ')} limit 1`, params)
  if (dup) throw fail(400, `${rule.label} "${dup.name}" ya existe${rule.within.length ? ' en este mismo lugar' : ''}`)
}

// Crea un registro validando, auditando y (en equipos) dejando el evento de alta.
export async function createRow(entity, body, req, run = q) {
  const d = entities[entity]
  const data = await clean(d, body, req, run)
  await beforeCreate(entity, data, req, run)
  await ensureUnique(entity, data, req, null, run)
  for (const f of d.fields) if (f.required && data[f.name] == null && f.default === undefined) throw fail(400, `Falta: ${f.label}`)
  const keys = ['company_id', ...Object.keys(data)]
  const [row] = await run(`insert into ${entity}(${keys}) values (${keys.map((_, i) => '$' + (i + 1))}) returning *`,
    [req.company, ...Object.values(data)])
  if (entity === 'assets') await addEvent(run, req, row.id, 'alta', 'Equipo registrado')
  return row
}

// Crea un registro del módulo.
crud.post('/:entity', wrap(async (req, res) => {
  // Un equipo solo entra al inventario con un ingreso, para que quede constancia de su origen.
  if (req.params.entity === 'assets') throw fail(400, 'Los equipos se ingresan desde Carga de activos y stock')
  def(req)
  if (req.params.entity === 'assets' && req.body.attrs) await requireAttrs(Number(req.body.type_id), req.body.attrs, req.company)
  const row = await createRow(req.params.entity, req.body, req)
  await auditRow(req, 'Creó', req.params.entity, null, row)
  res.json(row)
}))

// Modifica un registro: valida, impide ciclos en jerarquías, aplica las reglas del módulo y audita el antes y el después.
crud.put('/:entity/:id', wrap(async (req, res) => {
  const d = def(req)
  const t = req.params.entity
  const id = Number(req.params.id)
  const data = await clean(d, req.body, req)
  if (t === 'assets' && !data.code) delete data.code
  for (const f of d.fields) if (f.required && f.name in data && data[f.name] == null) throw fail(400, `Falta: ${f.label}`)
  const up = t === 'people' ? 'boss_id' : 'parent_id'
  if (data[up] != null) {
    // evita ciclos en la jerarquía
    const [loop] = await q(`with recursive up as (select id, ${up} from ${t} where id = $1
      union select p.id, p.${up} from ${t} p join up on p.id = up.${up}) select 1 from up where id = $2`, [data[up], id])
    if (loop) throw fail(400, 'La jerarquía no puede contener ciclos')
  }
  const [before] = await q(`select * from ${t} where id = $1 and company_id = $2${scope(t, req.user)}`, [id, req.company])
  if (!before) throw fail(404, 'No existe')
  await ensureUnique(t, data, req, before)
  if (t === 'assets' && before.status === 'asignado' && data.status && data.status !== before.status)
    throw fail(400, 'El equipo está asignado: genere un acta de devolución primero')
  if (t === 'assets' && data.status === 'asignado' && before.status !== 'asignado')
    throw fail(400, 'Para asignar genere un acta de entrega')
  if (t === 'assets' && before.status === 'baja' && data.status && data.status !== 'baja' && before.guide_id
    && (await q('select 1 from guides where id = $1 and voided_at is not null', [before.guide_id])).length)
    throw fail(400, 'Su ingreso fue anulado: ingrese el equipo nuevamente')
  if (t === 'assets' && before.status === 'asignado' && data.owner_area_id !== undefined && Number(data.owner_area_id) !== Number(before.owner_area_id))
    throw fail(400, 'El equipo está asignado: para cambiarlo de área genere las actas')
  if (t === 'people') await preparePerson(data, req, before)
  if (t === 'suppliers') await prepareSupplier(data, req, before)
  if (t === 'assets' && data.attrs) await requireAttrs(data.type_id ?? before.type_id, data.attrs, req.company)
  // Si se quita el modelo, se quitan también la marca y el modelo copiados de él.
  if (t === 'assets' && data.model_id === null && before.model_id) Object.assign(data, { brand: null, model: null })
  if (t === 'assets' && data.location_id === null && before.location_id) data.location = null
  if (t === 'assets') await prepareAsset(data, q)
  const keys = Object.keys(data)
  if (!keys.length) return res.json(before)
  const [row] = await q(`update ${t} set ${keys.map((k, i) => `${k} = $${i + 2}`)} where id = $1 returning *`, [id, ...Object.values(data)])
  await auditRow(req, 'Modificó', t, before, row)
  if (t === 'people' && row.status === 'desvinculado' && before.status !== 'desvinculado') await offboard(row, req)
  // Si cambia una ubicación (nombre o dependencia), se actualiza el texto en los equipos.
  if (t === 'locations') for (const table of ['assets', 'people'])
    await q(`update ${table} set location = ${display.locations} from locations where locations.id = ${table}.location_id and ${table}.company_id = $1`, [req.company])
  if (t === 'assets') {
    const changes = keys.filter(k => JSON.stringify(before[k] ?? '') !== JSON.stringify(row[k] ?? ''))
      .map(k => d.fields.find(f => f.name === k).label)
    if (changes.length) await addEvent(q, req, id, 'cambio', 'Se modificó: ' + changes.join(', '))
  }
  res.json(row)
}))

// Quien se desvincula pierde el acceso al sistema. Nunca el propio usuario ni el último administrador.
// Al desvincular a una persona se desactivan sus usuarios (nunca el propio ni el último administrador).
async function offboard(person, req) {
  const accounts = await q(`update users u set active = false where u.person_id = $1 and u.active and u.id <> $2
      and (u.role <> 'admin' or exists (select 1 from users x where x.role = 'admin' and x.active and x.id <> u.id and x.person_id is distinct from $1))
    returning id, username`, [person.id, req.user.id])
  for (const u of accounts) {
    await revoke(u.id, '')
    await audit(req, 'Modificó', 'Usuarios', u.username, [{ field: 'Activo', before: 'Sí', after: 'No (persona desvinculada)' }])
  }
}

// Lo que ya tiene historia no se borra: se perdería quién recibió qué.
// Qué registros no se pueden borrar porque ya tienen historia (quién recibió qué).
const HISTORY = {
  areas: ["select 1 from assets where owner_area_id = $1 and status = 'asignado'", 'El área tiene equipos asignados: genere primero las devoluciones'],
  assets: ["select 1 from asset_events where asset_id = $1 and kind in ('entrega', 'devolucion', 'renovacion', 'anulación')", 'El equipo tiene actas: márquelo como «baja» en vez de eliminarlo'],
  consumables: ['select 1 from stock_moves where consumable_id = $1', 'El artículo tiene movimientos: desactívelo en vez de eliminarlo'],
  people: [`select 1 from actas where person_id = $1 union all select 1 from stock_moves where person_id = $1
    union all select 1 from users where person_id = $1`, 'La persona tiene historial o un usuario: márquela como «desvinculado»']
}
// Lanza error si el registro tiene historia asociada.
async function keepHistory(entity, id) {
  const [sql, message] = HISTORY[entity] || []
  if (sql && (await q(sql, [id])).length) throw fail(400, message)
}

// Elimina un registro (si no tiene historia) y audita la eliminación.
crud.delete('/:entity/:id', wrap(async (req, res) => {
  def(req)
  const t = req.params.entity
  if (!isStaff(req.user) && req.user.role !== 'rrhh') throw fail(403, 'Sin permiso')
  if (t === 'assets') {
    const [a] = await q('select status from assets where id = $1 and company_id = $2', [Number(req.params.id), req.company])
    if (a?.status === 'asignado') throw fail(400, 'El equipo está asignado: genere un acta de devolución primero')
  }
  const id = Number(req.params.id)
  // Cada quien borra solo lo que puede ver (p. ej. RR.HH. no borra tickets ajenos).
  const [visible] = await q(`select 1 from ${t} where id = $1 and company_id = $2${scope(t, req.user)}`, [id, req.company])
  if (!visible) throw fail(404, 'No existe')
  await keepHistory(t, id)
  if (t === 'list_options') {
    const [used] = await q('select 1 from assets a join list_options o on o.id = $1 where a.company_id = $2 and a.attrs->>(o.list_id::text) = o.id::text', [id, req.company])
    if (used) throw fail(400, 'Hay equipos que usan esta opción')
  }
  if (t === 'lists') {
    const [used] = await q('select 1 from assets where company_id = $2 and attrs->>($1::text) is not null', [String(id), req.company])
    if (used) throw fail(400, 'Hay equipos que usan esta lista')
  }
  const [gone] = await q(`delete from ${t} where id = $1 and company_id = $2 returning *`, [Number(req.params.id), req.company])
  // Una lista eliminada deja de pedirse en los formularios.
  if (gone && t === 'lists') await q("update asset_types set form = coalesce((select jsonb_agg(e.item order by e.n) from jsonb_array_elements(form) with ordinality e(item, n) where e.item->>'key' <> $1), '[]') where company_id = $2", [String(id), req.company])
  if (gone) await auditRow(req, 'Eliminó', t, gone, null)
  res.json({ ok: true })
}))
