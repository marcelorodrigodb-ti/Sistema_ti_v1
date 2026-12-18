import React, { Suspense, lazy, useEffect, useRef, useState } from 'react'
import { Laptop, FileSignature, LifeBuoy, Network, User, Lock, Eye, EyeOff, ShieldCheck, Download, ArrowRight, Loader2, Building2, ScanLine, ExternalLink } from 'lucide-react'
import { Version } from '../ui.jsx'
import { api, store } from '../api.js'
import { parseCode } from '../code.js'

// El lector de QR se descarga solo cuando se usa.
// El escáner de cámara se baja solo cuando se usa.
const Scanner = lazy(() => import('./Scanner.jsx'))

// Funciones destacadas que se muestran en la portada.
const FEATURES = [
  [Laptop, 'Inventario', 'Equipos, consumibles y periféricos con su historial completo desde el sticker.'],
  [FileSignature, 'Actas', 'Entrega, devolución y renovación, firmadas solo por personal autorizado.'],
  [LifeBuoy, 'Soporte', 'Tickets, base de conocimiento con etiquetas y repositorio de backups.'],
  [Network, 'Redes', 'VLAN, tabla de hosts, puertos de switch y diagramas de topología.']
]

// Fondo animado: nodos de red que se conectan entre sí y con el puntero.
// Fondo animado de la portada: una red de nodos y enlaces que se mueve.
function NetworkCanvas() {
  const ref = useRef()
  useEffect(() => {
    const canvas = ref.current, ctx = canvas.getContext('2d'), area = canvas.parentElement
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    const mouse = { x: -999, y: -999 }
    let w = 0, h = 0, nodes = [], frame
    const resize = () => {
      w = area.clientWidth; h = area.clientHeight
      canvas.width = w * devicePixelRatio; canvas.height = h * devicePixelRatio
      ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0)
      nodes = Array.from({ length: Math.min(80, Math.round(w * h / 11000)) }, () => ({
        x: Math.random() * w, y: Math.random() * h, vx: (Math.random() - .5) * .35, vy: (Math.random() - .5) * .35 }))
      if (still) draw()
    }
    const link = (a, b, max, alpha) => {
      const d = Math.hypot(a.x - b.x, a.y - b.y)
      if (d > max) return
      ctx.strokeStyle = `rgba(190, 215, 255, ${(1 - d / max) * alpha})`
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke()
    }
    const draw = () => {
      ctx.clearRect(0, 0, w, h)
      nodes.forEach((n, i) => {
        if (!still) {
          n.x += n.vx; n.y += n.vy
          if (n.x < 0 || n.x > w) n.vx *= -1
          if (n.y < 0 || n.y > h) n.vy *= -1
        }
        for (let j = i + 1; j < nodes.length; j++) link(n, nodes[j], 120, .35)
        link(n, mouse, 180, .8)
        ctx.fillStyle = 'rgba(255, 255, 255, .7)'
        ctx.beginPath(); ctx.arc(n.x, n.y, 2, 0, Math.PI * 2); ctx.fill()
      })
      if (!still) frame = requestAnimationFrame(draw)
    }
    const move = e => { const r = canvas.getBoundingClientRect(); mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top }
    const leave = () => { mouse.x = mouse.y = -999 }
    resize(); if (!still) draw()
    addEventListener('resize', resize)
    area.addEventListener('pointermove', move); area.addEventListener('pointerleave', leave)
    return () => {
      cancelAnimationFrame(frame)
      removeEventListener('resize', resize)
      area.removeEventListener('pointermove', move); area.removeEventListener('pointerleave', leave)
    }
  }, [])
  return <canvas ref={ref} aria-hidden="true" />
}

// Cabecera de la portada.
function Hero() {
  const [active, setActive] = useState(0)
  const [paused, setPaused] = useState(false)
  useEffect(() => {
    if (paused) return
    const t = setInterval(() => setActive(a => (a + 1) % FEATURES.length), 4000)
    return () => clearInterval(t)
  }, [paused])
  const [Icon, title, text] = FEATURES[active]
  return <section className="hero">
    <div className="hero-body">
      <h1>Sistema TI</h1>
      <div onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
        <div className="chips">{FEATURES.map(([I, name], i) =>
          <button type="button" key={name} className={i === active ? 'on' : ''} aria-pressed={i === active} onClick={() => setActive(i)} onMouseEnter={() => setActive(i)}>
            <I size={17} />{name}
          </button>)}</div>
        <div className="feature" key={active}><Icon size={28} /><div><b>{title}</b><span>{text}</span></div></div>
      </div>
    </div>
  </section>
}

// Escudo SSL: abre la descarga del certificado.
// Ilustración de seguridad de la portada.
function Shield() {
  const [info, setInfo] = useState(null)
  const [open, setOpen] = useState(false)
  useEffect(() => { api('/cert/info').then(setInfo).catch(() => {}) }, [])
  if (!info?.available) return null
  return <div className="ssl" onKeyDown={e => e.key === 'Escape' && setOpen(false)}>
    {open && <div className="ssl-pop" role="dialog" aria-label="Certificado SSL">
      <b>Certificado SSL</b>
      <a className="btn" href="/api/cert" download><Download size={16} /> Descargar</a>
      <ol>
        <li>Abra el archivo y pulse <b>Instalar certificado</b>.</li>
        <li>Elija el almacén <b>Entidades de certificación raíz de confianza</b>.</li>
        <li>Reinicie el navegador.</li>
      </ol>
      <details><summary>Huella SHA-256</summary><code>{info.fingerprint}</code></details>
    </div>}
    <button type="button" className="ssl-btn" data-tip="Certificado SSL" aria-label="Certificado SSL" aria-expanded={open} onClick={() => setOpen(!open)}>
      <ShieldCheck size={24} />
    </button>
  </div>
}

// Icono informativo de código abierto, abajo al centro.
// Dirección del proyecto en GitHub.
const GITHUB = 'https://github.com/marcelorodrigodb-ti/Sistema_ti_v1'

// Marca de GitHub (lucide ya no incluye iconos de marcas).
// Icono de GitHub.
const GitHubMark = () => <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z" /></svg>

// Ventana "Open source": licencia, autor y enlace al repositorio.
function OpenSource() {
  const [open, setOpen] = useState(false)
  return <div className="oss" onKeyDown={e => e.key === 'Escape' && setOpen(false)}>
    {open && <div className="ssl-pop" role="dialog" aria-label="Open source">
      <b>Open source</b>
      <span>Sistema TI es un proyecto de código abierto.</span>
      <a className="btn" href={GITHUB} target="_blank" rel="noreferrer"><ExternalLink size={16} /> GitHub: marcelorodrigodb-ti/Sistema_ti_v1</a>
    </div>}
    <button type="button" className="ssl-btn oss-btn" aria-label="Open source" aria-expanded={open} onClick={() => setOpen(!open)}>
      <GitHubMark />
    </button>
  </div>
}

// Ficha pública del equipo leído: se muestra antes de ingresar.
function PublicAsset({ code }) {
  const [list, setList] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    setList(null); setError('')
    api('/public/asset/' + encodeURIComponent(code)).then(setList).catch(e => setError(e.message))
  }, [code])
  if (error) return <p className="scanned">{error}</p>
  if (!list) return null
  if (!list.length) return <p className="scanned"><ScanLine size={16} /> No se encontró el equipo <b>{code}</b>.</p>
  const date = v => v ? v.split('-').reverse().join('-') : '—'
  return list.map(a => <div className="public-asset" key={a.company + a.code}>
    <b><ScanLine size={16} /> {a.code}{a.type ? ' · ' + a.type : ''}</b>
    <dl>{[['Empresa', a.company], ['Marca', a.brand], ['Modelo', a.model], ['Serie', a.serial], ['Estado', a.status],
      ['Asignado a', a.person], ['Área', a.area], ['Vence la asignación', a.expires === 'pendiente' ? 'Acta pendiente de firma' : a.expires && date(a.expires)]]
      .map(([k, v]) => <React.Fragment key={k}><dt>{k}</dt><dd>{v || '—'}</dd></React.Fragment>)}</dl>
  </div>)
}

// Pantalla de ingreso: primera configuración (solo desde el servidor), usuario y clave, segundo factor, cambio de clave
// y accesos a escanear un equipo, instalar el certificado y ver el proyecto.
export default function Login({ onDone }) {
  const [setup, setSetup] = useState(null)
  const [form, setForm] = useState({ company: '', username: '', password: '' })
  // Aviso cuando el sistema cerró la sesión.
  const [error, setError] = useState(() => sessionStorage.getItem('closed') ? 'Su sesión se cerró (por ejemplo, tras 30 minutos sin actividad). Ingrese nuevamente.' : '')
  useEffect(() => { sessionStorage.removeItem('closed') }, [])
  const [busy, setBusy] = useState(false)
  const [show, setShow] = useState(false)
  const [caps, setCaps] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [scanning, setScanning] = useState(false)
  const [second, setSecond] = useState(null) // { challenge } mientras se pide el código de Telegram
  const [otp, setOtp] = useState('')
  // Código leído (aquí o con la cámara del teléfono): se abre su ficha después de ingresar.
  const [code, setCode] = useState(() => location.hash.startsWith('#/trace/') ? parseCode(location.hash) : '')
  const scanned = value => { location.hash = '#/trace/' + encodeURIComponent(value); setCode(value); setScanning(false) }
  useEffect(() => { api('/setup').then(r => setSetup(r.needed)).catch(e => setError(e.message)) }, [])
  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'Buenos días' : hour < 19 ? 'Buenas tardes' : 'Buenas noches'

  const submit = async e => {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      const r = await api(setup ? '/setup' : '/login', { method: 'POST', body: form })
      if (r.second_factor) { setSecond({ challenge: r.challenge }); setOtp(''); setBusy(false); return }
      store.token = r.token
      onDone()
    } catch (err) {
      setError(err.message); setAttempt(a => a + 1); setBusy(false)
    }
  }
  const verify = async e => {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      const { token } = await api('/login/verify', { method: 'POST', body: { challenge: second.challenge, code: otp } })
      store.token = token
      onDone()
    } catch (err) {
      setError(err.message); setAttempt(a => a + 1); setBusy(false); setOtp('')
    }
  }
  const input = (k, label, Icon, props = {}) => <label>
    <span>{label}</span>
    <div className="field">
      <Icon size={18} />
      <input required value={form[k]} onChange={e => setForm({ ...form, [k]: e.target.value })} {...props} />
      {k === 'password' && <button type="button" className="icon-btn" aria-label={show ? 'Ocultar clave' : 'Mostrar clave'} onClick={() => setShow(!show)}>
        {show ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>}
    </div>
  </label>

  return <div className="login">
    <NetworkCanvas />
    <Hero />
    <section className="side">
      {/* La clave cambia en cada intento fallido para repetir la animación. */}
      {second ? <form onSubmit={verify} key={'o' + attempt} className={'login-card' + (error ? ' shake' : '')}>
        <div className="user-badge"><ShieldCheck size={30} /></div>
        <h2>Verificación en dos pasos</h2>
        <p className="muted">Le enviamos un código de 6 dígitos a su Telegram. Escríbalo aquí.</p>
        <label><span>Código</span><div className="field"><ShieldCheck size={18} />
          <input required autoFocus inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} placeholder="000000" value={otp} onChange={e => setOtp(e.target.value.replace(/\D/g, ''))} /></div></label>
        {error && <p className="alert" role="alert">{error}</p>}
        <button className="submit" disabled={busy || otp.length !== 6}>{busy ? <><Loader2 size={18} className="spin" /> Verificando…</> : <>Verificar <ArrowRight size={18} /></>}</button>
        <button type="button" className="ghost" onClick={() => { setSecond(null); setError(''); setForm(f => ({ ...f, password: '' })) }}>Volver</button>
      </form> : <form onSubmit={submit} key={attempt} className={'login-card' + (error ? ' shake' : '')}>
        <div className="user-badge">{setup ? <Building2 size={30} /> : <User size={30} />}</div>
        <h2>{setup ? 'Primera configuración' : greeting}</h2>
        <p className="muted">{setup ? 'Cree su empresa y el usuario administrador.' : 'Ingrese con su usuario del sistema.'}</p>
        {code && <PublicAsset code={code} />}
        {code && <p className="muted">Ingrese para ver el historial completo.</p>}
        {setup && input('company', 'Nombre de la empresa', Building2, { placeholder: 'Mi empresa' })}
        {input('username', 'Usuario', User, { autoComplete: 'username', autoFocus: true, placeholder: 'Escriba su usuario' })}
        {input('password', setup ? 'Clave (10 o más, con mayúscula, minúscula y número)' : 'Clave', Lock, {
          type: show ? 'text' : 'password', placeholder: '••••••••', minLength: setup ? 10 : undefined,
          autoComplete: setup ? 'new-password' : 'current-password',
          onKeyUp: e => setCaps(e.getModifierState('CapsLock')) })}
        {caps && <p className="hint">Bloq Mayús está activado.</p>}
        {error && <p className="alert" role="alert">{error}</p>}
        <button className="submit" disabled={setup === null || busy}>
          {busy ? <><Loader2 size={18} className="spin" /> Verificando…</> : <>{setup ? 'Crear y entrar' : 'Entrar'} <ArrowRight size={18} /></>}
        </button>
      </form>}
      <button type="button" className="fab scan-btn" data-tip="Escanear equipo" aria-label="Escanear equipo" onClick={() => setScanning(true)}>
        <ScanLine size={24} />
      </button>
      <Shield />
      <OpenSource />
      <div className="login-version"><Version /></div>
      {scanning && <Suspense fallback={null}><Scanner onCode={scanned} onClose={() => setScanning(false)} /></Suspense>}
    </section>
  </div>
}
