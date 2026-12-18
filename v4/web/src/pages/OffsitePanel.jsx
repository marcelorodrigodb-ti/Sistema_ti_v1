// Envío de los respaldos a otro servidor: protocolo, servidor, ruta, usuario y clave. La clave nunca vuelve al navegador.
import React, { useEffect, useState } from 'react'
import { api } from '../api.js'
import { Modal, Field, Select, run } from '../ui.jsx'
import { notify, confirmDialog } from '../system.jsx'

// Configuración vacía de partida.
const EMPTY = { enabled: true, dest: 'both', protocol: 'sftp', host: '', port: '', dir: '', username: '', password: '', trust_tls: false }

// Ventana de configuración del servidor externo para respaldos (probar, guardar, quitar).
export default function OffsitePanel({ onClose, onSaved }) {
  const [info, setInfo] = useState(null)
  const [f, setF] = useState(EMPTY)
  const [admin, setAdmin] = useState('')
  const [seen, setSeen] = useState(null)      // huella que mostró la última prueba (SFTP)
  const [trusted, setTrusted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [ok, setOk] = useState(false)
  useEffect(() => {
    api('/backup-remote').then(d => { setInfo(d); if (d.config) { setF({ ...EMPTY, ...d.config, port: d.config.port ?? '', password: '' }); setSeen(d.config.fingerprint); setTrusted(!!d.config.fingerprint) } }).catch(e => notify(e.message))
  }, [])
  if (!info) return <Modal title="Servidor externo" onClose={onClose}><p className="muted">Cargando…</p></Modal>
  const saved = info.config
  const set = (k, v) => setF(s => ({ ...s, [k]: v }))
  // Si cambia el destino de la conexión, lo confirmado antes ya no vale.
  const target = (k, v) => { set(k, v); setSeen(null); setTrusted(false); setOk(false) }
  const protocols = info.protocols.filter(p => p.id !== 'smb' || info.windows)
  const body = () => ({ ...f, port: f.port === '' ? '' : Number(f.port) })
  const test = () => { setBusy(true); run(async () => { const r = await api('/backup-remote/test', { method: 'POST', body: body() }); setOk(true)
    if (f.protocol === 'sftp') { setSeen(r.fingerprint); setTrusted(r.fingerprint === saved?.fingerprint && f.host === saved?.host) }
    notify('Conexión correcta') }).finally(() => setBusy(false)) }
  const save = e => {
    e.preventDefault()
    setBusy(true)
    run(async () => { await api('/backup-remote', { method: 'PUT', body: { ...body(), fingerprint: f.protocol === 'sftp' ? seen : undefined, admin_password: admin } }); notify('Servidor externo guardado'); onSaved(); onClose() }).finally(() => setBusy(false))
  }
  const remove = async () => {
    if (!await confirmDialog('¿Dejar de enviar los respaldos al servidor externo? Lo que ya está allá no se borra.', 'Quitar')) return
    setBusy(true)
    run(async () => { await api('/backup-remote', { method: 'DELETE', body: { admin_password: admin } }); notify('Servidor externo quitado'); onSaved(); onClose() }).finally(() => setBusy(false))
  }
  const sftp = f.protocol === 'sftp', smb = f.protocol === 'smb'
  const canSave = admin && (!sftp || (seen && trusted))
  return <Modal title="Respaldos en otro servidor" onClose={onClose} wide>
    <form className="grid" onSubmit={save}>
      <p className="muted full">Los respaldos se envían apenas se terminan de hacer. Si el servidor no responde, el respaldo igual queda guardado aquí y se puede reenviar desde la lista.</p>
      <label className="check full"><input type="checkbox" checked={f.enabled} onChange={e => set('enabled', e.target.checked)} /> Enviar los respaldos al servidor externo</label>
      <Field label="Dónde se guardan" full><Select clearable={false} value={f.dest} options={info.destinations} onChange={v => set('dest', v)} /></Field>
      <Field label="Protocolo"><Select clearable={false} value={f.protocol} options={protocols} onChange={v => { target('protocol', v) }} /></Field>
      <Field label="Servidor (IP o nombre) *"><input required placeholder="192.168.1.50 o respaldos.empresa.cl" value={f.host} onChange={e => target('host', e.target.value)} /></Field>
      {!smb && <Field label="Puerto"><input type="number" min={1} max={65535} placeholder={String(info.ports[f.protocol] || '')} value={f.port} onChange={e => target('port', e.target.value)} /></Field>}
      <Field label={smb ? 'Recurso compartido y carpeta *' : 'Carpeta de destino'} full><input required={smb} placeholder={smb ? 'respaldos/ti  (recurso compartido / carpeta)' : '/respaldos/sistema-ti'} value={f.dir} onChange={e => target('dir', e.target.value)} /></Field>
      <Field label="Usuario *"><input required autoComplete="off" value={f.username} onChange={e => target('username', e.target.value)} /></Field>
      <Field label={saved?.has_password ? 'Clave (vacía = no cambiarla)' : 'Clave *'}><input required={!saved?.has_password} type="password" autoComplete="new-password" value={f.password} onChange={e => target('password', e.target.value)} /></Field>
      {f.protocol === 'ftp' && <p className="mail-help full"><b>FTP no cifra nada:</b> la clave y los respaldos viajan en texto plano por la red. Úselo solo dentro de una red de confianza; si puede, prefiera SFTP o FTPS.</p>}
      {f.protocol === 'ftps' && <label className="check full"><input type="checkbox" checked={f.trust_tls} onChange={e => set('trust_tls', e.target.checked)} /> Confiar en un certificado autofirmado (el del servidor no lo emitió una entidad reconocida)</label>}
      {smb && <p className="mail-help full">Se conecta con el usuario y la clave indicados (si es de dominio: <code>DOMINIO\usuario</code>). El servidor donde corre este sistema debe poder llegar al recurso compartido.</p>}
      {sftp && seen && <div className="mail-help full">
        <b>Huella del servidor:</b> <code>{seen}</code>
        <label className="check"><input type="checkbox" checked={trusted} onChange={e => setTrusted(e.target.checked)} /> Confirmo que es la huella de mi servidor. Si algún día cambia, los envíos se detienen.</label>
        {saved?.fingerprint && saved.fingerprint !== seen && saved.host === f.host && <b className="danger"> ¡Cambió respecto a la guardada! Podría no ser el mismo equipo.</b>}
      </div>}
      {sftp && !seen && <small className="help full">Con SFTP, pulse «Probar conexión» para ver la huella del servidor y confirmarla antes de guardar.</small>}
      <Field label="Su clave de este sistema *" full><input required type="password" autoComplete="current-password" value={admin} onChange={e => setAdmin(e.target.value)} /></Field>
      <div className="full row end">
        {saved && <button type="button" className="ghost danger" disabled={busy || !admin} title="Escriba su clave para quitarlo" onClick={remove}>Quitar</button>}
        <button type="button" className="ghost" disabled={busy || !f.host || !f.username || (!f.password && !saved?.has_password)} onClick={test}>{ok ? 'Probar de nuevo' : 'Probar conexión'}</button>
        <button disabled={busy || !canSave}>Guardar</button>
      </div>
    </form>
  </Modal>
}
