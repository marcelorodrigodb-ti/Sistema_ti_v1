// Sección de «Textos de actas»: código, versión y fecha de implementación por tipo de documento.
import React, { useState } from 'react'
import { api } from '../api.js'
import { Field, Select, DateInput, Table, useData, run, fmtDate } from '../ui.jsx'
import { confirmDialog } from '../system.jsx'
import { DOC_TYPES } from '../docVersions.js'

const EMPTY = { doc_type: 'acta_entrega', code: '', version: '', valid_from: '' }
// Día anterior a una fecha ISO.
const dayBefore = iso => new Date(Date.parse(iso) - 864e5).toISOString().slice(0, 10)

export default function DocVersions() {
  const [list, load] = useData('/doc-versions', [])
  const [form, setForm] = useState(EMPTY)
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const typeName = id => DOC_TYPES.find(t => t.id === id)?.text || id

  const save = e => {
    e.preventDefault()
    run(async () => {
      await api('/doc-versions' + (form.id ? '/' + form.id : ''), { method: form.id ? 'PUT' : 'POST', body: form })
      setForm({ ...EMPTY, doc_type: form.doc_type })
      load()
    })
  }
  const remove = async v => {
    if (await confirmDialog(`¿Eliminar ${v.code} versión ${v.version}? Los documentos de ese período pasarán a mostrar la versión anterior.`, 'Eliminar'))
      run(async () => { await api('/doc-versions/' + v.id, { method: 'DELETE' }); load() })
  }
  // Cada versión rige hasta el día anterior a la siguiente del mismo tipo.
  const rows = [...list].sort((a, b) => typeName(a.doc_type).localeCompare(typeName(b.doc_type)) || b.valid_from.localeCompare(a.valid_from))
  const until = v => {
    const next = list.filter(x => x.doc_type === v.doc_type && x.valid_from > v.valid_from).sort((a, b) => a.valid_from.localeCompare(b.valid_from))[0]
    return next ? fmtDate(dayBefore(next.valid_from)) : 'en adelante'
  }

  return <>
    <h2>Código y versión de los documentos</h2>
    <form className="card grid" onSubmit={save}>
      <Field label="Tipo de documento"><Select clearable={false} value={form.doc_type} options={DOC_TYPES} onChange={v => set('doc_type', v)} /></Field>
      <Field label="Código del documento"><input required maxLength={40} placeholder="Ej. TI-REG-001" value={form.code} onChange={e => set('code', e.target.value)} /></Field>
      <Field label="Versión"><input required maxLength={20} placeholder="Ej. 01" value={form.version} onChange={e => set('version', e.target.value)} /></Field>
      <Field label="Fecha de implementación"><DateInput required label="Fecha de implementación" value={form.valid_from} onChange={v => set('valid_from', v)} /></Field>
      <div className="full row end">
        {form.id && <button type="button" className="ghost" onClick={() => setForm(EMPTY)}>Cancelar</button>}
        <button className="write">{form.id ? 'Guardar cambios' : 'Agregar versión'}</button>
      </div>
    </form>
    <p className="muted">Cada documento se imprime con la versión que regía en su fecha. Para cambiar de versión agregue una nueva; edite solo para corregir un error. Los documentos anteriores a la primera versión no muestran código.</p>
    <Table head={['Documento', 'Código', 'Versión', 'Implementación', 'Vigente hasta', '']} rows={rows.map(v => ({ key: v.id, cells: [
      typeName(v.doc_type), v.code, v.version, fmtDate(v.valid_from), until(v),
      <div className="row"><button className="ghost write" onClick={() => setForm(v)}>Editar</button><button className="ghost danger write" onClick={() => remove(v)}>Eliminar</button></div>] }))} />
  </>
}
