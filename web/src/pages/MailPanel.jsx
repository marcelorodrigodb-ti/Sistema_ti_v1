// Correo del sistema (solo administrador): un buzón de Microsoft o Google para enviar los avisos y recibir tickets.
import React, { useCallback, useEffect, useState } from 'react'
import { api } from '../api.js'
import { Modal, Field, run } from '../ui.jsx'

// Fecha y hora legible.
const when = v => v ? new Date(v).toLocaleString('es', { dateStyle: 'short', timeStyle: 'short' }) : '—'
// Proveedores de correo posibles.
const PROVIDERS = { microsoft: 'Microsoft', google: 'Google', env: 'Configurado en .env' }

// Ventana para conectar, probar, revisar y desconectar el buzón de tickets.
export default function MailPanel({ onClose, onDone }) {
  const [st, setSt] = useState(null)
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState(null) // opciones del buzón conectado
  const [kind, setKind] = useState('microsoft')
  const [login, setLogin] = useState({ client_id: '', tenant: '', email: '', app_password: '', password: '' })
  const set = (k, v) => setLogin(s => ({ ...s, [k]: v }))
  const load = useCallback(() => api('/helpdesk-mail').then(d => {
    setSt(d)
    setForm(f => f && f.email === d.account?.email ? f : d.account && { ...d.account })
    setLogin(s => ({ ...s, client_id: s.client_id || d.defaults.client_id, tenant: s.tenant || d.defaults.tenant }))
  }).catch(() => {}), [])
  useEffect(() => { load() }, [load])
  // Mientras se espera el código, se pregunta cada pocos segundos si ya se inició sesión.
  const waiting = !!st?.pending && !st.pending.error
  useEffect(() => {
    if (!waiting) return
    const t = setInterval(load, 4000)
    return () => clearInterval(t)
  }, [waiting, load])

  const call = (path, method, body, then) => {
    setBusy(true)
    run(async () => { await api('/helpdesk-mail' + path, { method, body }); setLogin(s => ({ ...s, password: '', app_password: '' })); then?.(); await load() }).finally(() => setBusy(false))
  }
  const submit = e => { e.preventDefault(); call('/' + kind, 'POST', login) }
  const save = e => { e.preventDefault(); call('', 'PUT', form, () => setForm(null)) }
  const check = () => call('/check', 'POST', undefined, onDone)

  if (!st) return null
  const a = st.account
  const state = !a ? ['#64748b', 'Sin conectar'] : !a.enabled ? ['#64748b', 'En pausa'] : st.last_error ? ['#ef4444', 'Con error'] : ['#22c55e', 'Conectado']
  const option = (key, label) => <label className="check full"><input type="checkbox" checked={!!form[key]} onChange={e => setForm(s => ({ ...s, [key]: e.target.checked }))} /> {label}</label>

  return <Modal title="Correo de avisos y tickets" onClose={onClose} wide>
    <div className="mail-state">
      <span className="hd-pill" style={{ '--c': state[0] }}>{state[1]}</span>
      {a && <span className="muted">Buzón: <b>{a.email}</b> · {PROVIDERS[a.provider]} · {a.enabled ? `se revisa cada ${st.every} s` : 'solo envía'}</span>}
    </div>
    <p className="mail-help"><a href="#/netalerts/manual" onClick={onClose}>Ver el manual paso a paso</a></p>
    {a && st.last_error && <p className="hd-late mail-error">{st.last_error}</p>}
    {a && <dl className="hd-dl mail-dl"><dt>Última revisión</dt><dd>{when(st.last_run)}</dd><dt>Tickets creados</dt><dd>{st.created}</dd>
      <dt>Respuestas agregadas</dt><dd>{st.replied}</dd><dt>Remitentes no autorizados</dt><dd>{st.skipped}</dd><dt>Correos enviados a solicitantes</dt><dd>{st.sent}</dd></dl>}
    {a?.enabled && <div className="row end"><button disabled={busy} onClick={check}>Revisar ahora</button></div>}

    {form && a.provider !== 'env' && <form className="grid mail-options" onSubmit={save}>
      <p className="muted full">Los avisos salen siempre por este buzón. Lo demás es para los tickets:</p>
      {option('enabled', 'Leer el buzón y crear tickets')}
      <Field label="Dominios que pueden crear tickets, además de las personas registradas" full>
        <input value={form.domains} placeholder="suempresa.cl" onChange={e => setForm(s => ({ ...s, domains: e.target.value }))} /></Field>
      {option('accept_unknown', 'Aceptar correos de cualquier remitente (no recomendado)')}
      {option('ack', 'Responder con el número de ticket al recibirlo')}
      {option('replies', 'Enviar por correo las respuestas de TI y la solución')}
      <div className="full row end"><button disabled={busy}>Guardar opciones</button></div>
    </form>}

    <details open={!a}><summary>{a ? 'Cambiar o desconectar el buzón' : 'Conectar un buzón'}</summary>
      <div className="hd-views">
        {[['microsoft', 'Microsoft 365 / Outlook / Hotmail'], ['google', 'Gmail / Google Workspace']].map(([id, name]) =>
          <button key={id} type="button" className={'ghost' + (kind === id ? ' on' : '')} onClick={() => setKind(id)}>{name}</button>)}
      </div>
      {st.pending ? <div className="mail-code">
        {st.pending.error
          ? <p className="hd-late mail-error">{st.pending.error}</p>
          : <><p>1. Abra <a href={st.pending.url} target="_blank" rel="noreferrer">{st.pending.url}</a></p>
            <p>2. Escriba este código:</p><strong>{st.pending.code}</strong>
            <p>3. Inicie sesión <b>con la cuenta del buzón de soporte</b> y acepte los permisos. Esta ventana se actualiza sola.</p></>}
        <button type="button" className="ghost" onClick={() => call('/microsoft', 'DELETE')}>{st.pending.error ? 'Volver a intentar' : 'Cancelar'}</button>
      </div> : <form className="grid" onSubmit={submit}>
        {kind === 'microsoft' ? <>
          <ol className="mail-steps full">
            <li>Solo la primera vez: en <b>entra.microsoft.com → Registros de aplicaciones → Nuevo registro</b>. En «Tipos de cuenta» elija <i>solo este directorio</i> (empresa) o <i>cualquier organización y cuentas personales</i> (Outlook o Hotmail).</li>
            <li>En <b>Autenticación</b> active <b>Permitir flujos de cliente públicos</b>. No se necesita ningún secreto.</li>
            <li>En <b>Permisos de API → Microsoft Graph → delegados</b> agregue <code>Mail.ReadWrite</code>, <code>Mail.Send</code>, <code>User.Read</code> y <code>offline_access</code>.</li>
            <li>Copie aquí el <b>Id. de aplicación (cliente)</b>.</li>
          </ol>
          <Field label="ID de aplicación *" full><input required autoComplete="off" value={login.client_id} placeholder="00000000-0000-0000-0000-000000000000" onChange={e => set('client_id', e.target.value)} /></Field>
          <Field label="Id. de directorio (inquilino); vacío si usa Outlook o Hotmail personal" full><input autoComplete="off" value={login.tenant} placeholder="common" onChange={e => set('tenant', e.target.value)} /></Field>
        </> : <>
          <ol className="mail-steps full">
            <li>En la cuenta de Google del buzón active la <b>verificación en dos pasos</b>.</li>
            <li>En <b>myaccount.google.com/apppasswords</b> cree una contraseña de aplicación y cópiela aquí.</li>
          </ol>
          <Field label="Dirección del buzón *" full><input required type="email" autoComplete="off" value={login.email} placeholder="soporte@gmail.com" onChange={e => set('email', e.target.value)} /></Field>
          <Field label="Contraseña de aplicación de Google *" full><input required type="password" autoComplete="new-password" value={login.app_password} onChange={e => set('app_password', e.target.value)} /></Field>
        </>}
        <Field label="Su clave de este sistema *" full><input required type="password" autoComplete="current-password" value={login.password} onChange={e => set('password', e.target.value)} /></Field>
        <div className="full row end">
          {a && a.provider !== 'env' && <button type="button" className="ghost danger" disabled={busy || !login.password} title="Escriba su clave para desconectar"
            onClick={() => call('', 'DELETE', { password: login.password }, () => setForm(null))}>Desconectar</button>}
          <button disabled={busy}>{kind === 'microsoft' ? 'Obtener código' : 'Conectar'}</button>
        </div>
      </form>}
      <p className="muted">Solo entran los correos que lleguen después de conectar. Crean tickets los remitentes registrados en <b>Personas</b> o de los dominios permitidos; el resto queda sin leer en el buzón. En un ticket solo pueden escribir quien lo pidió y el equipo de TI.</p>
    </details>
  </Modal>
}
