// Mantenedores de la mesa de ayuda (#/mesa): categorías, plazos por prioridad y respuestas predefinidas.
import React, { useEffect, useState } from 'react'
import { Tags, Clock, MessageSquareText, BookOpen, Users, Pencil, Trash2, Plus } from 'lucide-react'
import { api } from '../api.js'
import Crud from '../Crud.jsx'
import { Field, Modal, Table, run } from '../ui.jsx'
import { notify, confirmDialog } from '../system.jsx'

// Pestañas: categorías de tickets, de conocimiento, plazos y grupos.
const TABS = [['ticket_categories', 'Categorías', Tags], ['kb_categories', 'Conocimiento', BookOpen], ['grupos', 'Grupos de trabajo', Users], ['plazos', 'Plazos', Clock], ['ticket_replies', 'Respuestas predefinidas', MessageSquareText]]
// Prioridades de los tickets.
const PRIORITIES = [['critica', 'Crítica'], ['alta', 'Alta'], ['media', 'Media'], ['baja', 'Baja']]

// Plazo de resolución (horas) de cada prioridad.
function Deadlines({ user }) {
  const [hours, setHours] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { api('/helpdesk-sla').then(setHours).catch(e => notify(e.message)) }, [])
  if (!hours) return <p className="muted">Cargando…</p>
  const save = e => {
    e.preventDefault()
    setBusy(true)
    run(async () => { await api('/helpdesk-sla', { method: 'PUT', body: hours }); notify('Plazos guardados') }).finally(() => setBusy(false))
  }
  return <form className="card editor" onSubmit={save}>
    {PRIORITIES.map(([key, label]) => <Field key={key} label={`Prioridad ${label.toLowerCase()}: horas para resolver`}>
      <input type="number" min={1} max={2160} required disabled={user.readonly} value={hours[key]} onChange={e => setHours(h => ({ ...h, [key]: e.target.value }))} /></Field>)}
    <small className="help">Son horas corridas desde que se crea el ticket. El cambio vale para los tickets nuevos y para los que cambien de prioridad; los demás conservan su plazo.</small>
    <div className="row"><button className="write" disabled={busy}>Guardar plazos</button></div>
  </form>
}

// Grupos de trabajo: un grupo reúne usuarios de TI (p. ej. Redes y networking) y los tickets se le pueden asignar.
// Grupos de atención y sus integrantes.
function Groups({ user }) {
  const [data, setData] = useState(null)
  const [form, setForm] = useState(null)
  const load = () => api('/helpdesk-groups').then(setData).catch(e => notify(e.message))
  useEffect(() => { load() }, [])
  if (!data) return <p className="muted">Cargando…</p>
  const writable = !user.readonly
  const name = id => data.agents.find(a => a.id === id)?.name
  const save = e => {
    e.preventDefault()
    run(async () => {
      await api('/helpdesk-groups' + (form.id ? '/' + form.id : ''), { method: form.id ? 'PUT' : 'POST', body: form })
      setForm(null); await load()
    })
  }
  const remove = async g => {
    if (await confirmDialog(`¿Eliminar el grupo «${g.name}»? Sus tickets abiertos (${g.open}) quedan sin grupo.`, 'Eliminar'))
      run(async () => { await api('/helpdesk-groups/' + g.id, { method: 'DELETE' }); await load() })
  }
  const toggle = id => setForm(f => ({ ...f, members: f.members.includes(id) ? f.members.filter(x => x !== id) : [...f.members, id] }))
  return <>
    <div className="row end">{writable && <button className="write" onClick={() => setForm({ name: '', active: true, members: [] })}><Plus size={16} /> Nuevo grupo</button>}</div>
    <Table empty="Aún no hay grupos de trabajo" head={['Grupo', 'Integrantes', 'Tickets abiertos', 'Estado', '']}
      rows={data.groups.map(g => ({ key: g.id, cells: [<b>{g.name}</b>,
        g.members.length ? g.members.map(name).filter(Boolean).join(', ') || '—' : <span className="muted">Sin integrantes</span>, g.open,
        <span className={'badge ' + (g.active ? 'ok' : 'off')}>{g.active ? 'activo' : 'inactivo'}</span>,
        <div className="row end">
          <button className="ghost icon" data-tip={writable ? 'Editar' : 'Ver'} aria-label="Editar" onClick={() => setForm({ ...g })}><Pencil size={15} /></button>
          <button className="ghost icon danger write" data-tip="Eliminar" aria-label="Eliminar" onClick={() => remove(g)}><Trash2 size={15} /></button></div>] }))} />
    {form && <Modal title={form.id ? 'Editar grupo' : 'Nuevo grupo'} onClose={() => setForm(null)}>
      <form className="grid" onSubmit={save}>
        <Field label="Nombre *" full><input required autoFocus maxLength={80} disabled={!writable} value={form.name} placeholder="Redes y networking" onChange={e => setForm(f => ({ ...f, name: e.target.value }))} /></Field>
        <label className="check full"><input type="checkbox" disabled={!writable} checked={form.active} onChange={e => setForm(f => ({ ...f, active: e.target.checked }))} /> Activo (se puede asignar a tickets)</label>
        <Field label={`Integrantes (${form.members.length})`} full>
          <div className="checks">{data.agents.map(a => <label key={a.id} className="check"><input type="checkbox" disabled={!writable} checked={form.members.includes(a.id)} onChange={() => toggle(a.id)} /> {a.name}</label>)}</div>
        </Field>
        <small className="help full">Una persona puede estar en varios grupos. Solo aparecen usuarios de TI o con un perfil que incluya Tickets.</small>
        {writable && <div className="full row end"><button>Guardar</button></div>}
      </form>
    </Modal>}
  </>
}

// Pantalla del mantenedor con sus pestañas.
export default function Helpdesk({ tab, entities, user }) {
  const [id] = TABS.find(t => t[0] === tab) || TABS[0]
  return <div className="container">
    <a className="back" href="#/mantenedores">← Mantenedores</a>
    <h1>Mesa de ayuda</h1>
    <p className="subtitle">Cómo se clasifican, en cuánto se resuelven y con qué se responden los tickets.</p>
    <div className="tabs" role="tablist">{TABS.map(([key, label, Icon]) =>
      <a key={key} role="tab" aria-selected={key === id} className={key === id ? 'on' : ''} href={'#/mesa/' + key}><Icon size={16} /> {label}</a>)}</div>
    {id === 'plazos' ? <Deadlines user={user} /> : id === 'grupos' ? <Groups user={user} />
      : <Crud key={id} name={id} def={entities[id]} user={user} inline embedded newLabel={id === 'ticket_replies' ? 'Nueva respuesta' : id === 'kb_categories' ? 'Nueva categoría de conocimiento' : 'Nueva categoría'} />}
  </div>
}
