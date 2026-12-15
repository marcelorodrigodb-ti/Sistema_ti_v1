// Mesa de ayuda. Rutas: #/tickets (lista), #/tickets/<id> (ficha con el hilo) y #/tickets/categorias (solo TI).
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Clock, Lock, MessageSquare, Plus, Tag, Trash2, User } from 'lucide-react'
import { api } from '../api.js'
import Crud from '../Crud.jsx'
import { Page, Table, Modal, Field, Select, useData, run } from '../ui.jsx'
import { confirmDialog } from '../system.jsx'

const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s
const when = v => v ? new Date(v).toLocaleString('es', { dateStyle: 'short', timeStyle: 'short' }) : ''
const opts = list => list.map(v => ({ id: v, text: cap(v) }))
const STATUS = { nuevo: '#3b82f6', 'en proceso': '#f59e0b', pendiente: '#a855f7', resuelto: '#22c55e', cerrado: '#64748b' }
const PRIORITY = { baja: '#64748b', media: '#3b82f6', alta: '#f59e0b', critica: '#ef4444' }
const OPEN = ['nuevo', 'en proceso', 'pendiente']

const Pill = ({ value, colors }) => <span className="hd-pill" style={{ '--c': colors[value] || '#64748b' }}>{cap(value)}</span>

// Plazo del ticket: vence, vencido o resuelto a tiempo.
function Due({ t }) {
  if (!OPEN.includes(t.status)) return <span className="muted">—</span>
  return <span className={t.overdue ? 'hd-late' : 'muted'}><Clock size={13} /> {t.overdue ? 'Vencido ' : 'Vence '}{when(t.due_at)}</span>
}

function NewTicket({ meta, staff, onClose, onDone }) {
  const [people] = useData(staff ? '/people/options' : '/helpdesk/meta')
  const [assets] = useData(staff ? '/assets/options' : '/helpdesk/meta')
  const [form, setForm] = useState({ title: '', description: '', kind: 'incidente', priority: 'media', channel: 'web', tags: '' })
  const set = (k, v) => setForm(s => ({ ...s, [k]: v }))
  const save = e => {
    e.preventDefault()
    run(async () => { const r = await api('/helpdesk', { method: 'POST', body: form }); onDone(r.id) })
  }
  return <Modal title="Nuevo ticket" onClose={onClose} wide>
    <form className="grid" onSubmit={save}>
      <Field label="Asunto *" full><input required maxLength={200} autoFocus value={form.title} onChange={e => set('title', e.target.value)} /></Field>
      <Field label="Tipo"><Select clearable={false} value={form.kind} options={opts(meta.kinds)} onChange={v => set('kind', v)} /></Field>
      <Field label="Prioridad"><Select clearable={false} value={form.priority} options={opts(meta.priorities)} onChange={v => set('priority', v)} /></Field>
      <Field label="Categoría"><Select value={form.category_id} options={meta.categories.map(c => ({ id: c.id, text: c.name }))} onChange={v => set('category_id', v)} /></Field>
      {staff && <Field label="Solicitante *"><Select required value={form.requester_id} options={people} onChange={v => set('requester_id', v)} /></Field>}
      {staff && <Field label="Equipo"><Select value={form.asset_id} options={assets} onChange={v => set('asset_id', v)} /></Field>}
      {staff && <Field label="Responsable"><Select value={form.assignee_id} options={meta.agents.map(a => ({ id: a.id, text: a.name }))} onChange={v => set('assignee_id', v)} /></Field>}
      {staff && <Field label="Canal"><Select clearable={false} value={form.channel} options={opts(meta.channels)} onChange={v => set('channel', v)} /></Field>}
      {staff && <Field label="Etiquetas (separadas por coma)"><input value={form.tags} onChange={e => set('tags', e.target.value)} /></Field>}
      <Field label="Descripción" full><textarea rows={6} maxLength={5000} placeholder="Cuente qué ocurre, desde cuándo y a quién afecta" value={form.description} onChange={e => set('description', e.target.value)} /></Field>
      <div className="full row end"><button>Crear ticket</button></div>
    </form>
  </Modal>
}

// Estado de la lectura del correo y guía de configuración (solo administrador).
function MailPanel({ onClose, onDone }) {
  const [st, setSt] = useState(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => api('/helpdesk-mail').then(setSt).catch(() => {}), [])
  useEffect(() => { load() }, [load])
  const check = () => { setBusy(true); run(async () => { const r = await api('/helpdesk-mail/check', { method: 'POST' }); await load(); onDone(); return r }).finally(() => setBusy(false)) }
  if (!st) return null
  return <Modal title="Tickets por correo" onClose={onClose} wide>
    <div className="mail-state">
      <span className={'hd-pill'} style={{ '--c': !st.configured ? '#64748b' : st.last_error ? '#ef4444' : '#22c55e' }}>{!st.configured ? 'Sin configurar' : st.last_error ? 'Con error' : 'Conectado'}</span>
      {st.configured && <span className="muted">Buzón: <b>{st.mailbox}</b> · se revisa cada {st.every} s</span>}
    </div>
    {st.last_error && <p className="hd-late mail-error">{st.last_error}</p>}
    {st.configured && <dl className="hd-dl mail-dl"><dt>Última revisión</dt><dd>{st.last_run ? when(st.last_run) : '—'}</dd><dt>Tickets creados</dt><dd>{st.created}</dd>
      <dt>Respuestas agregadas</dt><dd>{st.replied}</dd><dt>Remitentes no autorizados</dt><dd>{st.skipped}</dd>
      <dt>Respuestas enviadas por correo</dt><dd>{st.replies ? st.sent : 'Desactivado'}</dd></dl>}
    {st.configured && <div className="row end"><button disabled={busy} onClick={check}>Revisar ahora</button></div>}
    <details open={!st.configured}><summary>Cómo configurarlo</summary>
      <ol className="mail-steps">
        <li>En <b>Microsoft Entra</b> (portal.azure.com) cree un <b>Registro de aplicación</b> y copie el <i>ID de inquilino</i> y el <i>ID de aplicación</i>.</li>
        <li>En <b>Certificados y secretos</b> cree un secreto de cliente y copie su valor.</li>
        <li>En <b>Permisos de API → Microsoft Graph → Permisos de aplicación</b> agregue <code>Mail.ReadWrite</code> (y <code>Mail.Send</code> si quiere acuse de recibo) y otorgue el consentimiento de administrador.</li>
        <li>Restrinja la aplicación solo al buzón de soporte con una <i>Application Access Policy</i> de Exchange Online.</li>
        <li>En el archivo <code>.env</code> del servidor agregue las líneas de abajo y reinicie el servicio.</li>
      </ol>
      <pre className="mail-env">{`MAIL_TENANT_ID=...
MAIL_CLIENT_ID=...
MAIL_CLIENT_SECRET=...
MAIL_MAILBOX=soporte@suempresa.cl
# Opcionales
MAIL_ALLOWED_DOMAINS=suempresa.cl
MAIL_POLL_SECONDS=120
MAIL_ACK=1
MAIL_REPLIES=1`}</pre>
      <p className="muted">Solo se crean tickets de remitentes que estén en <b>Personas</b> (por su correo) o de los dominios permitidos; el resto queda sin leer en el buzón. Una respuesta cuyo asunto lleva <code>[#12]</code> se agrega al ticket 12. Los correos automáticos y rebotes se ignoran. Con <code>MAIL_REPLIES=1</code>, las respuestas públicas de TI y la solución también salen por correo a quien solicitó (nunca las notas internas); necesita el permiso <code>Mail.Send</code>.</p>
    </details>
  </Modal>
}

function List({ user, meta, staff, reload, rows }) {
  const [view, setView] = useState('open')
  const [q, setQ] = useState(''), [priority, setPriority] = useState(''), [category, setCategory] = useState(''), [agent, setAgent] = useState('')
  const [creating, setCreating] = useState(false)
  const [mail, setMail] = useState(false)
  const views = staff
    ? [['mine', 'Mis tickets', t => t.assignee_id === user.id && OPEN.includes(t.status)], ['free', 'Sin asignar', t => !t.assignee_id && OPEN.includes(t.status)],
      ['open', 'Abiertos', t => OPEN.includes(t.status)], ['done', 'Resueltos', t => ['resuelto', 'cerrado'].includes(t.status)], ['all', 'Todos', () => true]]
    : [['open', 'Abiertos', t => OPEN.includes(t.status)], ['done', 'Resueltos', t => ['resuelto', 'cerrado'].includes(t.status)], ['all', 'Todos', () => true]]
  const current = views.find(v => v[0] === view) || views[0]
  const needle = q.trim().toLowerCase()
  const shown = rows.filter(t => current[2](t) && (!priority || t.priority === priority) && (!category || t.category_id === category) && (!agent || t.assignee_id === agent)
    && (!needle || [t.number, t.title, t.requester, t.asset, t.category, ...(t.tags || [])].join(' ').toLowerCase().includes(needle)))
  const late = rows.filter(t => t.overdue).length

  return <Page title="Tickets" actions={<>
    {user.role === 'admin' && <button className="ghost" onClick={() => setMail(true)}>Correo</button>}
    {staff && <a className="btn ghost" href="#/tickets/categorias">Categorías</a>}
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
      {staff && <Select placeholder="Responsable" value={agent} options={meta.agents.map(a => ({ id: a.id, text: a.name }))} onChange={v => setAgent(v || '')} />}
    </div>
    <Table empty="No hay tickets en esta vista" head={['N°', 'Asunto', 'Solicitante', 'Prioridad', 'Estado', staff ? 'Responsable' : 'Categoría', 'Plazo', 'Actualizado']}
      rows={shown.map(t => ({
        key: t.id, cls: t.overdue ? 'low-stock click' : 'click', onClick: () => { location.hash = '#/tickets/' + t.id },
        cells: [<b>#{t.number}</b>, <div className="hd-title"><a href={'#/tickets/' + t.id}>{t.title}</a>
          {(t.tags || []).length > 0 && <div className="hd-tags">{t.tags.map(x => <i key={x}>{x}</i>)}</div>}</div>,
        t.requester, <Pill value={t.priority} colors={PRIORITY} />, <Pill value={t.status} colors={STATUS} />,
        staff ? (t.assignee || <span className="muted">Sin asignar</span>) : t.category, <Due t={t} />, <span className="muted">{when(t.updated_at)}</span>] }))} />
    {mail && <MailPanel onClose={() => setMail(false)} onDone={reload} />}
    {creating && <NewTicket meta={meta} staff={staff} onClose={() => setCreating(false)} onDone={id => { setCreating(false); reload(); location.hash = '#/tickets/' + id }} />}
  </Page>
}

// Una línea del hilo: respuesta, nota interna, solución o cambio.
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

function Detail({ id, user, meta, staff, onChange }) {
  const [data, setData] = useState(null)
  const [internal, setInternal] = useState(false)
  const [body, setBody] = useState('')
  const [resolve, setResolve] = useState(null)
  const [tagText, setTagText] = useState('')
  const [people] = useData(staff ? '/people/options' : '/helpdesk/meta')
  const [assets] = useData(staff ? '/assets/options' : '/helpdesk/meta')
  const load = useCallback(() => api('/helpdesk/' + id).then(d => { setData(d); setTagText((d.ticket.tags || []).join(', ')) }).catch(e => { run(async () => { throw e }); location.hash = '#/tickets' }), [id])
  useEffect(() => { load() }, [load])
  if (!data) return <p className="muted">Cargando…</p>
  const { ticket: t, events } = data
  const closed = t.status === 'cerrado'
  const patch = (changes, then) => run(async () => { await api('/helpdesk/' + id, { method: 'PUT', body: changes }); await load(); onChange(); then?.() })
  const send = e => {
    e.preventDefault()
    run(async () => { await api(`/helpdesk/${id}/reply`, { method: 'POST', body: { body, internal } }); setBody(''); await load(); onChange() })
  }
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

      {!closed && <form className="hd-reply card" onSubmit={send}>
        {staff && <div className="hd-reply-tabs">
          <button type="button" className={'ghost' + (!internal ? ' on' : '')} onClick={() => setInternal(false)}><MessageSquare size={14} /> Responder</button>
          <button type="button" className={'ghost' + (internal ? ' on' : '')} onClick={() => setInternal(true)}><Lock size={14} /> Nota interna</button>
        </div>}
        <textarea required rows={4} maxLength={5000} value={body} onChange={e => setBody(e.target.value)}
          placeholder={internal ? 'Solo la ve el equipo de TI' : staff ? 'Respuesta para quien solicita' : 'Escriba su mensaje'} />
        <div className="row end"><button className="write">{internal ? 'Guardar nota' : 'Enviar'}</button></div>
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
        {side('Responsable', <Select placeholder="Sin asignar" value={t.assignee_id} options={meta.agents.map(a => ({ id: a.id, text: a.name }))} onChange={v => patch({ assignee_id: v || null })} />)}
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
      {user.role === 'admin' && !user.readonly && <button className="ghost danger write hd-del" onClick={remove}><Trash2 size={15} /> Eliminar ticket</button>}
    </aside>

    {resolve !== null && <Modal title={`Resolver #${t.number}`} onClose={() => setResolve(null)}>
      <form className="grid" onSubmit={e => { e.preventDefault(); patch({ status: 'resuelto', solution: resolve }, () => setResolve(null)) }}>
        <Field label="Solución aplicada *" full><textarea required rows={5} maxLength={5000} autoFocus value={resolve} onChange={e => setResolve(e.target.value)} placeholder="Qué se hizo para resolverlo" /></Field>
        <div className="full row end"><button>Marcar como resuelto</button></div>
      </form>
    </Modal>}
  </div>
}

export default function Tickets({ arg, user, entities }) {
  const staff = ['admin', 'ti'].includes(user.role)
  const [meta, setMeta] = useState(null)
  const [rows, setRows] = useState([])
  const reload = useCallback(() => api('/helpdesk').then(setRows).catch(() => {}), [])
  useEffect(() => { api('/helpdesk/meta').then(setMeta).catch(() => {}); reload() }, [reload])
  // Las categorías pueden cambiar al volver de su mantenedor.
  useEffect(() => { if (arg !== 'categorias') api('/helpdesk/meta').then(setMeta).catch(() => {}) }, [arg])
  if (!meta) return <p className="muted">Cargando…</p>
  if (arg === 'categorias' && staff) return <>
    <a className="hd-back" href="#/tickets"><ArrowLeft size={15} /> Tickets</a>
    <Crud name="ticket_categories" def={entities.ticket_categories} user={user} embedded newLabel="Nueva categoría" />
  </>
  if (arg && /^\d+$/.test(arg)) return <Detail key={arg} id={arg} user={user} meta={meta} staff={staff} onChange={reload} />
  return <List user={user} meta={meta} staff={staff} rows={rows} reload={reload} />
}
