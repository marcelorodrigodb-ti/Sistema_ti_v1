import React, { useState } from 'react'
import { Network, Briefcase, Users, User, Plus, Pencil, Building2 } from 'lucide-react'
import Crud from '../Crud.jsx'
import { useData, Select, pan } from '../ui.jsx'

// Pestañas: áreas, cargos y personas.
const TABS = [['areas', 'Áreas', Network], ['positions', 'Cargos', Briefcase], ['people', 'Personas', Users]]
// Estados de una persona y su color.
const STATE = { activo: 'disponible', 'con licencia': 'reparacion', desvinculado: 'baja' }

// Árbol genérico: dibuja los nodos cuyo padre es "parent"; los huérfanos van en la raíz.
// Dibuja un árbol anidado (áreas bajo áreas, personas bajo su jefe).
function Tree({ nodes, parentKey, render, parent = null }) {
  const ids = new Set(nodes.map(n => n.id))
  const children = nodes.filter(n => parent === null ? !ids.has(n[parentKey]) : n[parentKey] === parent)
  if (!children.length) return null
  return <ul>{children.map(n => <li key={n.id}>
    {render(n)}
    <Tree nodes={nodes} parentKey={parentKey} render={render} parent={n.id} />
  </li>)}</ul>
}

// Organigrama con las ramas desplegables.
function Chart({ company, nodes, parentKey, render, onRoot, rootLabel }) {
  return <div className="card scroll org" onPointerDown={pan}><div className="org-inner">
    <div className="node root">
      <Building2 size={20} /><b>{company}</b>
      {onRoot && <button className="write" onClick={onRoot}><Plus size={14} /> {rootLabel}</button>}
    </div>
    <Tree nodes={nodes} parentKey={parentKey} render={render} />
  </div></div>
}

// Pestaña de áreas.
function Areas({ def, user, company }) {
  const [people] = useData('/people')
  return <Crud name="areas" def={def} user={user} inline embedded newLabel="Nueva área"
    chart={({ rows, open, canWrite }) => <Chart company={company.name} nodes={rows.filter(a => a.active)} parentKey="parent_id"
      rootLabel="Área principal" onRoot={canWrite ? () => open() : null}
      render={a => {
        const boss = people.find(p => p.id === a.manager_id)
        const count = people.filter(p => p.area_id === a.id && p.active).length
        return <div className="node">
          <b>{a.name}</b>
          <span><User size={13} /> {boss ? boss.name : 'Sin jefatura'}</span>
          <span><Users size={13} /> {count} {count === 1 ? 'persona' : 'personas'}</span>
          {canWrite && <div className="node-actions">
            <button className="write ghost" onClick={() => open(null, { parent_id: a.id })}><Plus size={13} /> Subárea</button>
            <button className="write ghost" onClick={() => open(a)}><Pencil size={13} /> Editar</button>
          </div>}
        </div>
      }} />} />
}

// Pestaña de cargos.
function Positions({ def, user }) {
  const [areas] = useData('/areas')
  const [area, setArea] = useState('')
  return <Crud name="positions" def={def} user={user} inline embedded newLabel="Nuevo cargo"
    filter={r => !area || r.area_id === Number(area)} preset={area ? { area_id: Number(area) } : undefined}
    filters={<Select label="Área / departamento" placeholder="Todas las áreas" value={area} onChange={setArea}
      options={[...areas].sort((a, b) => a.name.localeCompare(b.name, 'es')).map(a => ({ id: a.id, text: a.name }))} />} />
}

// Pestaña de personas (RUT validado, fechas, jefe y estado).
function People({ def, user, company }) {
  const [holdings] = useData('/holdings')
  const [status, setStatus] = useState('')
  const count = id => holdings.find(h => h.id === id)?.assets.length || 0
  return <Crud name="people" def={def} user={user} inline embedded newLabel="Nuevo trabajador"
    filter={r => !status || r.status === status}
    filters={<Select label="Estado" placeholder="Todos los estados" value={status} options={Object.keys(STATE)} onChange={setStatus} />}
    columns={({ open, show, field }) => [
      ['Nombre', r => <button className="link" onClick={() => open(r)}>{r.last_names ? `${r.last_names}, ${r.first_names}` : r.name}</button>],
      ['RUT', r => r.doc || <span className="muted">Por confirmar</span>],
      ['Cargo', r => show(field('position_id'), r.position_id)],
      ['Área', r => show(field('area_id'), r.area_id)],
      ['Ingreso', r => r.hire_date ? r.hire_date.slice(0, 10).split('-').reverse().map(x => x.slice(-2)).join('-') : '—'],
      ['Equipos asignados', r => count(r.id)],
      ['Estado', r => <span className={'tag ' + STATE[r.status]}>{r.status}</span>]
    ]}
    chart={({ rows, open, canWrite }) => <Chart company={company.name} nodes={rows.filter(p => p.status !== 'desvinculado')} parentKey="boss_id"
      render={p => <div className="node">
        <b>{p.name}</b>
        <span>{def.fields && p.can_sign ? 'Autorizado a firmar' : ''}</span>
        <span><Users size={13} /> {count(p.id)} equipos</span>
        {canWrite && <div className="node-actions"><button className="ghost" onClick={() => open(p)}><Pencil size={13} /> Editar</button></div>}
      </div>} />} />
}

// Mantenedor de personas con sus pestañas.
export default function Personas({ tab, entities, user, company }) {
  const current = TABS.some(t => t[0] === tab) ? tab : 'areas'
  return <div className="container">
    <a className="back" href="#/mantenedores">← Mantenedores</a>
    <h1>Gestión de personas</h1>
    <p className="subtitle">Áreas y su organigrama, cargos y trabajadores en un solo lugar.</p>
    <div className="tabs" role="tablist">{TABS.map(([id, label, Icon]) =>
      <a key={id} role="tab" aria-selected={id === current} className={id === current ? 'on' : ''} href={'#/personas/' + id}><Icon size={16} /> {label}</a>)}</div>
    {current === 'areas' && <Areas def={entities.areas} user={user} company={company} />}
    {current === 'positions' && <Positions def={entities.positions} user={user} />}
    {current === 'people' && <People def={entities.people} user={user} company={company} />}
  </div>
}
