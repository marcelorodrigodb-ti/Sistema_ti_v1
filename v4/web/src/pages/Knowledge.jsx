// Base de conocimiento (estilo GLPI): categorías en árbol, destacados, estados, vigencia, «¿te sirvió?», historial.
import React, { useEffect, useMemo, useState } from 'react'
import { Plus, Search, Globe, Lock, Building2, Star, Eye, ThumbsUp, ThumbsDown, History, LifeBuoy, FolderTree } from 'lucide-react'
import { api } from '../api.js'
import { confirmDialog, notify, DateInput } from '../system.jsx'
import { Page, Modal, Field, Select, useData, run, fmtDate } from '../ui.jsx'
import { ActaBody } from '../actaText.jsx'

// Visibilidad de un artículo y su icono.
const VIS = { publica: ['Pública', Globe], area: ['Área', Building2], yo: ['Solo yo', Lock] }
// Estados con su etiqueta.
const STATUS = { publicado: ['Publicado', 'tag disponible'], borrador: ['Borrador', 'tag sign'], archivado: ['Archivado', 'tag baja'] }
// Órdenes disponibles.
const SORTS = [['relevancia', 'Relevancia'], ['recientes', 'Más recientes'], ['leidos', 'Más leídos'], ['utiles', 'Mejor valorados']]
// Artículo en blanco.
const EMPTY = { title: '', summary: '', category_id: '', status: 'publicado', visibility: 'yo', area_id: '', valid_from: '', valid_until: '', featured: false, tags: '', body: '' }
// Texto sin tildes y en minúsculas para buscar.
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
// Porcentaje de votos «me sirvió».
const pct = a => a.helpful + a.not_helpful ? Math.round(100 * a.helpful / (a.helpful + a.not_helpful)) : null

// Relevancia: el título pesa más que las etiquetas, el resumen y el contenido.
// Puntaje de relevancia de un artículo para las palabras buscadas (el título pesa más).
const score = (a, words) => words.reduce((t, w) => t + (norm(a.title).includes(w) ? 5 : 0) + (norm(a.tags).includes(w) ? 3 : 0) + (norm(a.summary).includes(w) ? 3 : 0)
  + (norm(a.category).includes(w) ? 2 : 0) + (norm(a.body).includes(w) ? 1 : 0), 0)

// Base de conocimiento: buscador, categorías, artículos, editor, versiones y votos.
export default function Knowledge({ arg }) {
  const [data, load] = useData('/articles', { rows: [], areas: [], categories: [] })
  const [search, setSearch] = useState('')
  const [cat, setCat] = useState('')           // '' = todas, 'none' = sin categoría, id = esa categoría y sus subcategorías
  const [status, setStatus] = useState('')
  const [vis, setVis] = useState('')
  const [sort, setSort] = useState('relevancia')
  const [view, setView] = useState(null)
  const [form, setForm] = useState(null)
  const [versions, setVersions] = useState(null)
  const set = (k, v) => setForm(s => ({ ...s, [k]: v }))

  // Desde un ticket: #/articles/<id> abre ese artículo.
  useEffect(() => {
    const id = Number(arg)
    if (!id || !data.rows.length) return
    const a = data.rows.find(x => x.id === id)
    if (a) { a.can_edit && a.status === 'borrador' ? edit(a) : open(a); location.hash = '#/articles' }
  }, [arg, data.rows.length])

  const rows = data.rows
  const count = id => rows.filter(a => (a.category_ids || []).includes(id)).length
  const words = norm(search).split(/\s+/).filter(Boolean)
  const shown = useMemo(() => {
    let list = rows.filter(a => (!cat || (cat === 'none' ? !a.category_id : (a.category_ids || []).includes(cat))) && (!status || a.status === status) && (!vis || a.visibility === vis)
      && (!words.length || words.every(w => norm([a.title, a.summary, a.category, a.tags, a.body, a.area].join(' ')).includes(w))))
    const by = { recientes: (x, y) => String(y.updated_at).localeCompare(String(x.updated_at)), leidos: (x, y) => y.views - x.views, utiles: (x, y) => (pct(y) ?? -1) - (pct(x) ?? -1) || y.helpful - x.helpful }
    if (words.length && sort === 'relevancia') list = list.map(a => [a, score(a, words)]).sort((x, y) => y[1] - x[1] || x[0].title.localeCompare(y[0].title, 'es')).map(x => x[0])
    else if (by[sort]) list = [...list].sort(by[sort])
    return list
  }, [rows, cat, status, vis, search, sort])
  const featured = !words.length && !cat && !status && !vis ? shown.filter(a => a.featured && a.live) : []
  const rest = featured.length ? shown.filter(a => !featured.includes(a)) : shown
  const unsorted = rows.filter(a => !a.category_id).length
  const drafts = rows.filter(a => a.status !== 'publicado').length

  const open = a => { setView(a); api(`/articles/${a.id}/view`, { method: 'POST' }).catch(() => {}) }
  const create = () => setForm({ ...EMPTY, visibility: data.area ? 'area' : 'yo', area_id: data.area || '', category_id: typeof cat === 'number' ? cat : '' })
  const edit = a => { setForm({ ...EMPTY, ...a, category_id: a.category_id || '', area_id: a.area_id || data.area || '', valid_from: a.valid_from || '', valid_until: a.valid_until || '', summary: a.summary || '', tags: a.tags || '', body: a.body || '' }); setView(null) }
  const save = e => {
    e.preventDefault()
    run(async () => { await api(form.id ? '/articles/' + form.id : '/articles', { method: form.id ? 'PUT' : 'POST', body: { ...form, category_id: form.category_id || null } }); setForm(null); load() })
  }
  const remove = async a => {
    if (await confirmDialog(`¿Eliminar «${a.title}»?`, 'Eliminar')) run(async () => { await api('/articles/' + a.id, { method: 'DELETE' }); setView(null); load() })
  }
  const vote = (a, helpful) => run(async () => {
    const r = await api(`/articles/${a.id}/vote`, { method: 'POST', body: { helpful } })
    setView(v => ({ ...v, helpful: r.helpful, not_helpful: r.not_helpful, my_vote: r.my_vote })); load()
  })
  const showVersions = a => run(async () => setVersions({ article: a, list: await api(`/articles/${a.id}/versions`) }))
  const restore = v => run(async () => {
    if (!await confirmDialog(`¿Volver a la versión ${v.version}? La versión actual queda guardada en el historial.`, 'Restaurar')) return
    await api(`/articles/${versions.article.id}/restore/${v.id}`, { method: 'POST' }); setVersions(null); setView(null); notify('Versión restaurada'); load()
  })

  const options = [{ id: 'yo', text: 'Solo yo' }, ...(data.areas.length ? [{ id: 'area', text: 'Un área' }] : []), ...(data.publish ? [{ id: 'publica', text: 'Pública (toda la empresa)' }] : [])]
  const depth = c => c.path.split(' / ').length - 1
  const card = a => {
    const [vl, VIcon] = VIS[a.visibility], p = pct(a)
    return <button type="button" key={a.id} className={'kbc' + (a.live ? '' : ' off')} onClick={() => open(a)}>
      <span className="kbc-head"><b>{a.featured && <Star size={14} className="kbc-star" />}{a.title}</b>{a.status !== 'publicado' && <em className={STATUS[a.status][1]}>{STATUS[a.status][0]}</em>}</span>
      {a.summary ? <span className="kbc-sum">{a.summary}</span> : a.body && <span className="kbc-sum">{a.body.replace(/\s+/g, ' ').slice(0, 140)}</span>}
      <span className="kbc-meta">
        {a.category && <em className="tag"><FolderTree size={11} /> {a.category}</em>}
        <span><VIcon size={12} /> {a.visibility === 'area' ? a.area || vl : vl}</span>
        <span><Eye size={12} /> {a.views}</span>
        {p !== null && <span><ThumbsUp size={12} /> {p}%</span>}
        {a.tickets > 0 && <span><LifeBuoy size={12} /> {a.tickets}</span>}
        <span className="muted">{a.author || 'sin autor'} · {fmtDate(a.updated_at)}</span>
      </span>
    </button>
  }

  return <Page title="Base de conocimiento" actions={<button className="write" onClick={create}><Plus size={16} /> Nuevo artículo</button>}>
    <div className="toolbar">
      <div className="search"><Search size={15} /><input placeholder="Buscar en título, resumen, etiquetas o contenido…" value={search} onChange={e => setSearch(e.target.value)} /></div>
      <Select clearable={false} value={sort} options={SORTS.map(([id, text]) => ({ id, text }))} onChange={setSort} />
      <div className="segmented">{[['', 'Todos'], ['publica', 'Públicos'], ['area', 'De área'], ['yo', 'Solo yo']].map(([id, label]) =>
        <button type="button" key={id} className={id === vis ? 'on' : ''} aria-pressed={id === vis} onClick={() => setVis(id)}>{label}</button>)}</div>
      {drafts > 0 && <div className="segmented">{[['', 'Todos los estados'], ['publicado', 'Publicados'], ['borrador', 'Borradores'], ['archivado', 'Archivados']].map(([id, label]) =>
        <button type="button" key={id} className={id === status ? 'on' : ''} aria-pressed={id === status} onClick={() => setStatus(id)}>{label}</button>)}</div>}
    </div>
    <div className="kb2">
      <aside className="kb2-tree card">
        <h3><FolderTree size={15} /> Categorías</h3>
        <button type="button" className={!cat ? 'on' : ''} onClick={() => setCat('')}>Todas <span>{rows.length}</span></button>
        {data.categories.map(c => <button type="button" key={c.id} className={cat === c.id ? 'on' : ''} style={{ paddingLeft: 10 + depth(c) * 14 }} onClick={() => setCat(c.id)}>{c.name} <span>{count(c.id)}</span></button>)}
        {unsorted > 0 && data.categories.length > 0 && <button type="button" className={cat === 'none' ? 'on' : ''} onClick={() => setCat('none')}>Sin categoría <span>{unsorted}</span></button>}
      </aside>
      <div className="kb2-list">
        <div className="kb2-cats"><Select placeholder="Todas las categorías" value={cat === 'none' ? '' : cat} options={data.categories.map(c => ({ id: c.id, text: c.path }))} onChange={v => setCat(v || '')} /></div>
        {featured.length > 0 && <><h3 className="kb2-h"><Star size={15} /> Destacados</h3><div className="kb2-grid">{featured.map(card)}</div>{rest.length > 0 && <h3 className="kb2-h">Artículos</h3>}</>}
        {!shown.length && <div className="card muted">{rows.length ? 'Nada coincide con la búsqueda o los filtros.' : 'Aún no hay artículos.'}</div>}
        <div className="kb2-grid">{rest.map(card)}</div>
      </div>
    </div>

    {view && <Modal wide title={view.title} onClose={() => setView(null)}>
      <p className="muted kb-meta">{view.category && <em className="tag">{view.category}</em>} {STATUS[view.status][0] !== 'Publicado' && <em className={STATUS[view.status][1]}>{STATUS[view.status][0]}</em>}
        {VIS[view.visibility][0] === 'Área' ? view.area || 'Área' : VIS[view.visibility][0]} · {view.author || 'sin autor'} · actualizado el {fmtDate(view.updated_at)} · <Eye size={12} /> {view.views} lecturas
        {(view.valid_from || view.valid_until) && <> · visible {view.valid_from && `desde ${fmtDate(view.valid_from)} `}{view.valid_until && `hasta ${fmtDate(view.valid_until)}`}</>}</p>
      {view.summary && <p className="kb-summary">{view.summary}</p>}
      <div className="kb-body">{view.body ? <ActaBody lines={view.body.split(/\r?\n/)} /> : <p className="muted">Sin contenido.</p>}</div>
      {view.tags && <p className="kb-tags">{view.tags.split(',').filter(t => t.trim()).map(t => <em key={t} className="kb-tag">#{t.trim()}</em>)}</p>}
      {view.live && !view.own && <div className="kb-vote"><span>¿Te sirvió este artículo?</span>
        <button type="button" className={'ghost' + (view.my_vote === true ? ' on' : '')} onClick={() => vote(view, true)}><ThumbsUp size={15} /> Sí ({view.helpful})</button>
        <button type="button" className={'ghost' + (view.my_vote === false ? ' on' : '')} onClick={() => vote(view, false)}><ThumbsDown size={15} /> No ({view.not_helpful})</button></div>}
      {view.tickets > 0 && <p className="muted"><LifeBuoy size={13} /> Se usó en {view.tickets} ticket{view.tickets === 1 ? '' : 's'}.</p>}
      {view.can_edit && <div className="row end write">
        <button className="ghost" onClick={() => showVersions(view)}><History size={15} /> Historial</button>
        <button className="ghost danger" onClick={() => remove(view)}>Eliminar</button>
        <button onClick={() => edit(view)}>Editar</button>
      </div>}
    </Modal>}

    {form && <Modal wide title={form.id ? 'Editar artículo' : 'Nuevo artículo'} onClose={() => setForm(null)}>
      <form className="grid" onSubmit={save}>
        <Field label="Título *" full><input required maxLength={200} value={form.title} onChange={e => set('title', e.target.value)} /></Field>
        <Field label="Resumen (aparece en la lista)" full><input maxLength={400} value={form.summary} onChange={e => set('summary', e.target.value)} /></Field>
        <Field label="Categoría"><Select value={form.category_id} options={data.categories.map(c => ({ id: c.id, text: c.path }))} onChange={v => set('category_id', v || '')} /></Field>
        <Field label="Estado"><Select clearable={false} value={form.status} options={Object.entries(STATUS).map(([id, [text]]) => ({ id, text }))} onChange={v => set('status', v)} /></Field>
        <Field label="¿Quién lo puede ver?"><Select clearable={false} value={form.visibility} options={options} onChange={v => set('visibility', v)} /></Field>
        {form.visibility === 'area'
          ? <Field label="Área *"><Select required value={form.area_id} options={data.areas.map(a => ({ id: a.id, text: a.name }))} onChange={v => set('area_id', v)} /></Field> : <div />}
        <Field label="Visible desde (opcional)"><DateInput value={form.valid_from} onChange={v => set('valid_from', v)} /></Field>
        <Field label="Visible hasta (opcional)"><DateInput value={form.valid_until} onChange={v => set('valid_until', v)} /></Field>
        <Field label="Etiquetas (separadas por coma)" full><input maxLength={300} value={form.tags} onChange={e => set('tags', e.target.value)} /></Field>
        {data.publish && <label className="check full"><input type="checkbox" checked={form.featured} onChange={e => set('featured', e.target.checked)} /> Destacado (aparece primero en la lista)</label>}
        <Field label="Contenido" full><textarea rows={14} maxLength={50000} value={form.body} onChange={e => set('body', e.target.value)} /></Field>
        <small className="help full">Admite listas numeradas (1. 2. 3.) y **negrita**. Un borrador solo lo ve su autor; fuera de las fechas de vigencia el artículo se oculta.</small>
        <div className="full row end"><button>Guardar</button></div>
      </form>
    </Modal>}

    {versions && <Modal title={`Historial · ${versions.article.title}`} onClose={() => setVersions(null)}>
      {!versions.list.length ? <p className="muted">Aún no hay versiones anteriores: se guardan cuando cambia el título, el resumen o el contenido.</p>
        : versions.list.map(v => <div key={v.id} className="kb-ver"><div><b>Versión {v.version}</b> · {v.changed_by || '—'} · {fmtDate(v.at)}<br /><small className="muted">{v.title}</small></div>
          <button className="ghost write" onClick={() => restore(v)}>Restaurar</button></div>)}
    </Modal>}
  </Page>
}
