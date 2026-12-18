import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Plus, Pencil, Trash2, Zap, Search } from 'lucide-react'
import { api } from '../api.js'
import { confirmDialog } from '../system.jsx'
import { Page, Modal, Field, Select, Table, useData, run } from '../ui.jsx'
import SwitchMap from './SwitchMap.jsx'

// Tipos de equipo que se conectan a un puerto.
const KINDS = [['pc', 'PC / notebook'], ['servidor', 'Servidor'], ['impresora', 'Impresora'], ['ap', 'Access Point'], ['telefono', 'Teléfono IP'], ['camara', 'Cámara'], ['router', 'Router / firewall'], ['otro', 'Otro']]
// Nombre visible de un tipo.
const kindName = k => KINDS.find(x => x[0] === k)?.[1] || ''
// Switch vacío para el formulario de alta.
const BLANK = { name: '', model: '', ip: '', location: '', host_id: '', groups: [] }
// Grupo de puertos por defecto al agregar uno.
const NEW_ROW = { name: '', count: 12, kind: 'rj45', speed: '1G', poe: false, copies: 1 }
// Puertos del switch, numerados seguidos grupo por grupo (los SFP se llaman SFP1, SFP2…).
// Puertos del switch numerados seguidos, grupo por grupo (los SFP se llaman SFP1, SFP2...).
const expand = s => { const out = []; let rj = 0, sf = 0; (s.layout || []).forEach((r, row) => { for (let i = 0; i < r.count; i++) out.push({ n: out.length + 1, row, sfp: r.kind === 'sfp', poe: !!r.poe, speed: r.speed, label: r.kind === 'sfp' ? `SFP${++sf}` : String(++rj) }) }); return out }
// Total de puertos.
const totalOf = s => (s.layout || []).reduce((t, r) => t + r.count, 0)
// Nombre visible de un puerto.
const portName = (s, n) => expand(s)[n - 1]?.label || String(n)
// Texto de un grupo ("1G PoE", "10G SFP").
const rowText = r => `${r.speed}${r.kind === 'sfp' ? ' SFP' : r.poe ? ' PoE' : ''}`
// Lista de enteros de from a to.
const range = (from, to) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i)
// El color elegido en el mantenedor de VLAN; si no tiene, uno estable que depende solo de su número.
// Color de una VLAN: el elegido o uno estable calculado desde su número.
const vlanColor = v => v.color || `hsl(${Math.round((Number(v.vid) * 137.508) % 360)} 68% 52%)`
// Número del puerto en blanco o casi negro, según lo claro que sea el fondo elegido.
// Color del número del puerto (blanco o casi negro) según lo claro del fondo.
const inkOn = hex => { if (!/^#/.test(hex)) return '#0b1220'; const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)); return r * 0.299 + g * 0.587 + b * 0.114 > 140 ? '#0b1220' : '#fff' }
// Convierte pares [id, texto] al formato de las listas.
const options = list => list.map(([id, text]) => ({ id, text }))

// Redes → Switches. Dos vistas: Frontales (puertos de cada equipo con sus cables) y Mapa (fichas que se mueven y se conectan).
export default function Switches({ user }) {
  const [data, load] = useData('/switches', { switches: [], links: [] })
  const [hosts] = useData('/hosts')
  const [vlans] = useData('/vlans')
  const [status, setStatus] = useState({ hosts: {} })
  const [form, setForm] = useState(null)   // alta o edición de un switch
  const [port, setPort] = useState(null)   // puerto abierto
  const [hover, setHover] = useState(null) // cable resaltado
  const [cables, setCables] = useState(true)
  const [lines, setLines] = useState([])
  const [byVlan, setByVlan] = useState(() => localStorage.getItem('sw-vlan') !== '0')
  const [q, setQ] = useState('')       // búsqueda: atenúa los puertos que no coinciden
  const [row, setRow] = useState(null)    // alta o edición de un grupo de puertos
  const [tip, setTip] = useState(null)  // globo propio sobre el puerto
  const [view, setView] = useState(() => localStorage.getItem('sw-view') === 'map' ? 'map' : 'rack')
  const rack = useRef()
  const lastSig = useRef('')
  const { switches, links } = data
  const canWrite = !user.readonly

  useEffect(() => { api('/diagrams/status').then(setStatus).catch(() => {}) }, [])

  const sw = id => switches.find(s => s.id === id)
  const host = id => hosts.find(h => h.id === id)
  // Lo que hay en un puerto, visto desde ese switch.
  const at = (s, n) => {
    for (const l of links) {
      if (l.switch_id === s.id && l.port === n) return { l, peer: sw(l.peer_switch_id), peerPort: l.peer_port }
      if (l.peer_switch_id === s.id && l.peer_port === n) return { l, peer: sw(l.switch_id), peerPort: l.port }
    }
    return null
  }
  const describe = c => !c ? 'Libre' : c.peer ? `${c.peer.name} · puerto ${portName(c.peer, c.peerPort)}` : host(c.l.host_id)?.hostname || c.l.device || 'Equipo'
  const vlan = id => vlans.find(v => v.id === id)

  // Los cables se dibujan uniendo la posición real de los dos puertos en pantalla.
  useLayoutEffect(() => {
    const draw = () => {
      const box = rack.current?.getBoundingClientRect()
      if (!box) return
      // En pantallas grandes la pagina usa zoom CSS: las medidas del navegador vienen ampliadas y hay que devolverlas a la escala del dibujo.
      const k = box.width / (rack.current.offsetWidth || box.width) || 1
      const point = key => {
        const r = rack.current.querySelector(`[data-port="${key}"]`)?.getBoundingClientRect()
        return r && { x: (r.left + r.width / 2 - box.left) / k, y: (r.top + r.height / 2 - box.top) / k }
      }
      const next = links.filter(l => l.peer_switch_id).map(l => ({ id: l.id, a: point(`${l.switch_id}-${l.port}`), b: point(`${l.peer_switch_id}-${l.peer_port}`) })).filter(l => l.a && l.b)
      // Solo se actualiza si algun extremo se movio (evita redibujar sin necesidad).
      const sig = JSON.stringify(next.map(l => [l.id, Math.round(l.a.x), Math.round(l.a.y), Math.round(l.b.x), Math.round(l.b.y)]))
      if (sig !== lastSig.current) { lastSig.current = sig; setLines(next) }
    }
    draw()
    const watch = new ResizeObserver(draw)
    if (rack.current) { watch.observe(rack.current); rack.current.querySelectorAll('.faceplate').forEach(f => watch.observe(f)) }
    window.addEventListener('resize', draw)
    // La pantalla entra con una animación y los grupos de puertos se reacomodan (zoom, ancho, fuentes):
    // se vuelve a medir cuando termina y mientras la página siga abierta.
    const timer = setTimeout(draw, 700)
    const poll = setInterval(draw, 400)
    return () => { watch.disconnect(); window.removeEventListener('resize', draw); clearTimeout(timer); clearInterval(poll) }
  }, [data, view])

  const set = (k, v) => setForm(s => ({ ...s, [k]: v }))
  const save = e => {
    e.preventDefault()
    run(async () => {
      const { groups = [], ...data } = form
      const saved = await api(form.id ? '/switches/' + form.id : '/switches', { method: form.id ? 'PUT' : 'POST', body: data })
      // Alta: se crea el equipo y enseguida sus grupos de puertos.
      if (!form.id && groups.length) await saveRows(saved, groups.map(g => ({ name: (g.name || '').trim(), count: Number(g.count), kind: g.kind, speed: g.speed, poe: g.kind === 'rj45' && !!g.poe })))
      setForm(null); load()
    })
  }
  const remove = async s => {
    if (await confirmDialog(`¿Eliminar ${s.name} y sus conexiones?`, 'Eliminar')) run(async () => { await api('/switches/' + s.id, { method: 'DELETE' }); load() })
  }
  const saveRows = (s, rows) => api(`/switches/${s.id}/layout`, { method: 'PUT', body: { rows } })
  const submitRow = e => {
    e.preventDefault()
    const { s, i, copies, ...r } = row, item = { name: (r.name || '').trim(), count: Number(r.count), kind: r.kind, speed: r.speed, poe: r.kind === 'rj45' && !!r.poe }
    const rows = [...(s.layout || [])]
    if (i === null) for (let k = 0; k < Math.max(1, Number(copies) || 1); k++) rows.push(item)
    else rows[i] = item
    run(async () => { await saveRows(s, rows); setRow(null); load() })
  }
  const dropRow = async (s, i) => {
    if (await confirmDialog(`¿Quitar el grupo ${i + 1} (${s.layout[i].count} × ${rowText(s.layout[i])})? Los puertos de los grupos siguientes se renumeran.`, 'Quitar'))
      run(async () => { await saveRows(s, s.layout.filter((_, j) => j !== i)); load() })
  }
  const openPort = (s, n) => {
    const c = at(s, n)
    setPort({ s, n, current: c, type: c?.peer ? 'switch' : 'device', peer_switch_id: c?.peer?.id || '', peer_port: c?.peerPort || '',
      host_id: c?.l.host_id || '', device: c?.l.device || '', kind: c?.l.kind || 'pc', vlan_id: c?.l.vlan_id || '', notes: c?.l.notes || '' })
  }
  const setP = (k, v) => setPort(s => ({ ...s, [k]: v }))
  const connect = e => {
    e.preventDefault()
    run(async () => { await api(`/switches/${port.s.id}/ports/${port.n}`, { method: 'PUT', body: port }); setPort(null); load() })
  }
  const disconnect = () => run(async () => { await api(`/switches/${port.s.id}/ports/${port.n}`, { method: 'DELETE' }); setPort(null); load() })

  const needle = q.trim().toLowerCase()
  const matches = (s, n) => {
    const c = at(s, n)
    return !!c && [describe(c), c.l.device, c.l.notes, kindName(c.l.kind), vlan(c.l.vlan_id)?.name, vlan(c.l.vlan_id)?.vid, c.peer?.name, s.name, portName(s, n)].join(' ').toLowerCase().includes(needle)
  }
  const found = needle ? switches.reduce((t, s) => t + range(1, totalOf(s)).filter(n => matches(s, n)).length, 0) : 0
  const totals = switches.reduce((t, s) => ({ ports: t.ports + totalOf(s), used: t.used + range(1, totalOf(s)).filter(n => at(s, n)).length }), { ports: 0, used: 0 })

  // En modo VLAN el puerto toma el color de su VLAN; sin VLAN queda gris claro.
  const paint = c => { const v = vlan(c.l.vlan_id); const col = v ? vlanColor(v) : '#94a3b8'; return { background: col, borderColor: col, boxShadow: `0 0 8px ${col}80` } }
  const usedVlans = [...new Set(links.map(l => l.vlan_id).filter(Boolean))].map(vlan).filter(Boolean).sort((a, b) => a.vid - b.vid)
  const drawPort = (s, p) => {
    const n = p.n, c = at(s, n), sfp = p.sfp, poe = p.poe
    const title = `Puerto ${p.label} · ${p.speed}${sfp ? ' SFP' : ''}${poe ? ' PoE' : ''}\n${describe(c)}${vlan(c?.l.vlan_id) ? `\nVLAN ${vlan(c.l.vlan_id).vid}` : ''}`
    const ink = byVlan && c ? inkOn(vlan(c.l.vlan_id) ? vlanColor(vlan(c.l.vlan_id)) : '#94a3b8') : undefined
    const show = e => { const r = e.currentTarget.getBoundingClientRect(); setTip({ x: r.left + r.width / 2, y: r.top, text: title }); if (c) setHover(c.l.id) }
    const hide = () => { setTip(null); setHover(null) }
    return <button key={n} type="button" data-port={`${s.id}-${n}`} aria-label={title.replace(/\n/g, ', ')}
      className={'port' + (sfp ? ' sfp' : '') + (c ? c.peer ? ' trunk' : ' used' : '') + (c && hover === c.l.id ? ' hot' : '')
        + (needle ? (matches(s, n) ? ' match' : ' dim') : '')}
      onPointerEnter={show} onPointerLeave={hide} onFocus={show} onBlur={hide} onClick={() => { hide(); openPort(s, n) }}>
      <i style={byVlan && c ? paint(c) : undefined} /><span style={ink && { color: ink }}>{p.label}</span>{poe && <Zap size={9} style={ink && { color: ink }} />}
    </button>
  }

  const peers = port ? switches.filter(s => s.id !== port.s.id) : []
  const peer = port && sw(Number(port.peer_switch_id))
  const freePorts = peer ? range(1, totalOf(peer)).filter(n => { const c = at(peer, n); return !c || c.l.id === port.current?.l.id }) : []

  return <Page title="Switches" actions={<>
    <button className="write" onClick={() => setForm(BLANK)}><Plus size={16} /> Nuevo switch</button></>}>
    <div className="sw-tools">
      <div className="sw-views" role="tablist" aria-label="Vista">
        {[['rack', 'Frontales'], ['map', 'Mapa']].map(([id, text]) => <button key={id} type="button" role="tab" aria-selected={view === id} className={view === id ? 'on' : ''} onClick={() => { setView(id); localStorage.setItem('sw-view', id) }}>{text}</button>)}
      </div>
      <div className="search sw-search"><Search size={16} /><input placeholder="Buscar equipo, VLAN o puerto…" aria-label="Buscar en los switches" value={q} onChange={e => setQ(e.target.value)} /></div>
      <label className="check"><input type="checkbox" checked={byVlan} onChange={e => { setByVlan(e.target.checked); localStorage.setItem('sw-vlan', e.target.checked ? '1' : '0') }} /> Color por VLAN</label>
      {view === 'rack' && <label className="check"><input type="checkbox" checked={cables} onChange={e => setCables(e.target.checked)} /> Mostrar cables</label>}
    </div>
    {switches.length > 0 && <div className="sw-stats">
      <div><b>{switches.length}</b><span>switches</span></div>
      <div><b>{totals.used}<small> de {totals.ports}</small></b><span>puertos en uso</span></div>
      <div><b>{totals.ports - totals.used}</b><span>puertos libres</span></div>
      <div><b>{links.filter(l => l.peer_switch_id).length}</b><span>enlaces entre switches</span></div>
      {needle && <div className="hit"><b>{found}</b><span>{found === 1 ? 'coincidencia' : 'coincidencias'}</span></div>}
    </div>}
    <div className="port-legend">
      <span><i className="free" /> Libre</span>
      {byVlan ? <>{usedVlans.map(v => <span key={v.id}><i style={{ background: vlanColor(v) }} /> VLAN {v.vid} · {v.name}</span>)}<span><i style={{ background: '#94a3b8' }} /> Sin VLAN</span></>
        : <><span><i className="used" /> Equipo conectado</span><span><i className="trunk" /> Enlace a otro switch</span></>}
      <span><Zap size={12} /> PoE</span>
    </div>
    {!switches.length && <div className="card muted">Aún no hay switches. Cree el equipo y luego agregue sus grupos de puertos.</div>}
    {view === 'map' ? <SwitchMap switches={switches} links={links} vlans={vlans} status={status} canWrite={canWrite} at={at} totalOf={totalOf} portName={portName} expand={expand} vlanColor={vlanColor} reload={load} />
    : <div className="rack" ref={rack}>
      {switches.map(s => {
        const state = status.hosts[s.host_id]
        const used = range(1, totalOf(s)).filter(n => at(s, n)).length, all = totalOf(s), plan = expand(s)
        return <section key={s.id} className="card switch">
          <header>
            <span className={'led' + (state ? state.up ? ' up' : ' down' : '')} title={state ? state.up ? 'Responde' : 'Sin respuesta' : 'Sin monitoreo'} />
            <div className="grow"><b>{s.name}</b><small>{[s.model, s.ip, s.location].filter(Boolean).join(' · ')}</small></div>
            {all > 0 && <span className="tag">{plan.filter(p => !p.sfp).length} puertos</span>}
            {plan.some(p => p.poe) && <span className="tag sign">{plan.filter(p => p.poe).length} PoE</span>}
            {plan.some(p => p.sfp) && <span className="tag">{plan.filter(p => p.sfp).length} SFP</span>}
            <span className="sw-use" title={undefined}><small className="muted">{used} de {all} en uso</small><i><b style={{ width: (all ? used / all * 100 : 0) + '%' }} /></i></span>
            {canWrite && <div className="sw-actions"><button className="ghost write sm" onClick={() => setRow({ s, i: null, ...NEW_ROW })}><Plus size={14} /> Grupo de puertos</button>
              <button className="icon-btn write" aria-label="Editar" data-tip="Editar" onClick={() => setForm({ ...s, host_id: s.host_id || '' })}><Pencil size={15} /></button>
              <button className="icon-btn danger write" aria-label="Eliminar" data-tip="Eliminar" onClick={() => remove(s)}><Trash2 size={15} /></button></div>}
          </header>
          <div className="faceplate groups">
            {/* Un solo frontal continuo: cobre a la izquierda, fibra a la derecha. Cada grupo se rotula con su rango de puertos. */}
            {(s.layout || []).map((r, i) => {
              const ps = plan.filter(p => p.row === i)
              const cap = <>{r.name && <b className="gname">{r.name}</b>}<span>{ps[0].label}{ps.length > 1 && `–${ps[ps.length - 1].label}`} · {rowText(r)}</span></>
              return <div key={i} className={'pgroup' + (r.kind === 'sfp' ? ' uplinks' : '') + (r.count <= 2 ? ' single' : '')} style={(() => { const c = r.count <= 2 ? r.count : Math.ceil(r.count / 2), sfp = r.kind === 'sfp'; return { flex: `${c} 1 ${c * (sfp ? 74 : 54) + 30}px`, minWidth: `${c * (sfp ? 74 : 44) + 30}px`, maxWidth: `${c * (sfp ? 90 : 66) + 30}px` } })()}>
                {canWrite
                  ? <button type="button" className="pgroup-cap write" aria-label={`Editar grupo ${r.name || i + 1}`} onClick={() => setRow({ s, i, ...r, copies: 1 })}>{cap}<Pencil size={11} /></button>
                  : <div className="pgroup-cap">{cap}</div>}
                <div className="ports" style={{ gridTemplateColumns: `repeat(${r.count <= 2 ? r.count : Math.ceil(r.count / 2)}, minmax(0, 1fr))` }}>{ps.map(p => drawPort(s, p))}</div>
              </div>
            })}
            {!all && <p className="muted">Este switch aún no tiene puertos. Usa «Agregar grupo» para definirlos.</p>}
          </div>
          {used > 0 && <details>
            <summary>Ver conexiones ({used})</summary>
            <Table head={['Puerto', 'Conectado a', 'Tipo', 'VLAN', 'Nota']} rows={range(1, all).filter(n => at(s, n)).map(n => {
              const c = at(s, n)
              return { key: n, cells: [portName(s, n), describe(c), c.peer ? 'Switch' : kindName(c.l.kind), vlan(c.l.vlan_id)?.vid || '—', c.l.notes || '—'] }
            })} />
          </details>}
        </section>
      })}
      {cables && <svg className="cables" aria-hidden="true">{lines.map(l => {
        const bend = 40 + Math.abs(l.b.x - l.a.x) / 8
        const d = Math.abs(l.b.y - l.a.y) < 40
          ? `M${l.a.x},${l.a.y} C${l.a.x},${l.a.y + bend} ${l.b.x},${l.b.y + bend} ${l.b.x},${l.b.y}`
          : `M${l.a.x},${l.a.y} C${l.a.x},${(l.a.y + l.b.y) / 2} ${l.b.x},${(l.a.y + l.b.y) / 2} ${l.b.x},${l.b.y}`
        return <path key={l.id} d={d} className={hover === l.id ? 'hot' : ''} />
      })}</svg>}
    </div>}

    {tip && <div className="port-tip" style={{ left: tip.x, top: tip.y }} role="tooltip">{tip.text.split('\n').map((l, i) => i ? <span key={i}>{l}</span> : <b key={i}>{l}</b>)}</div>}
    {form && <Modal title={form.id ? 'Editar switch' : 'Nuevo switch'} onClose={() => setForm(null)}>
      <form className="grid" onSubmit={save}>
        <Field label="Nombre *"><input required maxLength={80} placeholder="SW-piso1" value={form.name} onChange={e => set('name', e.target.value)} /></Field>
        <Field label="Marca y modelo"><input maxLength={120} value={form.model || ''} onChange={e => set('model', e.target.value)} /></Field>
        <Field label="IP de administración"><input maxLength={45} value={form.ip || ''} onChange={e => set('ip', e.target.value)} /></Field>
        <Field label="Ubicación"><input maxLength={120} placeholder="Rack oficina TI" value={form.location || ''} onChange={e => set('location', e.target.value)} /></Field>
        <Field label="Host para ver si responde"><Select placeholder="Ninguno" value={form.host_id} onChange={v => set('host_id', v)}
          options={hosts.map(h => ({ id: h.id, text: `${h.hostname} ${h.ip || ''}` }))} /></Field>
        {!form.id && <div className="full groups-edit">
          <b>Puertos del switch</b>
          <small className="muted">Agrega un grupo por cada bloque de puertos iguales (los puertos se numeran seguidos). También puedes hacerlo después.</small>
          {form.groups.map((g, i) => {
            const upd = patch => setForm(f => ({ ...f, groups: f.groups.map((x, j) => j === i ? { ...x, ...patch } : x) }))
            return <div className="gedit" key={i}>
              <span className="gnum">{i + 1}</span>
              <input maxLength={40} placeholder="Nombre (opcional)" aria-label="Nombre del grupo" value={g.name || ''} onChange={e => upd({ name: e.target.value })} />
              <Select clearable={false} value={g.kind} onChange={v => upd({ kind: v, speed: v === 'sfp' ? '10G' : '1G', poe: false })} options={options([['rj45', 'RJ45'], ['sfp', 'SFP']])} />
              <input type="number" min={1} max={48} required aria-label="Cantidad de puertos" value={g.count} onChange={e => upd({ count: e.target.value })} />
              <Select clearable={false} value={g.speed} onChange={v => upd({ speed: v })}
                options={options(g.kind === 'sfp' ? [['1G', '1 Gb'], ['10G', '10 Gb'], ['25G', '25 Gb']] : [['100M', '100 Mb'], ['1G', '1 Gb'], ['2.5G', '2,5 Gb'], ['10G', '10 Gb']])} />
              {g.kind === 'rj45' ? <label className="check"><input type="checkbox" checked={!!g.poe} onChange={e => upd({ poe: e.target.checked })} /> PoE</label> : <span />}
              <button type="button" className="icon-btn danger" aria-label="Quitar grupo" data-tip="Quitar grupo" onClick={() => setForm(f => ({ ...f, groups: f.groups.filter((_, j) => j !== i) }))}><Trash2 size={14} /></button>
            </div>
          })}
          <button type="button" className="ghost add-row" onClick={() => setForm(f => ({ ...f, groups: [...f.groups, { ...NEW_ROW }] }))}><Plus size={14} /> Agregar grupo de puertos</button>
        </div>}
        <div className="full row end"><button>Guardar</button></div>
      </form>
    </Modal>}

    {row && <Modal title={row.i === null ? `${row.s.name} · agregar grupo de puertos` : `${row.s.name} · editar grupo ${row.i + 1}`} onClose={() => setRow(null)}>
      <form className="grid" onSubmit={submitRow}>
        <Field label="Nombre del grupo"><input maxLength={40} placeholder="Ej.: Oficinas, Cámaras, Uplink fibra" value={row.name || ''} onChange={e => setRow(r => ({ ...r, name: e.target.value }))} /></Field>
        <Field label="Tipo de puerto"><Select clearable={false} value={row.kind} onChange={v => setRow(r => ({ ...r, kind: v, speed: v === 'sfp' ? '10G' : '1G', poe: false }))}
          options={options([['rj45', 'RJ45 (cobre)'], ['sfp', 'SFP / SFP+ (fibra)']])} /></Field>
        <Field label="Puertos del grupo *"><input type="number" min={1} max={48} required value={row.count} onChange={e => setRow(r => ({ ...r, count: e.target.value }))} /></Field>
        <Field label="Velocidad"><Select clearable={false} value={row.speed} onChange={v => setRow(r => ({ ...r, speed: v }))}
          options={options(row.kind === 'sfp' ? [['1G', 'SFP (1 Gb)'], ['10G', 'SFP+ TenGiga (10 Gb)'], ['25G', 'SFP28 (25 Gb)']] : [['100M', 'Fast (100 Mb)'], ['1G', 'Gigabit (1 Gb)'], ['2.5G', 'Multigigabit (2,5 Gb)'], ['10G', 'TenGiga (10 Gb)']])} /></Field>
        {row.i === null && <Field label="Grupos iguales a agregar"><input type="number" min={1} max={8} value={row.copies} onChange={e => setRow(r => ({ ...r, copies: e.target.value }))} />
          <small className="help">Por ejemplo, 2 grupos de 12 puertos.</small></Field>}
        {row.kind === 'rj45' && <label className="check full"><input type="checkbox" checked={row.poe} onChange={e => setRow(r => ({ ...r, poe: e.target.checked }))} /> Puertos con PoE</label>}
        <p className="full muted">Los puertos se numeran seguidos, grupo por grupo. {row.i !== null && 'Cambiar la cantidad renumera los grupos siguientes: solo se permite si no hay cables conectados desde ese grupo.'}</p>
        <div className="full row between">{row.i !== null ? <button type="button" className="ghost danger" onClick={() => { const { s, i } = row; setRow(null); dropRow(s, i) }}><Trash2 size={14} /> Quitar grupo</button> : <span />}
          <span className="row"><button type="button" className="ghost" onClick={() => setRow(null)}>Cancelar</button><button>{row.i === null ? 'Agregar' : 'Guardar'}</button></span></div>
      </form>
    </Modal>}
    {port && <Modal title={`${port.s.name} · puerto ${portName(port.s, port.n)}`} onClose={() => setPort(null)}>
      <p className="muted">{(i => `${i.speed}${i.sfp ? ' SFP' : ''}${i.poe ? ' · PoE' : ''}`)(expand(port.s)[port.n - 1] || {})} · {describe(port.current)}</p>
      {canWrite && <form className="grid write" onSubmit={connect}>
        <Field label="Conectar a" full><Select clearable={false} value={port.type} onChange={v => setP('type', v)}
          options={options([['device', 'Un equipo'], ...(peers.length ? [['switch', 'Otro switch']] : [])])} /></Field>
        {port.type === 'switch' ? <>
          <Field label="Switch *"><Select required value={port.peer_switch_id} options={peers.map(s => ({ id: s.id, text: s.name }))}
            onChange={v => setPort(s => ({ ...s, peer_switch_id: v, peer_port: '' }))} /></Field>
          <Field label="Puerto de destino *"><Select required value={port.peer_port} options={freePorts.map(n => ({ id: n, text: portName(peer, n) }))} onChange={v => setP('peer_port', v)} /></Field>
        </> : <>
          <Field label="Host registrado"><Select placeholder="No está en la tabla" value={port.host_id} onChange={v => setP('host_id', v)}
            options={hosts.map(h => ({ id: h.id, text: `${h.hostname} ${h.ip || ''}` }))} /></Field>
          <Field label="Tipo de equipo"><Select clearable={false} value={port.kind} options={options(KINDS)} onChange={v => setP('kind', v)} /></Field>
          {!port.host_id && <Field label="Nombre del equipo *" full><input required maxLength={120} placeholder="PC recepción" value={port.device} onChange={e => setP('device', e.target.value)} /></Field>}
        </>}
        <Field label="VLAN"><Select placeholder="Sin VLAN" value={port.vlan_id} options={vlans.map(v => ({ id: v.id, text: `${v.vid} - ${v.name}` }))} onChange={v => setP('vlan_id', v)} /></Field>
        <Field label="Nota"><input maxLength={200} value={port.notes} onChange={e => setP('notes', e.target.value)} /></Field>
        <div className="full row end">
          {port.current && <button type="button" className="ghost danger" onClick={disconnect}>Desconectar</button>}
          <button>Guardar conexión</button>
        </div>
      </form>}
    </Modal>}
  </Page>
}
