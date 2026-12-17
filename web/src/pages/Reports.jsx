import React, { useEffect, useState } from 'react'
import { Boxes, Laptop, Wrench, DollarSign, CheckCircle2, Clock, TriangleAlert, FilePenLine, Truck, Printer, Ticket, Inbox, Timer, Download } from 'lucide-react'
import { Page, Select, fmtDate } from '../ui.jsx'
import { api } from '../api.js'
import { run } from '../ui.jsx'
import { actaCode } from './Operations.jsx'

// Pestañas de Reportes.
const TABS = [['activos', 'Activos'], ['actas', 'Entregas y actas'], ['insumos', 'Insumos'], ['tickets', 'Tickets']]
// Texto introductorio de cada pestaña.
const INTRO = {
  activos: 'Cómo está el inventario: dónde están los equipos, en qué estado y cuánto valen.',
  actas: 'Entregas, vigencia de las actas y quién tiene qué.',
  insumos: 'Qué insumos se entregan, a qué áreas y cuáles se están acabando.',
  tickets: 'Cómo va el soporte: volumen, tiempos de resolución y qué equipos dan más problemas.'
}
// Iconos de las tarjetas.
const ICONS = { boxes: Boxes, laptop: Laptop, wrench: Wrench, dollar: DollarSign, check: CheckCircle2, clock: Clock, alert: TriangleAlert, sign: FilePenLine, truck: Truck, printer: Printer, ticket: Ticket, inbox: Inbox, timer: Timer }
// Colores de los gráficos.
const PALETTE = ['#4f6bed', '#10b981', '#f59e0b', '#94a3b8', '#ec4899', '#06b6d4', '#8b5cf6', '#ef4444']

// Gráfico de anillo.
function Donut({ data, caption }) {
  const total = data.reduce((s, d) => s + d.value, 0), R = 62, C = 2 * Math.PI * R
  let off = 0
  return <div className="rp-donut">
    <svg viewBox="0 0 160 160" role="img" aria-label={`${total} ${caption}`}>
      <circle cx="80" cy="80" r={R} fill="none" stroke="var(--border)" strokeWidth="22" />
      {total > 0 && data.map((d, i) => { const len = d.value / total * C, el = <circle key={i} cx="80" cy="80" r={R} fill="none" stroke={PALETTE[i % PALETTE.length]} strokeWidth="22"
        strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-off} transform="rotate(-90 80 80)"><title>{d.label}: {d.value}</title></circle>; off += len; return d.value ? el : null })}
      <text x="80" y="82" textAnchor="middle" className="rp-big">{total}</text><text x="80" y="100" textAnchor="middle" className="rp-cap">{caption}</text>
    </svg>
    <ul>{data.map((d, i) => <li key={i}><i style={{ background: PALETTE[i % PALETTE.length] }} /><span>{d.label}</span><b>{d.value}</b><small>{total ? Math.round(d.value / total * 100) : 0}%</small></li>)}</ul>
  </div>
}

// Gráfico de barras horizontales.
function Bars({ data }) {
  const max = Math.max(1, ...data.map(d => d.value))
  return <div className="rp-bars">{data.map((d, i) => <div key={i}>
    <p><span>{d.label}{d.note && <small> {d.note}</small>}</span><b>{d.value.toLocaleString('es-CL')}</b></p>
    <div><i style={{ width: d.value / max * 100 + '%' }} /></div></div>)}</div>
}

// Gráfico por meses.
function Months({ data }) {
  const max = Math.max(1, ...data.map(d => d.value))
  return <div className="rp-months">{data.map((d, i) => <div key={i} title={`${d.label}: ${d.value}`}>
    <small>{d.value || ''}</small><span style={{ height: d.value ? Math.max(4, d.value / max * 100) + '%' : 2 }} className={d.value ? 'on' : ''} /><em>{d.label}</em></div>)}</div>
}

// Un bloque del reporte (tabla o gráfico).
function Block({ s }) {
  const empty = s.type === 'table' ? !s.rows.length : !s.data.length || s.data.every(d => !d.value)
  return <section className={'card rp-card' + (s.wide || s.type === 'months' ? ' wide' : '')}>
    <h3>{s.title}</h3>{s.sub && <p className="muted">{s.sub}</p>}
    {empty && s.type !== 'donut' ? <p className="rp-empty">{s.empty || 'Sin datos para mostrar en este período.'}</p>
      : s.type === 'bars' ? <Bars data={s.data} /> : s.type === 'donut' ? <Donut data={s.data} caption={s.caption} /> : s.type === 'months' ? <Months data={s.data} />
      : <div className="scroll"><table><thead><tr>{s.head.map(h => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{s.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c && c.acta ? <a href="#/actas">{actaCode({ kind: c.kind, number: c.number, date: c.date })}</a> : /^\d{4}-\d{2}-\d{2}$/.test(c) ? fmtDate(c) : c}</td>)}</tr>)}</tbody></table></div>}
  </section>
}

// Excel en español abre bien un CSV con BOM y «;».
// Descarga un bloque como CSV.
function exportCsv(name, d) {
  const cell = v => { const t = String(v ?? ''); return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t }
  const rows = [['Indicador', 'Valor', 'Detalle'], ...d.kpis.map(k => [k.label, k.value, k.sub])]
  for (const s of d.sections) {
    rows.push([], [s.title])
    if (s.type === 'table') rows.push(s.head, ...s.rows.map(r => r.map(c => c && c.acta ? actaCode({ kind: c.kind, number: c.number, date: c.date }) : c)))
    else rows.push(['Nombre', 'Cantidad'], ...s.data.map(x => [x.label, x.value]))
  }
  const url = URL.createObjectURL(new Blob(['﻿' + rows.map(r => r.map(cell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }))
  Object.assign(document.createElement('a'), { href: url, download: `reporte-${name}-${new Date().toISOString().slice(0, 10)}.csv` }).click()
  URL.revokeObjectURL(url)
}

// Reportes: pide al servidor la pestaña elegida y dibuja tarjetas y bloques.
export default function Reports({ arg }) {
  const tab = TABS.some(t => t[0] === arg) ? arg : 'activos'
  const [months, setMonths] = useState('12')
  const [data, setData] = useState(null)
  useEffect(() => {
    setData(null)
    api(`/reports/${tab}?months=${months}`).then(setData).catch(e => run(async () => { throw e }))
  }, [tab, months])
  return <Page title="Reportes" actions={<button className="ghost" disabled={!data} onClick={() => exportCsv(tab, data)}><Download size={16} /> Exportar a Excel (CSV)</button>}>
    <p className="muted">{INTRO[tab]}</p>
    <div className="tabs" role="tablist">{TABS.map(([id, label]) => <a key={id} role="tab" aria-selected={id === tab} className={id === tab ? 'on' : ''} href={'#/reports/' + id}>{label}</a>)}</div>
    {tab !== 'activos' && <div className="rp-period"><span className="muted">Período:</span>
      <Select clearable={false} value={months} onChange={setMonths} options={[['3', 'Últimos 3 meses'], ['6', 'Últimos 6 meses'], ['12', 'Últimos 12 meses'], ['24', 'Últimos 24 meses']].map(([id, text]) => ({ id, text }))} /></div>}
    {!data ? <p className="muted">Cargando…</p> : <>
      <div className="rp-kpis">{data.kpis.map(k => { const Icon = ICONS[k.icon]; return <div key={k.label} className={'rp-kpi ' + k.tone}>
        <span className="rp-ico"><Icon size={20} /></span><small>{k.label}</small><b className={k.text ? 'text' : ''}>{typeof k.value === 'number' ? k.value.toLocaleString('es-CL') : k.value}</b><em>{k.sub}</em></div> })}</div>
      <div className="rp-grid">{data.sections.map(s => <Block key={s.key} s={s} />)}</div></>}
  </Page>
}
