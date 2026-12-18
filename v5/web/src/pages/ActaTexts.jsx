import React, { useState } from 'react'
import { api, store } from '../api.js'
import { Field, Modal, run } from '../ui.jsx'
import { notify } from '../system.jsx'
import { ACTA_KINDS, parseActaText, ActaBody } from '../actaText.jsx'

// Textos legales de las actas de la empresa activa.
// Edición de los textos del acta de entrega, devolución y renovación de cada empresa (vienen vacíos).
export default function ActaTexts({ companies, reload }) {
  const company = companies.find(c => c.id === Number(store.company)) || companies[0]
  const initial = () => Object.fromEntries(ACTA_KINDS.map(k => [k.field, company[k.field] || k.text]))
  const [form, setForm] = useState(() => ({ ...initial(), renewal_warn_days: company.renewal_warn_days || 30 }))
  const [preview, setPreview] = useState(null)
  const [busy, setBusy] = useState(false)

  const save = e => {
    e.preventDefault()
    setBusy(true)
    run(async () => {
      await api(`/companies/${company.id}/acta-texts`, { method: 'PUT', body: { ...form, renewal_warn_days: Number(form.renewal_warn_days) } })
      await reload()
      notify('Textos guardados')
    }).finally(() => setBusy(false))
  }
  const shown = preview && parseActaText(form[preview.field] || preview.text)

  return <form onSubmit={save}>
    <div className="card editor">
      <h2>Vencimiento de las actas · {company.name}</h2>
      <Field label="Avisar con cuántos días de anticipación">
        <input type="number" min={1} max={365} required value={form.renewal_warn_days} onChange={e => setForm(s => ({ ...s, renewal_warn_days: e.target.value }))} />
      </Field>
      <small className="help">Una acta o equipo aparece «por vencer» en el panel, en la campana y en Reportes cuando faltan estos días o menos para su renovación.</small>
      <h2>Textos de las actas · {company.name}</h2>
      {ACTA_KINDS.map(k => <div key={k.kind} className="acta-field">
        <Field label={k.label}>
          <textarea rows={k.kind === 'entrega' ? 16 : 4} maxLength={20000} value={form[k.field]} onChange={e => setForm(s => ({ ...s, [k.field]: e.target.value }))} />
        </Field>
        <div className="row between">
          <small className="help">{k.help} Admite «# Título» en la primera línea, listas «1.» y **negrita**.</small>
          <button type="button" className="link" onClick={() => setPreview(k)}>Vista previa</button>
        </div>
      </div>)}
    </div>
    <p className="muted">Las actas ya emitidas conservan el texto con el que se generaron.</p>
    <button className="write" disabled={busy}>Guardar cambios</button>
    {preview && <Modal wide title="Vista previa" onClose={() => setPreview(null)}>
      <div className="acta"><h2>{shown.title || preview.title} N° 00001</h2><ActaBody lines={shown.lines} /></div>
    </Modal>}
  </form>
}
