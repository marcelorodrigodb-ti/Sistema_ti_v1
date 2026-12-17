import React, { useEffect, useState } from 'react'
import { Plus, Search, Copy, Trash2, Workflow, ArrowUpRight } from 'lucide-react'
import Diagrams, { KINDS, LINKS, FLOW, waypoints, through } from './Diagrams.jsx'
import { api } from '../api.js'
import { confirmDialog } from '../system.jsx'
import { Page, useData, run } from '../ui.jsx'

// Vista previa de un mapa: las posiciones se reducen para que quepan, pero los equipos mantienen un tamaño fijo y legible.
// Con el estado en vivo, los cables en línea llevan paquetes y los equipos un punto verde o rojo.
// Tamaño de la miniatura de cada mapa.
const W = 380, H = 250
// Miniatura de una topología con el estado de sus enlaces.
export function Thumb({ data, status = {} }) {
  const { nodes = [], links = [] } = data
  if (!nodes.length) return <div className="thumb-empty"><Workflow size={30} /><span>Mapa vacío</span></div>
  const xs = nodes.map(n => n.x), ys = nodes.map(n => n.y)
  const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys)
  const padX = 56, padTop = 28, padBottom = 40
  const sc = Math.min(w ? (W - padX * 2) / w : 1, h ? (H - padTop - padBottom) / h : 1, 3)
  let minD = Infinity
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) minD = Math.min(minD, Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y))
  const k = Math.max(.42, Math.min(1, isFinite(minD) ? minD * sc / 50 : 1)), showText = k > .6
  const pos = Object.fromEntries(nodes.map(n => [n.id, {
    x: W / 2 + (n.x - (Math.min(...xs) + Math.max(...xs)) / 2) * sc,
    y: padTop + (H - padTop - padBottom) / 2 + (n.y - (Math.min(...ys) + Math.max(...ys)) / 2) * sc }]))
  const state = n => { const t = status[n.host_id]; return !t ? '' : t.up ? 'up' : 'down' }
  return <svg className="thumb" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
    {links.map(([a, b, , type, , bend], i) => {
      const p = pos[a], q = pos[b], na = nodes.find(n => n.id === a), nb = nodes.find(n => n.id === b)
      if (!p || !q) return null
      const ends = [state(na), state(nb)]
      const kind = ends.includes('down') ? 'down' : ends.every(t => t === 'up') ? 'up' : ''
      const vertical = Math.abs(q.y - p.y) > Math.abs(q.x - p.x)
      const wp = waypoints(bend, na, nb).map(([x, y]) => [W / 2 + (x - (Math.min(...xs) + Math.max(...xs)) / 2) * sc, padTop + (H - padTop - padBottom) / 2 + (y - (Math.min(...ys) + Math.max(...ys)) / 2) * sc])
      const d = wp.length ? through([[p.x, p.y], ...wp, [q.x, q.y]]) : vertical ? `M${p.x},${p.y} C${p.x},${(p.y + q.y) / 2} ${q.x},${(p.y + q.y) / 2} ${q.x},${q.y}`
        : `M${p.x},${p.y} C${(p.x + q.x) / 2},${p.y} ${(p.x + q.x) / 2},${q.y} ${q.x},${q.y}`
      const color = kind === 'down' ? '#ef4444' : kind === 'up' ? '#22c55e' : LINKS[type]?.[1] || '#64748b'
      const len = Math.hypot(q.x - p.x, q.y - p.y) * 1.1, dur = Math.max(len / ((FLOW[type] || [90])[0] * .45), .5)
      return <g key={i}>
        <path d={d} className="thumb-cable" style={{ stroke: color, strokeWidth: Math.max((LINKS[type]?.[2] || 3) * .6, 1.6), strokeDasharray: type === 'wifi' ? '1.5 5' : type === 'ping' ? '5 4' : undefined }} />
        {kind === 'up' && [0, 1].map(k => <circle key={k} r="2.6" className="thumb-packet" style={{ fill: color, color }}>
          <animateMotion path={d} dur={dur + 's'} begin={`-${dur * k / 2}s`} repeatCount="indefinite" {...(k ? { keyPoints: '1;0', keyTimes: '0;1', calcMode: 'linear' } : {})} /></circle>)}
      </g>
    })}
    {nodes.map(n => {
      const [, Icon, color] = KINDS[n.kind] || KINDS.pc, { x, y } = pos[n.id], t = state(n)
      return <g key={n.id} transform={`translate(${x},${y}) scale(${k})`}>
        <rect x="-19" y="-19" width="38" height="38" rx="12" className={'thumb-halo ' + t} />
        <rect x="-15" y="-15" width="30" height="30" rx="9" fill={color} />
        <Icon x="-9" y="-9" size={18} color="#fff" strokeWidth={1.9} />
        {t && <circle cx="17" cy="-17" r="4.5" className={'thumb-dot ' + t} />}
        {showText && <text y="33" className="thumb-text">{n.label.length > 14 ? n.label.slice(0, 13) + '…' : n.label}</text>}
      </g>
    })}
  </svg>
}

// Resumen del estado de un mapa (cuántos enlaces caídos).
const summary = (data, status) => {
  const states = data.nodes.map(n => status[n.host_id]).filter(Boolean)
  return { up: states.filter(s => s.up).length, down: states.filter(s => !s.up).length }
}

// Redes → Topologías: lista de mapas y editor (Diagrams).
export default function Topologies({ arg, user }) {
  const [list, load] = useData('/diagrams')
  const [status, setStatus] = useState({})
  const [search, setSearch] = useState('')
  useEffect(() => {
    if (arg) return
    const refresh = () => api('/diagrams/status').then(s => setStatus(s.hosts || {})).catch(() => {})
    refresh()
    const timer = setInterval(() => { if (!document.hidden) refresh() }, 30_000)
    return () => clearInterval(timer)
  }, [arg])
  if (arg) return <Diagrams arg={arg} />

  const copy = d => run(async () => { await api('/diagrams', { method: 'POST', body: { name: `${d.name} (copia)`, data: d.data } }); load() })
  const remove = async d => { if (await confirmDialog(`¿Eliminar el mapa «${d.name}»?`, 'Eliminar')) run(async () => { await api('/diagrams/' + d.id, { method: 'DELETE' }); load() }) }
  const shown = list.filter(d => d.name.toLowerCase().includes(search.toLowerCase()))
  const edit = !user.readonly
  // Total de equipos monitoreados en todos los mapas, sin contar dos veces el mismo host.
  const ids = new Set(list.flatMap(d => d.data.nodes.map(n => n.host_id).filter(Boolean)))
  const all = { up: [...ids].filter(id => status[id]?.up).length, down: [...ids].filter(id => status[id] && !status[id].up).length }

  return <Page title="Topologías" actions={edit && <a className="btn write" href="#/diagrams/nuevo"><Plus size={16} /> Nuevo mapa</a>}>
    <div className="noc-stats gallery-stats">
      <div className="stat-none"><b>{list.length}</b><span>Mapas</span></div>
      <div className="stat-up"><b>{all.up}</b><span>Equipos en línea</span></div>
      <div className="stat-down"><b>{all.down}</b><span>Sin respuesta</span></div>
    </div>
    {list.length > 3 && <div className="toolbar"><div className="search"><Search size={16} /><input placeholder="Buscar mapa…" aria-label="Buscar mapa" value={search} onChange={e => setSearch(e.target.value)} /></div></div>}
    <div className="map-grid">
      {shown.map(d => {
        const s = summary(d.data, status)
        return <article key={d.id} className="map-card">
          <a className="map-cover" href={'#/diagrams/' + d.id} aria-label={'Abrir ' + d.name}>
            <Thumb data={d.data} status={status} />
            <span className="map-open"><ArrowUpRight size={15} /> Abrir</span>
          </a>
          <div className="map-info">
            <div><h3>{d.name}</h3>
              <p>{d.data.nodes.length} equipos · {d.data.links.length} enlaces</p></div>
            <div className="map-actions write">
              <button className="ghost icon" data-tip="Duplicar" aria-label="Duplicar" onClick={() => copy(d)}><Copy size={15} /></button>
              <button className="ghost icon danger" data-tip="Eliminar" aria-label="Eliminar" onClick={() => remove(d)}><Trash2 size={15} /></button>
            </div>
          </div>
          {Object.keys(LINKS).some(k => d.data.links.some(l => l[3] === k)) && <div className="map-kinds">
            {Object.entries(LINKS).filter(([k]) => d.data.links.some(l => l[3] === k)).map(([k, [name, color]]) => <i key={k} style={{ '--c': color }}>{name}</i>)}</div>}
          {(s.up > 0 || s.down > 0) && <div className="map-state">
            {s.up > 0 && <span className="up">{s.up} en línea</span>}
            {s.down > 0 && <span className="down">{s.down} sin respuesta</span>}
          </div>}
        </article>
      })}
      {edit && <a className="map-card map-new write" href="#/diagrams/nuevo"><Plus size={26} /><b>Nuevo mapa</b><span>Dibuje una red desde cero</span></a>}
    </div>
    {!shown.length && list.length > 0 && <p className="muted">Ningún mapa coincide con la búsqueda.</p>}
  </Page>
}
