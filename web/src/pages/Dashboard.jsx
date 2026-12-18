// Panel principal: indicadores, columnas por estado y rankings, con cifras que cuentan hacia arriba al cargar.
import React from 'react'
import { Laptop, Clock, TriangleAlert, PackageOpen, ArrowRight } from 'lucide-react'
import { Table, useData, fmtDate } from '../ui.jsx'

// Los números del panel suben desde cero al abrir.
// Número que sube animado hasta su valor.
function CountUp({ value }) {
  const [n, setN] = React.useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches ? value : 0)
  React.useEffect(() => {
    if (n === value) return
    const from = n, start = performance.now()
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, Math.max(0, now - start) / 700)
      setN(Math.round(from + (value - from) * (1 - (1 - t) ** 3)))
      if (t < 1) frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [value])
  return n
}

// Tarjeta de indicador (icono, cifra, nota y enlace a la pantalla relacionada).
const Kpi = ({ tone, Icon, label, value, note, href }) =>
  <a className={'kpi ' + tone} href={href}>
    <span>{label}</span><b><CountUp value={Number(value)} /></b><small>{note}</small>
    <i><Icon size={22} /></i>
  </a>

// Barras de una sola serie: el valor máximo va rotulado y el resto se lee al pasar el puntero.
// Gráfico de columnas simple.
function Columns({ data }) {
  const max = Math.max(...data.map(d => d.value))
  if (!max) return <p className="chart-empty">Sin datos para mostrar en este período.</p>
  return <div className="columns">{data.map(d =>
    <div key={d.label} className="column" tabIndex={0} aria-label={`Semana del ${d.label}: ${d.value}`}>
      <div className="plot">
        <div className="bar" style={{ height: `${d.value / max * 85}%` }}>
          <em className={d.value === max ? 'top' : ''}>{d.value}</em>
        </div>
      </div>
      <span>{d.label}</span>
    </div>)}</div>
}

// Lista ordenada con barras (por ejemplo, equipos por área).
function Ranking({ data }) {
  if (!data.length) return <p className="chart-empty">Aún no hay consumos registrados esta semana.</p>
  const max = data[0].value
  return <div className="ranking">{data.map(d => <div key={d.label}>
    <div className="row between"><span>{d.label}</span><b>{d.value}</b></div>
    <div className="track"><div className="bar" style={{ width: `${d.value / max * 100}%` }} /></div>
  </div>)}</div>
}

// Carga /api/dashboard y arma el panel según lo que el rol puede ver.
export default function Dashboard({ user }) {
  const [d] = useData('/dashboard', null)
  if (!d) return null
  const today = new Date().toISOString().slice(0, 10)
  return <div className="container">
    <header className="page">
      <div><h1 className="hello">Hola, {user.username} 👋</h1><p className="subtitle">Así va tu infraestructura hoy: equipos, renovaciones e insumos.</p></div>
      <a className="btn ghost" href="#/holdings">Ver asignaciones <ArrowRight size={16} /></a>
    </header>
    <div className="kpis">
      <Kpi tone="blue" Icon={Laptop} href="#/assets" label="Equipos entregados" value={d.delivered} note={`${d.deliveredWeek} esta semana · ${d.total} activos en total`} />
      <Kpi tone="orange" Icon={Clock} href="#/assets" label="Renovaciones por vencer" value={d.expiring} note={`Vencen en los próximos ${d.warnDays || 30} días`} />
      <Kpi tone="red" Icon={TriangleAlert} href="#/assets" label="Renovaciones vencidas" value={d.expired} note="Requieren renovación" />
      <Kpi tone="green" Icon={PackageOpen} href="#/consumables" label="Insumos entregados" value={d.weekly.at(-1).value} note="Esta semana" />
    </div>
    <div className="charts">
      <section className="card">
        <h2>Insumos entregados por semana</h2><p className="subtitle">Últimas 8 semanas (lunes a domingo)</p>
        <Columns data={d.weekly} />
      </section>
      <section className="card">
        <h2>Áreas con más consumo</h2><p className="subtitle">Consumibles y accesorios · semana actual</p>
        <Ranking data={d.areas} />
      </section>
    </div>
    <h2>Renovaciones pendientes · {d.tickets} tickets abiertos</h2>
    <Table head={['Código', 'Equipo', 'Renovar el']} rows={d.renewals.map(a => ({ key: a.id, cells: [
      <a href={'#/trace/' + encodeURIComponent(a.code)}>{a.code}</a>, `${a.brand || ''} ${a.model || ''}`,
      <span className={a.renewal_date < today ? 'danger' : ''}>{fmtDate(a.renewal_date)}</span>] }))} />
    {d.lowStock.length > 0 && <>
      <h2>Stock bajo</h2>
      <Table head={['Artículo', 'Stock', 'Mínimo']} rows={d.lowStock.map(c => ({ cls: 'low-stock', cells: [c.name, c.stock, c.min_stock] }))} />
    </>}
  </div>
}
