import React from 'react'
import { CalendarDays, TriangleAlert } from 'lucide-react'
import { Table, fmtDate } from '../ui.jsx'
import { Filters, usePaged } from './Auditoria.jsx'

// Fecha y hora legible.
const when = v => new Date(v).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'medium' })
// Guion cuando no hay dato.
const dash = v => v || '—'
// Campos de búsqueda.
const FIELDS = [['name', 'Nombre'], ['device', 'Dispositivo']]
// Respuesta vacía mientras se carga.
const EMPTY = { rows: [], options: {} }
// Columnas que identifican al equipo.
const HEAD = ['Dispositivo', 'Marca', 'Modelo', 'Nombre', 'IP']
// Celdas que identifican al equipo de una fila.
const who = r => [dash(r.device), dash(r.brand), dash(r.model), r.name, r.ip]

// Resumen diario de disponibilidad por host.
function Daily() {
  const [d, apply, pager] = usePaged('/monitor/daily', EMPTY)
  return <>
    <Filters placeholder="Nombre, IP, marca o modelo…" options={d.options} onApply={apply} fields={FIELDS} />
    {pager}
    <Table empty="Aún no hay mediciones" head={['Fecha', ...HEAD, 'Ping OK', 'Ping fallidos', 'Efectividad', 'Latencia media', 'Último ping']} rows={d.rows.map(r => {
      const percent = r.ok / (r.ok + r.bad) * 100
      // Con alguna falla nunca se muestra 100 %.
      const shown = r.bad ? Math.min(99.9, Math.round(percent * 10) / 10) : 100
      return { key: r.id, cells: [fmtDate(r.day), ...who(r), r.ok, r.bad,
        <span className={'tag ' + (percent >= 99 ? 'disponible' : percent >= 90 ? 'reparacion' : 'baja')}>{shown.toLocaleString('es-CL')} %</span>,
        r.ms_count ? `${Math.round(r.ms_sum / r.ms_count) || '<1'} ms` : '—', r.last_ping ? when(r.last_ping) : '—'] }
    })} />
    {pager}
  </>
}

// Registro de fallas.
function Errors() {
  const [d, apply, pager] = usePaged('/monitor/errors', EMPTY)
  return <>
    <Filters placeholder="Nombre, IP, marca o modelo…" options={d.options} onApply={apply} fields={FIELDS} />
    {pager}
    <Table empty="Sin fallas registradas" head={[...HEAD, 'Estado', 'Fecha y hora']} rows={d.rows.map(r => ({ key: r.id, cells: [
      ...who(r), <span className="tag baja">Sin ping</span>, when(r.at)] }))} />
    {pager}
  </>
}

// Monitoreo con sus dos pestañas.
export default function Monitor({ tab }) {
  const current = tab === 'errores' ? 'errores' : 'diario'
  return <div className="container">
    <h1>Monitoreo</h1>
    <p className="subtitle">El servidor hace ping a cada host con la frecuencia definida en Redes → Hosts. El resumen diario se conserva 1 año y las fallas 90 días.</p>
    <div className="tabs" role="tablist">
      {[['diario', 'Resumen diario', CalendarDays], ['errores', 'Errores', TriangleAlert]].map(([id, label, Icon]) =>
        <a key={id} role="tab" aria-selected={id === current} className={id === current ? 'on' : ''} href={'#/monitor/' + id}><Icon size={16} /> {label}</a>)}
    </div>
    {current === 'diario' ? <Daily key="d" /> : <Errors key="e" />}
  </div>
}
