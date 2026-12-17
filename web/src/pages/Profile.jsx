import React, { useEffect, useState } from 'react'
import { api } from '../api.js'
import { Field, Modal, Select, run } from '../ui.jsx'
import { notify } from '../system.jsx'
import { CODES } from './Admin.jsx'
import { RULES } from './password.js'
import TwoFactor from './TwoFactor.jsx'

// Formulario vacío del cambio de clave.
const EMPTY = { current: '', password: '', again: '' }

// «Mi cuenta»: cada usuario cambia sus datos personales y su clave. El rol y la vigencia los maneja un administrador.
// "Mi cuenta": datos personales del usuario, cambio de clave y verificación en dos pasos.
export default function Profile({ onClose, onSaved }) {
  const [form, setForm] = useState(null)
  const [pw, setPw] = useState(EMPTY)
  useEffect(() => { api('/profile').then(u => setForm({ ...u, phone_code: u.phone_code || '+56' })).catch(e => { notify(e.message); onClose() }) }, [])
  const set = (k, v) => setForm(s => ({ ...s, [k]: v }))
  const save = e => {
    e.preventDefault()
    run(async () => { await api('/profile', { method: 'POST', body: form }); notify('Datos guardados'); await onSaved() })
  }
  const ok = pw.current && RULES.every(r => r[1](pw.password)) && pw.password === pw.again
  const change = e => {
    e.preventDefault()
    run(async () => {
      await api('/password', { method: 'POST', body: { current: pw.current, password: pw.password } })
      setPw(EMPTY); notify('Clave cambiada')
    })
  }
  const text = (k, label, props) => <Field label={label}><input autoComplete="off" value={form[k] ?? ''} onChange={e => set(k, e.target.value)} {...props} /></Field>
  const secret = (k, label, autoComplete) => <Field label={label}><input type="password" required autoComplete={autoComplete} value={pw[k]} onChange={e => setPw(s => ({ ...s, [k]: e.target.value }))} /></Field>
  return <Modal title="Mi cuenta" onClose={onClose}>
    {form && <>
      <form className="grid" onSubmit={save}>
        {text('first_names', 'Nombres', { maxLength: 80 })}
        {text('last_name', 'Primer apellido', { maxLength: 60 })}
        {text('second_last_name', 'Segundo apellido', { maxLength: 60 })}
        {text('rut', 'RUT', { maxLength: 20, placeholder: '12.345.678-5' })}
        {text('email', 'Correo', { type: 'email', maxLength: 120 })}
        <Field label="Código de país"><Select clearable={false} value={form.phone_code} options={CODES} onChange={v => set('phone_code', v)} /></Field>
        {text('phone', 'Teléfono', { type: 'tel', inputMode: 'numeric', maxLength: 20, placeholder: '9 1234 5678' })}
        <div className="full row end"><button>Guardar datos</button></div>
      </form>
      <h3>Cambiar clave</h3>
      <form className="grid" onSubmit={change}>
        {secret('current', 'Clave actual', 'current-password')}
        {secret('password', 'Clave nueva', 'new-password')}
        {secret('again', 'Repite la clave nueva', 'new-password')}
        <small className="full muted">Mínimo 10 caracteres con mayúscula, minúscula y número. Al cambiarla se cierran tus otras sesiones.</small>
        <div className="full row end"><button disabled={!ok}>Cambiar clave</button></div>
      </form>
      <TwoFactor onChange={onSaved} />
    </>}
  </Modal>
}
