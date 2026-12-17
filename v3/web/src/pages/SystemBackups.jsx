import React, { useEffect, useState } from 'react'
import { Download, Trash2, DatabaseBackup, Play, CloudUpload } from 'lucide-react'
import OffsitePanel from './OffsitePanel.jsx'
import MigrationPanel from './MigrationPanel.jsx'
import CertPanel from './CertPanel.jsx'
import { api } from '../api.js'
import { Page, Table, Field, Select, useData, run } from '../ui.jsx'
import { confirmDialog, notify } from '../system.jsx'

// Tamaño legible.
const size = n => !n ? '—' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(2) + ' GB'
// Fecha y hora legible.
const when = v => new Date(v).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' })
// Estados de un respaldo y su etiqueta.
const STATE = { ok: ['Correcto', 'tag disponible'], parcial: ['Parcial', 'tag sign'], error: ['Falló', 'tag baja'] }

// Respaldos del sistema: hacer uno ahora, configurar frecuencia y retención, descargar partes, servidor externo y paquete de migración.
export default function SystemBackups() {
  const [data, load] = useData('/system-backups')
  const [busy, setBusy] = useState(false)
  const rows = data.rows || []
  const last = rows.find(r => r.status !== 'error')
  const [form, setForm] = useState(null)
  const [remote, setRemote] = useState(false)
  const [dest, loadDest] = useData('/backup-remote')
  const cfg = dest.config
  useEffect(() => { if (data.every_hours && !form) setForm({ every_hours: String(data.every_hours), hour: String(data.hour), keep_days: data.keep_days }) }, [data])
  const hh = String(data.hour ?? 6).padStart(2, '0') + ':00'
  const frequency = data.frequencies?.find(f => f.id === String(data.every_hours))?.text || 'Todos los días'
  const hours = Array.from({ length: 24 }, (_, h) => ({ id: String(h), text: String(h).padStart(2, '0') + ':00' }))
  const save = async e => {
    e.preventDefault()
    const keep = Number(form.keep_days)
    if (keep < data.keep_days && !await confirmDialog(`Con ${keep} días de retención, en el próximo respaldo se borrarán los automáticos más antiguos que eso. No se puede deshacer.`, 'Guardar')) return
    run(async () => {
      await api('/system-backups/settings', { method: 'PUT', body: { every_hours: Number(form.every_hours), hour: Number(form.hour), keep_days: keep } })
      notify('Programación guardada'); load()
    })
  }

  const send = r => run(async () => { await api('/system-backups/' + r.id + '/send', { method: 'POST' }); notify('Respaldo enviado al servidor externo'); load() })
  const create = async () => {
    setBusy(true)
    await run(async () => {
      const r = await api('/system-backups', { method: 'POST' })
      notify(r.status === 'ok' ? 'Respaldo creado correctamente.' : 'El respaldo no se completó. ' + r.error)
      load()
    })
    setBusy(false)
  }
  const download = (id, kind, name) => run(async () => {
    const url = URL.createObjectURL(await api(`/system-backups/${id}/${kind}`, { blob: true }))
    Object.assign(document.createElement('a'), { href: url, download: name }).click()
    URL.revokeObjectURL(url)
  })
  const remove = async r => {
    if (await confirmDialog(`¿Eliminar el respaldo del ${when(r.created_at)}? Se borran sus archivos del servidor${r.remote_status === 'ok' ? ' y también su copia en el servidor externo' : ''} y no se puede deshacer.`, 'Eliminar'))
      run(async () => { await api('/system-backups/' + r.id, { method: 'DELETE' }); load() })
  }
  const file = (r, kind) => {
    const name = r[kind + '_file']
    return name ? <button className="a-link bk-file" onClick={() => download(r.id, kind, name)} data-tip={'Descargar ' + name}><Download size={13} /> {size(Number(r[kind + '_size']))}</button> : <span className="muted">—</span>
  }

  return <Page title="Respaldos" actions={<button className="write" disabled={busy || data.running || data.demo} onClick={create}>
    {busy ? 'Respaldando…' : <><Play size={15} /> Hacer respaldo ahora</>}</button>}>
    <p className="muted">Copia de la base de datos, del código del sistema y de los archivos subidos (actas firmadas y documentos). Se hace sola según la programación de abajo y puedes hacer uno cuando quieras.</p>
    {data.demo && <p className="muted">En la demo no hay respaldos: la base de la demo no usa PostgreSQL.</p>}
    <div className="a-tiles">
      <div><small>Último respaldo</small><b>{last ? when(last.created_at) : 'Aún no hay'}</b>{last && <span className={STATE[last.status][1]}>{last.mode === 'auto' ? 'Automático' : 'Manual'}</span>}</div>
      <div><small>Próximo automático</small><b>{data.next ? when(data.next) : '—'}</b><span className="muted">{frequency}, desde las {hh}</span></div>
      <div><small>Espacio usado</small><b>{size(data.bytes)}</b><span className="muted">{rows.length} respaldo(s)</span></div>
      <div><small>Se conservan</small><b>{data.keep_days} días</b><span className="muted">los automáticos; los manuales hasta eliminarlos</span></div>
    </div>
    <div className="card editor bk-remote">
      <h2><CloudUpload size={18} /> Servidor externo</h2>
      {cfg ? <p>{cfg.enabled ? 'Se envían a' : 'Desactivado · iría a'} <b>{cfg.host}{cfg.dir ? ' · ' + cfg.dir : ''}</b> por {dest.protocols?.find(p => p.id === cfg.protocol)?.text}. {cfg.dest === 'remote' ? 'Aquí no se deja copia.' : 'También se dejan copias aquí.'}</p>
        : <p className="muted">Los respaldos solo quedan en este servidor. Conecte otro (SFTP, FTP/FTPS o carpeta de red) para tener una copia fuera de este equipo.</p>}
      <div><button type="button" className="write" onClick={() => setRemote(true)}>{cfg ? 'Cambiar' : 'Configurar servidor externo'}</button></div>
    </div>
    {remote && <OffsitePanel onClose={() => setRemote(false)} onSaved={() => { loadDest(); load() }} />}
    {form && <form className="card editor bk-sched" onSubmit={save}>
      <h2>Programación</h2>
      <Field label="Frecuencia"><Select clearable={false} value={form.every_hours} options={data.frequencies} onChange={v => setForm(f => ({ ...f, every_hours: v }))} /></Field>
      <Field label="Hora"><Select clearable={false} value={form.hour} options={hours} onChange={v => setForm(f => ({ ...f, hour: v }))} /></Field>
      <Field label="Conservar automáticos (días)"><input type="number" min={1} max={3650} required value={form.keep_days} onChange={e => setForm(f => ({ ...f, keep_days: e.target.value }))} /></Field>
      <button className="write">Guardar</button>
      <small className="help">Los manuales no se borran solos. El último automático correcto siempre se conserva.</small>
    </form>}
    <Table empty="Aún no hay respaldos" head={['Fecha', 'Origen', 'Base de datos', 'Código', 'Archivos', 'Estado', 'Servidor externo', '']} rows={rows.map(r => ({ key: r.id, cells: [
      when(r.created_at),
      r.mode === 'auto' ? 'Automático' : `Manual · ${r.username || ''}`,
      file(r, 'db'), file(r, 'code'), file(r, 'files'),
      <span className={STATE[r.status][1]} title={r.error || undefined}>{STATE[r.status][0]}</span>,
      r.remote_status === 'ok' ? <span className="tag disponible">{r.remote_only ? 'Solo allá' : 'Enviado'}</span>
        : r.remote_status === 'error' ? <span><span className="tag baja" title={r.remote_error}>No se envió</span> {cfg?.enabled && <button className="ghost write" onClick={() => send(r)}>Reenviar</button>}</span> : <span className="muted">—</span>,
      <div className="row end">{r.error && <small className="muted bk-err">{r.error}</small>}
        <button className="ghost danger icon write" data-tip="Eliminar" aria-label="Eliminar" onClick={() => remove(r)}><Trash2 size={15} /></button></div>] }))} />
    <MigrationPanel />
    <CertPanel />
    <p className="muted bk-where"><DatabaseBackup size={14} />Se guardan en el servidor, en <code>{data.dir}</code>. Un respaldo en el mismo disco no protege si el disco falla: use el servidor externo de arriba.</p>
  </Page>
}
