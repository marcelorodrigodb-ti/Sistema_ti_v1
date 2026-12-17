// Pantallas de administración: empresas (logo e icono), usuarios, reinicio del servicio y archivos subidos.
import React, { useEffect, useState } from 'react'
import { RotateCw, Trash2, KeyRound, Copy } from 'lucide-react'
import { generatePassword } from './password.js'
import { api } from '../api.js'
import { Page, Table, Modal, Field, Select, DateInput, useData, run, fmtDate } from '../ui.jsx'
import { notify, confirmDialog } from '../system.jsx'

// Nombre de empresa convertido en texto seguro para nombres de archivo.
const slug = t => (t || 'empresa').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
// Extensión de archivo a partir del tipo de imagen.
const ext = url => ({ 'svg+xml': 'svg', jpeg: 'jpg', 'x-icon': 'ico', 'vnd.microsoft.icon': 'ico' })[/^data:image\/([^;]+)/.exec(url)?.[1]] || /^data:image\/([^;]+)/.exec(url)?.[1] || 'png'

// Reinicia el sistema y espera a que vuelva a responder. Las sesiones abiertas se conservan.
// Botón y confirmación (con clave) para reiniciar el servicio desde la pantalla; espera a que vuelva.
function Restart() {
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [waiting, setWaiting] = useState(false)
  const submit = e => {
    e.preventDefault()
    run(async () => {
      const { started } = await api('/system/status')
      setWaiting(true)
      try { await api('/system/restart', { method: 'POST', body: { password } }) } catch (err) { setWaiting(false); throw err }
      for (let i = 0; i < 45; i++) {
        await new Promise(r => setTimeout(r, 2000))
        // Mientras está abajo la consulta falla; volvió cuando responde con otra hora de inicio.
        const now = await api('/system/status').catch(() => null)
        if (now && now.started !== started) { notify('El sistema se reinició correctamente.'); setWaiting(false); setOpen(false); return }
      }
      setWaiting(false)
      notify('El sistema aún no responde. Espere un minuto y recargue la página.')
    })
  }
  return <>
    <button type="button" className="ghost write" onClick={() => { setPassword(''); setOpen(true) }}><RotateCw size={16} /> Reiniciar servicio</button>
    {open && <Modal title="Reiniciar el servicio" onClose={() => !waiting && setOpen(false)}>
      {waiting ? <p>Reiniciando… el sistema vuelve en unos 15 segundos. No cierre esta ventana.</p>
        : <form className="grid" onSubmit={submit}>
          <p className="full muted">El sistema queda sin responder unos 15 segundos para todos los usuarios. El monitoreo y el correo se detienen en ese rato.</p>
          <Field label="Tu clave del sistema (para confirmar)" full><input type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} /></Field>
          <div className="full row end"><button className="write">Reiniciar ahora</button></div>
        </form>}
    </Modal>}
  </>
}

// Lista y formulario de empresas: nombre, datos y logo e icono del navegador.
export function Companies({ companies, reload }) {
  const [form, setForm] = useState(null)
  const set = (k, v) => setForm(s => ({ ...s, [k]: v }))
  const logo = file => {
    if (!file) return
    if (file.size > 1_000_000) return notify('El logo no debe superar 1 MB')
    const r = new FileReader()
    r.onload = () => set('logo', r.result)
    r.readAsDataURL(file)
  }
  const icon = file => {
    if (!file) return
    if (file.size > 256_000) return notify('El icono no debe superar 256 KB')
    const r = new FileReader()
    r.onload = () => set('favicon', r.result)
    r.readAsDataURL(file)
  }
  const save = e => {
    e.preventDefault()
    run(async () => {
      await api(form.id ? '/companies/' + form.id : '/companies', { method: form.id ? 'PUT' : 'POST', body: form })
      setForm(null); reload()
    })
  }
  return <Page title="" actions={<><Restart /><button className="write" onClick={() => setForm({ name: '' })}>Nueva empresa</button></>}>
    <Table head={['Logo', 'Icono', 'Nombre', 'RUC / NIT', 'Dirección', '']} rows={companies.map(c => ({ key: c.id, cells: [
      c.logo && <img className="logo" src={c.logo} alt="" />, c.favicon && <img className="favicon-preview small" src={c.favicon} alt="" />, c.name, c.ruc, c.address,
      <button className="write ghost" onClick={() => setForm(c)}>Editar</button>] }))} />
    {form && <Modal title="Empresa" onClose={() => setForm(null)}>
      <form className="grid" onSubmit={save}>
        <Field label="Nombre *"><input required value={form.name} onChange={e => set('name', e.target.value)} /></Field>
        <Field label="RUC / NIT"><input value={form.ruc || ''} onChange={e => set('ruc', e.target.value)} /></Field>
        <Field label="Dirección" full><input value={form.address || ''} onChange={e => set('address', e.target.value)} /></Field>
        <Field label="Logo (PNG/JPG, máx. 1 MB)" full><span className="btn ghost">Elegir imagen…<input type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={e => logo(e.target.files[0])} /></span></Field>
        {form.logo && <div className="full asset-row"><img className="logo" src={form.logo} alt="" /><a className="btn ghost" href={form.logo} download={'logo-' + slug(form.name)}>Descargar logo</a></div>}
        <Field label="Icono de pestaña (SVG/PNG/ICO, máx. 256 KB)" full><span className="btn ghost">Elegir icono…<input type="file" hidden accept="image/svg+xml,image/png,image/jpeg,image/webp,image/x-icon,.ico" onChange={e => icon(e.target.files[0])} /></span></Field>
        {form.favicon && <div className="full asset-row"><img className="favicon-preview" src={form.favicon} alt="" /><a className="btn ghost" href={form.favicon} download={'icono-' + slug(form.name) + '.' + ext(form.favicon)}>Descargar icono</a>
          <button type="button" className="ghost" onClick={() => set('favicon', null)}>Quitar</button></div>}
        <div className="full row end"><button>Guardar</button></div>
      </form>
    </Modal>}
  </Page>
}

// Código de país del teléfono; Chile viene elegido.
// Códigos de país para los teléfonos.
export const CODES = [['+56', 'Chile'], ['+54', 'Argentina'], ['+51', 'Perú'], ['+591', 'Bolivia'], ['+57', 'Colombia'], ['+593', 'Ecuador'], ['+598', 'Uruguay'], ['+595', 'Paraguay'],
  ['+58', 'Venezuela'], ['+55', 'Brasil'], ['+52', 'México'], ['+507', 'Panamá'], ['+506', 'Costa Rica'], ['+1', 'EE. UU. / Canadá'], ['+34', 'España']].map(([id, name]) => ({ id, text: `${name} ${id}` }))

// Gestión de usuarios: alta con clave temporal, rol o perfil, vigencia, persona vinculada, segundo factor y eliminación.
export function Users() {
  const [users, load] = useData('/users')
  const [people] = useData('/people/options')
  const [access, setAccess] = useState([])
  useEffect(() => { api('/profiles').then(d => setAccess(d.profiles)).catch(() => {}) }, [])
  const [form, setForm] = useState(null)
  const [temp, setTemp] = useState('') // clave recién generada, visible para poder entregarla
  const set = (k, v) => setForm(s => ({ ...s, [k]: v }))
  const generate = () => { const p = generatePassword(); setTemp(p); set('password', p) }
  const copy = () => navigator.clipboard.writeText(form.password).then(() => notify('Clave copiada')).catch(() => notify('No se pudo copiar: selecciónela y cópiela a mano'))
  const save = e => {
    e.preventDefault()
    run(async () => {
      await api(form.id ? '/users/' + form.id : '/users', { method: form.id ? 'PUT' : 'POST', body: form })
      setForm(null); load()
    })
  }
  // Exigir la verificación o restablecer el vínculo de Telegram (si el usuario perdió su teléfono).
  const twoFactor = body => run(async () => {
    if (body.reset && !await confirmDialog(`¿Restablecer la verificación de ${form.username}? Perderá el vínculo con Telegram y sus sesiones se cerrarán.`, 'Restablecer')) return
    await api(`/users/${form.id}/2fa`, { method: 'POST', body })
    notify('Guardado'); setForm(null); load()
  })
  const remove = async u => {
    if (await confirmDialog(`¿Eliminar el usuario ${u.username}? Se cierran sus sesiones abiertas y no se puede deshacer.`, 'Eliminar'))
      run(async () => { await api('/users/' + u.id, { method: 'DELETE' }); load() })
  }
  const full = u => [u.first_names, u.last_name, u.second_last_name].filter(Boolean).join(' ')
  const status = u => !u.active ? <span className="tag baja">Inactivo</span> : u.expired ? <span className="tag reparacion">Vencido</span> : <span className="tag disponible">Activo</span>
  const text = (k, label, props) => <Field label={label}><input autoComplete="off" value={form[k] ?? ''} onChange={e => set(k, e.target.value)} {...props} /></Field>
  return <Page title="Usuarios del sistema" actions={<button className="write" onClick={() => setForm({ username: '', role: 'usuario', active: true, phone_code: '+56' })}>Nuevo usuario</button>}>
    <Table head={['Usuario', 'Nombre', 'RUT', 'Contacto', 'Rol', 'Vigente hasta', 'Estado', '']} rows={users.map(u => ({ key: u.id, cells: [
      u.username, full(u) || people.find(p => p.id === u.person_id)?.text || '—', u.rut || '—',
      u.email || u.phone ? <>{u.email}{u.phone && <small className="under">{u.phone_code} {u.phone}</small>}</> : '—',
      <span className="tag">{u.profile || u.role}</span>, u.valid_until ? fmtDate(u.valid_until) : 'Indefinida', status(u),
      <div className="row end"><button className="write ghost" onClick={() => setForm({ ...u, phone_code: u.phone_code || '+56' })}>Editar</button>
        <button className="write ghost icon danger" data-tip="Eliminar" aria-label={'Eliminar ' + u.username} onClick={() => remove(u)}><Trash2 size={15} /></button></div>] }))} />
    {form && <Modal title={form.id ? 'Editar usuario' : 'Nuevo usuario'} onClose={() => setForm(null)}>
      <form className="grid" onSubmit={save}>
        <Field label="Usuario *"><input required maxLength={60} autoComplete="off" disabled={!!form.id} value={form.username} onChange={e => set('username', e.target.value)} /></Field>
        <Field label={form.id ? 'Nueva clave (opcional)' : 'Clave *'}><input type={temp && temp === form.password ? 'text' : 'password'} autoComplete="new-password" minLength={10} required={!form.id} value={form.password || ''} onChange={e => set('password', e.target.value)} /></Field>
        <div className="full row wrap">
          <button type="button" className="ghost" onClick={generate}><KeyRound size={15} /> Generar clave</button>
          {temp && temp === form.password && <button type="button" className="ghost" onClick={copy}><Copy size={15} /> Copiar</button>}
          <small className="muted">Mínimo 10 caracteres con mayúscula, minúscula y número. El usuario deberá cambiarla al ingresar.</small>
        </div>
        {text('first_names', 'Nombres', { maxLength: 80 })}
        {text('last_name', 'Primer apellido', { maxLength: 60 })}
        {text('second_last_name', 'Segundo apellido', { maxLength: 60 })}
        {text('rut', 'RUT', { maxLength: 20, placeholder: '12.345.678-5' })}
        {text('email', 'Correo', { type: 'email', maxLength: 120 })}
        <Field label="Código de país"><Select clearable={false} value={form.phone_code || '+56'} options={CODES} onChange={v => set('phone_code', v)} /></Field>
        {text('phone', 'Teléfono', { type: 'tel', inputMode: 'numeric', maxLength: 20, placeholder: '9 1234 5678' })}
        <Field label="Rol"><Select clearable={false} value={form.profile_id ? 'p' + form.profile_id : form.role} options={['admin', 'ti', 'rrhh', 'jefe', 'usuario', { id: 'lectura', text: 'lectura (ve todo, no modifica)' }, ...access.map(p => ({ id: 'p' + p.id, text: 'Perfil: ' + p.name }))]}
          onChange={v => setForm(s => /^p\d+$/.test(v) ? { ...s, role: 'usuario', profile_id: Number(v.slice(1)) } : { ...s, role: v, profile_id: null })} /></Field>
        <Field label="Persona vinculada"><Select value={form.person_id} options={people} onChange={v => set('person_id', v)} /></Field>
        <Field label="Vigente hasta (vacío = indefinida)"><DateInput value={form.valid_until || ''} onChange={v => set('valid_until', v)} /></Field>
        {form.id && <label className="check"><input type="checkbox" checked={form.active} onChange={e => set('active', e.target.checked)} /> Usuario activo</label>}
        <label className="check full"><input type="checkbox" checked={!!form.local_only} onChange={e => set('local_only', e.target.checked)} /> Solo puede iniciar sesión desde el propio servidor (no desde la red)</label>
        {form.id && <div className="full tfa-admin">
          <b>Verificación en dos pasos (Telegram)</b>
          <span className="muted">{form.tg_2fa ? 'Activa' : form.tg_linked ? 'Vinculada, sin activar' : 'Sin vincular'}{form.tg_required && ' · exigida'}</span>
          <div className="row wrap">
            <button type="button" className="ghost" onClick={() => twoFactor({ required: !form.tg_required })}>{form.tg_required ? 'Dejar de exigirla' : 'Exigirla a este usuario'}</button>
            {(form.tg_linked || form.tg_2fa) && <button type="button" className="ghost danger" onClick={() => twoFactor({ reset: true })}>Restablecer vínculo</button>}
          </div></div>}
        {form.id && <p className="full muted">Si cambias la clave, el rol, la persona, la vigencia o lo desactivas, se cierran sus sesiones abiertas.</p>}
        <div className="full row end"><button>Guardar</button></div>
      </form>
    </Modal>}
  </Page>
}

// Archivos subidos (documentos de TI): subir, descargar y eliminar.
export function Files() {
  const [files, load] = useData('/files')
  const [busy, setBusy] = useState(false)
  const [description, setDescription] = useState('')
  const upload = async e => {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    setBusy(true)
    await run(async () => {
      await api('/files?' + new URLSearchParams({ name: file.name, description }), { method: 'POST', raw: file })
      setDescription(''); load()
    })
    setBusy(false)
  }
  const download = f => run(async () => {
    const url = URL.createObjectURL(await api('/files/' + f.id, { blob: true }))
    Object.assign(document.createElement('a'), { href: url, download: f.name }).click()
    URL.revokeObjectURL(url)
  })
  const remove = async f => {
    if (await confirmDialog(`¿Eliminar definitivamente ${f.name}? No se puede deshacer.`, 'Eliminar'))
      run(async () => { await api('/files/' + f.id, { method: 'DELETE' }); load() })
  }
  return <Page title="Backups" actions={<>
    <input className="write" placeholder="Descripción del backup" value={description} onChange={e => setDescription(e.target.value)} />
    <label className="write btn">{busy ? 'Subiendo…' : 'Subir archivo'}<input type="file" hidden disabled={busy} onChange={upload} /></label></>}>
    <Table head={['Archivo', 'Descripción', 'Tamaño', 'Fecha', 'Subido por', '']} rows={files.map(f => ({ key: f.id, cells: [
      f.name, f.description, (Number(f.size) / 1048576).toFixed(2) + ' MB', fmtDate(f.created_at), f.username,
      <div className="row end"><button className="write ghost" onClick={() => download(f)}>Descargar</button>
        <button className="write ghost danger" onClick={() => remove(f)}>Eliminar</button></div>] }))} />
  </Page>
}
