// Usuarios del sistema. Cambiar sus permisos, su clave o su vigencia, o eliminarlo, cierra sus sesiones abiertas.
import { q } from './db.js'
import { fail, allow, newPasswordHash, confirmPassword, revoke } from './auth.js'
import { audit, sessionEvent } from './audit.js'
import { checkRef, formatRut } from './crud.js'

// Roles del sistema.
const ROLES = ['admin', 'ti', 'rrhh', 'jefe', 'usuario', 'lectura']
// Recorta y limpia un texto; vacío pasa a null.
const TEXT = (v, max) => String(v ?? '').trim().slice(0, max) || null
// Nombres legibles de los campos para la auditoría.
const LABELS = { local_only: 'Solo desde el servidor', first_names: 'Nombres', last_name: 'Primer apellido', second_last_name: 'Segundo apellido', rut: 'RUT', email: 'Correo', phone_code: 'Código de país', phone: 'Teléfono', valid_until: 'Vigente hasta', role: 'Rol', profile_id: 'Perfil', active: 'Activo', person_id: 'Persona vinculada' }
// Si cambia alguno de estos (o la clave), el usuario tiene que volver a ingresar.
// Campos que afectan el acceso: si cambian, se cierran las sesiones del usuario.
const ACCESS = ['role', 'profile_id', 'active', 'person_id', 'valid_until', 'local_only']
// Columnas que se devuelven de un usuario (nunca el hash de la clave).
const FIELDS = `id, username, role, person_id, active, first_names, last_name, second_last_name, rut, email, phone_code, phone, valid_until::text as valid_until,
  coalesce(valid_until < current_date, false) as expired,
  profile_id, (select name from profiles p where p.id = users.profile_id) as profile, tg_required, tg_2fa, (tg_chat_id is not null) as tg_linked, local_only`

// Valida y arma los datos de un usuario (rol, perfil, vigencia, persona vinculada).
async function clean(body, id, company) {
  if (!ROLES.includes(body.role)) throw fail(400, 'Rol inválido')
  await checkRef('people', body.person_id || null, company, 'Persona')
  // Un administrador no lleva perfil. Con perfil, el rol guardado es el mínimo (usuario).
  const profile = body.role === 'admin' ? null : Number(body.profile_id) || null
  if (profile && !(await q('select 1 from profiles where id = $1 and company_id = $2', [profile, company])).length) throw fail(400, 'Perfil no válido')
  const u = {
    profile_id: profile, role: profile ? 'usuario' : body.role, person_id: Number(body.person_id) || null, active: body.active !== false,
    first_names: TEXT(body.first_names, 80), last_name: TEXT(body.last_name, 60), second_last_name: TEXT(body.second_last_name, 60), rut: null,
    email: TEXT(body.email, 120)?.toLowerCase() ?? null, phone_code: null, phone: TEXT(body.phone, 30),
    valid_until: TEXT(body.valid_until, 10), local_only: !!body.local_only
  }
  if (TEXT(body.rut, 20)) u.rut = formatRut(String(body.rut))
  if (u.rut && (await q('select 1 from users where rut = $1 and id <> $2', [u.rut, id])).length) throw fail(400, 'Ya hay un usuario con ese RUT')
  if (u.email && !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(u.email)) throw fail(400, 'El correo no es válido')
  if (u.phone) {
    u.phone = u.phone.replace(/[\s().-]/g, '')
    if (!/^\d{6,15}$/.test(u.phone)) throw fail(400, 'El teléfono debe tener solo números (6 a 15), sin el código de país')
    u.phone_code = String(body.phone_code || '+56')
    if (!/^\+\d{1,4}$/.test(u.phone_code)) throw fail(400, 'Código de país no válido')
  }
  if (u.valid_until && (!/^\d{4}-\d{2}-\d{2}$/.test(u.valid_until) || Number.isNaN(Date.parse(u.valid_until)))) throw fail(400, 'Fecha de vigencia no válida')
  return u
}

// Siempre debe quedar un administrador que no caduque: si no, nadie podría volver a entrar.
// Impide dejar el sistema sin ningún administrador activo.
async function keepAnAdmin(id, next) {
  if (next && next.role === 'admin' && next.active && !next.valid_until) return
  if (!(await q("select 1 from users where role = 'admin' and active and valid_until is null and id <> $1", [id])).length)
    throw fail(400, 'Debe quedar al menos un administrador activo y sin fecha de término')
}

// Rutas de usuarios: cada uno cambia su clave y datos; la administración es solo para admin.
export function userRoutes(app, wrap) {
  // Cambio de la clave propia (obligatorio tras recibir una temporal).
  // El usuario cambia su propia clave (cierra sus demás sesiones).
  app.post('/api/password', wrap(async (req, res) => {
    const { current, password } = req.body || {}
    await confirmPassword(req.user.id, current)
    if (password === current) throw fail(400, 'La clave nueva debe ser distinta a la anterior')
    const hash = await newPasswordHash(password)
    await q('update users set pass_hash = $1, must_change_password = false where id = $2', [hash, req.user.id])
    await revoke(req.user.id, req.token)
    await sessionEvent(req, req.user.username, 'Cambio de clave', 'Realizado por el propio usuario')
    res.json({ ok: true })
  }))
  // Cada usuario edita sus datos personales; rol, vigencia y persona los maneja un administrador.
  const PERSONAL = ['first_names', 'last_name', 'second_last_name', 'rut', 'email', 'phone_code', 'phone']
  const own = async id => (await q(`select ${FIELDS}, company_id from users where id = $1`, [id]))[0]
  // Datos personales del usuario.
  app.get('/api/profile', wrap(async (req, res) => {
    const u = await own(req.user.id)
    res.json(Object.fromEntries(PERSONAL.map(k => [k, u[k]])))
  }))
  // Guarda sus datos personales.
  app.post('/api/profile', wrap(async (req, res) => {
    const old = await own(req.user.id)
    // Solo se toman los campos personales de lo recibido; el resto queda como está.
    const u = await clean({ ...old, ...Object.fromEntries(PERSONAL.map(k => [k, req.body?.[k]])) }, req.user.id, old.company_id)
    await q(`update users set ${PERSONAL.map((k, i) => `${k} = $${i + 1}`)} where id = $${PERSONAL.length + 1}`, [...PERSONAL.map(k => u[k]), req.user.id])
    const changes = PERSONAL.filter(k => String(old[k] ?? '') !== String(u[k] ?? '')).map(k => ({ field: LABELS[k], before: String(old[k] ?? ''), after: String(u[k] ?? '') }))
    if (changes.length) await audit(req, 'Modificó', 'Usuarios', req.user.username, changes)
    res.json({ ok: true })
  }))
  const ADMIN = allow('admin')
  const find = async (req, id) => {
    const [u] = await q(`select ${FIELDS} from users where id = $1 and company_id = $2`, [id, req.company])
    if (!u) throw fail(404, 'No existe')
    return u
  }
  // Lista de usuarios.
  app.get('/api/users', ADMIN, wrap(async (req, res) =>
    res.json(await q(`select ${FIELDS} from users where company_id = $1 order by username`, [req.company]))))

  // Crea un usuario con clave temporal (debe cambiarla al entrar).
  app.post('/api/users', ADMIN, wrap(async (req, res) => {
    const username = String(req.body.username || '').trim()
    if (!username || username.length > 60) throw fail(400, 'Indique el nombre de usuario (hasta 60 caracteres)')
    const u = await clean(req.body, 0, req.company)
    const columns = Object.keys(u)
    await q(`insert into users(company_id, username, pass_hash, must_change_password, ${columns}) values ($1,$2,$3,true,${columns.map((_, i) => '$' + (i + 4))})`,
      [req.company, username, await newPasswordHash(req.body.password), ...columns.map(k => u[k])])
    await audit(req, 'Creó', 'Usuarios', username, [{ field: 'Rol', before: '', after: u.role }])
    res.json({ ok: true })
  }))

  // Modifica un usuario; si cambia acceso o clave, cierra sus sesiones.
  app.put('/api/users/:id', ADMIN, wrap(async (req, res) => {
    const id = Number(req.params.id) || 0
    const old = await find(req, id)
    const u = await clean(req.body, id, req.company)
    if (id === req.user.id && (u.role !== 'admin' || !u.active || u.valid_until !== old.valid_until)) throw fail(400, 'No puede quitarse ni limitar su propio acceso')
    await keepAnAdmin(id, u)
    const hash = req.body.password ? await newPasswordHash(req.body.password) : null
    const columns = Object.keys(u)
    await q(`update users set ${columns.map((k, i) => `${k} = $${i + 1}`)}, pass_hash = coalesce($${columns.length + 1}, pass_hash) where id = $${columns.length + 2}`,
      [...columns.map(k => u[k]), hash, id])
    // Una clave puesta por otro administrador es temporal: se cambia en el siguiente ingreso.
    if (hash) await q('update users set must_change_password = $1 where id = $2', [id !== req.user.id, id])
    const show = v => typeof v === 'boolean' ? (v ? 'Sí' : 'No') : String(v ?? '')
    const changed = Object.keys(LABELS).filter(k => show(old[k]) !== show(u[k]))
    // La sesión propia se mantiene; las demás de ese usuario se cierran.
    if (hash || changed.some(k => ACCESS.includes(k))) await revoke(id, req.token)
    const changes = changed.map(k => ({ field: LABELS[k], before: show(old[k]), after: show(u[k]) }))
    for (const c of changes) if (c.field === LABELS.profile_id) {
      const name = async v => v ? (await q('select name from profiles where id = $1', [v]))[0]?.name ?? v : ''
      c.before = old.profile ?? ''; c.after = await name(u.profile_id)
    }
    if (hash) {
      changes.push({ field: 'Clave', before: '', after: 'cambiada' })
      await sessionEvent(req, old.username, 'Cambio de clave', `Realizado por ${req.user.username}`)
    }
    if (changes.length) await audit(req, 'Modificó', 'Usuarios', old.username, changes)
    res.json({ ok: true })
  }))

  // Elimina un usuario (nunca a sí mismo ni al último administrador).
  app.delete('/api/users/:id', ADMIN, wrap(async (req, res) => {
    const id = Number(req.params.id) || 0
    const old = await find(req, id)
    if (id === req.user.id) throw fail(400, 'No puede eliminar su propio usuario')
    await keepAnAdmin(id, null)
    await revoke(id, '') // primero se cierran sus sesiones, para que queden anotadas
    await q('delete from users where id = $1', [id])
    await audit(req, 'Eliminó', 'Usuarios', old.username, [{ field: 'Rol', before: old.role, after: '' }])
    res.json({ ok: true })
  }))
}
