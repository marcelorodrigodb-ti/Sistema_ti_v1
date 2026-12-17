// Auditoría (solo administradores): movimientos sobre los datos e historial de sesiones, con filtros, páginas y limpieza.
import React, { useState } from 'react'
import { ChevronLeft, ChevronRight, History, KeyRound, LogIn, LogOut, ShieldAlert, Trash2 } from 'lucide-react'
import { Table, Field, Select, DateInput, Modal, useData, run } from '../ui.jsx'
import { api } from '../api.js'
import { notify } from '../system.jsx'

// Fecha y hora local legible.
const when = v => new Date(v).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' })
// Icono y color de cada tipo de evento de sesión.
const EVENTS = { 'Inicio de sesión': ['disponible', LogIn], 'Cierre de sesión': ['', LogOut], 'Intento fallido': ['reparacion', ShieldAlert], 'Cambio de clave': ['', KeyRound] }

// Filtros que se aplican al pulsar "Filtrar".
// Barra de filtros reutilizable (campos, texto y rango de fechas).
export function Filters({ fields, options, placeholder, onApply }) {
  const [f, setF] = useState({})
  const set = (k, v) => setF(s => ({ ...s, [k]: v }))
  return <form className="card filters" onSubmit={e => { e.preventDefault(); onApply(f) }}>
    <Field label="Buscar"><input placeholder={placeholder} value={f.q || ''} onChange={e => set('q', e.target.value)} /></Field>
    {fields.map(([key, label]) => <Field key={key} label={label}><Select value={f[key]} placeholder="Todos" options={options[key] || []} onChange={v => set(key, v)} /></Field>)}
    <Field label="Desde"><DateInput value={f.from || ''} onChange={v => set('from', v)} /></Field>
    <Field label="Hasta"><DateInput value={f.to || ''} onChange={v => set('to', v)} /></Field>
    <button>Filtrar</button>
  </form>
}

// Convierte los filtros a parámetros de la URL.
const query = f => new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString()

// Filtros y página actual; al filtrar o cambiar el tamaño se vuelve a la primera.
// Hook: carga una lista paginada con filtros y devuelve [datos, aplicar filtros, paginador].
export function usePaged(path, initial) {
  const [state, setState] = useState({ page: 1, size: 25 })
  const [d] = useData(path + '?' + query(state), initial)
  const apply = filters => setState(s => ({ ...filters, size: s.size, page: 1 }))
  const pager = d.total > 0 && <div className="row between pager">
    <span className="muted">{(d.page - 1) * d.size + 1}–{(d.page - 1) * d.size + d.rows.length} de {d.total}</span>
    <div className="row">
      <span className="muted">Filas</span>
      <Select clearable={false} label="Filas por página" value={String(state.size)} options={['25', '50']} onChange={v => setState(s => ({ ...s, size: Number(v), page: 1 }))} />
      <button type="button" className="ghost" aria-label="Página anterior" disabled={d.page <= 1} onClick={() => setState(s => ({ ...s, page: d.page - 1 }))}><ChevronLeft size={16} /></button>
      <span>Página {d.page} de {d.pages}</span>
      <button type="button" className="ghost" aria-label="Página siguiente" disabled={d.page >= d.pages} onClick={() => setState(s => ({ ...s, page: d.page + 1 }))}><ChevronRight size={16} /></button>
    </div>
  </div>
  return [d, apply, pager]
}

// Tabla de modificaciones (quién, qué, antes y después).
function Changes() {
  const [d, apply, pager] = usePaged('/audit/changes', { rows: [], options: {} })
  return <>
    <Filters placeholder="Registro, usuario, módulo o #ID…" options={d.options} onApply={apply}
      fields={[['username', 'Usuario'], ['module', 'Módulo'], ['action', 'Acción']]} />
    {pager}
    <Table head={['ID', 'Fecha y hora', 'Usuario', 'Acción', 'Módulo y registro', 'Qué cambió']} rows={d.rows.map(r => ({ key: r.id, cells: [
      <span className="muted">#{r.id}</span>, when(r.at), r.username, <span className="tag">{r.action}</span>,
      <><small className="muted">{r.module}</small><br />{r.record}</>,
      r.changes.length
        ? <div className="changes">{r.changes.map((c, i) => <div key={i}><b>{c.field}:</b> {c.before && <><s>{c.before}</s> → </>}{c.after || '(vacío)'}</div>)}</div>
        : '—'] }))} />
    {pager}
  </>
}

// Minutos que duró (o lleva) una sesión.
// Minutos entre dos instantes.
const minutes = (from, to) => { const m = Math.round((new Date(to || Date.now()) - new Date(from)) / 60_000); return m < 1 ? '<1 min' : `${m} min` }

// Tabla de inicios y cierres de sesión con IP, navegador y duración.
function Sessions() {
  const [d, apply, pager] = usePaged('/audit/sessions', { rows: [], options: {}, open: [] })
  return <>
    <h2>Sesiones abiertas ahora ({d.open.length})</h2>
    <Table head={['ID sesión', 'Usuario', 'Inicio', 'Lleva', 'Última actividad', 'Se cierra sin actividad', 'Navegador', 'IP']} rows={d.open.map((s, i) => ({ key: i, cells: [
      <span className="muted">{s.id ? '#' + s.id : '—'}</span>, s.username, when(s.created_at), minutes(s.created_at), when(s.last_seen), when(s.closes), s.browser, s.ip] }))} />
    <Filters placeholder="Usuario, IP, detalle o #ID…" options={d.options} onApply={apply} fields={[['username', 'Usuario'], ['event', 'Evento'], ['end_reason', 'Cierre']]} />
    {pager}
    <Table head={['ID sesión', 'Inicio', 'Usuario', 'Evento', 'Término', 'Duración', 'Cerrada por', 'Detalle', 'IP']} rows={d.rows.map(r => {
      const [tone, Icon] = EVENTS[r.event] || ['', KeyRound]
      const login = r.event === 'Inicio de sesión'
      return { key: r.id, cells: [<span className="muted">#{r.id}</span>, when(r.at), r.username, <span className={'tag ' + tone}><Icon size={12} /> {r.event}</span>,
        r.ended_at ? when(r.ended_at) : '—',
        r.ended_at ? minutes(r.at, r.ended_at) : r.open ? minutes(r.at) : '—',
        r.end_reason ? <span className={'tag ' + (r.end_reason === 'Usuario' ? '' : 'reparacion')}>{r.end_reason}</span>
          : r.open ? <span className="tag disponible">En curso</span> : login ? 'Sin registro' : '—',
        [r.detail, r.browser].filter(Boolean).join(' · ') || '—', r.ip] }
    })} />
    {pager}
  </>
}

// Antigüedades que se pueden borrar.
const AGES = [{ id: '30', text: 'Lo anterior a 30 días' }, { id: '60', text: 'Lo anterior a 60 días' }, { id: '7', text: 'Lo anterior a 7 días' }, { id: '0', text: 'Todo el historial' }]

// Ventana para eliminar registros antiguos (pide la clave del administrador).
function Purge({ what, label, onClose }) {
  const [days, setDays] = useState('30')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async e => {
    e.preventDefault()
    setBusy(true)
    await run(async () => {
      const r = await api('/audit/purge', { method: 'POST', body: { what, older_days: Number(days), password } })
      await notify(`Se borraron ${r.deleted} registro(s).`)
      location.reload()
    })
    setBusy(false)
  }
  return <Modal title={'Limpiar ' + label.toLowerCase()} onClose={onClose}>
    <form onSubmit={submit}>
      <p className="muted">Los registros borrados no se pueden recuperar. Quedará constancia de que tú hiciste la limpieza y se avisará por las alertas.</p>
      <Field label="Qué borrar"><Select clearable={false} value={days} options={AGES} onChange={setDays} /></Field>
      <Field label="Escribe tu clave para confirmar"><input type="password" required autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} /></Field>
      <button className="write danger" disabled={busy || !password}>Borrar registros</button>
    </form>
  </Modal>
}

// Saca del sistema a todos los demás (la sesión de quien lo pide se mantiene).
// Ventana para cerrar todas las sesiones menos la propia (pide la clave).
function CloseSessions({ onClose }) {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async e => {
    e.preventDefault()
    setBusy(true)
    await run(async () => {
      const r = await api('/audit/sessions/close', { method: 'POST', body: { password } })
      await notify(r.closed ? `Se cerraron ${r.closed} sesión(es).` : 'No había otras sesiones abiertas.')
      location.reload()
    })
    setBusy(false)
  }
  return <Modal title="Cerrar sesiones abiertas" onClose={onClose}>
    <form onSubmit={submit}>
      <p className="muted">Todos los demás usuarios tendrán que volver a ingresar y perderán lo que no hayan guardado. Tu sesión se mantiene.</p>
      <Field label="Escribe tu clave para confirmar"><input type="password" required autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} /></Field>
      <button className="write danger" disabled={busy || !password}>Cerrar sesiones</button>
    </form>
  </Modal>
}

// Pantalla con sus dos pestañas.
export default function Auditoria({ tab }) {
  const [closing, setClosing] = useState(false)
  const [purging, setPurging] = useState(false)
  const current = tab === 'sesiones' ? 'sesiones' : 'movimientos'
  const [totals] = useData('/audit/totals', {})
  return <div className="container">
    <h1>Auditoría</h1>
    <p className="subtitle">{current === 'movimientos'
      ? 'Qué se creó, cambió o eliminó, quién lo hizo y qué valor tenía antes y después.'
      : 'Quién entró, cuánto duró cada sesión y cómo se cerró. Sin actividad, se cierra a los 30 minutos.'} Los registros se conservan 90 días.</p>
    <div className="row end">{current === 'sesiones' && <button type="button" className="ghost danger write" onClick={() => setClosing(true)}><LogOut size={15} /> Cerrar sesiones abiertas</button>}<button type="button" className="ghost danger write" onClick={() => setPurging(true)}><Trash2 size={15} /> Limpiar {current === 'movimientos' ? 'modificaciones' : 'sesiones'}</button></div>
    {closing && <CloseSessions onClose={() => setClosing(false)} />}
    {purging && <Purge what={current === 'movimientos' ? 'changes' : 'sessions'} label={current === 'movimientos' ? 'Modificaciones' : 'Sesiones'} onClose={() => setPurging(false)} />}
    <div className="tabs" role="tablist">
      {[['movimientos', 'Modificaciones', History, totals.changes], ['sesiones', 'Sesiones', KeyRound, totals.sessions]].map(([id, label, Icon, n]) =>
        <a key={id} role="tab" aria-selected={id === current} className={id === current ? 'on' : ''} href={'#/auditoria/' + id}><Icon size={16} /> {label} <span className="count">{n}</span></a>)}
    </div>
    {current === 'movimientos' ? <Changes /> : <Sessions />}
  </div>
}
