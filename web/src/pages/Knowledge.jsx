import React, { useState } from 'react'
import { Plus, Search, Globe, Lock, Building2, ChevronRight } from 'lucide-react'
import { api } from '../api.js'
import { confirmDialog } from '../system.jsx'
import { Page, Modal, Field, Select, useData, run, fmtDate } from '../ui.jsx'
import { ActaBody } from '../actaText.jsx'

const FILTERS = [['', 'Todos'], ['publica', 'Públicos'], ['area', 'De área'], ['yo', 'Solo yo']]
const when = a => a.visibility === 'publica' ? 'Pública' : a.visibility === 'area' ? a.area || 'Sin área' : 'Solo yo'

export default function Knowledge() {
  const [data, load] = useData('/articles', { rows: [], areas: [] })
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('')
  const [view, setView] = useState(null)
  const [form, setForm] = useState(null)
  const set = (k, v) => setForm(s => ({ ...s, [k]: v }))

  const needle = search.trim().toLowerCase()
  const visible = data.rows.filter(a => (!filter || a.visibility === filter)
    && (!needle || [a.title, a.category, a.tags, a.body, a.area].join(' ').toLowerCase().includes(needle)))
  // Un desplegable para lo público, uno por área y uno para lo privado.
  const areas = [...new Set(visible.filter(a => a.visibility === 'area').map(a => a.area || 'Sin área'))].sort((a, b) => a.localeCompare(b, 'es'))
  const groups = [
    ['Públicos', Globe, visible.filter(a => a.visibility === 'publica')],
    ...areas.map(name => [name, Building2, visible.filter(a => a.visibility === 'area' && (a.area || 'Sin área') === name)]),
    ['Solo yo', Lock, visible.filter(a => a.visibility === 'yo')]
  ].filter(g => g[2].length)

  const create = () => setForm({ title: '', visibility: data.area ? 'area' : 'yo', area_id: data.area || '', category: '', tags: '', body: '' })
  const save = e => {
    e.preventDefault()
    run(async () => {
      await api(form.id ? '/articles/' + form.id : '/articles', { method: form.id ? 'PUT' : 'POST', body: form })
      setForm(null); load()
    })
  }
  const remove = async a => {
    if (await confirmDialog(`¿Eliminar «${a.title}»?`, 'Eliminar'))
      run(async () => { await api('/articles/' + a.id, { method: 'DELETE' }); setView(null); load() })
  }
  const options = [{ id: 'yo', text: 'Solo yo' }, ...(data.areas.length ? [{ id: 'area', text: 'Un área' }] : []),
    ...(data.publish ? [{ id: 'publica', text: 'Pública (toda la empresa)' }] : [])]

  return <Page title="Base de conocimiento" actions={<button className="write" onClick={create}><Plus size={16} /> Nuevo artículo</button>}>
    <div className="toolbar">
      <div className="search"><Search size={15} /><input placeholder="Buscar en título, etiquetas o contenido…" value={search} onChange={e => setSearch(e.target.value)} /></div>
      <div className="segmented">{FILTERS.map(([id, label]) =>
        <button type="button" key={id} className={id === filter ? 'on' : ''} aria-pressed={id === filter} onClick={() => setFilter(id)}>{label}</button>)}</div>
    </div>
    {!groups.length && <div className="card muted">{data.rows.length ? 'Nada coincide con la búsqueda.' : 'Aún no hay artículos.'}</div>}
    {groups.map(([name, Icon, rows], i) => <details key={name + (needle ? '*' : '')} className="card kb" open={!!needle || i === 0}>
      <summary><ChevronRight size={16} className="chevron" /><Icon size={17} /><b>{name}</b><span className="count">{rows.length}</span></summary>
      {rows.map(a => <button type="button" key={a.id} className="kb-item" onClick={() => setView(a)}>
        <b>{a.title}</b>
        <span>{a.category && <em className="tag">{a.category}</em>}{a.tags?.split(',').filter(t => t.trim()).map(t => <em key={t} className="kb-tag">#{t.trim()}</em>)}</span>
        <small>{a.author || 'sin autor'} · {fmtDate(a.updated_at)}</small>
      </button>)}
    </details>)}

    {view && <Modal wide title={view.title} onClose={() => setView(null)}>
      <p className="muted">{when(view)}{view.category && ` · ${view.category}`} · {view.author || 'sin autor'} · actualizado el {fmtDate(view.updated_at)}</p>
      <div className="kb-body">{view.body ? <ActaBody lines={view.body.split(/\r?\n/)} /> : <p className="muted">Sin contenido.</p>}</div>
      {view.can_edit && <div className="row end write">
        <button className="ghost danger" onClick={() => remove(view)}>Eliminar</button>
        <button onClick={() => { setForm({ ...view, area_id: view.area_id || data.area || '' }); setView(null) }}>Editar</button>
      </div>}
    </Modal>}

    {form && <Modal wide title={form.id ? 'Editar artículo' : 'Nuevo artículo'} onClose={() => setForm(null)}>
      <form className="grid" onSubmit={save}>
        <Field label="Título *" full><input required maxLength={200} value={form.title} onChange={e => set('title', e.target.value)} /></Field>
        <Field label="¿Quién lo puede ver?"><Select clearable={false} value={form.visibility} options={options} onChange={v => set('visibility', v)} /></Field>
        {form.visibility === 'area'
          ? <Field label="Área *"><Select required value={form.area_id} options={data.areas.map(a => ({ id: a.id, text: a.name }))} onChange={v => set('area_id', v)} /></Field>
          : <div />}
        <Field label="Categoría"><input maxLength={80} placeholder="Ej.: Procedimiento, Falla frecuente" value={form.category || ''} onChange={e => set('category', e.target.value)} /></Field>
        <Field label="Etiquetas (separadas por coma)"><input maxLength={300} value={form.tags || ''} onChange={e => set('tags', e.target.value)} /></Field>
        <Field label="Contenido" full><textarea rows={14} maxLength={50000} value={form.body || ''} onChange={e => set('body', e.target.value)} /></Field>
        <small className="help full">Admite listas numeradas (1. 2. 3.) y **negrita**.</small>
        <div className="full row end"><button>Guardar</button></div>
      </form>
    </Modal>}
  </Page>
}
