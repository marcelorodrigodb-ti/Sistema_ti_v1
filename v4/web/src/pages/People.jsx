import React, { useState } from 'react'
import { Building2, UserRound } from 'lucide-react'
import { Page, Table, useData, fmtDate, pan } from '../ui.jsx'

// Texto "código marca modelo" de un equipo.
const equipment = a => [a.code, a.brand, a.model].filter(Boolean).join(' ')

// Junta lo de cada persona en su área y suma los equipos del área que nadie tiene.
// Agrupa personas (y equipos) por su área, con las que no tienen área al final.
function byArea(people, loose) {
  const areas = new Map()
  const get = (name, manager) => {
    const key = name || 'Sin área'
    if (!areas.has(key)) areas.set(key, { name: key, manager, people: [], assets: [], items: new Map() })
    return areas.get(key)
  }
  for (const p of people) {
    const area = get(p.area, p.manager)
    area.people.push(p.name)
    for (const a of p.assets) area.assets.push({ ...a, who: p.name })
    for (const i of p.items) area.items.set(i.name, (area.items.get(i.name) || 0) + i.qty)
  }
  for (const a of loose) {
    const area = get(a.area, a.manager)
    if (a.item) area.items.set(a.item, (area.items.get(a.item) || 0) + a.qty)
    else area.assets.push(a)
  }
  return [...areas.values()].sort((x, y) => x.name.localeCompare(y.name, 'es'))
}

// "Áreas y personas": qué tiene cada persona y cada área (equipos e insumos), según el rol.
export function Holdings({ tab, role }) {
  const current = tab === 'areas' ? 'areas' : 'personas'
  const [rows] = useData('/holdings')
  // Solo estos perfiles ven los equipos de un área que no están en manos de nadie.
  const [loose] = useData(['admin', 'ti', 'rrhh', 'jefe'].includes(role) ? '/holdings/areas' : '/holdings', [])
  const [search, setSearch] = useState('')
  const has = text => text.toLowerCase().includes(search.toLowerCase())
  const people = rows.filter(r => has(`${r.name} ${r.doc} ${r.area} ${r.assets.map(equipment).join(' ')}`))
  const areas = byArea(rows, ['admin', 'ti', 'rrhh', 'jefe'].includes(role) ? loose : [])
    .filter(a => has(`${a.name} ${a.manager || ''} ${a.people.join(' ')} ${a.assets.map(equipment).join(' ')}`))
  return <Page title="Asignaciones" actions={<>
    <input placeholder="Buscar persona, área o equipo…" value={search} onChange={e => setSearch(e.target.value)} />
    <button className="ghost" onClick={() => window.print()}>Imprimir</button></>}>
    <div className="tabs" role="tablist">
      {[['personas', 'Por persona', UserRound], ['areas', 'Por área', Building2]].map(([id, label, Icon]) =>
        <a key={id} role="tab" aria-selected={id === current} className={id === current ? 'on' : ''} href={'#/holdings/' + id}><Icon size={16} /> {label}</a>)}
    </div>
    <div className="print-area">
      {current === 'personas'
        ? <Table head={['Persona', 'Área / cargo', 'Equipos', 'Consumibles y accesorios recibidos']} rows={people.map(p => ({ key: p.id, cells: [
            <><b>{p.name}</b><br /><span className="muted">{p.doc}{!p.active && ' · INACTIVO'}</span></>,
            <>{p.area}<br /><span className="muted">{p.position}</span></>,
            p.assets.length ? p.assets.map(a => <div key={a.code}>{equipment(a)}</div>) : '—',
            p.items.length ? p.items.map((i, n) => <div key={n}>{i.qty} × {i.name} <span className="muted">{fmtDate(i.at.slice(0, 10))}</span></div>) : '—'] }))} />
        : <Table head={['Área', 'Jefatura', 'Equipos', 'Consumibles y accesorios']} rows={areas.map(a => ({ key: a.name, cells: [
            <><b>{a.name}</b><br /><span className="muted">{a.assets.length} equipo{a.assets.length === 1 ? '' : 's'}</span></>,
            a.manager || <span className="muted">Sin jefatura</span>,
            a.assets.length ? a.assets.map(x => <div key={x.code}>{equipment(x)} <span className="muted">· {x.who || (x.status === 'asignado' ? 'del área' : 'en TI, sin asignar')}</span></div>) : '—',
            a.items.size ? [...a.items].map(([name, qty]) => <div key={name}>{qty} × {name}</div>) : '—'] }))} />}
    </div>
  </Page>
}

// Organigrama de áreas y personas.
export function Org() {
  const [d] = useData('/org', null)
  const [mode, setMode] = useState('areas')
  if (!d) return null
  const person = p => <div key={p.id} className="person">{p.name} {p.can_sign && <span className="tag sign">firma</span>}</div>
  const nodes = mode === 'areas' ? d.areas : d.positions
  const ids = new Set(nodes.map(n => n.id))
  const tree = parent => {
    const children = nodes.filter(n => parent === null ? !ids.has(n.parent_id) : n.parent_id === parent)
    if (!children.length) return null
    return <ul>{children.map(n => {
      const members = d.people.filter(p => (mode === 'areas' ? p.area_id : p.position_id) === n.id)
      const boss = mode === 'areas' && d.people.find(p => p.id === n.manager_id)
      return <li key={n.id}>
        <div className="node"><b>{n.name}</b>
          {boss && <div className="boss">Jefe: {boss.name}</div>}
          {members.map(person)}
        </div>
        {tree(n.id)}
      </li>
    })}</ul>
  }
  return <Page title="Organigrama" actions={<>
    <button className={mode === 'areas' ? '' : 'ghost'} onClick={() => setMode('areas')}>Por áreas</button>
    <button className={mode === 'positions' ? '' : 'ghost'} onClick={() => setMode('positions')}>Por cargos</button></>}>
    <div className="card scroll org" onPointerDown={pan}>{tree(null) || <p className="muted">Registre áreas y cargos para ver el organigrama.</p>}</div>
    <h2>Autorizados a firmar</h2>
    <div className="card">{d.people.filter(p => p.can_sign).map(person)}</div>
  </Page>
}
