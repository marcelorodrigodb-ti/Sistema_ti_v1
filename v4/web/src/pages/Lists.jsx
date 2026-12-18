// Listas de opciones que se eligen al registrar un equipo y los tipos de equipo en que se piden.
import React, { useEffect, useState } from 'react'
import { Plus, Pencil, Trash2, Check, Search } from 'lucide-react'
import { api } from '../api.js'
import { useData, run } from '../ui.jsx'
import { confirmDialog } from '../system.jsx'

// Orden alfabético en español.
const compare = (a, b) => a.localeCompare(b, 'es', { sensitivity: 'base', numeric: true })
// "1 cosa" / "3 cosas".
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

// Fichas seleccionables (por ejemplo, los tipos de equipo que usan una lista).
function Chips({ items, value, onToggle }) {
  return <div className="chips">{items.map(t => {
    const on = value.includes(t.id)
    return <button type="button" key={t.id} className={on ? 'on' : ''} aria-pressed={on}
      onClick={() => onToggle(on ? value.filter(id => id !== t.id) : [...value, t.id])}>{on ? <Check size={14} /> : <Plus size={14} />} {t.text}</button>
  })}</div>
}

// Listas de opciones configurables (RAM, disco...) y los tipos de equipo en que se piden.
export default function Lists() {
  const [lists, loadLists] = useData('/lists')
  const [options, loadOptions] = useData('/list_options')
  const [assetTypes, loadTypes] = useData('/asset_types')
  const types = [...assetTypes].sort((a, b) => compare(a.name, b.name)).map(t => ({ id: t.id, text: t.name }))
  const [selected, setSelected] = useState(null)
  const [newList, setNewList] = useState('')
  const [name, setName] = useState('')
  const [add, setAdd] = useState('')
  const [search, setSearch] = useState('')
  const [edit, setEdit] = useState(null)

  const sorted = [...lists].sort((a, b) => compare(a.name, b.name))
  const list = sorted.find(l => l.id === selected) || sorted[0]
  const own = options.filter(o => o.list_id === list?.id).sort((a, b) => compare(a.name, b.name))
  const shown = own.filter(o => `${o.name} ${o.detail || ''}`.toLowerCase().includes(search.toLowerCase()))
  const usedTypes = l => types.filter(t => assetTypes.find(a => a.id === t.id).form.some(f => f.key === String(l.id)))
  useEffect(() => { setName(list?.name || ''); setAdd(''); setSearch(''); setEdit(null) }, [list?.id, list?.name])

  const submit = fn => e => { e.preventDefault(); run(fn) }
  const createList = submit(async () => {
    const row = await api('/lists', { method: 'POST', body: { name: newList } })
    setNewList(''); setSelected(row.id); loadLists()
  })
  const saveList = body => run(async () => { await api('/lists/' + list.id, { method: 'PUT', body }); loadLists() })
  // Se pueden agregar varias a la vez separadas por punto y coma.
  const createOptions = submit(async () => {
    const known = own.map(o => o.name.toLowerCase())
    const names = [...new Map(add.split(';').map(s => s.trim()).filter(Boolean).map(s => [s.toLowerCase(), s])).values()]
    try {
      for (const value of names) if (!known.includes(value.toLowerCase())) await api('/list_options', { method: 'POST', body: { list_id: list.id, name: value } })
      setAdd('')
    } finally { loadOptions() }
  })
  // Marcar un tipo agrega la lista a su formulario de ingreso; desmarcarlo la quita.
  const toggleType = ids => run(async () => {
    const key = String(list.id)
    for (const t of assetTypes) {
      const has = t.form.some(f => f.key === key)
      if (has === ids.includes(t.id)) continue
      const form = has ? t.form.filter(f => f.key !== key) : [...t.form, { key, kind: 'list', list_id: list.id }]
      await api('/asset_types/' + t.id, { method: 'PUT', body: { form } })
    }
    await loadTypes()
  })
  const saveOption = submit(async () => {
    await api('/list_options/' + edit.id, { method: 'PUT', body: { name: edit.name, detail: edit.detail, type_ids: edit.type_ids } })
    setEdit(null); loadOptions()
  })
  const remove = async (path, question, reload) => {
    if (await confirmDialog(question, 'Eliminar')) run(async () => { await api(path, { method: 'DELETE' }); reload() })
  }

  return <>
    <p className="subtitle">Las opciones que se eligen al registrar un equipo: sistema operativo, procesador, antivirus…</p>
    <div className="master">
      <section className="card brand-list">
        <h4>Listas</h4>
        <div className="items">
          {sorted.map(l => <button type="button" key={l.id} className={l.id === list?.id ? 'on' : ''} aria-pressed={l.id === list?.id} onClick={() => setSelected(l.id)}>
            <span>{l.name}</span>
            <small>{plural(options.filter(o => o.list_id === l.id).length, 'opción', 'opciones')} · {plural(usedTypes(l).length, 'tipo', 'tipos')}</small>
          </button>)}
        </div>
        <form className="row" onSubmit={createList}>
          <input required autoComplete="off" placeholder="Nueva lista…" aria-label="Nueva lista" value={newList} onChange={e => setNewList(e.target.value)} />
          <button className="write" disabled={!newList.trim()} aria-label="Agregar lista"><Plus size={16} /></button>
        </form>
      </section>

      {!list ? <p className="muted">Agregue la primera lista.</p> : <div>
        <section className="card">
          <form className="brand-head" onSubmit={submit(async () => saveList({ name }))}>
            <label><span>Nombre de la lista</span><input required autoComplete="off" value={name} onChange={e => setName(e.target.value)} /></label>
            <button className="write" disabled={!name.trim() || name === list.name}>Guardar nombre</button>
            <button type="button" className="write ghost danger" onClick={() => remove('/lists/' + list.id, `¿Eliminar la lista ${list.name} y sus opciones?`, () => { loadLists(); loadOptions(); loadTypes() })}><Trash2 size={15} /> Eliminar lista</button>
          </form>
          <p className="chips-label">Se pide en estos tipos de equipo</p>
          <Chips items={types} value={usedTypes(list).map(t => t.id)} onToggle={toggleType} />
        </section>

        <section className="card">
          <h2>Opciones <span className="muted">({own.length})</span></h2>
          <div className="option-bar">
            <form onSubmit={createOptions}>
              <input autoComplete="off" placeholder="Escribe una opción y presiona Enter (varias separadas por ;)" aria-label="Nueva opción" value={add} onChange={e => setAdd(e.target.value)} />
              <button className="write" disabled={!add.trim()}><Plus size={16} /> Agregar</button>
            </form>
            {own.length > 9 && <div className="search"><Search size={16} /><input placeholder="Buscar…" aria-label="Buscar" value={search} onChange={e => setSearch(e.target.value)} /></div>}
          </div>
          {!own.length && <p className="chart-empty">Esta lista aún no tiene opciones.</p>}
          {shown.map(o => edit?.id === o.id
            ? <form key={o.id} className="option-edit" onSubmit={saveOption}>
              <input required autoFocus autoComplete="off" aria-label="Opción" value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} />
              <input autoComplete="off" aria-label="Fabricante o detalle" placeholder="Fabricante o detalle (opcional)" value={edit.detail || ''} onChange={e => setEdit({ ...edit, detail: e.target.value })} />
              {usedTypes(list).length > 0 && <div className="full">
                <p className="chips-label">Solo en (sin marcar = todos los tipos de la lista)</p>
                <Chips items={usedTypes(list)} value={edit.type_ids} onToggle={type_ids => setEdit({ ...edit, type_ids })} />
              </div>}
              <div className="row end full"><button type="button" className="ghost" onClick={() => setEdit(null)}>Cancelar</button><button>Guardar</button></div>
            </form>
            : <div key={o.id} className="model-row">
              <div><b>{o.name}</b>
                {o.detail && <span className="muted note">{o.detail}</span>}
                {o.type_ids.length > 0 && <span className="muted note">Solo en: {types.filter(t => o.type_ids.includes(t.id)).map(t => t.text).join(', ')}</span>}</div>
              <button type="button" className="write ghost icon" data-tip="Editar" aria-label="Editar" onClick={() => setEdit({ ...o })}><Pencil size={15} /></button>
              <button type="button" className="write ghost icon danger" data-tip="Eliminar" aria-label="Eliminar" onClick={() => remove('/list_options/' + o.id, `¿Eliminar ${o.name}?`, loadOptions)}><Trash2 size={15} /></button>
            </div>)}
        </section>
      </div>}
    </div>
  </>
}
