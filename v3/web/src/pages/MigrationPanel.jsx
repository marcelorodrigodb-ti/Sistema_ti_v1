// Paquete de migración: instala el sistema completo en otro servidor. Aparte de los respaldos, siempre manual.
import React, { useEffect, useState } from 'react'
import { Download, Trash2, PackageOpen } from 'lucide-react'
import { api } from '../api.js'
import { Modal, Field, Table, useData, run } from '../ui.jsx'
import { confirmDialog, notify } from '../system.jsx'

// Tamaño legible.
const size = n => !n ? '—' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(2) + ' GB'
// Fecha y hora legible.
const when = v => new Date(v).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' })
// Estados de un paquete y su etiqueta.
const STATE = { ok: ['Listo', 'tag disponible'], creando: ['Creando…', 'tag sign'], error: ['Falló', 'tag baja'] }

// Crear, descargar y eliminar paquetes de migración (con frase de contraseña).
export default function MigrationPanel() {
  const [data, load] = useData('/migration')
  const [open, setOpen] = useState(false)
  const [f, setF] = useState({ passphrase: '', again: '', admin_password: '' })
  const [busy, setBusy] = useState(false)
  const building = !!data.job
  useEffect(() => { if (!building) return; const t = setInterval(load, 3000); return () => clearInterval(t) }, [building])

  const start = e => {
    e.preventDefault()
    if (f.passphrase !== f.again) return notify('Las dos frases no coinciden')
    setBusy(true)
    run(async () => { await api('/migration', { method: 'POST', body: { passphrase: f.passphrase, admin_password: f.admin_password } }); setOpen(false); setF({ passphrase: '', again: '', admin_password: '' }); notify('Creando el paquete: puede tardar varios minutos'); load() }).finally(() => setBusy(false))
  }
  const download = p => run(async () => {
    const url = URL.createObjectURL(await api(`/migration/${p.id}/download`, { blob: true }))
    Object.assign(document.createElement('a'), { href: url, download: p.file }).click()
    URL.revokeObjectURL(url)
  })
  const remove = async p => {
    if (await confirmDialog(`¿Eliminar el paquete del ${when(p.created_at)}? Se borra del servidor y no se puede deshacer.`, 'Eliminar'))
      run(async () => { await api('/migration/' + p.id, { method: 'DELETE' }); load() })
  }
  const rows = data.packages || []
  return <div className="card editor bk-remote">
    <h2><PackageOpen size={18} /> Migrar a otro servidor</h2>
    <p className="muted">Crea un paquete con <b>todo</b> el sistema (base de datos, archivos subidos, programa, configuración y la llave de las cuentas guardadas) más un instalador para el servidor nuevo. No se hace solo: úselo cuando vaya a cambiar de servidor. Va cifrado con una frase de contraseña que usted elige; sin ella no se puede abrir.</p>
    {building && <p><b>Creando el paquete…</b> {data.job.step}. No cierre el servidor; puede seguir usando el sistema.</p>}
    {data.demo && <p className="muted">En la demo no hay base PostgreSQL que copiar.</p>}
    <div><button type="button" className="write" disabled={building || data.demo} onClick={() => setOpen(true)}>Crear paquete de migración</button></div>
    {rows.length > 0 && <Table head={['Fecha', 'Creado por', 'Tamaño', 'Estado', '']} rows={rows.map(p => ({ key: p.id, cells: [when(p.created_at), p.username || '—', size(Number(p.size)),
      <span className={STATE[p.status][1]} title={p.error || undefined}>{STATE[p.status][0]}</span>,
      <div className="row end">{p.error && <small className="muted bk-err">{p.error}</small>}
        {p.status === 'ok' && <button className="ghost icon" data-tip="Descargar" aria-label="Descargar" onClick={() => download(p)}><Download size={15} /></button>}
        {p.status !== 'creando' && <button className="ghost danger icon write" data-tip="Eliminar" aria-label="Eliminar" onClick={() => remove(p)}><Trash2 size={15} /></button>}</div>] }))} />}
    {open && <Modal title="Crear paquete de migración" onClose={() => setOpen(false)}>
      <form className="grid" onSubmit={start}>
        <p className="mail-help full">El paquete contiene todos los datos y las claves del sistema. <b>Guarde la frase en un lugar seguro: no se puede recuperar.</b> Para que lleve lo último, créelo justo antes de cambiar de servidor y deje de usar el sistema viejo.</p>
        <Field label="Frase de contraseña (mínimo 12 caracteres) *" full><input required type="password" minLength={12} autoComplete="new-password" value={f.passphrase} onChange={e => setF(s => ({ ...s, passphrase: e.target.value }))} /></Field>
        <Field label="Repita la frase *" full><input required type="password" minLength={12} autoComplete="new-password" value={f.again} onChange={e => setF(s => ({ ...s, again: e.target.value }))} /></Field>
        <Field label="Su clave de este sistema *" full><input required type="password" autoComplete="current-password" value={f.admin_password} onChange={e => setF(s => ({ ...s, admin_password: e.target.value }))} /></Field>
        <div className="full row end"><button disabled={busy}>Crear paquete</button></div>
      </form>
    </Modal>}
  </div>
}
