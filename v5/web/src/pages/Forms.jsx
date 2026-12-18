// Formulario de ingreso de cada tipo de equipo: qué datos se piden, en qué orden y cuáles son obligatorios.
import React, { useState } from 'react'
import { Plus, Pencil, Trash2, ArrowUp, ArrowDown, GripVertical } from 'lucide-react'
import { api } from '../api.js'
import { useData, run, Select, Field } from '../ui.jsx'
import { confirmDialog } from '../system.jsx'

// Orden alfabético en español.
const compare = (a, b) => a.localeCompare(b, 'es', { sensitivity: 'base', numeric: true })
// Tipos de dato que puede pedir un formulario.
const KINDS = [{ id: 'list', text: 'Lista de opciones' }, { id: 'text', text: 'Texto' }, { id: 'number', text: 'Número' }, { id: 'date', text: 'Fecha' }, { id: 'bool', text: 'Sí / No' }]
// "1 cosa" / "3 cosas".
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

// Editor del formulario de cada tipo de equipo: qué datos se piden, su orden y si son obligatorios.
export default function Forms() {
  const [types, loadTypes] = useData('/asset_types')
  const [lists] = useData('/lists')
  const [options] = useData('/list_options')
  const [assets] = useData('/assets')
  const [models] = useData('/models')
  const [selected, setSelected] = useState(null)
  const [typeForm, setTypeForm] = useState(null)
  const [field, setField] = useState(null)
  const [drag, setDrag] = useState({ handle: null, from: null })

  const sorted = [...types].sort((a, b) => compare(a.name, b.name))
  const type = sorted.find(t => t.id === selected) || sorted[0]
  const form = type?.form || []
  const listOf = f => lists.find(l => l.id === f.list_id)
  const labelOf = f => f.kind === 'list' ? listOf(f)?.name ?? '(lista eliminada)' : f.label
  const kindOf = f => f.kind === 'list' ? `Lista · ${options.filter(o => o.list_id === f.list_id && (!o.type_ids.length || o.type_ids.includes(type.id))).length}`
    : KINDS.find(k => k.id === f.kind)?.text + (f.unit ? ` · ${f.unit}` : '')
  const free = lists.filter(l => !form.some(f => f.list_id === l.id && f.key !== field?.key)).sort((a, b) => compare(a.name, b.name))

  const saveForm = next => run(async () => { await api('/asset_types/' + type.id, { method: 'PUT', body: { form: next } }); await loadTypes() })
  const move = (from, to) => {
    if (to < 0 || to >= form.length || from === to) return
    const next = [...form]
    next.splice(to, 0, ...next.splice(from, 1))
    saveForm(next)
  }
  const saveField = e => {
    e.preventDefault()
    const { editing, ...data } = field
    const key = data.kind === 'list' ? String(data.list_id) : (data.key?.startsWith('f') ? data.key : 'f' + Date.now().toString(36))
    const item = { ...data, key, list_id: data.kind === 'list' ? Number(data.list_id) : undefined }
    saveForm(editing ? form.map(f => f.key === editing ? item : f) : [...form, item])
    setField(null)
  }
  const removeField = async f => {
    if (await confirmDialog(`¿Quitar "${labelOf(f)}" del formulario de ${type.name}?`, 'Quitar')) saveForm(form.filter(x => x.key !== f.key))
  }
  const saveType = e => {
    e.preventDefault()
    run(async () => {
      const { id, name, prefix, renewal_months, active } = typeForm
      const row = await api(id ? `/asset_types/${id}` : '/asset_types', { method: id ? 'PUT' : 'POST', body: { name, prefix, renewal_months, active } })
      setTypeForm(null); setSelected(row.id); loadTypes()
    })
  }
  const removeType = async () => {
    if (await confirmDialog(`¿Eliminar el tipo de equipo ${type.name}?`, 'Eliminar')) run(async () => { await api('/asset_types/' + type.id, { method: 'DELETE' }); setSelected(null); loadTypes() })
  }

  const setT = (k, v) => setTypeForm(s => ({ ...s, [k]: v }))
  const setF = (k, v) => setField(s => ({ ...s, [k]: v }))

  return <>
    <p className="subtitle">Elige un tipo de equipo y define qué datos se piden al registrarlo.</p>
    <div className="master">
      <section className="card brand-list tall">
        <h4>Tipos de equipo</h4>
        <div className="items">
          {sorted.map(t => <button type="button" key={t.id} className={t.id === type?.id ? 'on' : ''} aria-pressed={t.id === type?.id} onClick={() => { setSelected(t.id); setTypeForm(null); setField(null) }}>
            <span>{t.name}{!t.active && <span className="tag baja">inactivo</span>}</span>
            <small>{plural(t.form.length, 'dato', 'datos')} · {plural(assets.filter(a => a.type_id === t.id).length, 'equipo', 'equipos')}</small>
          </button>)}
        </div>
        <button type="button" className="write new-type" onClick={() => { setTypeForm({ name: '', prefix: '', renewal_months: 48, active: true }); setField(null) }}><Plus size={16} /> Nuevo tipo</button>
      </section>

      <div>
        {typeForm && <form className="card grid three" onSubmit={saveType}>
          <h2 className="full">{typeForm.id ? 'Editar tipo' : 'Nuevo tipo de equipo'}</h2>
          <Field label="Nombre *"><input required autoFocus autoComplete="off" value={typeForm.name} onChange={e => setT('name', e.target.value)} /></Field>
          <Field label="Prefijo del código *"><input required autoComplete="off" value={typeForm.prefix} onChange={e => setT('prefix', e.target.value)} /></Field>
          <Field label="Renovar cada (meses)"><input type="number" min={0} value={typeForm.renewal_months ?? ''} onChange={e => setT('renewal_months', e.target.value)} /></Field>
          <label className="check full"><input type="checkbox" checked={typeForm.active} onChange={e => setT('active', e.target.checked)} /> Activo</label>
          <div className="row full"><button>Guardar</button><button type="button" className="ghost" onClick={() => setTypeForm(null)}>Cancelar</button></div>
        </form>}

        {type && <>
          <section className="card type-head">
            <div>
              <h2>{type.name}</h2>
              <span className="tag">Etiqueta {type.prefix}-00001</span>
              <span className="tag">{plural(models.filter(m => m.type_id === type.id).length, 'modelo', 'modelos')}</span>
            </div>
            <button type="button" className="write ghost" onClick={() => setTypeForm({ ...type })}><Pencil size={15} /> Editar</button>
            <button type="button" className="write ghost danger" onClick={removeType}><Trash2 size={15} /> Eliminar</button>
          </section>

          <section className="card">
            <header className="part-head"><h2>Datos que se piden al registrar</h2><small className="muted">Arrastra desde <GripVertical size={13} /> para ordenar</small></header>
            {!form.length && <p className="chart-empty">Este tipo aún no pide datos adicionales.</p>}
            {form.map((f, i) => <div key={f.key} className={'field-row' + (drag.from === i ? ' dragging' : '')}
              draggable={drag.handle === i} onDragStart={e => { e.dataTransfer.setData('text/plain', String(i)); setDrag({ handle: i, from: i }) }}
              onDragOver={e => drag.from !== null && e.preventDefault()} onDrop={e => { e.preventDefault(); move(drag.from, i) }} onDragEnd={() => setDrag({ handle: null, from: null })}>
              <span className="grip" aria-hidden="true" onPointerDown={() => setDrag({ handle: i, from: null })}><GripVertical size={16} /></span>
              <small className="muted">{i + 1}</small>
              <div><b>{labelOf(f)}</b> <span className="tag">{kindOf(f)}</span></div>
              <label className="check small"><input type="checkbox" checked={!!f.required} onChange={() => saveForm(form.map(x => x.key === f.key ? { ...x, required: !x.required } : x))} /> Obligatorio</label>
              <button type="button" className="write ghost icon" aria-label="Subir" disabled={i === 0} onClick={() => move(i, i - 1)}><ArrowUp size={15} /></button>
              <button type="button" className="write ghost icon" aria-label="Bajar" disabled={i === form.length - 1} onClick={() => move(i, i + 1)}><ArrowDown size={15} /></button>
              <button type="button" className="write ghost icon" data-tip="Editar" aria-label="Editar" onClick={() => { setField({ ...f, editing: f.key }); setTypeForm(null) }}><Pencil size={15} /></button>
              <button type="button" className="write ghost icon danger" data-tip="Quitar" aria-label="Quitar" onClick={() => removeField(f)}><Trash2 size={15} /></button>
            </div>)}

            {field ? <form className="grid three field-form" onSubmit={saveField}>
              <Field label="Tipo de dato"><Select clearable={false} value={field.kind} options={KINDS} onChange={v => setF('kind', v)} /></Field>
              {field.kind === 'list'
                ? <Field label="Lista *"><Select required value={field.list_id} options={free.map(l => ({ id: l.id, text: l.name }))} onChange={v => setF('list_id', v)} /></Field>
                : <Field label="Nombre del dato *"><input required autoFocus autoComplete="off" value={field.label || ''} onChange={e => setF('label', e.target.value)} /></Field>}
              {field.kind === 'number' && <Field label="Unidad"><input autoComplete="off" placeholder="GB, pulgadas…" value={field.unit || ''} onChange={e => setF('unit', e.target.value)} /></Field>}
              <label className="check full"><input type="checkbox" checked={!!field.required} onChange={e => setF('required', e.target.checked)} /> Obligatorio</label>
              <div className="row full"><button>{field.editing ? 'Guardar dato' : 'Agregar dato'}</button><button type="button" className="ghost" onClick={() => setField(null)}>Cancelar</button></div>
            </form>
              : <button type="button" className="write add-field" onClick={() => { setField({ kind: 'list', required: false }); setTypeForm(null) }}><Plus size={16} /> Agregar dato</button>}
          </section>
        </>}
      </div>
    </div>
  </>
}
