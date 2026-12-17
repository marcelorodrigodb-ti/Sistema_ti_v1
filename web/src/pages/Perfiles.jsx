import React, { useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { api } from '../api.js'
import { Page, Table, Modal, Field, run } from '../ui.jsx'
import { confirmDialog, notify } from '../system.jsx'

// Acciones que un perfil puede dar sobre cada menú: ver, crear y editar, eliminar o anular.
const ACTIONS = [['v', 'Ver'], ['c', 'Crear y editar'], ['d', 'Eliminar o anular']]

// Perfiles de acceso. Se asignan en Usuarios, en el campo «Rol».
// Perfiles de acceso (solo administradores): una matriz menú x acción por perfil.
export default function Perfiles() {
  const [data, setData] = useState({ modules: [], profiles: [] })
  const [form, setForm] = useState(null)
  const load = () => api('/profiles').then(setData).catch(e => notify(e.message))
  useEffect(() => { load() }, [])
  // Desmarcar «Ver» quita todo; marcar cualquier otra cosa activa «Ver».
  const toggle = (id, action, on) => setForm(f => {
    const have = f.perms[id] || ''
    const next = on ? have + action + (have.includes('v') || action === 'v' ? '' : 'v') : action === 'v' ? '' : have.replace(action, '')
    return { ...f, perms: { ...f.perms, [id]: next } }
  })
  const all = on => setForm(f => ({ ...f, perms: on ? Object.fromEntries(data.modules.map(m => [m[0], 'v'])) : {} }))
  const save = e => {
    e.preventDefault()
    run(async () => {
      await api(form.id ? '/profiles/' + form.id : '/profiles', { method: form.id ? 'PUT' : 'POST', body: form })
      setForm(null); load()
    })
  }
  const remove = async p => {
    if (await confirmDialog(`¿Eliminar el perfil ${p.name}?`, 'Eliminar'))
      run(async () => { await api('/profiles/' + p.id, { method: 'DELETE' }); load() })
  }
  const names = p => data.modules.filter(m => p.perms[m[0]]).map(m => m[2].split(' (')[0]).join(', ')
  return <Page title="Perfiles de acceso" actions={<button className="write" onClick={() => setForm({ name: '', perms: {} })}>Nuevo perfil</button>}>
    <Table empty="Aún no hay perfiles." head={['Perfil', 'Menús que ve', 'Usuarios', '']} rows={data.profiles.map(p => ({ key: p.id, cells: [
      <b>{p.name}</b>, <small>{names(p)}</small>, p.users,
      <div className="row end"><button className="write ghost" onClick={() => setForm({ id: p.id, name: p.name, perms: { ...p.perms } })}>Editar</button>
        <button className="write ghost icon danger" data-tip="Eliminar" aria-label={'Eliminar ' + p.name} onClick={() => remove(p)}><Trash2 size={15} /></button></div>] }))} />
    {form && <Modal wide title={form.id ? 'Editar perfil' : 'Nuevo perfil'} onClose={() => setForm(null)}>
      <form className="grid" onSubmit={save}>
        <Field label="Nombre del perfil *" full><input required maxLength={60} autoComplete="off" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} /></Field>
        <div className="full row wrap">
          <button type="button" className="ghost" onClick={() => all(true)}>Ver todo</button>
          <button type="button" className="ghost" onClick={() => all(false)}>Quitar todo</button>
          <small className="muted">Un menú sin «Ver» no aparece. Usuarios, Perfiles, Configuración, Respaldos y Auditoría son solo del administrador.</small>
        </div>
        <div className="full perms"><Table head={['Menú', ...ACTIONS.map(a => a[1])]} rows={data.modules.map(([id, group, label, actions]) => ({ key: id, cells: [
          <><small className="muted">{group}</small><br />{label}</>,
          ...ACTIONS.map(([a, text]) => actions.includes(a) ? <input type="checkbox" aria-label={`${text}: ${label}`} checked={!!form.perms[id]?.includes(a)} onChange={e => toggle(id, a, e.target.checked)} /> : <span className="muted">—</span>)] }))} /></div>
        <div className="full row end"><button>Guardar</button></div>
      </form>
    </Modal>}
  </Page>
}
