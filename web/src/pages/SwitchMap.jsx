import React, { useRef, useState } from 'react'
import { Link2 } from 'lucide-react'
import { api } from '../api.js'
import { Modal, Field, Select, run } from '../ui.jsx'

// Tamaño de cada ficha en el mapa.
const W = 230, H = 104
// Lista de enteros de from a to.
const range = (from, to) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i)
const auto = i => ({ x: 24 + (i % 3) * (W + 110), y: 24 + Math.floor(i / 3) * (H + 90) })

// Mapa de switches: cada equipo es una ficha que se arrastra y se une a otra con un cable.
export default function SwitchMap({ switches, links, vlans, status, canWrite: allowed, at, totalOf, portName, expand, vlanColor, reload }) {
  // Un perfil sin «crear y editar» en Switches ve el mapa pero no puede moverlo ni conectar (el servidor tambien lo rechaza).
  const canWrite = allowed && !document.documentElement.classList.contains('no-create')
  const [pos, setPos] = useState({})          // posiciones movidas en esta sesion
  const [wire, setWire] = useState(null)      // cable que se esta tirando { from, x, y }
  const [join, setJoin] = useState(null)      // formulario para elegir los puertos
  const [cable, setCable] = useState(null)    // cable abierto
  const [hot, setHot] = useState(null)
  const inner = useRef()
  const drag = useRef(null)

  const place = (s, i) => pos[s.id] || (s.map_x != null && s.map_y != null ? { x: s.map_x, y: s.map_y } : auto(i))
  const spots = Object.fromEntries(switches.map((s, i) => [s.id, place(s, i)]))
  const vlan = id => vlans.find(v => v.id === id)
  const local = e => { const r = inner.current.getBoundingClientRect(), k = r.width / (inner.current.offsetWidth || r.width) || 1; return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k } } // k: zoom CSS de pantallas grandes

  const width = Math.max(900, ...Object.values(spots).map(p => p.x + W + 60))
  const height = Math.max(520, ...Object.values(spots).map(p => p.y + H + 80))

  // Mover una ficha.
  const down = (e, s) => {
    if (!canWrite || e.button > 0 || e.target.closest('.swnode-link')) return
    const m = local(e), p = spots[s.id]
    drag.current = { id: s.id, dx: m.x - p.x, dy: m.y - p.y, moved: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const move = (e, s) => {
    const d = drag.current
    if (!d || d.id !== s.id) return
    const m = local(e)
    d.moved = true
    setPos(o => ({ ...o, [s.id]: { x: Math.max(0, Math.round(m.x - d.dx)), y: Math.max(0, Math.round(m.y - d.dy)) } }))
  }
  const up = (s) => {
    const d = drag.current
    drag.current = null
    if (d?.moved && pos[s.id]) api(`/switches/${s.id}/pos`, { method: 'PUT', body: pos[s.id] }).catch(() => {})
  }

  // Tirar un cable desde el punto de una ficha hasta otra.
  const startWire = (e, s) => {
    if (!canWrite) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    setWire({ from: s, ...local(e) })
  }
  const moveWire = e => { if (wire) setWire(w => ({ ...w, ...local(e) })) }
  const endWire = e => {
    if (!wire) return
    const target = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-node]')
    const to = target && switches.find(s => s.id === Number(target.dataset.node))
    const from = wire.from
    setWire(null)
    if (!to || to.id === from.id) return
    const free = s => range(1, totalOf(s)).filter(n => !at(s, n))
    const fa = free(from), fb = free(to)
    if (!fa.length || !fb.length) { run(async () => { throw new Error(`No quedan puertos libres en ${!fa.length ? from.name : to.name}`) }); return }
    setJoin({ a: from, b: to, pa: fa.find(n => expand(from)[n - 1]?.sfp) || fa[fa.length - 1], pb: fb.find(n => expand(to)[n - 1]?.sfp) || fb[fb.length - 1], vlan_id: '' })
  }
  const connect = e => {
    e.preventDefault()
    run(async () => {
      await api(`/switches/${join.a.id}/ports/${join.pa}`, { method: 'PUT', body: { type: 'switch', peer_switch_id: join.b.id, peer_port: join.pb, vlan_id: join.vlan_id || null } })
      setJoin(null); reload()
    })
  }
  const cut = () => run(async () => { await api(`/switches/${cable.l.switch_id}/ports/${cable.l.port}`, { method: 'DELETE' }); setCable(null); reload() })
  const tidy = () => run(async () => {
    const next = Object.fromEntries(switches.map((s, i) => [s.id, auto(i)]))
    setPos(next)
    await Promise.all(switches.map(s => api(`/switches/${s.id}/pos`, { method: 'PUT', body: next[s.id] })))
  })

  // Punto del borde de una ficha en direccion a otra.
  const edge = (c, o) => {
    const dx = o.x - c.x, dy = o.y - c.y
    if (!dx && !dy) return c
    const t = Math.min(dx ? (W / 2) / Math.abs(dx) : Infinity, dy ? (H / 2) / Math.abs(dy) : Infinity)
    return { x: c.x + dx * t, y: c.y + dy * t }
  }
  const center = id => spots[id] && { x: spots[id].x + W / 2, y: spots[id].y + H / 2 }
  const pairs = {}
  const wires = links.filter(l => l.peer_switch_id && spots[l.switch_id] && spots[l.peer_switch_id]).map(l => {
    const key = [l.switch_id, l.peer_switch_id].sort().join('-')
    const k = pairs[key] = (pairs[key] || 0) + 1
    return { l, key, k }
  }).map(w => {
    const n = pairs[w.key], ca = center(w.l.switch_id), cb = center(w.l.peer_switch_id)
    const len = Math.hypot(cb.x - ca.x, cb.y - ca.y) || 1
    const off = (w.k - 1 - (n - 1) / 2) * 16, nx = -(cb.y - ca.y) / len * off, ny = (cb.x - ca.x) / len * off
    const a = edge({ x: ca.x + nx, y: ca.y + ny }, { x: cb.x + nx, y: cb.y + ny }), b = edge({ x: cb.x + nx, y: cb.y + ny }, { x: ca.x + nx, y: ca.y + ny })
    return { ...w, a, b }
  })

  const byId = id => switches.find(s => s.id === id)
  const colorOf = l => { const v = vlan(l.vlan_id); return v ? vlanColor(v) : '#a855f7' }
  const label = l => `${portName(byId(l.switch_id), l.port)} ↔ ${portName(byId(l.peer_switch_id), l.peer_port)}`
  const free = s => range(1, totalOf(s)).filter(n => !at(s, n))

  return <>
    <div className="swmap-bar">
      <span className="muted">{canWrite ? 'Arrastre una ficha para moverla. Arrastre el punto de su borde derecho hasta otra ficha para conectarlas. Clic en un cable para verlo o quitarlo.' : 'Clic en un cable para ver su detalle.'}</span>
      {canWrite && switches.length > 1 && <button className="ghost sm write" onClick={tidy}>Acomodar</button>}
    </div>
    <div className="swmap" role="region" aria-label="Mapa de switches">
      <div className="swmap-in" ref={inner} style={{ width, height }} onPointerMove={moveWire} onPointerUp={endWire}>
        <svg className="swmap-wires" width={width} height={height}>
          {wires.map(({ l, a, b }) => <g key={l.id} className={hot === l.id ? 'on' : ''} onPointerEnter={() => setHot(l.id)} onPointerLeave={() => setHot(null)} onClick={() => setCable({ l })}>
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="hit" />
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="wire" style={{ stroke: colorOf(l) }} />
            <g transform={`translate(${(a.x + b.x) / 2},${(a.y + b.y) / 2})`}>
              <rect x={-30} y={-9} width={60} height={18} rx={9} className="pill" />
              <text textAnchor="middle" dy="4" className="pilltext">{label(l)}</text>
            </g>
          </g>)}
          {wire && <line x1={center(wire.from.id).x} y1={center(wire.from.id).y} x2={wire.x} y2={wire.y} className="wire temp" />}
        </svg>
        {switches.map(s => {
          const p = spots[s.id], all = totalOf(s), plan = expand(s), st = status.hosts[s.host_id]
          const used = range(1, all).filter(n => at(s, n)).length
          return <div key={s.id} data-node={s.id} className={'swnode' + (canWrite ? ' can' : '') + (wire && wire.from.id !== s.id ? ' target' : '')}
            style={{ left: p.x, top: p.y, width: W, height: H }}
            onPointerDown={e => down(e, s)} onPointerMove={e => move(e, s)} onPointerUp={() => up(s)} onPointerCancel={() => up(s)}>
            <div className="swnode-head">
              <span className={'led' + (st ? st.up ? ' up' : ' down' : '')} title={st ? st.up ? 'Responde' : 'Sin respuesta' : 'Sin monitoreo'} />
              <b title={s.name}>{s.name}</b>
            </div>
            <small className="muted swnode-sub">{[s.ip, s.model].filter(Boolean).join(' · ') || ' '}</small>
            <div className="swnode-ports" aria-hidden="true">{plan.map(pt => { const c = at(s, pt.n); return <i key={pt.n} className={(pt.sfp ? 'sfp ' : '') + (c ? c.peer ? 'trunk' : 'used' : '')} /> })}</div>
            <small className="muted">{used} de {all} en uso</small>
            {canWrite && <button type="button" className="swnode-link" aria-label={`Conectar ${s.name} con otro switch: arrastre hasta él`} data-tip="Arrastre hasta otro switch"
              onPointerDown={e => startWire(e, s)} onPointerMove={moveWire} onPointerUp={endWire}><Link2 size={13} /></button>}
          </div>
        })}
        {!switches.length && <p className="muted" style={{ padding: 24 }}>Aún no hay switches.</p>}
      </div>
    </div>

    {join && <Modal title={`Conectar ${join.a.name} con ${join.b.name}`} onClose={() => setJoin(null)}>
      <form className="grid" onSubmit={connect}>
        <Field label={`Puerto en ${join.a.name} *`}><Select required clearable={false} value={join.pa} options={free(join.a).map(n => ({ id: n, text: portName(join.a, n) }))} onChange={v => setJoin(j => ({ ...j, pa: Number(v) }))} /></Field>
        <Field label={`Puerto en ${join.b.name} *`}><Select required clearable={false} value={join.pb} options={free(join.b).map(n => ({ id: n, text: portName(join.b, n) }))} onChange={v => setJoin(j => ({ ...j, pb: Number(v) }))} /></Field>
        <Field label="VLAN" full><Select placeholder="Sin VLAN" value={join.vlan_id} options={vlans.map(v => ({ id: v.id, text: `${v.vid} - ${v.name}` }))} onChange={v => setJoin(j => ({ ...j, vlan_id: v }))} /></Field>
        <div className="full row end"><button type="button" className="ghost" onClick={() => setJoin(null)}>Cancelar</button><button>Conectar</button></div>
      </form>
    </Modal>}

    {cable && <Modal title="Cable entre switches" onClose={() => setCable(null)}>
      <p><b>{byId(cable.l.switch_id)?.name}</b> · puerto {portName(byId(cable.l.switch_id), cable.l.port)}<br /><b>{byId(cable.l.peer_switch_id)?.name}</b> · puerto {portName(byId(cable.l.peer_switch_id), cable.l.peer_port)}</p>
      <p className="muted">{vlan(cable.l.vlan_id) ? `VLAN ${vlan(cable.l.vlan_id).vid} · ${vlan(cable.l.vlan_id).name}` : 'Sin VLAN'}{cable.l.notes ? ` · ${cable.l.notes}` : ''}</p>
      <div className="row end"><button className="ghost" onClick={() => setCable(null)}>Cerrar</button>{canWrite && <button className="danger write" onClick={cut}>Desconectar</button>}</div>
    </Modal>}
  </>
}
