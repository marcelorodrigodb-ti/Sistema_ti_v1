// Mesa de ayuda. Rutas: #/tickets (lista) y #/tickets/<id> (ficha con el hilo).
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowLeft, BookOpen, Clock, Lock, MessageSquare, Plus, Search, Tag, Trash2, User } from 'lucide-react'
import { api } from '../api.js'
import { Page, Table, Modal, Field, Select, useData, run } from '../ui.jsx'
import { confirmDialog, notify } from '../system.jsx'
import Attachments, { FileButton, uploadFiles, pasted } from './Attachments.jsx'

// Primera letra en mayúscula.
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s
// Fecha y hora legible.
const when = v => v ? new Date(v).toLocaleString('es', { dateStyle: 'short', timeStyle: 'short' }) : ''
// Convierte una lista a opciones de combo.
const opts = list => list.map(v => ({ id: v, text: cap(v) }))
// Color de cada estado.
const STATUS = { nuevo: '#3b82f6', 'en proceso': '#f59e0b', pendiente: '#a855f7', resuelto: '#22c55e', cerrado: '#64748b' }
// Color de cada prioridad.
const PRIORITY = { baja: '#64748b', media: '#3b82f6', alta: '#f59e0b', critica: '#ef4444' }
// Estados abiertos.
const OPEN = ['nuevo', 'en proceso', 'pendiente']

// Con un grupo elegido, solo se ofrecen sus integrantes como responsables.
// Agentes que pueden atender un grupo.
const agentsOf = (meta, group) => { const g = meta.groups.find(x => x.id === group); return (g ? meta.agents.filter(a => g.members.includes(a.id)) : meta.agents).map(a => ({ id: a.id, text: a.name })) }

// Etiqueta de color para estado y prioridad.
const Pill = ({ value, colors }) => <span className="hd-pill" style={{ '--c': colors[value] || '#64748b' }}>{cap(value)}</span>

// Plazo del ticket: vence, vencido o resuelto a tiempo.
// Plazo del ticket: cuánto falta o cuánto lleva vencido.
function Due({ t }) {
  if (!OPEN.includes(t.status)) return <span className="muted">—</span>
  return <span className={t.overdue ? 'hd-late' : 'muted'}><Clock size={13} /> {t.overdue ? 'Vencido ' : 'Vence '}{when(t.due_at)}</span>
}

// Formulario de ticket nuevo (con adjuntos).
function NewTicket({ meta, staff, onClose, onDone }) {
  const [people] = useData(staff ? '/people/options' : '/helpdesk/meta')
  const [assets] = useData(staff ? '/assets/options' : '/helpdesk/meta')
  const [form, setForm] = useState({ title: '', description: '', kind: 'incidente', priority: 'media', channel: 'web', tags: '' })
  const set = (k, v) => setForm(s => ({ ...s, [k]: v }))
  const [files, setFiles] = useState([])
  const add = more => setFiles(f => [...f, ...more])
  const save = e => {
    e.preventDefault()
    run(async () => {
      const r = await api('/helpdesk', { method: 'POST', body: form })
      // El ticket ya existe: si un archivo falla, se abre igual y se avisa.
      try { await uploadFiles(r.id, files) } finally { onDone(r.id) }
    })
  }
  return <Modal title="Nuevo ticket" onClose={onClose} wide>
    <form className="grid" onSubmit={save}>
      <Field label="Asunto *" full><input required maxLength={200} autoFocus value={form.title} onChange={e => set('title', e.target.value)} /></Field>
      <Field label="Tipo"><Select clearable={false} value={form.kind} options={opts(meta.kinds)} onChange={v => set('kind', v)} /></Field>
      <Field label="Prioridad"><Select clearable={false} value={form.priority} options={opts(meta.priorities)} onChange={v => set('priority', v)} /></Field>
      <Field label="Categoría"><Select value={form.category_id} options={meta.categories.map(c => ({ id: c.id, text: c.name }))} onChange={v => set('category_id', v)} /></Field>
      {staff && <Field label="Solicitante *"><Select required value={form.requester_id} options={people} onChange={v => set('requester_id', v)} /></Field>}
      {staff && <Field label="Equipo"><Select value={form.asset_id} options={assets} onChange={v => set('asset_id', v)} /></Field>}
      {staff && <Field label="Grupo"><Select value={form.group_id} options={meta.groups.map(g => ({ id: g.id, text: g.name }))}
        onChange={v => setForm(s => ({ ...s, group_id: v, assignee_id: agentsOf(meta, v).some(a => a.id === s.assignee_id) ? s.assignee_id : null }))} /></Field>}
      {staff && <Field label="Responsable"><Select value={form.assignee_id} options={agentsOf(meta, form.group_id)} onChange={v => set('assignee_id', v)} /></Field>}
      {staff && <Field label="Canal"><Select clearable={false} value={form.channel} options={opts(meta.channels)} onChange={v => set('channel', v)} /></Field>}
      {staff && <Field label="Etiquetas (separadas por coma)"><input value={form.tags} onChange={e => set('tags', e.target.value)} /></Field>}
      <Field label="Descripción" full><textarea rows={6} maxLength={5000} placeholder="Cuente qué ocurre, desde cuándo y a quién afecta" value={form.description} onChange={e => set('description', e.target.value)} onPaste={e => add(pasted(e))} /></Field>
      <div className="full row wrap"><FileButton label="Adjuntar archivos" onFiles={add} />
        {files.map((f, i) => <button type="button" key={i} className="ghost hd-chosen" data-tip="Quitar" onClick={() => setFiles(l => l.filter((_, n) => n !== i))}>{f.name || 'captura.png'} ×</button>)}</div>
      <div className="full row end"><button>Crear ticket</button></div>
    </form>
  </Modal>
}

// Lista de tickets con filtros y búsqueda.
function List({ user, meta, staff, reload, rows }) {
  const [view, setView] = useState('open')
  const [q, setQ] = useState(''), [priority, setPriority] = useState(''), [category, setCategory] = useState(''), [agent, setAgent] = useState(''), [group, setGroup] = useState('')
  const [creating, setCreating] = useState(false)
  const views = staff
    ? [['mine', 'Mis tickets', t => t.assignee_id === user.id && OPEN.includes(t.status)], ['free', 'Sin asignar', t => !t.assignee_id && OPEN.includes(t.status)],
      ...(meta.my_groups.length ? [['groups', 'Mis grupos', t => meta.my_groups.includes(t.group_id) && OPEN.includes(t.status)]] : []),
      ['open', 'Abiertos', t => OPEN.includes(t.status)], ['done', 'Resueltos', t => ['resuelto', 'cerrado'].includes(t.status)], ['all', 'Todos', () => true]]
    : [['open', 'Abiertos', t => OPEN.includes(t.status)], ['done', 'Resueltos', t => ['resuelto', 'cerrado'].includes(t.status)], ['all', 'Todos', () => true]]
  const current = views.find(v => v[0] === view) || views[0]
  const needle = q.trim().toLowerCase()
  const shown = rows.filter(t => current[2](t) && (!priority || t.priority === priority) && (!category || t.category_id === category || (t.category_ids || []).includes(category)) && (!agent || t.assignee_id === agent) && (!group || t.group_id === group)
    && (!needle || [t.number, t.title, t.requester, t.asset, t.category, ...(t.tags || [])].join(' ').toLowerCase().includes(needle)))
  const late = rows.filter(t => t.overdue).length

  return <Page title="Tickets" actions={<>
    <button className="write" onClick={() => setCreating(true)}><Plus size={16} /> Nuevo ticket</button></>}>
    <div className="hd-views">
      {views.map(([id, name, fn]) => <button key={id} className={'ghost' + (current[0] === id ? ' on' : '')} onClick={() => setView(id)}>
        {name}<em>{rows.filter(fn).length}</em></button>)}
      {staff && late > 0 && <span className="hd-late hd-alert"><Clock size={14} /> {late} vencidos</span>}
    </div>
    <div className="hd-filters">
      <input type="search" placeholder="Buscar por número, asunto, persona, equipo o etiqueta…" value={q} onChange={e => setQ(e.target.value)} />
      <Select placeholder="Prioridad" value={priority} options={opts(meta.priorities)} onChange={v => setPriority(v || '')} />
      <Select placeholder="Categoría" value={category} options={meta.categories.map(c => ({ id: c.id, text: c.name }))} onChange={v => setCategory(v || '')} />
      {staff && meta.groups.length > 0 && <Select placeholder="Grupo" value={group} options={meta.groups.map(g => ({ id: g.id, text: g.name }))} onChange={v => setGroup(v || '')} />}
      {staff && <Select placeholder="Responsable" value={agent} options={meta.agents.map(a => ({ id: a.id, text: a.name }))} onChange={v => setAgent(v || '')} />}
    </div>
    <Table empty="No hay tickets en esta vista" head={['N°', 'Asunto', 'Solicitante', 'Prioridad', 'Estado', staff ? 'Responsable' : 'Categoría', 'Plazo', 'Actualizado']}
      rows={shown.map(t => ({
        key: t.id, cls: t.overdue ? 'low-stock click' : 'click', onClick: () => { location.hash = '#/tickets/' + t.id },
        cells: [<b>#{t.number}</b>, <div className="hd-title"><a href={'#/tickets/' + t.id}>{t.title}</a>
          {(t.tags || []).length > 0 && <div className="hd-tags">{t.tags.map(x => <i key={x}>{x}</i>)}</div>}</div>,
        t.requester, <Pill value={t.priority} colors={PRIORITY} />, <Pill value={t.status} colors={STATUS} />,
        staff ? <>{t.assignee || <span className="muted">Sin asignar</span>}{t.group_name && <div className="muted hd-group">{t.group_name}</div>}</> : t.category, <Due t={t} />, <span className="muted">{when(t.updated_at)}</span>] }))} />
    {creating && <NewTicket meta={meta} staff={staff} onClose={() => setCreating(false)} onDone={id => { setCreating(false); reload(); location.hash = '#/tickets/' + id }} />}
  </Page>
}

// Una línea del hilo: respuesta, nota interna, solución o cambio.
// Un mensaje del hilo del ticket.
function Entry({ e, me }) {
  if (e.kind === 'creación') return <div className="hd-sys"><MessageSquare size={13} /> Ticket creado por <b>{e.author}</b> · {when(e.at)}</div>
  if (e.kind === 'cambio') {
    const m = e.meta || {}
    return <div className="hd-sys">{e.internal && <Lock size={13} />} <b>{e.author}</b> cambió {String(m.name || m.field || '').toLowerCase()}: {m.before ? cap(String(m.before)) : '—'} → <b>{m.after ? cap(String(m.after)) : '—'}</b> · {when(e.at)}</div>
  }
  const cls = e.kind === 'nota' ? 'note' : e.kind === 'solución' ? 'solution' : e.author === me ? 'mine' : ''
  return <div className={'hd-msg ' + cls}>
    <header><b>{e.author}</b>{e.kind === 'nota' && <span><Lock size={12} /> Nota interna</span>}{e.kind === 'solución' && <span>Solución</span>}<time>{when(e.at)}</time></header>
    <p>{e.body}</p>
  </div>
}

// Ficha del ticket: hilo, respuestas, notas internas, cambios de estado y sugerencia de artículos.
function Detail({ id, user, meta, staff, onChange }) {
  const [data, setData] = useState(null)
  const [internal, setInternal] = useState(false)
  const [body, setBody] = useState('')
  const [resolve, setResolve] = useState(null)
  const [pick, setPick] = useState(null) // buscador de artículos de la base de conocimiento
  const [tagText, setTagText] = useState('')
  const [people] = useData(staff ? '/people/options' : '/helpdesk/meta')
  const [assets] = useData(staff ? '/assets/options' : '/helpdesk/meta')
  const load = useCallback(() => api('/helpdesk/' + id).then(d => { setData(d); setTagText((d.ticket.tags || []).join(', ')) }).catch(e => { run(async () => { throw e }); location.hash = '#/tickets' }), [id])
  useEffect(() => { load() }, [load])
  if (!data) return <p className="muted">Cargando…</p>
  const { ticket: t, events, files, articles = [] } = data
  const closed = t.status === 'cerrado'
  const patch = (changes, then) => run(async () => { await api('/helpdesk/' + id, { method: 'PUT', body: changes }); await load(); onChange(); then?.() })
  const send = e => {
    e.preventDefault()
    run(async () => { await api(`/helpdesk/${id}/reply`, { method: 'POST', body: { body, internal } }); setBody(''); await load(); onChange() })
  }
  const findArticles = q => run(async () => setPick({ q, list: await api('/helpdesk-articles?q=' + encodeURIComponent(q)) }))
  const useArticle = a => run(async () => {
    setBody(b => b.trim() ? b.trimEnd() + '\n\n' + a.body : a.body || a.title)
    await api(`/helpdesk-articles/${a.id}/use`, { method: 'POST', body: { ticket_id: Number(id) } })
    setPick(null); await load()
  })
  const makeArticle = () => run(async () => {
    const r = await api('/helpdesk-articles/from-ticket', { method: 'POST', body: { ticket_id: Number(id) } })
    notify('Artículo creado como borrador'); location.hash = '#/articles/' + r.id
  })
  const attach = list => run(async () => { try { await uploadFiles(id, list, staff && internal) } finally { await load(); onChange() } })
  const remove = async () => {
    if (await confirmDialog(`¿Eliminar el ticket #${t.number} y todo su historial? No se puede deshacer.`, 'Eliminar'))
      run(async () => { await api('/helpdesk/' + id, { method: 'DELETE' }); onChange(); location.hash = '#/tickets' })
  }
  const side = (label, control) => <label className="hd-prop"><span>{label}</span>{control}</label>

  return <div className="hd">
    <div className="hd-main">
      <a className="hd-back" href="#/tickets"><ArrowLeft size={15} /> Tickets</a>
      <header className="hd-head">
        <h1><span className="muted">#{t.number}</span> {t.title}</h1>
        <div className="row"><Pill value={t.status} colors={STATUS} /><Pill value={t.priority} colors={PRIORITY} /><span className="hd-pill" style={{ '--c': '#64748b' }}>{cap(t.kind)}</span></div>
        <p className="muted"><User size={13} /> {t.requester || 'Sin solicitante'} · Creado {when(t.created_at)} · Canal: {t.channel}</p>
      </header>

      <div className="hd-thread">
        <div className="hd-msg mine"><header><b>{t.requester}</b><time>{when(t.created_at)}</time></header>
          <p>{t.description || <span className="muted">Sin descripción</span>}</p></div>
        {events.map(e => <Entry key={e.id} e={e} me={user.username} />)}
      </div>

      <Attachments ticket={id} files={files} />

      {!closed && <form className="hd-reply card" onSubmit={send}>
        {staff && <div className="hd-reply-tabs">
          <button type="button" className={'ghost' + (!internal ? ' on' : '')} onClick={() => setInternal(false)}><MessageSquare size={14} /> Responder</button>
          <button type="button" className={'ghost' + (internal ? ' on' : '')} onClick={() => setInternal(true)}><Lock size={14} /> Nota interna</button>
        </div>}
        {staff && meta.replies.length > 0 && <Select placeholder="Usar una respuesta predefinida…" value="" options={meta.replies.map(r => ({ id: r.id, text: r.name }))}
          onChange={v => { const r = meta.replies.find(x => x.id === Number(v)); if (r) setBody(b => b.trim() ? b.trimEnd() + '\n\n' + r.body : r.body) }} />}
        {staff && <div className="row"><button type="button" className="ghost" onClick={() => findArticles('')}><BookOpen size={14} /> Insertar artículo</button></div>}
        <textarea required rows={4} maxLength={5000} value={body} onChange={e => setBody(e.target.value)}
          onPaste={e => { const list = pasted(e); if (list.length) { e.preventDefault(); attach(list) } }}
          placeholder={internal ? 'Solo la ve el equipo de TI' : staff ? 'Respuesta para quien solicita' : 'Escriba su mensaje'} />
        <div className="row end"><FileButton onFiles={attach} label={internal ? 'Adjuntar a nota' : 'Adjuntar'} /><button className="write">{internal ? 'Guardar nota' : 'Enviar'}</button></div>
      </form>}
      {closed && <p className="muted hd-closed">Este ticket está cerrado. Si el problema continúa, abra uno nuevo.</p>}
    </div>

    <aside className="hd-side card">
      <h3>Propiedades</h3>
      {staff ? <>
        {side('Estado', <Select clearable={false} value={t.status} options={opts(meta.statuses)} onChange={v => v === 'resuelto' ? setResolve(t.solution || '') : patch({ status: v })} />)}
        {side('Prioridad', <Select clearable={false} value={t.priority} options={opts(meta.priorities)} onChange={v => patch({ priority: v })} />)}
        {side('Tipo', <Select clearable={false} value={t.kind} options={opts(meta.kinds)} onChange={v => patch({ kind: v })} />)}
        {side('Categoría', <Select value={t.category_id} options={meta.categories.map(c => ({ id: c.id, text: c.name }))} onChange={v => patch({ category_id: v || null })} />)}
        {side('Grupo', <Select placeholder="Sin grupo" value={t.group_id} options={meta.groups.map(g => ({ id: g.id, text: g.name }))} onChange={v => patch({ group_id: v || null })} />)}
        {side('Responsable', <Select placeholder="Sin asignar" value={t.assignee_id} options={agentsOf(meta, t.group_id)} onChange={v => patch({ assignee_id: v || null })} />)}
        {side('Solicitante', <Select clearable={false} value={t.requester_id} options={people} onChange={v => patch({ requester_id: v })} />)}
        {side('Equipo', <Select value={t.asset_id} options={assets} onChange={v => patch({ asset_id: v || null })} />)}
        {side('Etiquetas', <input value={tagText} placeholder="red, impresora…" onChange={e => setTagText(e.target.value)} onBlur={() => tagText !== (t.tags || []).join(', ') && patch({ tags: tagText })}
          onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()} />)}
      </> : <>
        <dl className="hd-dl"><dt>Categoría</dt><dd>{t.category || '—'}</dd><dt>Responsable</dt><dd>{t.assignee || 'Sin asignar'}</dd><dt>Equipo</dt><dd>{t.asset || '—'}</dd></dl>
        {t.status === 'resuelto' && <div className="hd-confirm"><p>TI marcó este ticket como resuelto. ¿Quedó solucionado?</p>
          <div className="row"><button className="write" onClick={() => patch({ status: 'cerrado' })}>Sí, cerrar</button><button className="ghost write" onClick={() => patch({ status: 'en proceso' })}>No, reabrir</button></div></div>}
      </>}
      <dl className="hd-dl"><dt><Clock size={13} /> Plazo</dt><dd><Due t={t} /></dd>
        {t.first_response_at && <><dt>Primera respuesta</dt><dd>{when(t.first_response_at)}</dd></>}
        {t.resolved_at && <><dt>Resuelto</dt><dd>{when(t.resolved_at)}</dd></>}
        {t.solution && <><dt>Solución</dt><dd className="hd-solution">{t.solution}</dd></>}</dl>
      {!staff && (t.tags || []).length > 0 && <div className="hd-tags"><Tag size={13} />{t.tags.map(x => <i key={x}>{x}</i>)}</div>}
      {staff && articles.length > 0 && <dl className="hd-dl"><dt><BookOpen size={13} /> Artículos</dt><dd>{articles.map(a => <div key={a.id}><a href={'#/articles/' + a.id}>{a.title}</a></div>)}</dd></dl>}
      {staff && !user.readonly && <button className="ghost write hd-del" onClick={makeArticle}><BookOpen size={15} /> Crear artículo desde este ticket</button>}
      {user.role === 'admin' && !user.readonly && <button className="ghost danger write hd-del" onClick={remove}><Trash2 size={15} /> Eliminar ticket</button>}
    </aside>

    {pick && <Modal title="Insertar artículo" onClose={() => setPick(null)}>
      <div className="search"><Search size={15} /><input autoFocus placeholder="Buscar en la base de conocimiento…" value={pick.q} onChange={e => findArticles(e.target.value)} /></div>
      {!pick.list.length ? <p className="muted">No hay artículos publicados que coincidan.</p> : pick.list.map(a => <div key={a.id} className="kb-ver">
        <div><b>{a.title}</b>{a.category && <> <em className="tag">{a.category}</em></>}<br /><small className="muted">{a.summary || (a.body || '').replace(/\s+/g, ' ').slice(0, 120)}</small></div>
        <button className="write" onClick={() => useArticle(a)}>Insertar</button></div>)}
    </Modal>}

    {resolve !== null && <Modal title={`Resolver #${t.number}`} onClose={() => setResolve(null)}>
      <form className="grid" onSubmit={e => { e.preventDefault(); patch({ status: 'resuelto', solution: resolve }, () => setResolve(null)) }}>
        <Field label="Solución aplicada *" full><textarea required rows={5} maxLength={5000} autoFocus value={resolve} onChange={e => setResolve(e.target.value)} placeholder="Qué se hizo para resolverlo" /></Field>
        <div className="full row end"><button>Marcar como resuelto</button></div>
      </form>
    </Modal>}
  </div>
}

// Enrutador: lista o ficha según la dirección.
export default function Tickets({ arg, user }) {
  const staff = ['admin', 'ti'].includes(user.role)
  const [meta, setMeta] = useState(null)
  const [rows, setRows] = useState([])
  const reload = useCallback(() => api('/helpdesk').then(setRows).catch(() => {}), [])
  useEffect(() => { api('/helpdesk/meta').then(setMeta).catch(() => {}); reload() }, [reload])
  if (!meta) return <p className="muted">Cargando…</p>
  if (arg && /^\d+$/.test(arg)) return <Detail key={arg} id={arg} user={user} meta={meta} staff={staff} onChange={reload} />
  return <List user={user} meta={meta} staff={staff} rows={rows} reload={reload} />
}
