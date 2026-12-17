import React, { useEffect, useState } from 'react'
import { Send, BellRing, Search, ChevronLeft, ChevronRight, Mail } from 'lucide-react'
import { api } from '../api.js'
import { Field, Table, Select, run } from '../ui.jsx'
import { notify, confirmDialog } from '../system.jsx'
import MailPanel from './MailPanel.jsx'
import MailManual from './MailManual.jsx'

// Bot de Telegram y buzón de correo (el mismo para avisos y tickets). Los secretos se escriben pero nunca se muestran.
// Cuentas de envío de avisos (bot de Telegram y correo); piden la clave del administrador.
function Accounts({ cfg, onSaved }) {
  const a = cfg.accounts
  const blank = { telegram_token: '', password: '' }
  const [mail, setMail] = useState(false)
  const [form, setForm] = useState(blank)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const set = (k, v) => setForm(s => ({ ...s, [k]: v }))
  const send = (body, done) => {
    setBusy(true)
    run(async () => {
      await api('/alert-settings/accounts', { method: 'PUT', body })
      setForm(f => ({ ...f, telegram_token: '', password: '' }))
      notify(done); onSaved()
    }).finally(() => setBusy(false))
  }
  const save = e => { e.preventDefault(); send(form, 'Telegram guardado. Usa «Enviar prueba» para comprobarlo.') }
  const drop = async (what, key) => {
    if (!form.password) return notify('Escribe tu clave del sistema para quitar ' + what + '.')
    if (await confirmDialog(`¿Quitar ${what} guardado en el sistema? Los avisos por ese canal dejarán de enviarse, salvo que esté en el archivo .env.`, 'Quitar'))
      send({ password: form.password, [key]: true }, 'Cuenta quitada')
  }
  const from = v => v === 'sistema' ? 'guardado en el sistema' : v === 'env' ? 'tomado del archivo .env' : 'sin configurar'
  return <div className="card editor">
    <header className="row between"><h2>Cuentas de envío</h2><div className="row">
      <button type="button" className="ghost" onClick={() => setMail(true)}><Mail size={14} /> Configurar correo</button>
      <button type="button" className="ghost" onClick={() => setOpen(o => !o)}>{open ? 'Ocultar Telegram' : 'Configurar Telegram'}</button></div></header>
    <p className="muted">Telegram: <b>{cfg.bot ? '@' + cfg.bot : from(a.telegram)}</b>{cfg.bot && ` (${from(a.telegram)})`}<br />
      Correo: <b>{cfg.email_from || 'sin configurar'}</b>{cfg.email_from && ' (para avisos y tickets)'}</p>
    {a.error && <p className="bad">{a.error}</p>}
    {open && <form onSubmit={save} autoComplete="off">
      <Field label="Token del bot de Telegram"><input type="password" autoComplete="new-password" value={form.telegram_token} placeholder={a.telegram ? 'Guardado. Escribe otro solo para cambiarlo' : 'En Telegram: @BotFather → /newbot'} onChange={e => set('telegram_token', e.target.value)} /></Field>
      <Field label="Tu clave del sistema (para confirmar)"><input type="password" autoComplete="current-password" required value={form.password} onChange={e => set('password', e.target.value)} /></Field>
      <div className="row wrap">
        <button className="write" disabled={busy}>Guardar Telegram</button>
        {a.telegram === 'sistema' && <button type="button" className="ghost danger write" disabled={busy} onClick={() => drop('el bot de Telegram', 'remove_telegram')}>Quitar Telegram</button>}
        {a.smtp === 'sistema' && <button type="button" className="ghost danger write" disabled={busy} onClick={() => drop('la cuenta de correo anterior', 'remove_smtp')}>Quitar correo anterior</button>}
      </div>
    </form>}
    {mail && <MailPanel onClose={() => { setMail(false); onSaved() }} onDone={onSaved} />}
  </div>
}

// Filas por página del registro de envíos.
const PER_PAGE = 25
// Días de la semana para los reportes.
const DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
// Horas disponibles (cada 15 minutos).
const TIMES = Array.from({ length: 96 }, (_, i) => String(Math.floor(i / 4)).padStart(2, '0') + ':' + String(i % 4 * 15).padStart(2, '0'))

// Alertas de red por Telegram: a qué chat se avisa y cuándo.
// Redes → Alertas: elige entre configuración y manual.
export default function Alerts(props) {
  return props.arg === 'manual' && props.user.role === 'admin' ? <MailManual /> : <Settings {...props} />
}

// Configuración de alertas: chat, correos, tiempos, qué avisar por cada canal, horario de reportes, prueba y registro.
function Settings({ user }) {
  const admin = user.role === 'admin'
  const [cfg, setCfg] = useState(null)
  const [form, setForm] = useState(null)
  const [log, setLog] = useState([])
  const [page, setPage] = useState(0)
  const [chats, setChats] = useState(null)
  const [busy, setBusy] = useState(false)
  const load = () => {
    api('/alert-settings').then(c => { setCfg(c); setForm(f => f || { enabled: c.enabled, chat_id: c.chat_id || '', emails: c.emails || '', heartbeat_minutes: c.heartbeat_minutes, after_fails: c.after_fails, repeat_minutes: c.repeat_minutes, notify_up: c.notify_up }) }).catch(e => notify(e.message))
    api('/alert-settings/log').then(setLog).catch(() => {})
  }
  useEffect(load, [])
  const pages = Math.max(1, Math.ceil(log.length / PER_PAGE)), at = Math.min(page, pages - 1)
  if (!cfg || !form) return <div className="container"><h1>Alertas</h1></div>
  const set = (k, v) => setForm(s => ({ ...s, [k]: v }))
  const save = e => {
    e.preventDefault()
    setBusy(true)
    run(async () => {
      await api('/alert-settings', { method: 'PUT', body: { ...form, after_fails: Number(form.after_fails), heartbeat_minutes: Number(form.heartbeat_minutes), repeat_minutes: Number(form.repeat_minutes) } })
      notify('Alertas guardadas'); load()
    }).finally(() => setBusy(false))
  }
  const rule = (r, change) => run(async () => {
    await api('/alert-settings/rules', { method: 'PUT', body: { event: r.event, telegram: r.telegram, email: r.email, ...change } })
    setCfg(c => ({ ...c, rules: c.rules.map(x => x.event === r.event ? { ...x, ...change } : x) }))
  })
  const schedule = (r, change) => run(async () => {
    await api('/alert-settings/schedule', { method: 'PUT', body: { event: r.event, weekday: r.weekday, time: r.time, ...change } })
    setCfg(c => ({ ...c, rules: c.rules.map(x => x.event === r.event ? { ...x, ...change } : x) }))
    notify('Programación guardada')
  })
  const test = () => run(async () => { await api('/alert-settings/test', { method: 'POST', body: {} }); notify('Mensaje de prueba enviado'); load() })
  const sendNow = r => run(async () => { await api('/alert-settings/report', { method: 'POST', body: { event: r.event } }); notify('Reporte enviado'); load() })
  const detect = () => run(async () => {
    const list = await api('/alert-settings/chats')
    if (!list.length) return notify('Aún no hay chats. Escríbele un mensaje al bot (o agrégalo a un grupo) y vuelve a intentar.')
    setChats(list)
  })

  // El mismo paginado va arriba y abajo de la tabla.
  const pager = pages > 1 && <div className="row pager">
    <button type="button" className="ghost" disabled={!at} aria-label="Página anterior" title="Página anterior" onClick={() => setPage(at - 1)}><ChevronLeft size={16} /></button>
    <span className="muted">Página {at + 1} de {pages} · {log.length} envíos</span>
    <button type="button" className="ghost" disabled={at === pages - 1} aria-label="Página siguiente" title="Página siguiente" onClick={() => setPage(at + 1)}><ChevronRight size={16} /></button>
  </div>
  return <div className="container">
    <h1>Alertas de red</h1>
    <p className="subtitle">Avisos por Telegram y por correo cuando un equipo monitoreado deja de responder al ping y cuando vuelve.</p>
    {admin && <Accounts cfg={cfg} onSaved={load} />}
    {cfg.error && <div className="card prob-sum bad">No se pudo hablar con Telegram: {cfg.error}</div>}
    <form onSubmit={save}>
      <div className="card editor">
        <label className="check"><input type="checkbox" disabled={!admin} checked={form.enabled} onChange={e => set('enabled', e.target.checked)} /> Enviar alertas</label>
        <Field label="Chat de destino (número del chat o grupo)">
          <input disabled={!admin} value={form.chat_id} placeholder="Ej.: 123456789 o -1001234567890" onChange={e => set('chat_id', e.target.value)} />
        </Field>
        {admin && cfg.configured && <div className="row">
          <button type="button" className="link" onClick={detect}><Search size={14} /> Buscar mis chats</button>
          <small className="help">Escríbele antes un mensaje al bot (o agrégalo al grupo) para que aparezca.</small>
        </div>}
        {chats && <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          {chats.map(c => <button type="button" key={c.id} className="chip" onClick={() => { set('chat_id', c.id); setChats(null) }}>{c.name} · {c.id}</button>)}
        </div>}
        <Field label="Correos de destino (separados por coma)">
          <input disabled={!admin} value={form.emails} placeholder="ti@empresa.cl, jefe@empresa.cl" onChange={e => set('emails', e.target.value)} />
        </Field>
        <Field label="Avisar tras cuántas fallas seguidas">
          <input type="number" min={1} max={10} required disabled={!admin} value={form.after_fails} onChange={e => set('after_fails', e.target.value)} />
        </Field>
        <small className="help">Con 2, un equipo debe fallar dos mediciones seguidas antes de avisar (evita falsas alarmas por un ping perdido).</small>
        <Field label="Recordar cada (minutos, 0 = no repetir)">
          <input type="number" min={0} max={1440} required disabled={!admin} value={form.repeat_minutes} onChange={e => set('repeat_minutes', e.target.value)} />
        </Field>
        <Field label="Reporte de estado por Telegram cada (minutos, 0 = apagado)">
          <input type="number" min={0} max={1440} required disabled={!admin} value={form.heartbeat_minutes} onChange={e => set('heartbeat_minutes', e.target.value)} />
        </Field>
        <small className="help">Con 60, el bot escribe cada hora «Sistema operativo sin incidencias» (o la lista de equipos caídos). Si un día deja de llegar, el servidor o el monitoreo se detuvo. Mínimo 5 minutos.</small>
        <label className="check"><input type="checkbox" disabled={!admin} checked={form.notify_up} onChange={e => set('notify_up', e.target.checked)} /> Avisar también cuando vuelva a responder</label>
      </div>
      {admin && <div className="row" style={{ gap: 8 }}>
        <button className="write" disabled={busy}>Guardar cambios</button>
        <button type="button" className="link" disabled={!cfg.chat_id && !cfg.emails} onClick={test}><Send size={14} /> Enviar prueba</button>
      </div>}
    </form>
    <h2>Otros avisos</h2>
    <p className="muted">Elige por qué canal llega cada aviso (usa el chat y los correos de arriba).</p>
    <Table head={['Aviso', 'Telegram', 'Correo']}
      rows={cfg.rules.map(r => ({ key: r.event, cells: [<div className="rule">
        <div className="rule-text"><b>{r.label}</b><br /><small className="muted">{r.help}</small></div>
        {r.report && <div className="report-when">
          <Select label="Día de envío" clearable={false} disabled={!admin} value={String(r.weekday)} options={DAYS.map((text, i) => ({ id: String(i + 1), text }))} onChange={v => schedule(r, { weekday: Number(v) })} />
          <Select label="Hora de envío" clearable={false} disabled={!admin} value={r.time} options={TIMES.includes(r.time) ? TIMES : [r.time, ...TIMES]} onChange={v => schedule(r, { time: v })} />
          {admin && <button type="button" className="link write" onClick={() => sendNow(r)}><Send size={13} /> Enviar ahora</button>}
        </div>}
      </div>,
        <input type="checkbox" disabled={!admin} checked={r.telegram} onChange={e => rule(r, { telegram: e.target.checked })} />,
        <input type="checkbox" disabled={!admin} checked={r.email} onChange={e => rule(r, { email: e.target.checked })} />] }))} />
    <div className="title-row"><h2><BellRing size={16} /> Últimos envíos</h2>{pager}</div>
    <Table empty="Aún no se ha enviado ninguna alerta." head={['Fecha', 'Canal', 'Tipo', 'Detalle', 'Estado']}
      rows={log.slice(at * PER_PAGE, (at + 1) * PER_PAGE).map(l => ({ key: l.id, cells: [new Date(l.at).toLocaleString('es'), l.channel || '—', l.kind, l.detail || '—', l.ok ? 'Enviado' : <span className="bad">Falló: {l.error}</span>] }))} />
    <div className="foot-row"><small className="muted">Se conservan los últimos 100 envíos; los más antiguos se borran solos.</small>{pager}</div>
  </div>
}
