// Equipos: listado con filtros y exportación, ficha de detalle con trazabilidad y editor.
import React, { useEffect, useRef, useState } from 'react'
import { Plus, Search, Trash2, History, FileSpreadsheet, MoreVertical, Printer } from 'lucide-react'
import { api } from '../api.js'
import { Field, Modal, Select, DateInput, Table, useData, run, fmtDate } from '../ui.jsx'
import { confirmDialog } from '../system.jsx'
import { Attrs } from '../Crud.jsx'
import { PrintLabels } from './Labels.jsx'
import { actaCode, actaDue, actaState, actaMonths } from './Operations.jsx'

// Nombres de los estados de un equipo.
const STATUS = { disponible: 'Disponible', asignado: 'Asignado', reparacion: 'En reparación', baja: 'De baja' }
// Comparador alfabético en español.
const az = (a, b) => a.localeCompare(b, 'es', { sensitivity: 'base', numeric: true })
// Convierte una lista a {id, texto} ordenada para los combos.
const sorted = list => list.map(x => ({ id: x.id, text: x.name })).sort((a, b) => az(a.text, b.text))

// Catálogos que usan la lista y el formulario.
// Hook: carga todos los catálogos que usan las pantallas de equipos (tipos, marcas, modelos, áreas, proveedores...).
function useCatalogs() {
  const [types] = useData('/asset_types')
  const [brands] = useData('/brands')
  const [models] = useData('/models')
  const [areas] = useData('/areas')
  const [suppliers] = useData('/suppliers')
  const [centers] = useData('/cost_centers/options')
  const [people] = useData('/people/options')
  const name = (list, id) => { const x = list.find(i => i.id === id); return x ? x.name ?? x.text : '' }
  const model = m => `${name(brands, m.brand_id)} ${m.name}`.trim()
  return { types, models, areas, suppliers, centers, people, name, model }
}

// Descarga lo que se está viendo (respeta los filtros): Excel directo y CSV en el menú de tres puntos.
// Menú para descargar el inventario filtrado en Excel o CSV.
function Export({ filter }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const box = useRef(null)
  useEffect(() => {
    if (!open) return
    const out = e => { if (!box.current?.contains(e.target)) setOpen(false) }
    const esc = e => { if (e.key === 'Escape') setOpen(false) }
    addEventListener('pointerdown', out); addEventListener('keydown', esc)
    return () => { removeEventListener('pointerdown', out); removeEventListener('keydown', esc) }
  }, [open])
  const download = format => {
    setOpen(false); setBusy(true)
    run(async () => {
      const file = await api('/export/assets?' + new URLSearchParams({ ...filter, format }), { blob: true })
      const link = document.createElement('a')
      link.href = URL.createObjectURL(file)
      link.download = `activos-${new Date().toLocaleDateString('sv')}.${format}`
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
    }).finally(() => setBusy(false))
  }
  return <div className="split" ref={box}>
    <button type="button" className="ghost" disabled={busy} onClick={() => download('xlsx')}><FileSpreadsheet size={16} /> Excel</button>
    <button type="button" className="ghost icon" disabled={busy} aria-label="Más formatos" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}><MoreVertical size={16} /></button>
    {open && <div className="split-menu" role="menu"><button type="button" role="menuitem" className="ghost" onClick={() => download('csv')}>Descargar .csv</button></div>}
  </div>
}

// Listado de equipos con búsqueda y filtros por tipo, estado, área y compra.
function List({ cat, company }) {
  const [label, setLabel] = useState(null)
  const [assets, load] = useData('/assets')
  const [f, setF] = useState({ q: '', type: '', status: '', area: '', bought: '' })
  const set = (k, v) => setF(s => ({ ...s, [k]: v }))
  const { types, areas, people, name } = cat

  const asset = a => `${a.brand || ''} ${a.model || ''}`.trim()
  // Lo escrito en el dato «Accesorios incluidos» del formulario de su tipo.
  const accessories = a => {
    const item = types.find(t => t.id === a.type_id)?.form.find(i => /accesorio/i.test(i.label || ''))
    const text = item ? a.attrs?.[item.key] : ''
    return [...(a.accessories || []), text].filter(Boolean).join(', ')
  }
  const needle = f.q.trim().toLowerCase()
  const visible = assets.filter(a => (!f.type || a.type_id === Number(f.type)) && (!f.status || a.status === f.status)
    && (!f.area || a.owner_area_id === Number(f.area)) && (!f.bought || a.bought_area_id === Number(f.bought))
    && (!needle || [a.code, a.serial, a.hostname, asset(a), name(people, a.person_id), name(areas, a.owner_area_id)]
      .join(' ').toLowerCase().includes(needle)))

  const remove = async a => {
    if (await confirmDialog(`¿Eliminar definitivamente el equipo ${a.code} y su historial?`, 'Eliminar'))
      run(async () => { await api('/assets/' + a.id, { method: 'DELETE' }); load() })
  }

  return <>
    <header className="page">
      <div><h1>Activos</h1><p className="subtitle">{assets.length} {assets.length === 1 ? 'equipo registrado' : 'equipos registrados'}. Inventario y trazabilidad.</p></div>
      <div className="row">
        <Export filter={f} />
        <a className="write btn" href="#/manual"><Plus size={16} /> Ingresar equipo</a>
      </div>
    </header>
    <div className="toolbar">
      <div className="search"><Search size={16} /><input placeholder="Código, serie, modelo, trabajador, área…" aria-label="Buscar" value={f.q} onChange={e => set('q', e.target.value)} /></div>
      <Select label="Tipo" placeholder="Todos los tipos" value={f.type} options={sorted(types)} onChange={v => set('type', v)} />
      <Select label="Estado" placeholder="Todos los estados" value={f.status} options={Object.entries(STATUS).map(([id, text]) => ({ id, text }))} onChange={v => set('status', v)} />
      <Select label="Área" placeholder="Todas las áreas" value={f.area} options={sorted(areas)} onChange={v => set('area', v)} />
      <Select label="Comprado para" placeholder="Comprado para: todas" value={f.bought} options={sorted(areas)} onChange={v => set('bought', v)} />
    </div>
    <Table head={['Código', 'Tipo', 'Marca / modelo', 'Serie', 'Estado', 'Asignado a', 'Área', 'Accesorios', '']}
      rows={visible.map(a => ({ key: a.id, cells: [
        <a href={'#/assets/' + a.id}>{a.code}</a>,
        name(types, a.type_id),
        asset(a) || '—',
        a.serial || '—',
        <span className={'tag ' + a.status}>{STATUS[a.status] || a.status}</span>,
        name(people, a.person_id) || (a.status === 'asignado' ? `Área ${name(areas, a.owner_area_id) || ''}` : '—'),
        <>{name(areas, a.owner_area_id) || '—'}{a.bought_area_id && <small className="under">Comprado para {name(areas, a.bought_area_id)}</small>}</>,
        accessories(a) || '—',
        <div className="row end">
          <a className="btn ghost icon" data-tip="Historial" aria-label="Historial" href={'#/trace/' + encodeURIComponent(a.code)}><History size={15} /></a>
          <button className="ghost icon" data-tip="Imprimir etiqueta" aria-label="Imprimir etiqueta" onClick={() => setLabel(a)}><Printer size={15} /></button>
          {a.status !== 'asignado' && <button className="write ghost icon danger" data-tip="Eliminar" aria-label="Eliminar" onClick={() => remove(a)}><Trash2 size={15} /></button>}
        </div>] }))} />
    {label && <PrintLabels asset={label} company={company} onClose={() => setLabel(null)} />}
  </>
}

// Primer paso del alta: elegir qué se está ingresando.
// Formulario de un equipo: datos, compra, garantía, ubicación, accesorios y características según el tipo.
function Editor({ cat, id }) {
  const [form, setForm] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    run(async () => {
      const found = (await api('/assets')).find(a => a.id === id)
      if (!found) { location.hash = '#/assets'; return }
      setForm({ ...found, held: found.status === 'asignado' })
    })
  }, [id])
  const [accList] = useData('/accessories')
  if (!form) return <p className="muted">Cargando…</p>

  const { types, models, areas, suppliers, centers, people, name, model } = cat
  const type = types.find(t => t.id === form.type_id)
  const set = (k, v) => setForm(s => ({ ...s, [k]: v }))
  const text = (k, label, props) => <Field label={label}><input autoComplete="off" value={form[k] ?? ''} onChange={e => set(k, e.target.value)} {...props} /></Field>
  const date = (k, label) => <Field label={label}><DateInput value={form[k] || ''} onChange={v => set(k, v)} /></Field>
  const pick = (k, label, options, help, props) => <Field label={label}>
    <Select value={form[k]} placeholder="— Sin definir —" options={options} onChange={v => set(k, v)} {...props} />
    {help && <small className="help">{help}</small>}
  </Field>
  const area = (k, label, help) => pick(k, label, sorted(areas.filter(a => a.active || a.id === form[k])), help)
  // Modelos de este tipo (o sin tipo definido), con la marca delante.
  const options = models.filter(m => m.id === form.model_id || (m.active && (!m.type_id || m.type_id === form.type_id)))
    .map(m => ({ id: m.id, text: model(m) })).sort((a, b) => az(a.text, b.text))

  const save = e => {
    e.preventDefault()
    setBusy(true)
    const { code, person_id, held, brand, model: _model, location: _location, ...body } = form
    run(async () => {
      await api('/assets/' + id, { method: 'PUT', body: { ...body, attrs: form.attrs || {} } })
      location.hash = '#/assets/' + id
    }).finally(() => setBusy(false))
  }

  return <>
    <a className="back" href={'#/assets/' + id}>← {form.code}</a>
    <h1>{form.code} · {type?.name}</h1>
    <p className="subtitle">{form.person_id ? `Asignado a ${name(people, form.person_id)}.` : form.held ? `Asignado al área ${name(areas, form.owner_area_id)}.` : 'Sin asignar.'}</p>
    <form className="card editor asset-form" onSubmit={save}>
      <h4>Datos generales · {type?.name}</h4>
      <div className="grid three">
        {pick('model_id', 'Marca y modelo', options, <>Si no está, créalo en <a href="#/equipos/brands">Mantenedores → Equipamiento TI → Marcas y modelos</a>.</>)}
        {text('hostname', 'Nombre / hostname')}
        {text('serial', 'N° de serie')}
        {form.held
          ? <Field label="Área propietaria"><input disabled value={name(areas, form.owner_area_id) || ''} /><small className="muted">Se cambia con las actas.</small></Field>
          : area('owner_area_id', 'Área propietaria')}
        {area('bought_area_id', 'Comprado para el área', 'No cambia al entregar o mover el equipo.')}
        {pick('supplier_id', 'Proveedor', sorted(suppliers.filter(s => s.active || s.id === form.supplier_id)))}
        {date('purchase_date', 'Fecha de compra')}
        {date('warranty_until', 'Garantía hasta')}
        {text('cost', 'Costo', { type: 'number', min: 0, step: 1, placeholder: '0' })}
        {pick('cost_center_id', 'Centro de costo', centers)}
        {id && pick('status', 'Estado', Object.entries(STATUS).map(([k, v]) => ({ id: k, text: v })), form.held ? 'Se cambia con un acta de devolución.' : null, { clearable: false, disabled: form.held })}
        {id && date('renewal_date', 'Renovar el')}
      </div>
      <header className="part-head"><h4>Características de {type?.name}</h4><a href="#/equipos">Configurar los datos de este tipo</a></header>
      {type?.form.length
        ? <div className="grid three"><Attrs typeId={form.type_id} value={form.attrs || {}} onChange={v => set('attrs', v)}
            help={<>Si no está, agrégalo en <a href="#/equipos/lists">Mantenedores → Equipamiento TI → Listas</a>.</>} /></div>
        : <p className="muted">Este tipo no pide datos adicionales.</p>}
      <h4>Accesorios</h4>
      <div className="acc-chips big">{accList.map(n => <label key={n} className={'acc-chip' + (form.accessories?.includes(n) ? ' on' : '')}>
        <input type="checkbox" checked={!!form.accessories?.includes(n)} onChange={() => set('accessories', form.accessories?.includes(n) ? form.accessories.filter(x => x !== n) : [...(form.accessories || []), n])} />{n}</label>)}</div>
      <div className="grid">
        <Field label="Otras especificaciones">
          <textarea rows={3} value={form.specs || ''} onChange={e => set('specs', e.target.value)} />
          <small className="help">Datos que no tienen campo: uno por línea, «Clave: valor».</small>
        </Field>
        <Field label="Observaciones"><textarea rows={3} value={form.notes || ''} onChange={e => set('notes', e.target.value)} /></Field>
      </div>
      <div className="row">
        <button className="write" disabled={busy}>Guardar</button>
        <a className="btn ghost" href={'#/assets/' + id}>Cancelar</a>
      </div>
    </form>
  </>
}

// Valores de las características según el tipo (las listas guardan el id de la opción).
// Muestra las características del equipo (solo lectura).
function AttrsView({ typeId, value }) {
  const [types] = useData('/asset_types')
  const [lists] = useData('/lists')
  const [options] = useData('/list_options')
  const type = types.find(t => t.id === Number(typeId))
  if (!type?.form.length) return <p className="muted">Este tipo no pide datos adicionales.</p>
  return <dl className="as-dl">{type.form.map(item => {
    const v = value?.[item.key]
    const label = item.kind === 'list' ? lists.find(l => l.id === item.list_id)?.name ?? '' : item.label + (item.unit ? ` (${item.unit})` : '')
    const shown = v === undefined || v === '' || v === null ? '—' : item.kind === 'list' ? options.find(o => String(o.id) === String(v))?.name ?? '—' : item.kind === 'date' ? fmtDate(v) : v
    return <div key={item.key}><dt>{label}</dt><dd>{shown}</dd></div>
  })}</dl>
}

// Quién lo ha tenido: cada entrega abre un tramo y la devolución siguiente lo cierra.
// Recorre las actas y arma la línea de tiempo de quién tuvo el equipo.
function holders(actas, assetId) {
  const rows = []
  for (const a of [...actas].filter(x => !x.voided_at && x.snapshot.lines.some(l => l.asset_id === assetId)).sort((p, q) => p.number - q.number)) {
    const who = a.snapshot.person?.name || `Área ${a.snapshot.area}`
    if (a.kind === 'entrega') rows.push({ who, from: String(a.date).slice(0, 10), to: null, acta: a })
    else if (a.kind === 'devolucion') { const open = [...rows].reverse().find(r => !r.to); if (open) { open.to = String(a.date).slice(0, 10) } }
  }
  return rows.reverse()
}

// Ficha del equipo: datos, quién lo tiene, vigencia del acta, tickets, historial y acciones.
function Detail({ cat, id, user, company }) {
  // Borrado de movimientos: se confirma escribiendo el código del equipo.
  const [clearing, setClearing] = useState(false)
  const [confirm, setConfirm] = useState('')
  const [label, setLabel] = useState(false)
  const [asset, setAsset] = useState(undefined)
  const [actas] = useData('/actas')
  const [tickets] = useData('/helpdesk')
  const { types, models, areas, suppliers, centers, name, model } = cat
  useEffect(() => { run(async () => setAsset((await api('/assets')).find(a => a.id === id) || null)) }, [id])
  if (asset === undefined) return <p className="muted">Cargando…</p>
  if (asset === null) { location.hash = '#/assets'; return null }
  const type = types.find(t => t.id === asset.type_id), m = models.find(x => x.id === asset.model_id)
  const trail = holders(actas, id), now = trail.find(r => !r.to)
  const cur = asset.status === 'asignado' ? now?.acta : null
  const state = cur && actaState(cur), due = cur && actaDue(cur)
  const mine = tickets.filter(t => t.asset_id === id)
  const dash = v => v || '—'
  const remove = async () => {
    if (await confirmDialog(`¿Eliminar ${asset.code}? Se borra también su historial.`, 'Eliminar'))
      run(async () => { await api('/assets/' + id, { method: 'DELETE' }); location.hash = '#/assets' })
  }
  const clear = e => {
    e.preventDefault()
    run(async () => { await api(`/assets/${id}/movements/delete`, { method: 'POST', body: { confirm } }); location.reload() })
  }
  const field = (label, v) => <div><dt>{label}</dt><dd>{dash(v)}</dd></div>
  return <>
    <header className="page a-head"><div><a className="a-back" href="#/assets">← Activos</a><h1>{asset.code}</h1>
      <p className="muted">{[type?.name, m ? model(m) : [asset.brand, asset.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}</p></div>
      <div className="row"><button className="ghost" onClick={() => setLabel(true)}><Printer size={15} /> Imprimir etiqueta</button>
        {user?.role !== 'lectura' && <a className="btn write" href={'#/assets/edit/' + id}>Editar</a>}
        {user?.role === 'admin' && <button className="ghost danger write" onClick={remove}>Eliminar</button>}
        {user?.role === 'admin' && <button className="ghost danger write" onClick={() => { setConfirm(''); setClearing(true) }}><Trash2 size={15} /> Eliminar movimientos</button>}</div></header>
    {clearing && <Modal title={'Eliminar movimientos de ' + asset.code} onClose={() => setClearing(false)}>
      <p>Se borran sus <b>entregas, renovaciones, devoluciones y anulaciones</b>. Las actas que solo tengan este equipo se eliminan junto con su escaneo firmado; las que tengan otros equipos se conservan sin este. El equipo queda disponible.</p>
      <p className="line-error">No se puede deshacer.</p>
      <form className="grid" onSubmit={clear}>
        <Field label={`Escriba ${asset.code} para confirmar`}><input required autoFocus value={confirm} onChange={e => setConfirm(e.target.value)} /></Field>
        <div className="row end"><button type="button" className="ghost" onClick={() => setClearing(false)}>Cancelar</button>
          <button className="danger" disabled={confirm.trim().toLowerCase() !== asset.code.toLowerCase()}>Eliminar movimientos</button></div>
      </form>
    </Modal>}
    <div className="a-tiles three">
      <div><small>Estado</small><span className={'tag ' + asset.status}>{STATUS[asset.status] || asset.status}</span></div>
      <div><small>Titular actual</small>{asset.person_id
        ? <><b className="as-link"><a href={'#/holdings'}>{name(cat.people, asset.person_id)}</a></b>{now && <small>desde {fmtDate(now.from)}</small>}</>
        : <b>{asset.status === 'asignado' && asset.owner_area_id ? `Área ${name(areas, asset.owner_area_id)}` : '—'}</b>}</div>
      <div><small>{cur ? (cur.kind === 'renovacion' ? 'Acta de renovación' : 'Acta de entrega') : 'Acta de entrega'}</small>{cur
        ? <><span><span className={'tag ' + state.cls}>{state.text}</span> <a href="#/actas" className="as-code">{actaCode(cur)}</a></span>{due ? <small>Vence {fmtDate(due)}</small> : actaMonths(cur) && <small>Vigencia {actaMonths(cur)} meses desde la firma</small>}</>
        : <b>—</b>}</div>
    </div>
    <div className="as-two">
      <section className="card"><h3>Ficha</h3><dl className="as-dl two">
        {field('Tipo', type?.name)}{field('Marca / modelo', m ? model(m) : [asset.brand, asset.model].filter(Boolean).join(' '))}
        {field('Nombre / hostname', asset.hostname)}{field('N° de serie', asset.serial)}
        {field('Área propietaria', name(areas, asset.owner_area_id))}{field('Comprado para el área', name(areas, asset.bought_area_id))}
        {field('Fecha de compra', fmtDate(asset.purchase_date))}{field('Proveedor', name(suppliers, asset.supplier_id))}
        {field('Garantía hasta', fmtDate(asset.warranty_until))}{field('Costo', asset.cost != null && asset.cost !== '' ? '$' + Number(asset.cost).toLocaleString('es-CL') : '')}
        {field('Centro de costo', name(centers, asset.cost_center_id))}{field('Renovar el', fmtDate(asset.renewal_date))}
      </dl></section>
      <section className="card"><header className="part-head"><h3>Características · {type?.name}</h3><a href="#/equipos">Configurar datos</a></header>
        <AttrsView typeId={asset.type_id} value={asset.attrs} />
        {asset.accessories?.length > 0 && <><h4>Accesorios</h4><p>{asset.accessories.join(', ')}</p></>}
        {asset.specs && <><h4>Otras especificaciones</h4><p className="as-pre">{asset.specs}</p></>}
        {asset.notes && <><h4>Observaciones</h4><p className="as-pre">{asset.notes}</p></>}</section>
    </div>
    <h3>Trazabilidad: quién lo ha tenido</h3>
    <Table empty="Aún no se ha entregado" head={['Trabajador o área', 'Entregado', 'Devuelto', 'Acta']} rows={trail.map((r, i) => ({ key: i, cells: [
      r.who, fmtDate(r.from), r.to ? fmtDate(r.to) : <span className="tag disponible">En su poder</span>, <a href="#/actas">{actaCode(r.acta)}</a>] }))} />
    <div className="as-two">
      <div><header className="part-head"><h3>Tickets</h3><a href="#/tickets">Nuevo ticket</a></header>
        <Table empty="Sin tickets" head={['N°', 'Asunto', 'Estado']} rows={mine.map(t => ({ key: t.id, cells: [<a href={'#/tickets/' + t.id}>{t.number || t.id}</a>, t.title, <span className="tag">{t.status}</span>] }))} /></div>
      <div><header className="part-head"><h3>Historial</h3><a href={'#/trace/' + encodeURIComponent(asset.code)}>Ver todo</a></header>
        <p className="muted">Cada alta, entrega, devolución y cambio queda registrado en la trazabilidad del equipo.</p></div>
    </div>
    {label && <PrintLabels asset={asset} company={company} onClose={() => setLabel(false)} />}
  </>
}

// Rutas: #/assets (lista), #/assets/<id> (ficha) y #/assets/edit/<id> (edición). Los equipos nuevos entran por Carga de activos y stock.
// Enrutador de la sección: lista, ficha o editor según la dirección.
export default function Assets({ arg, arg2, user, company }) {
  const cat = useCatalogs()
  if (arg === 'edit' && Number(arg2)) return <Editor key={arg2} cat={cat} id={Number(arg2)} />
  return Number(arg) ? <Detail key={arg} cat={cat} id={Number(arg)} user={user} company={company} /> : <List cat={cat} company={company} />
}
