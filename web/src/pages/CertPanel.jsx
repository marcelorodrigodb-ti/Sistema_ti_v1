import React, { useState } from 'react'
import { ShieldCheck, RefreshCw } from 'lucide-react'
import { api } from '../api.js'
import { Modal, Field, useData, run } from '../ui.jsx'
import { notify } from '../system.jsx'

// Fecha larga.
const day = v => new Date(v).toLocaleDateString('es', { dateStyle: 'long' })

// Certificado SSL propio: estado, renovación automática y renovación manual.
// Estado del certificado SSL (vencimientos, nombres cubiertos) y renovación con clave de administrador.
export default function CertPanel() {
  const [s, load] = useData('/cert/status', {})
  const [ask, setAsk] = useState(null) // { full }
  const [password, setPassword] = useState('')
  if (!s.available) return null
  const renew = e => {
    e.preventDefault()
    run(async () => {
      const r = await api('/cert/renew', { method: 'POST', body: { full: ask.full, admin_password: password } })
      setAsk(null); setPassword(''); load()
      notify(r.caChanged ? 'Certificados nuevos creados. Reinstale el certificado en los equipos.' : 'Certificado del servidor renovado. No hay que hacer nada en los equipos.')
    })
  }
  const tone = d => d < 30 ? 'tag baja' : d < 90 ? 'tag sign' : 'tag disponible'
  return <section className="card cert">
    <h3><ShieldCheck size={18} /> Certificado SSL propio</h3>
    <dl className="cert-dl">
      <div><dt>Certificado del servidor</dt><dd>vence el {day(s.server.to)} <span className={tone(s.server.days)}>{s.server.days} días</span></dd></div>
      <div><dt>Certificado raíz (CA)</dt><dd>vence el {day(s.ca.to)} <span className={tone(s.ca.days)}>{s.ca.days} días</span></dd></div>
      <div><dt>Renovación automática</dt><dd>{s.auto
        ? <>Activa: 30 días antes de vencer se renueva solo el del servidor, sin reiniciar y sin tocar los equipos.</>
        : <>La CA actual no permite renovarlo sola. Cree certificados nuevos una vez (habrá que reinstalar el certificado en los equipos); después se renueva automáticamente.</>}</dd></div>
      {s.missing?.length > 0 && <div><dt>Direcciones nuevas</dt><dd>El certificado no cubre: {s.missing.join(', ')}. {s.auto ? 'Se agregan en la próxima revisión automática.' : ''}</dd></div>}
    </dl>
    <div className="row wrap">
      {s.auto && <button className="write" onClick={() => setAsk({ full: false })}><RefreshCw size={15} /> Renovar el del servidor ahora</button>}
      <button className={'write' + (s.auto ? ' ghost' : '')} onClick={() => setAsk({ full: true })}>Crear certificados nuevos (CA nueva)</button>
    </div>
    {ask && <Modal title={ask.full ? 'Crear certificados nuevos' : 'Renovar certificado del servidor'} onClose={() => { setAsk(null); setPassword('') }}>
      <form className="grid" onSubmit={renew}>
        <p className="full muted">{ask.full
          ? 'Se crea una CA nueva y un certificado nuevo. Los equipos dejarán de confiar hasta que vuelvan a instalar el certificado (pantalla de ingreso → Certificado SSL).'
          : 'Se crea un certificado nuevo con la misma CA. Los equipos no tienen que hacer nada y el servicio no se reinicia.'}</p>
        <Field label="Su clave de administrador" full><input type="password" required autoFocus autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} /></Field>
        <div className="full row end"><button>{ask.full ? 'Crear certificados' : 'Renovar'}</button></div>
      </form>
    </Modal>}
  </section>
}
