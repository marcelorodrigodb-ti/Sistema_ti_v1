// Punto de entrada de la interfaz: arma el menú según el rol o perfil del usuario, enruta por el hash de la URL (#/pantalla)
// y carga cada pantalla bajo demanda (lazy) para que el primer arranque sea liviano.
import { watchIdle } from './idle.js'
import React, { Suspense, lazy, useCallback, useEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  LayoutDashboard, Laptop, Mouse, PackagePlus, FileSignature, ScanLine, Tag, LifeBuoy, BookOpen, DatabaseBackup,
  Server, Cable, Activity, PackageCheck, Workflow, UserCheck, GitFork, KeyRound, Settings, SlidersHorizontal, Bell, History,
  LogOut, Menu, Moon, Sun, SquarePen, Boxes, BarChart3, FolderOpen
, HardDriveDownload, TriangleAlert, BellRing } from 'lucide-react'
import { api, store } from './api.js'
import { Version, run, Select, fmtDate } from './ui.jsx'
import { SystemHost } from './system.jsx'
import Crud from './Crud.jsx'
import Assets from './pages/Assets.jsx'
import ChangePassword from './pages/ChangePassword.jsx'
import TwoFactor from './pages/TwoFactor.jsx'
import Profile from './pages/Profile.jsx'
import { UserRound, ShieldCheck } from 'lucide-react'
import Perfiles from './pages/Perfiles.jsx'
import { Actas, Trace, Deliveries } from './pages/Operations.jsx'
import Intake from './pages/Intake.jsx'
import { Holdings, Org } from './pages/People.jsx'
import { Users, Files } from './pages/Admin.jsx'
import Login from './pages/Login.jsx'
import Dashboard from './pages/Dashboard.jsx'
import Personas from './pages/Personas.jsx'
import Mantenedores from './pages/Mantenedores.jsx'
import Auditoria from './pages/Auditoria.jsx'
import Equipos from './pages/Equipos.jsx'
import '@fontsource-variable/inter'
import './styles.css'

import Knowledge from './pages/Knowledge.jsx'
import Hosts from './pages/Hosts.jsx'
import Problems from './pages/Problems.jsx'
import NetAlerts from './pages/NetAlerts.jsx'
// Las etiquetas (QR y códigos de barra) se descargan solo al abrirlas.
// Pantallas cargadas bajo demanda: el navegador solo baja el código de la que se abre.
const Topologies = lazy(() => import('./pages/Topologies.jsx'))
const Monitor = lazy(() => import('./pages/Monitor.jsx'))
const Switches = lazy(() => import('./pages/Switches.jsx'))
const Tickets = lazy(() => import('./pages/Tickets.jsx'))
const Helpdesk = lazy(() => import('./pages/Helpdesk.jsx'))
const Labels = lazy(() => import('./pages/Labels.jsx'))
const Reports = lazy(() => import('./pages/Reports.jsx'))
const Documents = lazy(() => import('./pages/Documents.jsx'))
const SystemBackups = lazy(() => import('./pages/SystemBackups.jsx'))

// Roles que ven cada grupo de pantallas del menú.
const ADMIN = ['admin'], IT = ['admin', 'ti'], HR = ['admin', 'ti', 'rrhh'], BOSS = [...HR, 'jefe'], ALL = [...BOSS, 'usuario']

// Menú lateral: [grupo, [[id de pantalla, nombre, roles que la ven, icono]...]].
const MENU = [
  ['General', [['panel', 'Panel', IT, LayoutDashboard], ['reports', 'Reportes', IT, BarChart3]]],
  ['Carga de activos y stock', [['guides', 'Guías de ingreso', IT, PackagePlus], ['manual', 'Ingreso manual', IT, SquarePen], ['initial', 'Stock inicial', IT, Boxes]]],
  ['Asignaciones', [['holdings', 'Áreas y personas', ALL, UserCheck], ['actas', 'Actas', HR, FileSignature], ['deliveries', 'Entrega de insumos', HR, PackageCheck], ['org', 'Organigrama', ['jefe'], GitFork]]],
  ['Activos y stock', [['assets', 'Activos', IT, Laptop], ['consumables', 'Insumos', IT, Mouse]]],
  ['Gestión TI', [['tickets', 'Tickets', ALL, LifeBuoy], ['articles', 'Conocimiento', ALL, BookOpen],
    ['trace', 'Trazabilidad', IT, ScanLine], ['labels', 'Etiquetas', IT, Tag], ['files', 'Backups', IT, DatabaseBackup], ['documents', 'Libreta documental', HR, FolderOpen]]],
  ['Redes', [['hosts', 'Hosts', IT, Server], ['monitor', 'Monitoreo', IT, Activity], ['problems', 'Problemas', IT, TriangleAlert], ['diagrams', 'Topologías', IT, Workflow], ['switches', 'Switches', IT, Cable]]],
  ['Administración', [['mantenedores', 'Mantenedores', HR, Settings], ['netalerts', 'Alertas', IT, BellRing], ['users', 'Usuarios', ADMIN, KeyRound], ['perfiles', 'Perfiles', ADMIN, ShieldCheck], ['companies', 'Configuración', ADMIN, SlidersHorizontal], ['sysbackups', 'Respaldos', ADMIN, HardDriveDownload], ['auditoria', 'Auditoría', ADMIN, History]]]
]

// Pantallas a las que se llega desde Mantenedores: [ruta, título, roles].
// Secciones de Mantenedores: [id, nombre, roles].
const SUB = [['personas', 'Gestión de personas', HR], ['cost_centers', 'Centros de costo y proveedores', HR], ['companies', 'Empresa', IT],
  ['equipos', 'Equipamiento TI', IT], ['vlans', 'VLAN', IT], ['mesa', 'Mesa de ayuda', IT]]

// Sección de Mantenedores → permiso del perfil que la abre.
// Sección de Mantenedores -> módulo de permisos (para los perfiles).
const SECTION = { personas: 'm_personas', cost_centers: 'm_costs', equipos: 'm_equipos', vlans: 'm_vlans', companies: 'm_company', mesa: 'm_tickets' }

// Hook: devuelve las partes de la ruta actual (#/pantalla/argumento) y se actualiza al navegar.
function useHash() {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const on = () => setHash(location.hash)
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])
  return hash.replace(/^#\/?/, '').split('/')
}

// Hook: tema claro u oscuro; se recuerda en el navegador.
function useTheme() {
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'))
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('theme', theme) }, [theme])
  return <button className="icon-btn" data-tip="Cambiar tema" aria-label="Cambiar tema" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
    {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
  </button>
}

// Reloj de la barra superior. Tiene su propio estado para que cada segundo no redibuje el resto de la aplicación.
// Semana ISO 8601: parte el lunes y la semana 1 es la que tiene el primer jueves del año.
// Número de semana ISO de una fecha.
const isoWeek = d => {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7))
  return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7)
}
// Reloj y fecha del encabezado.
function Clock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    let timer
    const tick = () => { setNow(new Date()); timer = setTimeout(tick, 1000 - Date.now() % 1000) }
    tick()
    return () => clearTimeout(timer)
  }, [])
  return <time className="clock" dateTime={now.toISOString()}>
    <b>{now.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}</b>
    <span>{now.toLocaleDateString('es-CL', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}
      <em> · Sem.{isoWeek(now)}</em></span>
  </time>
}

// Campana: despliega lo que requiere atención (red caída, renovaciones y stock), con enlace a cada cosa.
// Máximo de avisos que muestra la campana.
const BELL_MAX = 8
// Campana del encabezado: hosts caídos, equipos por vencer y stock bajo; se actualiza sola.
function Alerts() {
  const [a, setA] = useState({ count: 0, down: 0, hosts: [], assets: [], stock: [] })
  const [open, setOpen] = useState(false)
  const box = useRef(null)
  const load = () => api('/alerts').then(setA).catch(() => {})
  useEffect(() => {
    load()
    const t = setInterval(load, 60000)
    return () => clearInterval(t)
  }, [])
  useEffect(() => {
    if (!open) return
    const out = e => { if (!box.current?.contains(e.target)) setOpen(false) }
    const key = e => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', out); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', key) }
  }, [open])
  const group = (title, list, href, row) => list.length > 0 && <section>
    <h4>{title} <span>{list.length}</span></h4>
    {list.slice(0, BELL_MAX).map(x => { const [main, sub, to] = row(x); return <a key={x.id} href={to || href} onClick={() => setOpen(false)}><b>{main}</b><small>{sub}</small></a> })}
    {list.length > BELL_MAX && <a className="more" href={href} onClick={() => setOpen(false)}>Ver los {list.length}</a>}
  </section>
  return <div className="bell-box" ref={box}>
    <button type="button" className={'bell' + (a.down ? ' down' : '')} aria-expanded={open} aria-label={'Avisos: ' + a.count}
      data-tip={open ? undefined : a.count ? `${a.count} avisos` : 'Sin avisos'} onClick={() => { setOpen(!open); if (!open) load() }}>
      <Bell size={18} />{a.count > 0 && <em>{a.count}</em>}
    </button>
    {open && <div className="bell-list">
      {!a.count && <p>No hay avisos pendientes.</p>}
      {group('Equipos sin respuesta', a.hosts, '#/problems', h => [h.hostname || h.ip, h.ip])}
      {group('Renovaciones', a.assets, '#/assets', x => [x.code + ' · ' + [x.brand, x.model].filter(Boolean).join(' '), (x.expired ? 'Venció el ' : 'Vence el ') + fmtDate(String(x.renewal_date).slice(0, 10)), '#/assets/' + x.id])}
      {group('Stock bajo el mínimo', a.stock, '#/consumables', c => [c.name, `Quedan ${c.stock} (mínimo ${c.min_stock})`])}
    </div>}
  </div>
}

// Icono de la pestaña: el de la empresa activa, o el del sistema si no tiene.
// Sin icono propio, el del sistema se anima: un pulso recorre el monitor (se omite con «reducir movimiento»).
// Temporizador de la animación del icono de la pestaña.
let faviconTimer = null
// Dibuja el icono animado (un pulso) cuando hay hosts caídos.
function animateFavicon(link) {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64
  const g = canvas.getContext('2d')
  const pts = [[10, 29], [22, 29], [27, 20], [35, 38], [40, 29], [54, 29]]
  const lens = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1])), total = lens.reduce((a, b) => a + b, 0)
  const at = d => { let i = 0; while (i < lens.length - 1 && d > lens[i]) { d -= lens[i]; i++ } const k = Math.max(0, Math.min(1, d / lens[i])); return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * k, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * k, i] }
  let t = 0
  const frame = () => {
    g.clearRect(0, 0, 64, 64)
    g.fillStyle = '#b81d24'; g.beginPath(); g.roundRect(3, 10, 58, 37, 6); g.fill()
    g.strokeStyle = '#b81d24'; g.lineWidth = 4.5; g.lineCap = 'round'; g.beginPath(); g.moveTo(32, 47); g.lineTo(32, 53); g.moveTo(20, 55); g.lineTo(44, 55); g.stroke()
    g.lineJoin = 'round'; g.lineWidth = 4
    g.strokeStyle = 'rgba(255,255,255,.35)'; g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(...p) : g.moveTo(...p)); g.stroke()
    const head = t * (total + 18), tail = Math.max(0, head - 18)
    g.strokeStyle = '#fff'; g.beginPath()
    const steps = 14
    for (let k = 0; k <= steps; k++) { const d = Math.min(total, tail + (Math.min(head, total) - tail) * k / steps); const [x, y] = at(d); k ? g.lineTo(x, y) : g.moveTo(x, y) }
    g.stroke()
    link.type = 'image/png'; link.href = canvas.toDataURL('image/png')
    t = (t + 0.035) % 1
  }
  frame(); faviconTimer = setInterval(frame, 120)
}
// Cambia el icono de la pestaña.
function setFavicon(url) {
  clearInterval(faviconTimer); faviconTimer = null
  let link = document.querySelector('link[rel=icon]')
  if (!link) { link = document.createElement('link'); link.rel = 'icon'; document.head.appendChild(link) }
  link.removeAttribute('type')
  if (!url && !matchMedia('(prefers-reduced-motion: reduce)').matches && 'roundRect' in CanvasRenderingContext2D.prototype) { animateFavicon(link); return }
  link.href = url || '/favicon.svg?v=5'
}
setFavicon(null)   // antes de iniciar sesión (login) también se anima

// Componente raíz: sesión, carga del usuario, menú, cabecera y la pantalla activa.
function App() {
  const [logged, setLogged] = useState(!!store.token)
  useEffect(() => { if (logged) return watchIdle() }, [logged])
  const [me, setMe] = useState(null)
  const [profile, setProfile] = useState(false)
  const [open, setOpen] = useState(false)
  const [page, arg, arg2] = useHash()
  const theme = useTheme()
  const load = useCallback(() => run(async () => {
    const data = await api('/me')
    const company = data.companies.find(c => c.id === Number(store.company)) || data.companies.find(c => c.id === data.company) || data.companies[0]
    store.company = company.id
    setFavicon(company.favicon)
    store.readonly = !!data.user.readonly
    document.documentElement.classList.toggle('readonly', store.readonly)
    setMe({ ...data, company })
  }), [])
  useEffect(() => { if (logged) load() }, [logged, load])
  useEffect(() => setOpen(false), [page])

  if (!logged) return <Login onDone={() => {
    // Siempre se entra por el inicio; la excepción es la ficha de un equipo escaneado.
    if (!location.hash.startsWith('#/trace/')) location.hash = '/'
    setLogged(true)
  }} />
  if (!me) return null
  const { user, company, companies, entities } = me
  if (user.must_2fa && !user.must_change) return <div className="pw-screen"><div className="card pw-card"><TwoFactor onChange={load} />
    <button type="button" className="ghost" onClick={async () => { await api('/logout', { method: 'POST' }).catch(() => {}); store.token = null; location.reload() }}>Cerrar sesión</button></div></div>
  if (user.must_change) return <ChangePassword user={user} onDone={load} onExit={async () => { await api('/logout', { method: 'POST' }).catch(() => {}); store.token = null; location.reload() }} />
  // Con perfil, los menús salen del perfil; el servidor es quien lo hace cumplir.
  const perms = user.profile_id && user.role !== 'admin' ? user.perms || {} : null
  const sees = id => !!perms?.[id]?.includes('v')
  const allowed = i => perms ? (i[0] === 'mantenedores' ? Object.values(SECTION).some(sees) : sees(i[0])) : i[2].includes(user.role)
  const menu = MENU.map(([group, items]) => [group, items.filter(allowed)]).filter(g => g[1].length)
  const all = [
    ...menu.flatMap(g => g[1].map(i => ({ id: i[0], label: i[1], group: g[0], nav: i[0] }))),
    ...SUB.filter(i => perms ? sees(SECTION[i[0]]) : i[2].includes(user.role)).map(i => ({ id: i[0], label: i[1], group: 'Mantenedores', nav: 'mantenedores' }))
  ]
  const here = all.find(i => i.id === page) || all[0]
  const current = here.id
  const can = perms?.[here.nav === 'mantenedores' ? SECTION[current] : current] || ''
  document.documentElement.classList.toggle('no-create', !!perms && !can.includes('c'))
  document.documentElement.classList.toggle('no-delete', !!perms && !can.includes('d'))
  // Ruta de la barra superior: cada tramo anterior es un enlace para volver.
  const group = name => ({ text: name, to: menu.find(g => g[0] === name)?.[1][0][0] })
  const sub = SUB.find(i => i[0] === current && i[2].includes(user.role))
  const trail = sub && menu.some(g => g[0] === 'Administración')
    ? [group('Administración'), { text: 'Mantenedores', to: 'mantenedores' }, { text: sub[1], to: current }]
    : [group(here.group), { text: here.label, to: current }]

  const views = {
    auditoria: <Auditoria tab={arg} />, sysbackups: <SystemBackups />,
    assets: <Assets arg={arg} arg2={arg2} user={user} company={company} />,
    mesa: <Helpdesk tab={arg} entities={entities} user={user} />,
    equipos: <Equipos group="equipos" tab={arg} entities={entities} user={user} />,
    cost_centers: <Equipos group="cost_centers" tab={arg} entities={entities} user={user} />,
    panel: <Dashboard user={user} />, mantenedores: <Mantenedores user={user} perms={perms} />,
    personas: <Personas tab={arg} entities={entities} user={user} company={company} />, guides: <Intake kind="guia" key="guia" admin={user.role === 'admin'} />, manual: <Intake kind="manual" key="manual" admin={user.role === 'admin'} company={company} />, initial: <Intake kind="inicial" key="inicial" admin={user.role === 'admin'} />, actas: <Actas company={company} user={user} />,
    trace: <Trace code={arg && decodeURIComponent(arg)} />, reports: <Reports arg={arg} />, documents: <Documents user={user} />, labels: <Labels company={company} />,
    files: <Files />, monitor: <Monitor tab={arg} />, switches: <Switches user={user} />, articles: <Knowledge arg={arg} />, tickets: <Tickets arg={arg} user={user} entities={entities} />, diagrams: <Topologies arg={arg} user={user} />, problems: <Problems />, netalerts: <NetAlerts arg={arg} user={user} />, hosts: <Hosts tab={arg} entities={entities} user={user} />, deliveries: <Deliveries company={company} user={user} />, holdings: <Holdings tab={arg} role={user.role} />, org: <Org />,
    companies: <Equipos group="companies" tab={arg} entities={entities} user={user} companies={companies} reload={load} />, users: <Users />, perfiles: <Perfiles />
  }
  const exit = async () => { await api('/logout', { method: 'POST' }).catch(() => {}); store.token = null; location.reload() }

  return <div className="app">
    <nav className={open ? 'open' : ''}>
      <div className="brand">
        <img src={company.logo || '/favicon.svg?v=5'} alt="" />
        <div><b>{company.name}</b><span>Sistema TI</span></div>
      </div>
      <div className="menu">
        {menu.map(([group, items]) => <div key={group}>
          <h4>{group}</h4>
          {items.map(([id, label, , Icon]) => <a key={id} href={'#/' + id} className={id === here.nav ? 'active' : ''}><Icon size={17} />{label}</a>)}
        </div>)}
      </div>
      <div className="account">
        <b>{user.full_name || user.username}</b><span>{user.full_name ? user.username + ' · ' : ''}{user.readonly ? 'solo lectura' : perms ? user.profile : user.role}</span>
        <div className="account-actions">
          <button type="button" className="ghost" data-tip="Mi cuenta" aria-label="Mi cuenta" onClick={() => setProfile(true)}><UserRound size={17} /></button>
          <button type="button" className="ghost" data-tip="Cerrar sesión" aria-label="Cerrar sesión" onClick={exit}><LogOut size={17} /></button>
        </div>
        <Version />
      </div>
    </nav>
    {profile && <Profile onClose={() => setProfile(false)} onSaved={load} />}
    {open && <div className="shade" onClick={() => setOpen(false)} />}
    <div className="content">
      <div className="topbar">
        <button className="icon-btn burger" aria-label="Menú" onClick={() => setOpen(true)}><Menu size={20} /></button>
        <div className="crumbs" aria-label="Ruta">{trail.map((c, i) => <React.Fragment key={i}>
          {i > 0 && <span>/</span>}
          {i < trail.length - 1 || arg ? <a href={'#/' + c.to}>{c.text}</a> : <b>{c.text}</b>}
        </React.Fragment>)}</div>
        {companies.length > 1 && <Select label="Empresa" clearable={false} value={company.id} options={companies.map(c => ({ id: c.id, text: c.name }))}
          onChange={v => { store.company = v; load() }} />}
        <Clock />
        {theme}
        {(perms ? ['hosts', 'monitor', 'problems', 'switches', 'diagrams'].some(m => perms[m]) : ['admin', 'ti'].includes(user.role)) && <Alerts key={company.id + '/' + current} />}
      </div>
      <main key={company.id + '/' + current}>
        <Suspense fallback={<p className="muted">Cargando…</p>}>{views[current] || <Crud name={current} def={entities[current]} user={user} />}</Suspense>
      </main>
    </div>
  </div>
}

createRoot(document.getElementById('root')).render(<><App /><SystemHost /></>)
