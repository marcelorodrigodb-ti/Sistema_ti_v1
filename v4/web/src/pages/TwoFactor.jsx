import React, { useCallback, useEffect, useState } from 'react'
import { ShieldCheck, Send } from 'lucide-react'
import { api } from '../api.js'
import { Field, run } from '../ui.jsx'
import { notify } from '../system.jsx'

// Verificación en dos pasos con Telegram: vincular el chat (se le escribe un código al bot) y activarla con la clave.
// Activar o desactivar la verificación en dos pasos con Telegram: vincular el chat y confirmar.
export default function TwoFactor({ onChange }) {
  const [st, setSt] = useState(null)
  const [link, setLink] = useState(null)
  const [password, setPassword] = useState('')
  const load = useCallback(() => api('/2fa').then(setSt).catch(() => {}), [])
  useEffect(() => { load() }, [load])
  if (!st) return null
  const done = async msg => { setPassword(''); setLink(null); notify(msg); await load(); onChange?.() }
  const start = () => run(async () => setLink(await api('/2fa/link', { method: 'POST' })))
  const check = () => run(async () => { await api('/2fa/link/check', { method: 'POST' }); await done('Telegram vinculado') })
  const enable = e => { e.preventDefault(); run(async () => { await api('/2fa/enable', { method: 'POST', body: { password } }); await done('Verificación en dos pasos activada') }) }
  const disable = e => { e.preventDefault(); run(async () => { await api('/2fa/disable', { method: 'POST', body: { password } }); await done('Verificación desactivada') }) }
  const pass = <Field label="Su clave para confirmar"><input type="password" required autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} /></Field>

  return <div className="tfa">
    <h3><ShieldCheck size={17} /> Verificación en dos pasos</h3>
    {st.required && !st.enabled && <p className="alert">Un administrador exige la verificación en dos pasos para su usuario. Debe activarla para continuar.</p>}
    {!st.configured && <p className="muted">El bot de Telegram no está configurado. Pida a un administrador configurarlo en Redes → Alertas.</p>}
    {st.configured && !st.enabled && <>
      <p className="muted">Al iniciar sesión se enviará un código de 6 dígitos a su Telegram, además de la clave.</p>
      {!st.linked && !link && <button onClick={start}><Send size={15} /> Vincular mi Telegram</button>}
      {!st.linked && link && <div className="tfa-link">
        <ol>
          <li>Abra Telegram y busque el bot <b>{link.bot ? '@' + link.bot : 'del sistema'}</b>{link.bot && <> (<a href={`https://t.me/${link.bot}?start=${link.code}`} target="_blank" rel="noreferrer">abrirlo</a>)</>}.</li>
          <li>Envíele este código: <code className="tfa-code">{link.code}</code></li>
          <li>Pulse «Ya lo envié». El código vale {link.minutes} minutos.</li>
        </ol>
        <div className="row"><button onClick={check}>Ya lo envié</button><button className="ghost" onClick={() => setLink(null)}>Cancelar</button></div>
      </div>}
      {st.linked && <form className="grid" onSubmit={enable}>
        <p className="full muted">Telegram vinculado ({st.chat}). Falta activar la verificación.</p>
        {pass}
        <div className="full row end"><button>Activar verificación</button></div>
      </form>}
    </>}
    {st.enabled && <form className="grid" onSubmit={disable}>
      <p className="full"><span className="tag disponible">Activa</span> Los códigos llegan al Telegram vinculado ({st.chat}).</p>
      {!st.required && <>{pass}<div className="full row end"><button className="ghost danger">Desactivar</button></div></>}
    </form>}
  </div>
}
