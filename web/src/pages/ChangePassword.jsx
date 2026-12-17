import React, { useState } from 'react'
import { KeyRound, Check, Circle } from 'lucide-react'
import { api } from '../api.js'
import { Field } from '../ui.jsx'
import { RULES } from './password.js'

// Primer ingreso con clave temporal: no se puede usar el sistema hasta elegir una propia.
// Pantalla obligatoria al entrar con una clave temporal: pide la nueva (con las reglas) antes de seguir.
export default function ChangePassword({ user, onDone, onExit }) {
  const [form, setForm] = useState({ current: '', password: '', again: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k, v) => setForm(s => ({ ...s, [k]: v }))
  const ok = RULES.every(r => r[1](form.password)) && form.password === form.again
  const submit = async e => {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      await api('/password', { method: 'POST', body: { current: form.current, password: form.password } })
      await onDone()
    } catch (err) { setError(err.message); setBusy(false) }
  }
  const input = (k, label, autoComplete) => <Field label={label}>
    <input type="password" required autoComplete={autoComplete} value={form[k]} onChange={e => set(k, e.target.value)} autoFocus={k === 'current'} />
  </Field>
  return <div className="pw-screen">
    <form className="card pw-card" onSubmit={submit}>
      <KeyRound size={28} />
      <h2>Cambia tu clave</h2>
      <p className="muted">{user.username}, estás usando una clave temporal. Elige una propia para continuar.</p>
      {input('current', 'Clave temporal', 'current-password')}
      {input('password', 'Clave nueva', 'new-password')}
      {input('again', 'Repite la clave nueva', 'new-password')}
      <ul className="pw-rules">
        {[...RULES.map(([text, test]) => [text, test(form.password)]), ['Ambas claves coinciden', !!form.again && form.password === form.again]]
          .map(([text, met]) => <li key={text} className={met ? 'met' : ''}>{met ? <Check size={14} /> : <Circle size={10} />} {text}</li>)}
      </ul>
      {error && <p className="bad" role="alert">{error}</p>}
      <button disabled={!ok || busy}>Guardar y entrar</button>
      <button type="button" className="ghost" onClick={onExit}>Cerrar sesión</button>
    </form>
  </div>
}
