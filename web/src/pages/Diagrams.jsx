// Editor de topologías (mapa de red): nodos arrastrables con iconos, enlaces de distintos tipos con su estado en vivo,
// zoom, cuadrícula imantada y guardado en la base como un JSON { nodes, links }.
import React, { useEffect, useRef, useState } from 'react'
import { ArrowLeft, SatelliteDish, Cloud, RadioTower, Globe, Router, BrickWallShield, Network, Wifi, Server, Monitor, Printer, MonitorCog, Cctv, HardDrive, Fingerprint, Fence, Receipt, ZoomIn, ZoomOut, Maximize, Maximize2, Minimize2, RefreshCw, TriangleAlert, CircleCheck, Trash2, X, Cable as CableIcon, Grid3x3, Square, Type } from 'lucide-react'
import { api } from '../api.js'
import { confirmDialog } from '../system.jsx'
import { Page, Select, useData, run } from '../ui.jsx'

// Tipo de nodo: [nombre, icono, color].
// Tipos de nodo: nombre, icono y color.
export const KINDS = {
  internet: ['Internet', Globe, '#0ea5e9'], router: ['Router', Router, '#6366f1'], firewall: ['Firewall', BrickWallShield, '#f43f5e'],
  switch: ['Switch', Network, '#14b8a6'], ap: ['Access Point', Wifi, '#a855f7'], servidor: ['Servidor', Server, '#64748b'],
  pc: ['PC', Monitor, '#3b82f6'], impresora: ['Impresora', Printer, '#f59e0b'],
  vm: ['Máquina virtual', MonitorCog, '#0891b2'], camara: ['Cámara', Cctv, '#ec4899'], nvr: ['NVR', HardDrive, '#8b5cf6'],
  reloj: ['Reloj control', Fingerprint, '#10b981'], torniquete: ['Torniquete', Fence, '#ea580c'], tickets: ['Impresora de tickets', Receipt, '#ca8a04'],
  isp: ['ISP', RadioTower, '#0284c7'], nube: ['Nube', Cloud, '#64a3f5'], starlink: ['Starlink', SatelliteDish, '#475569']
}
// Tipo de conexión de un enlace: [nombre, color, grosor]. Va como cuarto dato del enlace.
// Tipos de enlace (fibra, UTP, inalámbrico...) con su color y grosor.
export const LINKS = {
  fibra10: ['FO 10 Gb', '#f97316', 6], fibra1: ['FO 1 Gb', '#eab308', 4.5], lan25: ['LAN 2,5 Gb', '#2563eb', 4], ethernet: ['LAN 1 Gb', '#38bdf8', 3.5], lan100: ['LAN 100 Mb', '#94a3b8', 2.5], wifi: ['PTP (radioenlace)', '#a855f7', 3.5], ping: ['Conexión ping', '#22c55e', 2.5]
}
// Paleta de abajo, como en Packet Tracer: equipos por categoría y los cables aparte.
// Agrupación de los tipos de nodo en la paleta.
const GROUPS = {
  red: ['Red', ['internet', 'isp', 'starlink', 'nube', 'router', 'firewall', 'switch', 'ap']],
  equipos: ['Equipos', ['servidor', 'vm', 'pc', 'nvr']],
  perifericos: ['Periféricos', ['impresora', 'tickets', 'camara', 'reloj', 'torniquete']]
}
// Paquetes que viajan por un cable en línea: [velocidad px/s, separación px]. Más ancho de banda, más rápidos y más densos.
// Velocidad de la animación del flujo según el tipo de enlace.
export const FLOW = { fibra10: [300, 60], lan25: [200, 80], fibra1: [130, 110], ethernet: [130, 110], lan100: [60, 170], wifi: [100, 120], ping: [90, 120] }
// Topología vacía para empezar a dibujar.
const NEW = () => ({ name: 'Mapa de red', data: { nodes: [], links: [] } })
// El cable toma el color de su tipo de conexión; con ping correcto se ve verde y rojo cuando un extremo no responde.
// Estilo de un enlace según su tipo, su estado (arriba o caído) y si está seleccionado.
export const wire = (type, state, selected) => !LINKS[type] || selected ? undefined
  : { stroke: state === 'down' ? '#ef4444' : state === 'up' ? '#22c55e' : LINKS[type][1], strokeWidth: LINKS[type][2], opacity: 1, ...(type === 'wifi' && state !== 'down' && { strokeDasharray: '2 7', strokeLinecap: 'round' }), ...(type === 'ping' && state !== 'down' && { strokeDasharray: '7 6', strokeLinecap: 'round' }) }
// Los equipos encajan en la cuadrícula del lienzo.
// Tamaño de la cuadrícula; los nodos se pegan a ella.
const GRID = 28, snap = v => Math.round(v / GRID) * GRID
// Puntos de paso de un cable (coordenadas del mapa). Acepta el formato anterior: un único desvío [dx, dy] desde el medio.
// Puntos intermedios de un enlace con codos.
export const waypoints = (bend, p, q) => !bend?.length ? [] : typeof bend[0] === 'number' ? [[(p.x + q.x) / 2 + bend[0], (p.y + q.y) / 2 + bend[1]]] : bend
// Curva suave que pasa por todos los puntos (Catmull-Rom convertida a Bézier).
// Convierte una lista de puntos en el trazado SVG de la línea.
export const through = pts => pts.reduce((d, pt, i) => {
  if (!i) return `M${pt[0]},${pt[1]}`
  const a = pts[i - 2] || pts[i - 1], b = pts[i - 1], c = pt, e = pts[i + 1] || pt
  return d + ` C${b[0] + (c[0] - a[0]) / 6},${b[1] + (c[1] - a[1]) / 6} ${c[0] - (e[0] - b[0]) / 6},${c[1] - (e[1] - b[1]) / 6} ${c[0]},${c[1]}`
}, '')
// Limita el zoom entre 0,3 y 2,5.
const clamp = (z, lo = .3, hi = 2.5) => Math.min(hi, Math.max(lo, z))
// Tipo probable según el nombre del host; se puede cambiar en el panel.
// Adivina el tipo de nodo por su nombre (isp, starlink, firewall...).
const guess = name => /^starlink/i.test(name) ? 'starlink' : /^(isp|entel|movistar|vtr|claro|wom|gtd|mundo)\b/i.test(name) ? 'isp' : /^(nube|cloud|aws|azure|gcp)/i.test(name) ? 'nube' : /^(vm|vps)\b|^vm[-_ ]?\d|virtual/i.test(name) ? 'vm' : /^(cam|camara|cctv)/i.test(name) ? 'camara' : /^nvr|^dvr/i.test(name) ? 'nvr'
  : /^(reloj|rc[-_ ])/i.test(name) ? 'reloj' : /^(torniquete|tq[-_ ])/i.test(name) ? 'torniquete' : /^(tk|ticket)/i.test(name) ? 'tickets'
  : /^(sw|switch)/i.test(name) ? 'switch' : /^(rt|router)/i.test(name) ? 'router' : /^(fw|firewall)/i.test(name) ? 'firewall'
  : /^(srv|server)/i.test(name) ? 'servidor' : /^ap\b/i.test(name) ? 'ap' : /^(imp|prn)/i.test(name) ? 'impresora' : 'pc'

// Pantalla del editor: lista de mapas, lienzo, paleta, propiedades y guardado.
export default function Diagrams({ arg }) {
  const [hosts] = useData('/hosts')
  const [doc, setDoc] = useState(NEW)
  const [sel, setSel] = useState(null)       // { node: id } o { link: índice }
  const [from, setFrom] = useState(null)     // origen de una conexión en curso
  const [view, setView] = useState({ x: 0, y: 0, z: 1 })
  const [status, setStatus] = useState({ hosts: {} })
  const [live, setLive] = useState(true)
  const [cable, setCable] = useState(null)   // herramienta de cable activa: se hace clic en origen y destino
  const [tab, setTab] = useState('red')
  const [full, setFull] = useState(false)
  const [group, setGroup] = useState([])     // equipos elegidos en conjunto (Mayús + clic, o Mayús + arrastrar un recuadro)
  const [box, setBox] = useState(null)       // recuadro de selección en pantalla
  const svg = useRef()
  const { nodes, links } = doc.data
  const shapes = doc.data.shapes || []        // cuadros y textos sueltos del mapa
  const setData = fn => setDoc(d => ({ ...d, data: fn(d.data) }))

  const refresh = () => api('/diagrams/status').then(setStatus).catch(() => {})
  useEffect(() => {
    if (!live) return
    refresh()
    const timer = setInterval(() => { if (!document.hidden) refresh() }, 30_000)
    return () => clearInterval(timer)
  }, [live])

  // La rueda acerca y aleja hacia el puntero (necesita un oyente que pueda detener el desplazamiento).
  useEffect(() => {
    const el = svg.current
    const wheel = e => {
      e.preventDefault()
      const box = el.getBoundingClientRect(), px = e.clientX - box.left, py = e.clientY - box.top
      setView(v => { const z = clamp(v.z * (e.deltaY < 0 ? 1.12 : 1 / 1.12)); return { z, x: px - (px - v.x) * z / v.z, y: py - (py - v.y) * z / v.z } })
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])

  const zoom = factor => {
    const { width, height } = svg.current.getBoundingClientRect()
    setView(v => { const z = clamp(v.z * factor); return { z, x: width / 2 - (width / 2 - v.x) * z / v.z, y: height / 2 - (height / 2 - v.y) * z / v.z } })
  }
  // El lienzo ocupa toda el área: se deja libre la franja de la cabecera (arriba) y de la paleta (abajo).
  const fit = (all = nodes) => {
    if (!all.length) return setView({ x: 0, y: 0, z: 1 })
    const { width, height } = svg.current.getBoundingClientRect()
    const top = 84, bottom = 134, free = Math.max(height - top - bottom, 200)
    const xs = all.map(n => n.x), ys = all.map(n => n.y)
    const w = Math.max(...xs) - Math.min(...xs) + 280, h = Math.max(...ys) - Math.min(...ys) + 240
    const z = clamp(Math.min(width / w, free / h) * .8, .3, .9)   // vista inicial algo alejada, para ver todo el mapa con holgura
    setView({ z, x: width / 2 - (Math.min(...xs) + Math.max(...xs)) / 2 * z, y: top + free / 2 - ((Math.min(...ys) + Math.max(...ys)) / 2 + 30) * z })
  }

  const drag = (e, move) => {
    const x = e.clientX, y = e.clientY
    const on = ev => move(ev.clientX - x, ev.clientY - y)
    const up = () => { removeEventListener('pointermove', on); removeEventListener('pointerup', up) }
    addEventListener('pointermove', on); addEventListener('pointerup', up)
  }
  const pan = e => {
    setSel(null); setFrom(null)
    if (e.shiftKey) {   // recuadro de selección
      const r = svg.current.getBoundingClientRect(), x0 = e.clientX - r.left, y0 = e.clientY - r.top
      let cur = { x0, y0, x1: x0, y1: y0 }
      const on = ev => { cur = { x0, y0, x1: ev.clientX - r.left, y1: ev.clientY - r.top }; setBox(cur) }
      const up = () => {
        removeEventListener('pointermove', on); removeEventListener('pointerup', up); setBox(null)
        const [ax, bx] = [cur.x0, cur.x1].sort((a, b) => a - b), [ay, by] = [cur.y0, cur.y1].sort((a, b) => a - b)
        setGroup(nodes.filter(n => { const px = n.x * view.z + view.x, py = n.y * view.z + view.y; return px >= ax && px <= bx && py >= ay && py <= by }).map(n => n.id))
      }
      addEventListener('pointermove', on); addEventListener('pointerup', up)
      return
    }
    setGroup([]); const start = view; drag(e, (dx, dy) => setView({ ...start, x: start.x + dx, y: start.y + dy }))
  }
  const down = (e, node) => {
    e.preventDefault(); e.stopPropagation()
    // Con un cable elegido: el primer clic marca el origen (y el equipo aún se puede arrastrar); el segundo lo conecta y suelta la herramienta.
    if ((cable || from) && from && from !== node.id) {
      if (!links.some(([a, b]) => (a === from && b === node.id) || (b === from && a === node.id)))
        setData(d => ({ ...d, links: [...d.links, [from, node.id, '', cable || undefined]] }))
      setFrom(null); setCable(null); setSel({ node: node.id })
      return
    }
    if (cable && !from) setFrom(node.id)
    if (e.shiftKey || e.ctrlKey || e.metaKey) {   // suma o quita el equipo del conjunto
      const base = group.length ? group : sel?.node ? [sel.node] : []
      setGroup(base.includes(node.id) ? base.filter(x => x !== node.id) : [...base, node.id]); setSel(null)
      return
    }
    const together = group.length > 1 && group.includes(node.id)
    if (together) setSel(null); else { setGroup([]); setSel({ node: node.id }) }
    // Arrastrar uno del conjunto mueve a todos, manteniendo su separación.
    const ids = together ? group : [node.id], start = Object.fromEntries(nodes.filter(n => ids.includes(n.id)).map(n => [n.id, { x: n.x, y: n.y }]))
    drag(e, (dx, dy) => (dx || dy) && setData(d => ({ ...d, nodes: d.nodes.map(n => start[n.id]
      ? { ...n, x: snap(start[n.id].x + dx / view.z), y: snap(start[n.id].y + dy / view.z) } : n) })))
  }
  // Puntos de paso del cable: se arrastran; los puntos huecos entre dos puntos crean uno nuevo.
  const setPoints = (i, pts) => setData(d => ({ ...d, links: d.links.map((l, j) => j === i ? [l[0], l[1], l[2], l[3], l[4], pts?.length ? pts : undefined] : l) }))
  const pointDrag = (e, i, k, insert, at) => {
    e.preventDefault(); e.stopPropagation(); setSel({ link: i, point: k })
    const l = links[i], p = nodes.find(n => n.id === l[0]), q = nodes.find(n => n.id === l[1]), half = GRID / 2
    let pts = waypoints(l[5], p, q).map(x => [...x])
    if (insert) pts.splice(k, 0, at)
    const o = pts[k], base = pts
    drag(e, (dx, dy) => setPoints(i, base.map((x, j) => j === k ? [Math.round((o[0] + dx / view.z) / half) * half, Math.round((o[1] + dy / view.z) / half) * half] : x)))
  }
  // Cuadros (zonas) y textos libres.
  const SWATCH = ['#6366f1', '#22c55e', '#f59e0b', '#ef4444', '#06b6d4', '#a855f7', '#94a3b8']
  const setShapes = fn => setData(d => ({ ...d, shapes: fn(d.shapes || []) }))
  const editShape = (id, patch) => setShapes(a => a.map(x => x.id === id ? { ...x, ...patch } : x))
  const addShape = type => {
    const { width, height } = svg.current.getBoundingClientRect()
    const x = snap((width / 2 - view.x) / view.z) - (type === 'box' ? 168 : 56), y = snap((height / 2 - view.y) / view.z) - (type === 'box' ? 112 : 0)
    const sh = type === 'box' ? { id: Date.now() + Math.random(), type, x, y, w: 336, h: 224, text: 'Zona', color: SWATCH[0] } : { id: Date.now() + Math.random(), type, x, y, text: 'Texto', size: 20 }
    setShapes(a => [...a, sh]); setSel({ shape: sh.id }); setGroup([])
  }
  const shapeDown = (e, sh) => {
    e.preventDefault(); e.stopPropagation(); setSel({ shape: sh.id }); setGroup([])
    const o = { x: sh.x, y: sh.y }
    drag(e, (dx, dy) => (dx || dy) && editShape(sh.id, { x: snap(o.x + dx / view.z), y: snap(o.y + dy / view.z) }))
  }
  const resizeDown = (e, sh) => {
    e.preventDefault(); e.stopPropagation()
    const o = { w: sh.w, h: sh.h }
    drag(e, (dx, dy) => editShape(sh.id, { w: Math.max(GRID * 4, snap(o.w + dx / view.z)), h: Math.max(GRID * 3, snap(o.h + dy / view.z)) }))
  }
  const curShape = shapes.find(x => x.id === sel?.shape)
  const alignAll = () => setData(d => ({ ...d, nodes: d.nodes.map(n => ({ ...n, x: snap(n.x), y: snap(n.y) })) }))

  // Sin posición, el equipo entra al centro de la vista; al arrastrarlo desde la paleta, donde se suelta.
  const add = (kind, extra = {}, at) => {
    const { width, height } = svg.current.getBoundingClientRect()
    const i = nodes.length % 6
    const node = { id: Date.now() + Math.random(), kind, label: KINDS[kind][0], ...extra,
      x: at ? snap((at.x - view.x) / view.z) : snap((width / 2 - view.x) / view.z) + (i - 3) * 40, y: at ? snap((at.y - view.y) / view.z) : snap((height / 2 - view.y) / view.z) + i * 30 }
    setData(d => ({ ...d, nodes: [...d.nodes, node] }))
    setSel({ node: node.id })
  }
  const host = id => hosts.find(h => h.id === Number(id))
  const hostOptions = hosts.map(h => ({ id: h.id, text: `${h.hostname} ${h.ip || ''}` }))
  // El tipo de equipo de la tabla de hosts manda; sin él, se adivina por el nombre.
  const kindOf = h => Object.keys(KINDS).find(k => KINDS[k][0] === h.device) || (h.device === 'Notebook' ? 'pc' : guess(h.hostname))
  const addHost = id => { const h = host(id); if (h) add(kindOf(h), { label: h.hostname, host_id: h.id }) }

  const drop = e => {
    e.preventDefault()
    const kind = e.dataTransfer.getData('text/kind'), box = svg.current.getBoundingClientRect()
    if (KINDS[kind]) add(kind, {}, { x: e.clientX - box.left, y: e.clientY - box.top })
  }
  const focus = n => {
    const { width, height } = svg.current.getBoundingClientRect()
    setSel({ node: n.id }); setView(v => ({ ...v, x: width / 2 - n.x * v.z, y: height / 2 - n.y * v.z }))
  }

  const current = nodes.find(n => n.id === sel?.node)
  const link = sel?.link !== undefined ? links[sel.link] : null
  const change = patch => setData(d => ({ ...d, nodes: d.nodes.map(n => n.id === sel.node ? { ...n, ...patch } : n) }))
  const removeNode = () => { setData(d => ({ ...d, nodes: d.nodes.filter(n => n.id !== sel.node), links: d.links.filter(l => l[0] !== sel.node && l[1] !== sel.node) })); setSel(null) }

  // Esc sale del cable o de la pantalla completa; Supr quita lo seleccionado (si no se está escribiendo).
  useEffect(() => {
    const key = e => {
      const typing = /input|textarea|select/i.test(e.target.tagName)
      if (e.key === 'Escape') { if (cable || from) { setCable(null); setFrom(null) } else setFull(false) }
      else if (e.key === 'Delete' && !typing && !document.documentElement.classList.contains('readonly')) {
        if (sel?.shape) { setShapes(a => a.filter(x => x.id !== sel.shape)); setSel(null) }
        else if (group.length > 1) { setData(d => ({ ...d, nodes: d.nodes.filter(n => !group.includes(n.id)), links: d.links.filter(l => !group.includes(l[0]) && !group.includes(l[1])) })); setGroup([]) }
        else if (sel?.node) removeNode()
        else if (sel?.link !== undefined && sel.point !== undefined) {
          const l = links[sel.link], p = nodes.find(n => n.id === l[0]), q = nodes.find(n => n.id === l[1])
          setPoints(sel.link, waypoints(l[5], p, q).filter((_, j) => j !== sel.point)); setSel({ link: sel.link })
        }
        else if (sel?.link !== undefined) { setData(d => ({ ...d, links: d.links.filter((l, i) => i !== sel.link) })); setSel(null) }
      }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })
  // El mapa que se abre viene en la ruta: /diagrams/<id> o /diagrams/nuevo.
  useEffect(() => {
    setSel(null); setFrom(null); setGroup([])
    if (arg === 'nuevo') { setDoc(NEW()); setView({ x: 0, y: 0, z: 1 }); return }
    let stale = false
    api('/diagrams').then(all => {
      if (stale) return
      const found = all.find(d => d.id === Number(arg))
      if (!found) { location.hash = '/diagrams'; return }
      setDoc(found); fit(found.data.nodes)
    }).catch(() => {})
    return () => { stale = true }
  }, [arg])
  const save = () => run(async () => {
    const saved = await api(doc.id ? '/diagrams/' + doc.id : '/diagrams', { method: doc.id ? 'PUT' : 'POST', body: doc })
    setDoc(saved)
    if (!doc.id) location.hash = '/diagrams/' + saved.id
  })
  const remove = async () => {
    if (await confirmDialog(`¿Eliminar el mapa «${doc.name}»?`, 'Eliminar'))
      run(async () => { await api('/diagrams/' + doc.id, { method: 'DELETE' }); location.hash = '/diagrams' })
  }

  // up, down o sin dato (no está ligado a un host con IP, o el estado en vivo está apagado).
  const state = n => { const s = live && status.hosts[n.host_id]; return !s ? 'none' : s.up ? 'up' : 'down' }
  const count = s => nodes.filter(n => state(n) === s).length

  // Geometría de un enlace: curva en S (vertical si los equipos están más separados en alto que en ancho) y posición de su etiqueta.
  const shape = ([a, b, note, type, , bend]) => {
    const p = nodes.find(n => n.id === a), q = nodes.find(n => n.id === b)
    if (!p || !q) return null
    const ends = [state(p), state(q)]
    const kind = ends.includes('down') ? 'down' : ends.every(s => s === 'up') ? 'up' : 'none'
    const text = [LINKS[type]?.[0], note, kind === 'down' && 'sin respuesta'].filter(Boolean).join(' · ')
    const vertical = Math.abs(q.y - p.y) > Math.abs(q.x - p.x)
    const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }
    // Con puntos de paso, el cable es una curva suave por todos ellos.
    const wps = waypoints(bend, p, q), list = [[p.x, p.y], ...wps, [q.x, q.y]]
    const d = wps.length ? through(list)
      : vertical ? `M${p.x},${p.y} C${p.x},${(p.y + q.y) / 2} ${q.x},${(p.y + q.y) / 2} ${q.x},${q.y}`
      : `M${p.x},${p.y} C${(p.x + q.x) / 2},${p.y} ${(p.x + q.x) / 2},${q.y} ${q.x},${q.y}`
    const pw = text.length * 6.3 + 18
    // La etiqueta va sobre el cable y por encima de los equipos, así nada la tapa.
    // La etiqueta va siempre a mitad del cable (el punto medio de la curva en S coincide con el de los dos equipos).
    const m = list.length >> 1, at = !wps.length ? mid : list.length % 2 ? { x: list[m][0], y: list[m][1] } : { x: (list[m - 1][0] + list[m][0]) / 2, y: (list[m - 1][1] + list[m][1]) / 2 }
    // Paquetes en ambos sentidos, a velocidad constante sin importar el largo del cable.
    const [speed, gap] = FLOW[type] || [90, 120], len = Math.hypot(q.x - p.x, q.y - p.y) * 1.12
    const n = Math.min(8, Math.max(2, Math.round(len / gap))), dur = Math.max(len / speed, .4)
    const color = '#22c55e'
    const packets = Array.from({ length: n }, (_, i) => ({ i, dur, begin: dur * i / n, back: i % 2 === 1, color, r: speed > 150 ? 5 : 4 }))
    return { d, kind, text, pw, at, packets, wps, list }
  }

  const problems = nodes.filter(n => state(n) === 'down')
  const typeName = LINKS[cable]?.[0]

  return <div className={'noc' + (full ? ' full' : '')}>
    <header className="noc-head">
      <a className="btn ghost icon" data-tip="Volver a los mapas" aria-label="Volver a los mapas" href="#/diagrams"><ArrowLeft size={17} /></a>
      <input className="noc-title write" aria-label="Nombre del mapa" value={doc.name} onChange={e => setDoc({ ...doc, name: e.target.value })} />
      <h1 className="noc-title ro">{doc.name}</h1>
      <div className="noc-stats">
        <div className="stat-up"><b>{count('up')}</b><span>En línea</span></div>
        <div className="stat-down"><b>{count('down')}</b><span>Sin respuesta</span></div>
        <div className="stat-none"><b>{count('none')}</b><span>Sin monitoreo</span></div>
      </div>
      <div className="grow" />
      <div className="write noc-host"><Select placeholder="+ Host de la tabla" value="" options={hostOptions} onChange={addHost} /></div>
      <label className="check live"><input type="checkbox" checked={live} onChange={e => setLive(e.target.checked)} /> En vivo</label>
      <button className="ghost icon" data-tip="Imprimir" aria-label="Imprimir" onClick={() => window.print()}><Printer size={16} /></button>
      {doc.id && <button className="write ghost icon danger" data-tip="Eliminar mapa" aria-label="Eliminar mapa" onClick={remove}><Trash2 size={16} /></button>}
      <button className="ghost icon" data-tip={full ? 'Salir de pantalla completa' : 'Pantalla completa'} aria-label="Pantalla completa" onClick={() => setFull(!full)}>{full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button>
      <button className="write" onClick={save}>Guardar</button>
    </header>
    <div className="noc-body">
      <div className="card map print-area noc-canvas">
        <svg ref={svg} className={'diagram' + (from || cable ? ' linking' : '')} onPointerDown={pan} onDragOver={e => e.preventDefault()} onDrop={drop}>
          <defs>
            <pattern id="grid" width="28" height="28" patternUnits="userSpaceOnUse" patternTransform={`translate(${view.x - GRID / 2 * view.z},${view.y - GRID / 2 * view.z}) scale(${view.z})`}>
              <circle cx={GRID / 2} cy={GRID / 2} r="1.4" className="map-dot" /></pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#grid)" />
          <g transform={`translate(${view.x},${view.y}) scale(${view.z})`}>
            {shapes.filter(x => x.type === 'box').map(b => <g key={b.id} style={{ '--c': b.color }} className={'map-shape' + (sel?.shape === b.id ? ' selected' : '')}>
              <rect x={b.x} y={b.y} width={b.w} height={b.h} rx="16" className="box" onPointerDown={e => shapeDown(e, b)} />
              <text x={b.x + 16} y={b.y + 26} className="box-title" style={{ fill: b.color }} pointerEvents="none">{b.text}</text>
              {sel?.shape === b.id && <rect x={b.x + b.w - 7} y={b.y + b.h - 7} width="14" height="14" rx="4" className="resize write" onPointerDown={e => resizeDown(e, b)} />}
            </g>)}
            {links.map((l, i) => {
              const g = shape(l); if (!g) return null
              return <g key={i} className={'map-link ' + g.kind + (sel?.link === i ? ' selected' : '')} onPointerDown={e => { e.stopPropagation(); setSel({ link: i }) }}>
                <path className="hit" d={g.d} />
                <path className="wire" d={g.d} style={wire(l[3], g.kind, sel?.link === i)} />
                {g.kind === 'up' && g.packets.map(k => <circle key={k.i} r={k.r} className="packet" style={{ fill: k.color, color: k.color }}>
                  <animateMotion path={g.d} dur={k.dur + 's'} begin={`-${k.begin}s`} repeatCount="indefinite" calcMode="linear" {...(k.back && { keyPoints: '1;0', keyTimes: '0;1' })} /></circle>)}
              </g>
            })}
            {nodes.map(n => {
              const [, Icon, color] = KINDS[n.kind] || KINDS.pc
              const s = state(n), h = host(n.host_id), ms = status.hosts[n.host_id]?.ms
              const sub = h?.ip ? `${h.ip}${s === 'up' && ms != null ? ` · ${Math.round(ms) || '<1'} ms` : s === 'down' ? ' · sin respuesta' : ''}` : ''
              const half = n.label.length * 4.2 + 14
              return <g key={n.id} transform={`translate(${n.x},${n.y})`} onPointerDown={e => down(e, n)} className={'map-node ' + s + (sel?.node === n.id || from === n.id || group.includes(n.id) ? ' selected' : '')}>
                {s === 'down' && <rect className="alarm" x="-46" y="-46" width="92" height="92" rx="28" />}
                <rect className="halo" x="-42" y="-42" width="84" height="84" rx="26" />
                <rect x="-33" y="-33" width="66" height="66" rx="19" fill={color} />
                <Icon x="-19" y="-19" size={38} color="#fff" strokeWidth={1.7} aria-hidden="true" />
                {s !== 'none' && <circle className="state" cx="38" cy="-38" r="9" />}
                <rect className="tag-bg" x={-half} y="50" width={half * 2} height="26" rx="13" />
                <text className="name" y="68">{n.label}</text>
                {sub && <text className="sub" y="94">{sub}</text>}
              </g>
            })}
            {links.map((l, i) => {
              const g = shape(l); if (!g || !g.text || (l[4] && g.kind !== 'down')) return null
              return <g key={'t' + i} className={'map-link ' + g.kind + (sel?.link === i ? ' selected' : '')} transform={`translate(${g.at.x},${g.at.y})`} onPointerDown={e => { e.stopPropagation(); setSel({ link: i }) }}>
                <rect x={-g.pw / 2} y="-10" width={g.pw} height="20" rx="10" /><text y="3.8">{g.text}</text></g>
            })}
            {shapes.filter(x => x.type === 'text').map(t => <g key={t.id} className={'map-shape text' + (sel?.shape === t.id ? ' selected' : '')} onPointerDown={e => shapeDown(e, t)}>
              <rect x={t.x - 6} y={t.y - t.size} width={Math.max(24, t.text.length * t.size * .6) + 12} height={t.size * 1.5} rx="6" className="hitbox" />
              <text x={t.x} y={t.y} style={{ fontSize: t.size, fill: t.color || undefined }} className="free-text">{t.text}</text>
            </g>)}
            {sel?.link !== undefined && (() => {
              const g = links[sel.link] && shape(links[sel.link]); if (!g) return null
              const i = sel.link
              return <g className="write">
                {g.list.slice(0, -1).map((a, k) => { const b = g.list[k + 1], at = [Math.round((a[0] + b[0]) / 2), Math.round((a[1] + b[1]) / 2)]
                  return <circle key={'n' + k} className="bend-add" cx={at[0]} cy={at[1]} r="6" onPointerDown={e => pointDrag(e, i, k, true, at)}><title>Arrastre para agregar un punto</title></circle> })}
                {g.wps.map((w, k) => <circle key={'w' + k} className={'bend-handle' + (sel.point === k ? ' on' : '')} cx={w[0]} cy={w[1]} r="9" onPointerDown={e => pointDrag(e, i, k, false)}
                  onDoubleClick={() => setPoints(i, g.wps.filter((_, j) => j !== k))}><title>Arrastre para mover · doble clic para quitar</title></circle>)}
              </g>
            })()}
          </g>
          {box && <rect className="marquee" x={Math.min(box.x0, box.x1)} y={Math.min(box.y0, box.y1)} width={Math.abs(box.x1 - box.x0)} height={Math.abs(box.y1 - box.y0)} />}
        </svg>
        {group.length > 1 && !cable && !from && <div className="noc-hint">{group.length} equipos elegidos · arrastre uno para moverlos juntos · Supr para quitarlos · clic en el fondo para soltar</div>}
        {!nodes.length && <p className="map-empty">Arrastre equipos desde la paleta de abajo, o haga clic en uno para agregarlo.</p>}
        {(cable || from) && <div className="noc-hint">{typeName ? `Cable ${typeName}` : 'Conexión'} · {from ? 'elija el equipo de destino' : 'elija el equipo de origen'} · Esc para salir</div>}
        <div className="map-legend">
          {Object.entries(LINKS).filter(([k]) => links.some(l => l[3] === k)).map(([k, [name, color]]) => <em key={k} className="link-key"><i style={{ background: color }} />{name}</em>)}
          {live && status.at && <small>Actualizado {new Date(status.at).toLocaleTimeString('es')}</small>}
        </div>
        <div className="map-tools">
          <button className="ghost icon" data-tip="Acercar" aria-label="Acercar" onClick={() => zoom(1.2)}><ZoomIn size={16} /></button>
          <button className="ghost icon" data-tip="Alejar" aria-label="Alejar" onClick={() => zoom(1 / 1.2)}><ZoomOut size={16} /></button>
          <button className="ghost icon write" data-tip="Ajustar equipos a la cuadrícula" aria-label="Ajustar equipos a la cuadrícula" onClick={alignAll}><Grid3x3 size={16} /></button>
          <button className="ghost icon" data-tip="Ver todo" aria-label="Ver todo" onClick={() => fit()}><Maximize size={16} /></button>
          <button className="ghost icon" data-tip="Actualizar estado" aria-label="Actualizar estado" onClick={refresh}><RefreshCw size={16} /></button>
        </div>
        {current && <div className="map-panel write">
          <h4>Equipo <button className="ghost icon" aria-label="Cerrar" onClick={() => setSel(null)}><X size={14} /></button></h4>
          <label><span>Nombre</span><input value={current.label} onChange={e => change({ label: e.target.value })} /></label>
          <label><span>Tipo</span><Select clearable={false} value={current.kind} options={Object.entries(KINDS).map(([id, k]) => ({ id, text: k[0] }))} onChange={kind => change({ kind })} /></label>
          <label><span>Host monitoreado</span><Select placeholder="Ninguno" value={current.host_id || ''} options={hostOptions} onChange={v => change({ host_id: v ? Number(v) : undefined })} /></label>
          <button onClick={() => { setCable(null); setFrom(current.id) }}>{from ? 'Elija el destino…' : 'Conectar con…'}</button>
          <button className="ghost danger" onClick={removeNode}>Quitar del mapa</button>
        </div>}
        {curShape && <div className="map-panel write">
          <h4>{curShape.type === 'box' ? 'Cuadro' : 'Texto'} <button className="ghost icon" aria-label="Cerrar" onClick={() => setSel(null)}><X size={14} /></button></h4>
          <label><span>{curShape.type === 'box' ? 'Título' : 'Texto'}</span><input maxLength={80} value={curShape.text} onChange={e => editShape(curShape.id, { text: e.target.value })} /></label>
          {curShape.type === 'text' && <label><span>Tamaño</span><Select clearable={false} value={curShape.size} options={[[14, 'Pequeño'], [20, 'Normal'], [28, 'Grande'], [40, 'Muy grande']].map(([id, text]) => ({ id, text }))} onChange={v => editShape(curShape.id, { size: Number(v) })} /></label>}
          <div className="swatches" role="group" aria-label="Color">
            {curShape.type === 'text' && <button type="button" className={'sw none' + (!curShape.color ? ' on' : '')} aria-label="Color normal" onClick={() => editShape(curShape.id, { color: undefined })}>A</button>}
            {SWATCH.map(c => <button key={c} type="button" className={'sw' + (curShape.color === c ? ' on' : '')} style={{ background: c }} aria-label={'Color ' + c} onClick={() => editShape(curShape.id, { color: c })} />)}
          </div>
          <button className="ghost danger" onClick={() => { setShapes(a => a.filter(x => x.id !== curShape.id)); setSel(null) }}>Quitar</button>
        </div>}
        {link && <div className="map-panel write">
          <h4>Enlace <button className="ghost icon" aria-label="Cerrar" onClick={() => setSel(null)}><X size={14} /></button></h4>
          <label><span>Tipo de conexión</span><Select placeholder="Sin definir" value={link[3] || ''} options={Object.entries(LINKS).map(([id, k]) => ({ id, text: k[0] }))}
            onChange={v => setData(d => ({ ...d, links: d.links.map((l, i) => i === sel.link ? [l[0], l[1], l[2], v || undefined, l[4], l[5]] : l) }))} /></label>
          <label><span>Etiqueta (puerto, velocidad…)</span><input maxLength={30} value={link[2] || ''} onChange={e => setData(d => ({ ...d, links: d.links.map((l, i) => i === sel.link ? [l[0], l[1], e.target.value, l[3], l[4], l[5]] : l) }))} /></label>
          <label className="check"><input type="checkbox" checked={!link[4]} onChange={e => setData(d => ({ ...d, links: d.links.map((l, i) => i === sel.link ? [l[0], l[1], l[2], l[3], e.target.checked ? undefined : 1, l[5]] : l) }))} /> Mostrar etiqueta</label>
          <small className="muted">Arrastre los puntos huecos del cable para agregar puntos; doble clic en un punto lo quita.</small>
          {sel.point !== undefined && <button className="ghost" onClick={() => { setPoints(sel.link, waypoints(link[5], nodes.find(n => n.id === link[0]), nodes.find(n => n.id === link[1])).filter((_, j) => j !== sel.point)); setSel({ link: sel.link }) }}>Quitar punto elegido</button>}
          {link[5] && <button className="ghost" onClick={() => { setPoints(sel.link, undefined); setSel({ link: sel.link }) }}>Quitar todos los puntos</button>}
          <button className="ghost danger" onClick={() => { setData(d => ({ ...d, links: d.links.filter((l, i) => i !== sel.link) })); setSel(null) }}>Quitar cable</button>
        </div>}
      </div>
      <div className="noc-palette write">
        <div className="noc-tabs" role="tablist">
          {[...Object.entries(GROUPS).map(([id, g]) => [id, g[0]]), ['cables', 'Cables'], ['formas', 'Cuadros y textos']].map(([id, label]) =>
            <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
              {{ red: <Network size={15} />, equipos: <Server size={15} />, perifericos: <Printer size={15} />, cables: <CableIcon size={15} />, formas: <Square size={15} /> }[id]} {label}</button>)}
        </div>
        <div className="noc-items">
          {tab === 'formas'
            ? <>
              <button className="pal-tile" onClick={() => addShape('box')}><span className="pal-icon" style={{ background: '#6366f1' }}><Square size={22} color="#fff" strokeWidth={1.8} /></span><span>Cuadro</span></button>
              <button className="pal-tile" onClick={() => addShape('text')}><span className="pal-icon" style={{ background: '#475569' }}><Type size={22} color="#fff" strokeWidth={1.8} /></span><span>Texto</span></button>
              <p className="pal-help">Un cuadro agrupa equipos por zona (sala, piso, sucursal). Arrástrelo, cambie su tamaño con la esquina y póngale título.</p>
            </>
          : tab === 'cables'
            ? Object.entries(LINKS).map(([k, [name, color, w]]) => <button key={k} className={'pal-tile' + (cable === k ? ' on' : '')} style={{ '--c': color }} onClick={() => { setCable(cable === k ? null : k); setFrom(null) }}>
              <svg width="44" height="28" aria-hidden="true"><line x1="3" y1="14" x2="41" y2="14" stroke={color} strokeWidth={w + 1} strokeLinecap="round" strokeDasharray={k === 'wifi' ? '1 7' : undefined} /></svg><span>{name}</span></button>)
            : GROUPS[tab][1].map(k => { const [name, Icon, color] = KINDS[k]
              return <button key={k} className="pal-tile" style={{ '--c': color }} draggable onDragStart={e => e.dataTransfer.setData('text/kind', k)} onClick={() => add(k)}>
                <span className="pal-icon" style={{ background: color }}><Icon size={22} color="#fff" strokeWidth={1.8} /></span><span>{name}</span></button> })}
          {tab === 'cables' && <p className="pal-help">Elija un cable y haga clic en el equipo de origen y luego en el de destino.</p>}
        </div>
      </div>
    </div>
  </div>
}
