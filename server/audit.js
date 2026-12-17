// Auditoría: movimientos sobre los datos y eventos de sesión. Solo se agregan filas, nunca se editan.
import { q } from './db.js'
import { entities, display } from './entities.js'

// Los registros de auditoría (movimientos y sesiones) se conservan 90 días.
// La trazabilidad de los equipos (asset_events) no se toca: es su historial.
export const RETENTION_DAYS = 90

// Elimina los registros de auditoría y de sesiones más viejos que RETENTION_DAYS.
export async function purgeLogs() {
  for (const table of ['audit_log', 'session_log'])
    await q(`delete from ${table} where at < now() - make_interval(days => $1)`, [RETENTION_DAYS])
}

// IP real del cliente tomada del socket (no de cabeceras que pueden falsificarse).
export const clientIp = req => (req.socket.remoteAddress || '').replace(/^::ffff:/, '')

// Resume el user-agent en "navegador · sistema" para mostrarlo en el historial de sesiones.
export function browser(ua = '') {
  const name = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Otro'
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'otro sistema'
  return `${name} en ${os}`
}

// Anota un movimiento: quién, qué acción, en qué módulo, sobre qué registro y qué campos cambiaron.
export const audit = (req, action, module, record, changes = [], run = q) =>
  run('insert into audit_log(company_id, username, action, module, record, changes) values ($1,$2,$3,$4,$5,$6)',
    [req.company, req.user.username, action, module, String(record ?? '').slice(0, 200), JSON.stringify(changes)])

// Anota un evento de sesión (inicio, cierre, fallo de ingreso...).
export const sessionEvent = (req, username, event, detail = null) =>
  q('insert into session_log(username, event, detail, ip) values ($1,$2,$3,$4) returning id',
    [String(username ?? '').slice(0, 60), event, detail, clientIp(req)])

// Convierte el valor de un campo en texto legible para la auditoría (resuelve referencias a otras tablas).
async function text(field, value) {
  if (value === null || value === undefined || value === '') return ''
  if (field.type === 'ref') {
    const [row] = await q(`select ${display[field.to]} as text from ${field.to} where id = $1`, [value])
    return row?.text ?? `#${value}`
  }
  if (field.type === 'ids') {
    if (!value.length) return ''
    const rows = await q(`select ${display[field.to]} as text from ${field.to} where id = any($1::int[]) order by 1`, [value])
    return rows.map(r => r.text).join(', ').slice(0, 200)
  }
  if (field.type === 'form') {
    const names = new Map((await q('select id, name from lists')).map(l => [l.id, l.name]))
    return value.map(i => (i.list_id ? names.get(i.list_id) : i.label) + (i.required ? ' *' : '')).join(', ').slice(0, 400)
  }
  if (field.type === 'attrs') {
    const ids = Object.entries(value).filter(([k]) => !k.startsWith('f')).map(([, v]) => v)
    const written = Object.entries(value).filter(([k]) => k.startsWith('f')).map(([, v]) => v)
    if (!ids.length) return written.join('; ').slice(0, 400)
    const rows = await q("select l.name || ': ' || o.name as text from list_options o join lists l on l.id = o.list_id where o.id = any($1::int[]) order by 1", [ids])
    return [...rows.map(r => r.text), ...written].join('; ').slice(0, 400)
  }
  if (field.type === 'accs') return value.join(', ').slice(0, 300)
  if (field.type === 'bool') return value ? 'Sí' : 'No'
  return String(value).slice(0, 200)
}

// Nombre con que se identifica un registro en el historial.
const recordName = row => row.code && !row.name ? row.code : row.name || row.title || row.hostname || row.port || `#${row.id}`

// Compara el antes y el después de un registro de un módulo CRUD.
export async function auditRow(req, action, entity, before, after) {
  const def = entities[entity]
  const changes = []
  for (const field of def.fields) {
    const [a, b] = [before?.[field.name], after?.[field.name]]
    if (JSON.stringify(a ?? '') === JSON.stringify(b ?? '')) continue
    const change = { field: field.label, before: await text(field, a), after: await text(field, b) }
    if (change.before !== change.after) changes.push(change)
  }
  if (action === 'Modificó' && !changes.length) return
  await audit(req, action, def.label, recordName(after || before), changes)
}

// Consulta con filtros para la pantalla de auditoría.
export async function search(table, query, columns, searchable, { company, date = 'at', order = 'id desc' } = {}) {
  const where = [], params = []
  const add = (sql, value) => { params.push(value); where.push(sql.replaceAll('?', '$' + params.length)) }
  if (company) add('company_id = ?', company)
  for (const column of columns) if (query[column]) add(`${column} = ?`, String(query[column]))
  // «#123» busca por ID exacto.
  const id = String(query.q || '').trim().match(/^#(\d{1,9})$/)?.[1]
  if (id) add('id = ?', Number(id))
  else if (query.q) add(`(${searchable.map(c => `coalesce(${c}, '')`).join(" || ' ' || ")}) ilike ?`, `%${String(query.q).replace(/[\\%_]/g, '\\$&')}%`)
  if (query.from) add(`${date} >= ?::date`, String(query.from))
  if (query.to) add(`${date} < ?::date + interval '1 day'`, String(query.to))
  // Páginas de 25 o 50 filas.
  const size = Number(query.size) === 50 ? 50 : 25
  const filter = where.length ? 'where ' + where.join(' and ') : ''
  const [{ total }] = await q(`select count(*)::int as total from ${table} ${filter}`, params)
  const pages = Math.max(1, Math.ceil(total / size))
  const page = Math.min(pages, Math.max(1, Math.floor(Number(query.page)) || 1))
  const rows = await q(`select * from ${table} ${filter} order by ${order} limit ${size} offset ${(page - 1) * size}`, params)
  const options = {}
  for (const column of columns)
    options[column] = (await q(`select distinct ${column} as v from ${table} where ${column} is not null ${company ? 'and company_id = $1' : ''} order by 1`, company ? [company] : [])).map(r => r.v)
  return { rows, options, total, page, size, pages }
}
