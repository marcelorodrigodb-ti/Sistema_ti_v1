// Marcas y modelos: columna de marcas a la izquierda y los modelos de la marca elegida a la derecha.
import React, { useEffect, useState } from 'react'
import { Plus, Pencil, Trash2 } from 'lucide-react'
import { api } from '../api.js'
import { Select, useData, run } from '../ui.jsx'
import { confirmDialog } from '../system.jsx'

// Orden alfabético.
const byName = (a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base', numeric: true })
// "1 modelo" / "3 modelos".
const count = n => `${n} ${n === 1 ? 'modelo' : 'modelos'}`

// Alta, edición y baja de marcas y modelos (con el tipo de equipo de cada modelo).
export default function BrandsModels() {
  const [brands, loadBrands] = useData('/brands')
  const [models, loadModels] = useData('/models')
  const [types] = useData('/asset_types/options')
  const [selected, setSelected] = useState(null)
  const [newBrand, setNewBrand] = useState('')
  const [name, setName] = useState('')
  const [add, setAdd] = useState({ name: '', type_id: '' })
  const [edit, setEdit] = useState(null)

  const sorted = [...brands].sort(byName)
  const brand = sorted.find(b => b.id === selected) || sorted[0]
  const own = models.filter(m => m.brand_id === brand?.id).sort(byName)
  useEffect(() => { setName(brand?.name || ''); setEdit(null); setAdd({ name: '', type_id: '' }) }, [brand?.id, brand?.name])

  const submit = fn => e => { e.preventDefault(); run(fn) }
  const createBrand = submit(async () => {
    const row = await api('/brands', { method: 'POST', body: { name: newBrand } })
    setNewBrand(''); setSelected(row.id); loadBrands()
  })
  const saveBrand = body => run(async () => { await api('/brands/' + brand.id, { method: 'PUT', body }); loadBrands() })
  const createModel = submit(async () => {
    await api('/models', { method: 'POST', body: { ...add, brand_id: brand.id } })
    setAdd({ name: '', type_id: add.type_id }); loadModels()
  })
  const saveModel = (id, body, done) => run(async () => { await api('/models/' + id, { method: 'PUT', body }); done?.(); loadModels() })
  const remove = async (path, question, reload) => {
    if (await confirmDialog(question, 'Eliminar')) run(async () => { await api(path, { method: 'DELETE' }); reload() })
  }

  return <>
    <p className="subtitle">Cada marca con sus modelos.</p>
    <div className="master">
      <section className="card brand-list">
        <h4>Marcas</h4>
        <div className="items">
          {sorted.map(b => <button type="button" key={b.id} className={b.id === brand?.id ? 'on' : ''} aria-pressed={b.id === brand?.id} onClick={() => setSelected(b.id)}>
            <span>{b.name}{!b.active && <span className="tag baja">inactiva</span>}</span>
            <small>{count(models.filter(m => m.brand_id === b.id).length)}</small>
          </button>)}
        </div>
        <form className="row" onSubmit={createBrand}>
          <input required autoComplete="off" placeholder="Nueva marca" aria-label="Nueva marca" value={newBrand} onChange={e => setNewBrand(e.target.value)} />
          <button className="write" disabled={!newBrand.trim()} aria-label="Agregar marca"><Plus size={16} /></button>
        </form>
      </section>

      {!brand ? <p className="muted">Agregue la primera marca.</p> : <div>
        <form className="card brand-head" onSubmit={submit(async () => saveBrand({ name }))}>
          <label><span>Nombre de la marca</span><input required autoComplete="off" value={name} onChange={e => setName(e.target.value)} /></label>
          <button className="write" disabled={!name.trim() || name === brand.name}>Guardar nombre</button>
          <button type="button" className="write ghost" onClick={() => saveBrand({ active: !brand.active })}>{brand.active ? 'Desactivar' : 'Activar'}</button>
          <button type="button" className="write ghost danger" onClick={() => remove('/brands/' + brand.id, `¿Eliminar la marca ${brand.name}?`, loadBrands)}><Trash2 size={15} /> Eliminar</button>
        </form>

        <section className="card">
          <h2>Modelos <span className="muted">({own.length})</span></h2>
          <form className="model-add" onSubmit={createModel}>
            <input required autoComplete="off" placeholder="Nombre del modelo, ej. ProBook 450 G10" aria-label="Nombre del modelo" value={add.name} onChange={e => setAdd({ ...add, name: e.target.value })} />
            <Select label="Tipo de equipo" placeholder="Tipo de equipo…" value={add.type_id} options={types} onChange={v => setAdd({ ...add, type_id: v })} />
            <button className="write" disabled={!add.name.trim()}><Plus size={16} /> Agregar</button>
          </form>
          {!own.length && <p className="chart-empty">Esta marca aún no tiene modelos.</p>}
          {own.map(m => edit?.id === m.id
            ? <form key={m.id} className="model-edit" onSubmit={submit(async () => saveModel(m.id, { name: edit.name, type_id: edit.type_id, specs: edit.specs }, () => setEdit(null)))}>
              <input required autoComplete="off" aria-label="Modelo" value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} />
              <Select label="Tipo de equipo" placeholder="Sin tipo" value={edit.type_id} options={types} onChange={v => setEdit({ ...edit, type_id: v })} />
              <textarea rows={2} placeholder="Características (se copian al equipo al registrarlo)" value={edit.specs || ''} onChange={e => setEdit({ ...edit, specs: e.target.value })} />
              <div className="row end"><button type="button" className="ghost" onClick={() => setEdit(null)}>Cancelar</button><button>Guardar</button></div>
            </form>
            : <div key={m.id} className="model-row">
              <div><b>{m.name}</b>{!m.active && <span className="tag baja">inactivo</span>}
                <small>{[types.find(t => t.id === m.type_id)?.text || 'Sin tipo', m.specs].filter(Boolean).join(' · ')}</small></div>
              <button type="button" className="write ghost icon" data-tip="Editar" aria-label="Editar" onClick={() => setEdit({ ...m })}><Pencil size={15} /></button>
              <button type="button" className="write ghost" onClick={() => saveModel(m.id, { active: !m.active })}>{m.active ? 'Desactivar' : 'Activar'}</button>
              <button type="button" className="write ghost icon danger" data-tip="Eliminar" aria-label="Eliminar" onClick={() => remove('/models/' + m.id, `¿Eliminar el modelo ${m.name}?`, loadModels)}><Trash2 size={15} /></button>
            </div>)}
        </section>
      </div>}
    </div>
  </>
}
