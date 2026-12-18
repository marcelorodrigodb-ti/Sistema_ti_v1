// Libreta documental: facturas, garantías, contratos y manuales ligados a un equipo, con aviso de vencimiento.
import React, { useState } from 'react'
import { Search, Plus, Download, Trash2 } from 'lucide-react'
import { api } from '../api.js'
import { Page, Table, Modal, Field, Select, DateInput, useData, run, fmtDate } from '../ui.jsx'
import { confirmDialog } from '../system.jsx'

// Categorías de documento.
const CATEGORIES = { factura: 'Factura', garantia: 'Garantía', contrato: 'Contrato', manual: 'Manual', otro: 'Otro', acta: 'Acta firmada' }
// Categorías que se pueden subir (las actas firmadas llegan desde Actas).
const UPLOADABLE = Object.entries(CATEGORIES).filter(([k]) => k !== 'acta').map(([id, text]) => ({ id, text }))
// Fecha límite para marcar un documento como "por vencer" (30 días).
const soon = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10)

// Ventana para subir un documento nuevo.
function Upload({ onClose, onDone }) {
  const [assets] = useData('/assets')
  const [form, setForm] = useState({ title: '', category: 'factura', asset_id: '', expires_at: '' })
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState(false)
  const set = (k, v) => setForm(s => ({ ...s, [k]: v }))
  const send = async e => {
    e.preventDefault()
    setBusy(true)
    await run(async () => {
      const qs = new URLSearchParams({ name: file.name, title: form.title || file.name, category: form.category })
      if (form.asset_id) qs.set('asset_id', form.asset_id)
      if (form.expires_at) qs.set('expires_at', form.expires_at)
      await api('/documents?' + qs, { method: 'POST', raw: file })
      onDone()
    })
    setBusy(false)
  }
  return <Modal title="Subir documento" onClose={onClose}>
    <form className="grid" onSubmit={send}>
      <Field label="Archivo *" full><span className="btn ghost">Elegir archivo<input type="file" hidden accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,.xls,.xlsx,.ppt,.pptx"
        onChange={e => { const f = e.target.files[0] || null; setFile(f); if (f && !form.title) set('title', f.name.replace(/\.[^.]+$/, '')) }} /></span>
        <small className="help">{file ? `${file.name} · ${(file.size / 1048576).toFixed(2)} MB` : 'PDF, imagen u Office. Máximo 20 MB.'}</small></Field>
      <Field label="Título *"><input required maxLength={200} value={form.title} onChange={e => set('title', e.target.value)} /></Field>
      <Field label="Categoría *"><Select clearable={false} value={form.category} options={UPLOADABLE} onChange={v => set('category', v)} /></Field>
      <Field label="Equipo relacionado"><Select placeholder="— Ninguno —" value={form.asset_id} options={assets.map(a => ({ id: a.id, text: `${a.code}${a.brand ? ' · ' + a.brand : ''}${a.model ? ' ' + a.model : ''}` }))} onChange={v => set('asset_id', v)} /></Field>
      <Field label="Vence el"><DateInput value={form.expires_at} onChange={v => set('expires_at', v)} /><small className="help">Garantías y contratos: avisa cuando se acerca.</small></Field>
      <div className="full row end"><button type="button" className="ghost" onClick={onClose}>Cancelar</button><button disabled={!file || busy}>{busy ? 'Subiendo…' : 'Subir documento'}</button></div>
    </form>
  </Modal>
}

// Listado con filtros, descarga y eliminación.
export default function Documents({ user }) {
  const [docs, load] = useData('/documents')
  const [f, setF] = useState({ q: '', category: '', due: false })
  const [adding, setAdding] = useState(false)
  const staff = ['admin', 'ti'].includes(user.role)
  const q = f.q.trim().toLowerCase()
  const rows = docs.filter(d => (!f.category || d.category === f.category) && (!f.due || (d.expires_at && String(d.expires_at).slice(0, 10) <= soon))
    && (!q || [d.title, d.file_name, d.asset_code, d.related].join(' ').toLowerCase().includes(q)))
  const download = d => run(async () => {
    const url = URL.createObjectURL(await api(d.source === 'acta' ? `/actas/${d.id}/signed` : `/documents/${d.id}`, { blob: true }))
    Object.assign(document.createElement('a'), { href: url, download: d.file_name || d.title }).click()
    URL.revokeObjectURL(url)
  })
  const remove = async d => {
    if (await confirmDialog(`¿Eliminar «${d.title}»? No se puede deshacer.`, 'Eliminar'))
      run(async () => { await api('/documents/' + d.id, { method: 'DELETE' }); load() })
  }
  const today = new Date().toISOString().slice(0, 10)
  return <Page title="Libreta documental" actions={staff && <button className="write" onClick={() => setAdding(true)}><Plus size={16} /> Subir documento</button>}>
    <p className="muted">Facturas, garantías, contratos, manuales y actas firmadas.</p>
    <div className="doc-filters">
      <div className="search"><Search size={16} /><input placeholder="Título, archivo o código de equipo…" aria-label="Buscar" value={f.q} onChange={e => setF(s => ({ ...s, q: e.target.value }))} /></div>
      <Select placeholder="Todas las categorías" value={f.category} options={Object.entries(CATEGORIES).map(([id, text]) => ({ id, text }))} onChange={v => setF(s => ({ ...s, category: v }))} />
      <label className="check"><input type="checkbox" checked={f.due} onChange={e => setF(s => ({ ...s, due: e.target.checked }))} /> Solo por vencer / vencidos</label>
    </div>
    <Table empty="No hay documentos" head={['Documento', 'Categoría', 'Relacionado con', 'Vence', 'Subido', '']} rows={rows.map(d => ({ key: d.source + d.id, cells: [
      <div className="doc-name"><button className="a-link" onClick={() => download(d)}>{d.title}</button><small>{d.file_name}</small></div>,
      CATEGORIES[d.category] || d.category, d.asset_code || d.related || '—',
      d.expires_at ? <span className={String(d.expires_at).slice(0, 10) < today ? 'tag baja' : String(d.expires_at).slice(0, 10) <= soon ? 'tag sign' : ''}>{fmtDate(String(d.expires_at).slice(0, 10))}</span> : '—',
      fmtDate(String(d.created_at).slice(0, 10)),
      <div className="row end"><button className="ghost icon" data-tip="Descargar" aria-label="Descargar" onClick={() => download(d)}><Download size={15} /></button>
        {staff && d.source === 'file' && <button className="ghost danger icon write" data-tip="Eliminar" aria-label="Eliminar" onClick={() => remove(d)}><Trash2 size={15} /></button>}</div>] }))} />
    {adding && <Upload onClose={() => setAdding(false)} onDone={() => { setAdding(false); load() }} />}
  </Page>
}
