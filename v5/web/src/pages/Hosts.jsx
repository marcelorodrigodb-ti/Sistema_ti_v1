import React from 'react'
import { Server } from 'lucide-react'
import Crud from '../Crud.jsx'
import { useData } from '../ui.jsx'

// Tabla de hosts en pestañas: primero los que no tienen VLAN y luego una por cada VLAN.
// Redes → Hosts: equipos monitoreados por ping y sus VLAN (usa el CRUD genérico).
export default function Hosts({ tab, entities, user }) {
  const [vlans] = useData('/vlans')
  const [hosts, reload] = useData('/hosts')
  const list = [...vlans].sort((a, b) => a.vid - b.vid)
  const current = list.find(v => String(v.id) === tab) ? tab : 'sin'
  const vlan = current === 'sin' ? null : Number(current)
  const count = id => hosts.filter(h => (h.vlan_id || null) === id).length
  const tabs = [['sin', 'Sin VLAN', count(null)], ...list.map(v => [String(v.id), `VLAN ${v.vid} · ${v.name}`, count(v.id)])]
  return <div className="container">
    <h1>Tabla de hosts</h1>
    <p className="subtitle">Equipos de la red agrupados por VLAN. Las VLAN se crean en Mantenedores → VLAN.</p>
    <div className="tabs" role="tablist">
      {tabs.map(([id, label, n]) => <a key={id} role="tab" aria-selected={id === current} className={id === current ? 'on' : ''} href={'#/hosts/' + id}>
        {id === 'sin' && <Server size={16} />} {label} <small className="muted">{n}</small></a>)}
    </div>
    <Crud key={current} name="hosts" def={entities.hosts} user={user} embedded newLabel="Nuevo host" preset={{ vlan_id: vlan || '' }}
      filter={h => (h.vlan_id || null) === vlan} onChange={reload} />
  </div>
}
