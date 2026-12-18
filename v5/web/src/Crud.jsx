// Pantalla genérica de mantenedores: a partir de la definición de un módulo (server/entities.js) dibuja el listado,
// la búsqueda, el formulario de alta y edición, el árbol (áreas, ubicaciones, categorías) y las acciones según permisos.
import React, { useEffect, useRef, useState } from 'react'
import { Plus, Pencil, Trash2, Search, History, List, Network, CornerDownRight } from 'lucide-react'
import { api } from './api.js'
import { Page, Table, Modal, Field, Select, DateInput, useData, run, fmtDate } from './ui.jsx'
import { confirmDialog } from './system.jsx'

// Colores que se pueden elegir (sin el selector nativo del navegador). Vacío = color automático.
// Paleta para los campos de color (VLAN).
const COLORS = [['#ef4444', 'Rojo'], ['#f97316', 'Naranjo'], ['#f59e0b', 'Ámbar'], ['#facc15', 'Amarillo'], ['#84cc16', 'Lima'], ['#22c55e', 'Verde'], ['#14b8a6', 'Turquesa'], ['#06b6d4', 'Celeste'],
  ['#3b82f6', 'Azul'], ['#1d4ed8', 'Azul oscuro'], ['#6366f1', 'Índigo'], ['#a855f7', 'Morado'], ['#ec4899', 'Rosado'], ['#92400e', 'Café'], ['#64748b', 'Gris'], ['#f8fafc', 'Blanco']]
// Selector de color con muestras.
function Swatches({ value, disabled, onChange }) {
  return <div className="swatches">
    <button type="button" className={'swatch-auto' + (!value ? ' on' : '')} disabled={disabled} aria-pressed={!value} onClick={() => onChange('')}>Automático</button>
    {COLORS.map(([hex, name]) => <button type="button" key={hex} className={'swatch' + (value === hex ? ' on' : '')} style={{ background: hex }} title={name} aria-label={name} aria-pressed={value === hex} disabled={disabled} onClick={() => onChange(hex)} />)}
  </div>
}

// Campos del activo según el formulario de su tipo de equipo (Mantenedores > Formularios).
// Características de un equipo: muestra un campo por cada lista o dato que pide su tipo.
export function Attrs({ typeId, value, disabled, onChange, help }) {
  const [types] = useData('/asset_types')
  const [lists] = useData('/lists')
  const [options] = useData('/list_options')
  const type = types.find(t => t.id === Number(typeId))
  const az = (a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base', numeric: true })
  return (type?.form || []).map(item => {
    const label = item.kind === 'list' ? lists.find(l => l.id === item.list_id)?.name ?? '' : item.label + (item.unit ? ` (${item.unit})` : '')
    const v = value[item.key] ?? ''
    const set = x => onChange({ ...value, [item.key]: x })
    const common = { value: v, required: item.required, disabled, autoComplete: 'off', onChange: e => set(e.target.value) }
    return <Field key={item.key} label={label + (item.required ? ' *' : '')}>
      {item.kind === 'list' ? <Select value={v} required={item.required} disabled={disabled} onChange={set}
        options={options.filter(o => o.list_id === item.list_id && (!o.type_ids.length || o.type_ids.includes(type.id))).sort(az).map(o => ({ id: o.id, text: o.name }))} />
        : item.kind === 'date' ? <DateInput value={v} required={item.required} disabled={disabled} onChange={set} />
        : item.kind === 'bool' ? <input type="checkbox" checked={!!v} disabled={disabled} onChange={e => set(e.target.checked ? 'Sí' : '')} />
        : <input type={item.kind} {...common} />}
      {help && item.kind === 'list' && <small className="help">{help}</small>}
    </Field>
  })
}

// inline: el formulario aparece sobre la lista. chart: vista alternativa en organigrama.
// Componente principal. Props: name (módulo), def (campos), user, y opciones para incrustarlo en otras pantallas.
export default function Crud({ name, def, user, inline, embedded, newLabel = 'Nuevo', chart, columns: custom, filter, filters, preset, onChange }) {
  const [rows, load] = useData('/' + name)
  const [refs, setRefs] = useState({})
  const [form, setForm] = useState(null)
  const [search, setSearch] = useState('')
  const [view, setView] = useState('list')
  const [positionArea, setPositionArea] = useState({})
  const top = useRef()
  const canWrite = !user.readonly && def.write.includes(user.role)
  const staff = ['admin', 'ti'].includes(user.role)
  const canDelete = canWrite && (staff || user.role === 'rrhh')
  const hasActive = def.fields.some(f => f.name === 'active')

  const loadRefs = () => run(async () => {
    const targets = [...new Set(def.fields.filter(f => f.type === 'ref').map(f => f.to))]
    const lists = await Promise.all(targets.map(t => api(`/${t}/options`).catch(() => [])))
    setRefs(Object.fromEntries(targets.map((t, i) => [t, lists[i]])))
    if (name === 'people') setPositionArea(Object.fromEntries((await api('/positions')).map(p => [p.id, p.area_id])))
  })
  useEffect(() => { loadRefs() }, [name])
  useEffect(() => { if (form && inline) top.current?.scrollIntoView({ block: 'nearest' }) }, [form?.id, !!form])

  const field = n => def.fields.find(f => f.name === n)
  const show = (f, v) => {
    if (f.type === 'ref' && f.to === 'assets' && name === 'hosts') {
      const t = refs.assets?.find(o => o.id === v)?.text
      return v && t ? <a href={'#/assets/' + v} onClick={e => e.stopPropagation()}>{t.split(' ')[0]}</a> : '—'
    }
    if (f.type === 'ref') return refs[f.to]?.find(o => o.id === v)?.text ?? '—'
    if (f.type === 'bool') return f.name === 'active'
      ? <span className={'tag ' + (v ? 'disponible' : 'baja')}>{v ? 'activo' : 'inactivo'}</span>
      : v ? 'Sí' : 'No'
    if (f.type === 'date') return fmtDate(v)
    if (f.type === 'color') return v ? <span className="swatch small" style={{ background: v }} title={COLORS.find(c => c[0] === v)?.[1] || v} /> : <span className="muted">Automático</span>
    if (f.type === 'select') return v && <span className={'tag ' + v.replace(' ', '-')}>{v}</span>
    return v || (inline ? '—' : v)
  }

  // Un registro nuevo parte con los valores por defecto (y los que indique quien lo abre).
  const open = (row, preset) => {
    loadRefs()
    const values = row ? { ...row } : { ...Object.fromEntries(def.fields.filter(f => f.default !== undefined).map(f => [f.name, f.default])), ...preset }
    const pending = def.fields.find(f => f.pending)
    if (pending) values.pending = !!row && !row[pending.name]
    setForm(values)
  }
  const save = e => {
    e.preventDefault()
    run(async () => {
      await api(form.id ? `/${name}/${form.id}` : `/${name}`, { method: form.id ? 'PUT' : 'POST', body: form })
      setForm(null)
      load(); onChange?.()
    })
  }
  const remove = async r => {
    if (await confirmDialog('¿Eliminar este registro?', 'Eliminar')) run(async () => { await api(`/${name}/${r.id}`, { method: 'DELETE' }); load(); onChange?.() })
  }
  const toggle = r => run(async () => { await api(`/${name}/${r.id}`, { method: 'PUT', body: { active: !r.active } }); load() })
  const set = (k, v) => setForm(s => ({ ...s, [k]: v }))
  // En personas solo se ofrecen los cargos del área elegida (y los generales, sin área).
  const fits = (position, area) => !area || !positionArea[position] || positionArea[position] === Number(area)
  // Al elegir el equipo de un host, se copian MAC, tipo, marca y modelo del equipo (solo los que tenga).
  const fillFromAsset = async id => {
    if (!id) return
    try {
      const [assets, types] = await Promise.all([api('/assets'), api('/asset_types')])
      const a = assets.find(x => x.id === Number(id)); if (!a) return
      const t = types.find(x => x.id === a.type_id)
      const macItem = (t?.form || []).find(i => /\bmac\b/i.test(i.label || ''))
      const mac = macItem && a.attrs?.[macItem.key]
      const device = def.fields.find(f => f.name === 'device')?.options.find(o => o.toLowerCase() === (t?.name || '').toLowerCase())
      const got = { mac, device, brand: a.brand, model: a.model }
      setForm(s => ({ ...s, ...Object.fromEntries(Object.entries(got).filter(([, x]) => x)) }))
    } catch { /* si no se pueden leer, el usuario los escribe */ }
  }
  const pick = (k, v) => { if (name === 'hosts' && k === 'asset_id') fillFromAsset(v); pick0(k, v) }
  const pick0 = (k, v) => setForm(s => ({ ...s, [k]: v, ...(name === 'people' && k === 'area_id' && !fits(s.position_id, v) && { position_id: '' }) }))

  const needle = search.toLowerCase()
  const visible = rows.filter(r => (!filter || filter(r)) && (!needle || def.fields.map(f => {
    const v = f.type === 'ref' ? show(f, r[f.name]) : f.type === 'attrs' ? '' : r[f.name]
    return v ?? ''
  }).join(' ').toLowerCase().includes(needle)))

  // Los catálogos (con nombre) y el personal se listan de la A a la Z.
  const order = name === 'models' ? ['brand_id', 'name'] : name === 'people' ? ['last_names', 'first_names'] : field('name') ? ['name'] : []
  const label = r => order.map(n => field(n).type === 'ref' ? show(field(n), r[n]) : r[n] || '').join(' ')
  const compare = (a, b) => a.localeCompare(b, 'es', { sensitivity: 'base', numeric: true })
  if (order.length) visible.sort((a, b) => compare(label(a), label(b)))
  // Las VLAN van por su ID, de menor a mayor.
  if (name === 'vlans') visible.sort((a, b) => (a.vid ?? 1e9) - (b.vid ?? 1e9))
  // Los hosts van por dirección IP, comparando cada número (10.0.0.2 antes que 10.0.0.10); sin IP, al final.
  if (name === 'hosts') {
    const key = r => (/^\d+\.\d+\.\d+\.\d+$/.test((r.ip || '').trim()) ? r.ip.trim().split('.').map(Number) : null)
    visible.sort((a, b) => {
      const x = key(a), y = key(b)
      if (!x || !y) return x ? -1 : y ? 1 : compare(a.hostname || '', b.hostname || '')
      return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || x[3] - y[3]
    })
  }

  // Árbol (áreas y ubicaciones): cada hijo bajo su padre, con sangría.
  const tree = ['locations', 'areas', 'ticket_categories', 'kb_categories'].includes(name)
  const sub = { areas: 'Agregar subárea', ticket_categories: 'Agregar subcategoría', kb_categories: 'Agregar subcategoría' }[name] || 'Agregar sub-ubicación'
  const path = r => { const up = rows.find(x => x.id === r.parent_id); return up ? [...path(up), r.name] : [r.name] }
  // Una sub-ubicación sin dirección propia usa la de la ubicación que la contiene.
  const inherited = id => { const up = rows.find(x => x.id === Number(id)); return up ? up.address || inherited(up.parent_id) : '' }
  if (tree) visible.sort((a, b) => {
    const x = path(a), y = path(b), i = x.findIndex((n, k) => n !== y[k])
    return i < 0 ? x.length - y.length : i >= y.length ? 1 : compare(x[i], y[i])
  })

  const list = custom
    ? custom({ open, show, field })
    : (def.columns || def.fields.map(f => f.name)).filter(n => !tree || n !== 'parent_id').map(field).map(f => [f.name === 'active' ? 'Estado' : f.label.replace(/ \((vacío|firma)[^)]*\)/, ''),
      r => tree && f.name === 'name' ? <span className="node" style={{ paddingLeft: (path(r).length - 1) * 24 }}>{path(r).length > 1 && <CornerDownRight size={14} />}{r.name}</span> : show(f, tree && f.name === 'address' ? r.address || inherited(r.parent_id) : r[f.name])])

  const input = f => {
    const v = form[f.name]
    const common = { value: v ?? '', required: f.required, disabled: !canWrite, onChange: e => set(f.name, e.target.value) }
    if (f.type === 'ref') return <Select value={v} required={f.required} disabled={!canWrite} options={(refs[f.to] || []).filter(o => (f.to !== name || o.id !== form.id) && (name !== 'people' || f.name !== 'position_id' || fits(o.id, form.area_id)))} onChange={x => pick(f.name, x)} />
    if (f.type === 'select') return <Select value={v} disabled={!canWrite} clearable={f.default === undefined} options={f.options.map(o => ({ id: o, text: o[0].toUpperCase() + o.slice(1) }))} onChange={x => set(f.name, x)} />
    if (f.type === 'bool') return <input type="checkbox" checked={!!v} onChange={e => set(f.name, e.target.checked)} />
    if (f.type === 'color') return <Swatches value={v} disabled={!canWrite} onChange={x => set(f.name, x)} />
    if (f.type === 'textarea') return <textarea rows={3} {...common} />
    if (f.pending) return <>
      <input {...common} disabled={!canWrite || form.pending} placeholder={form.pending ? 'Por confirmar' : '12.345.678-5'} required={!form.pending} />
      <span className="check small"><input type="checkbox" checked={!!form.pending}
        onChange={e => setForm(s => ({ ...s, pending: e.target.checked, [f.name]: e.target.checked ? '' : s[f.name] }))} /> {f.pending}</span>
    </>
    if (f.type === 'date') return <DateInput value={v || ''} required={f.required} disabled={!canWrite} onChange={x => set(f.name, x)} />
    return <input type={f.type} autoComplete="off" {...common}
      placeholder={tree && f.name === 'address' && inherited(form.parent_id) ? 'Usa: ' + inherited(form.parent_id) : undefined} />
  }

  const editor = form && <form className={'grid' + (inline ? ' three' : '')} onSubmit={save}>
    {def.fields.filter(f => !f.readonly && (!f.staff || staff || !canWrite)).map(f => f.type === 'attrs'
      ? <Attrs key={f.name} typeId={form.type_id} value={form.attrs || {}} disabled={!canWrite} onChange={v => set(f.name, v)} />
      : f.type === 'color' ? <div key={f.name} className="full"><span className="swatch-label">{f.label}</span>{input(f)}</div>
      : <Field key={f.name} label={f.label + (f.required || f.pending ? ' *' : '')} full={f.type === 'textarea'}>{input(f)}</Field>)}
    <div className={'full row' + (inline ? '' : ' end')}>
      {canWrite && <button>Guardar</button>}
      <button type="button" className="ghost" onClick={() => setForm(null)}>Cancelar</button>
    </div>
  </form>

  const newButton = canWrite && <button onClick={() => open(null, preset)}><Plus size={16} /> {newLabel}</button>
  const toolbar = <div className="toolbar">
    {chart && <div className="segmented">
      <button type="button" className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}><List size={15} /> Lista</button>
      <button type="button" className={view === 'chart' ? 'on' : ''} onClick={() => setView('chart')}><Network size={15} /> Organigrama</button>
    </div>}
    {view === 'list' && <div className="search"><Search size={16} /><input placeholder="Buscar…" aria-label="Buscar" value={search} onChange={e => setSearch(e.target.value)} /></div>}
    {view === 'list' && filters}
    <div className="grow" />
    {embedded && newButton}
  </div>

  const body = <>
    {inline && form && <div className="card editor" ref={top}><h2>{form.id ? newLabel.replace(/^Nuev[oa]( |$)/, 'Editar$1') : newLabel}</h2>{editor}</div>}
    {toolbar}
    {view === 'chart' ? chart({ rows, open, canWrite }) : <Table head={[...list.map(c => c[0]), '']} rows={visible.map(r => ({
      key: r.id,
      // Insumos con stock bajo el mínimo: la fila va en rojo.
      cls: name === 'consumables' && Number(r.stock) < Number(r.min_stock) ? 'low-stock' : undefined,
      cells: [...list.map(c => c[1](r)), <div className="row end">
        {name === 'assets' && <a className="btn ghost icon" data-tip="Historial" aria-label="Historial" href={'#/trace/' + encodeURIComponent(r.code)}><History size={15} /></a>}
        {tree && canWrite && <button className="ghost icon" data-tip={sub} aria-label={sub} onClick={() => open(null, { parent_id: r.id })}><Plus size={15} /></button>}
        <button className="ghost icon" data-tip={canWrite ? 'Editar' : 'Ver'} aria-label="Editar" onClick={() => open(r)}><Pencil size={15} /></button>
        {hasActive && canWrite && <button className="ghost" onClick={() => toggle(r)}>{r.active ? 'Desactivar' : 'Activar'}</button>}
        {canDelete && <button className="ghost icon danger" data-tip="Eliminar" aria-label="Eliminar" onClick={() => remove(r)}><Trash2 size={15} /></button>}
      </div>]
    }))} />}
    {!inline && form && <Modal title={(form.id ? '' : 'Nuevo · ') + def.label} onClose={() => setForm(null)}>{editor}</Modal>}
  </>

  return embedded ? body : <Page title={def.label} actions={newButton}>{body}</Page>
}
