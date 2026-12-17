// Perfiles de acceso: qué menús ve cada usuario y si puede crear/editar o eliminar en ellos.
// Un perfil nunca da más que el rol TI: lo exclusivo del administrador (usuarios, perfiles, configuración,
// respaldos, auditoría, reinicio, cuentas de envío y borrado definitivo) no se puede entregar aquí.
// Todo lo que no esté en RULES queda PROHIBIDO para un usuario con perfil.
import { q } from './db.js'
import { audit } from './audit.js'

// [id del menú, grupo, nombre, acciones posibles]: v = ver, c = crear y editar, d = eliminar o anular.
// Un módulo por menú del sistema: [id, grupo, nombre, acciones que admite].
export const MODULES = [
  ['panel', 'General', 'Panel', 'v'], ['reports', 'General', 'Reportes', 'v'],
  ['guides', 'Carga de activos y stock', 'Guías de ingreso', 'vcd'], ['manual', 'Carga de activos y stock', 'Ingreso manual', 'vcd'], ['initial', 'Carga de activos y stock', 'Stock inicial', 'vcd'],
  ['holdings', 'Asignaciones', 'Áreas y personas', 'v'], ['actas', 'Asignaciones', 'Actas', 'vcd'], ['deliveries', 'Asignaciones', 'Entrega de insumos', 'vcd'],
  ['assets', 'Activos y stock', 'Activos', 'vcd'], ['consumables', 'Activos y stock', 'Insumos', 'vcd'],
  ['tickets', 'Gestión TI', 'Tickets', 'vc'], ['articles', 'Gestión TI', 'Conocimiento', 'vcd'], ['trace', 'Gestión TI', 'Trazabilidad', 'v'], ['labels', 'Gestión TI', 'Etiquetas', 'vcd'],
  ['files', 'Gestión TI', 'Backups', 'vcd'], ['documents', 'Gestión TI', 'Libreta documental', 'vcd'],
  ['hosts', 'Redes', 'Hosts', 'vcd'], ['monitor', 'Redes', 'Monitoreo', 'v'], ['problems', 'Redes', 'Problemas', 'v'], 
  ['diagrams', 'Redes', 'Topologías', 'vcd'], ['switches', 'Redes', 'Switches', 'vcd'],
  ['netalerts', 'Administración', 'Alertas', 'v'],
  ['m_personas', 'Mantenedores', 'Gestión de personas', 'vcd'], ['m_costs', 'Mantenedores', 'Centros de costo y proveedores', 'vcd'],
  ['m_equipos', 'Mantenedores', 'Equipamiento TI', 'vcd'], ['m_vlans', 'Mantenedores', 'VLAN', 'vcd'], ['m_tickets', 'Mantenedores', 'Mesa de ayuda', 'vcd'], ['m_company', 'Mantenedores', 'Empresa: ubicaciones', 'vcd']
]

// Los tres menús de carga de activos.
const INTAKE = ['guides', 'manual', 'initial']
// Ids de las secciones de Mantenedores.
const PEOPLE = 'm_personas', COSTS = 'm_costs', EQUIP = 'm_equipos', VLANS = 'm_vlans', PLACES = 'm_company', DESK = 'm_tickets'
// Todas las secciones de Mantenedores.
const SECTIONS = [PEOPLE, COSTS, EQUIP, VLANS, PLACES, DESK]
// Quiénes pueden LEER las tablas de referencia (marcas, áreas, ubicaciones...): todo el que las usa en alguna pantalla.
const MASTER = [...SECTIONS, 'assets', ...INTAKE, 'actas', 'deliveries', 'labels', 'hosts', 'tickets', 'switches', 'documents', 'consumables']
// Menús de Redes.
const NET = ['hosts', 'monitor', 'problems', 'switches', 'diagrams']
// Crea una regla: qué módulos permiten escribir una ruta y cuáles permiten leerla (escribir incluye leer).
const rule = (write, read = write) => ({ write, read: [...new Set([...write, ...read])] })
// Tabla de referencia: la cambia solo su sección; la leen las pantallas que la usan.
// Regla de una tabla de referencia: la cambia solo su sección de Mantenedores y la leen las pantallas que la usan.
const master = section => rule([section], MASTER)

// Primer tramo de la ruta → qué módulos permiten leerla y cuáles cambiarla.
// Tabla de rutas: primer tramo de /api/... -> módulos que permiten leerla y cambiarla. Lo que no esté aquí queda PROHIBIDO para un usuario con perfil.
const RULES = {
  dashboard: rule([], ['panel']), reports: rule([], ['reports']),
  guides: rule(INTAKE), intake: rule(INTAKE),
  holdings: rule([], ['holdings', PEOPLE]),
  actas: rule(['actas'], ['assets']), 'acta-copies': rule([], ['actas']), accessories: rule([], ['actas', 'assets']),
  deliveries: rule(['deliveries']), trace: rule([], ['trace', 'actas', 'assets', 'deliveries']),
  assets: rule(['assets'], ['labels', 'documents', EQUIP, 'actas']), export: rule([], ['assets']),
  consumables: rule(['consumables', EQUIP], ['deliveries', 'actas', ...INTAKE]),
  people: rule([PEOPLE], ['holdings', 'actas', 'deliveries']),
  areas: rule([PEOPLE], ['holdings', 'actas', 'deliveries', 'assets', COSTS, ...INTAKE]),
  positions: master(PEOPLE), cost_centers: master(COSTS), suppliers: master(COSTS), locations: master(PLACES),
  asset_types: master(EQUIP), lists: master(EQUIP), list_options: master(EQUIP), ticket_categories: master(DESK), kb_categories: master(DESK), ticket_replies: rule([DESK], ['tickets']), 'helpdesk-sla': rule([DESK]),
  // Marcas y modelos también se crean desde las pantallas de ingreso.
  brands: rule([EQUIP, ...INTAKE], MASTER), models: rule([EQUIP, ...INTAKE], MASTER),
  vlans: rule([VLANS], ['hosts', 'switches']), hosts: rule(['hosts'], NET),
  helpdesk: rule(['tickets'], ['assets']), 'helpdesk-groups': rule([DESK], ['tickets']), articles: rule(['articles']), 'helpdesk-articles': rule(['tickets']), files: rule(['files']), documents: rule(['documents']),
  diagrams: rule(['diagrams'], NET), monitor: rule([], ['monitor']), alerts: rule([], NET), switches: rule(['switches']),
  'alert-settings': rule([], ['netalerts']), labels: rule(['labels']), 'label-sizes': rule(['labels'])
}
// Rutas propias de cualquier usuario (su cuenta), siempre permitidas.
const OWN = ['/me', '/logout', '/session/status', '/session/activity', '/password', '/profile']

// ¿Puede un usuario con estos permisos ejecutar este método sobre esta ruta? Lo usa el middleware de sesión.
export function permitted(method, path, perms) {
  const p = path.toLowerCase().replace(/\/+$/, '')
  if (OWN.includes(p) || p.startsWith('/2fa')) return true
  const parts = p.split('/').slice(1)
  const has = (modules, action) => modules.some(m => perms?.[m]?.includes(action))
  const get = method === 'GET' || method === 'HEAD'
  if (p === '/print') return method === 'POST' && has(['actas', 'labels'], 'v')
  // Nombres para las listas desplegables: basta con tener acceso a algún menú.
  if (get && parts.length === 2 && parts[1] === 'options') return Object.values(perms || {}).some(a => a.includes('v'))
  if (p === '/alert-settings/chats') return false
  const r = Object.hasOwn(RULES, parts[0]) ? RULES[parts[0]] : null
  if (!r) return false
  if (get) return has(r.read, 'v')
  return has(r.write, method === 'DELETE' || parts.at(-1) === 'void' ? 'd' : 'c')
}

// Deja solo módulos y acciones que existen; crear o eliminar implica ver.
// Valida un perfil: deja solo módulos y acciones que existen (crear o eliminar implica ver).
function clean(body) {
  const name = String(body?.name ?? '').trim()
  if (!name || name.length > 60) throw Object.assign(new Error('Indique el nombre del perfil (hasta 60 caracteres)'), { status: 400 })
  const perms = {}
  for (const [id, , , actions] of MODULES) {
    const asked = String(body.perms?.[id] ?? '')
    const got = [...actions].filter(a => asked.includes(a)).join('')
    if (got) perms[id] = got.includes('v') ? got : 'v' + got
  }
  if (!Object.keys(perms).length) throw Object.assign(new Error('Marque al menos un menú'), { status: 400 })
  return { name, perms }
}

// Rutas de Perfiles (solo administradores).
export function profileRoutes(app, wrap, allow, fail) {
  const ADMIN = allow('admin')
  const summary = perms => MODULES.filter(m => perms[m[0]]).map(m => `${m[2]} (${perms[m[0]]})`).join(', ')
  const find = async req => {
    const [p] = await q('select id, name, perms from profiles where id = $1 and company_id = $2', [Number(req.params.id) || 0, req.company])
    if (!p) throw fail(404, 'No existe')
    return p
  }
  const unique = async (req, name, id) => {
    if ((await q('select 1 from profiles where company_id = $1 and lower(name) = lower($2) and id <> $3', [req.company, name, id])).length) throw fail(400, 'Ya hay un perfil con ese nombre')
  }
  // Lista de perfiles con la cantidad de usuarios de cada uno y el catálogo de módulos.
  app.get('/api/profiles', ADMIN, wrap(async (req, res) => res.json({
    modules: MODULES,
    profiles: await q('select p.id, p.name, p.perms, (select count(*)::int from users u where u.profile_id = p.id) as users from profiles p where p.company_id = $1 order by p.name', [req.company])
  })))
  // Crea un perfil.
  app.post('/api/profiles', ADMIN, wrap(async (req, res) => {
    const { name, perms } = clean(req.body)
    await unique(req, name, 0)
    await q('insert into profiles(company_id, name, perms) values ($1,$2,$3)', [req.company, name, JSON.stringify(perms)])
    await audit(req, 'Creó', 'Perfiles', name, [{ field: 'Accesos', before: '', after: summary(perms) }])
    res.json({ ok: true })
  }))
  // Modifica un perfil (queda en la auditoría el antes y el después).
  app.put('/api/profiles/:id', ADMIN, wrap(async (req, res) => {
    const old = await find(req), { name, perms } = clean(req.body)
    await unique(req, name, old.id)
    await q('update profiles set name = $1, perms = $2 where id = $3', [name, JSON.stringify(perms), old.id])
    await audit(req, 'Modificó', 'Perfiles', name, [{ field: 'Accesos', before: summary(old.perms), after: summary(perms) }])
    res.json({ ok: true })
  }))
  // Elimina un perfil que ningún usuario esté usando.
  app.delete('/api/profiles/:id', ADMIN, wrap(async (req, res) => {
    const old = await find(req)
    if ((await q('select 1 from users where profile_id = $1', [old.id])).length) throw fail(400, 'Hay usuarios con este perfil: cámbieles el rol antes de eliminarlo')
    await q('delete from profiles where id = $1', [old.id])
    await audit(req, 'Eliminó', 'Perfiles', old.name, [{ field: 'Accesos', before: summary(old.perms), after: '' }])
    res.json({ ok: true })
  }))
}
