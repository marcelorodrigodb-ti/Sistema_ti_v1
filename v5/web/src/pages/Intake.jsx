// Carga de activos y stock: guía de proveedor, ingreso manual y stock inicial (con plantilla Excel).
import React, { useState } from 'react'
import { api } from '../api.js'
import { Void, removeDoc } from './Operations.jsx'
import { Page, Table, Modal, Field, Select, DateInput, useData, run, fmtDate } from '../ui.jsx'
import { notify } from '../system.jsx'
import { IntakeSheets, IntakePrint } from './IntakeDoc.jsx'

// Motivos de ingreso.
const REASONS = ['Compra directa', 'Donación', 'Traspaso desde otra empresa', 'Reposición por garantía', 'Ajuste de inventario', 'Normalización de equipo', 'Otro']
// Los tres tipos de ingreso y sus textos.
const KINDS = {
  guia: { title: 'Guías de ingreso', button: 'Nueva guía', form: 'Nueva guía de ingreso', date: 'Fecha de la guía', number: 'N° de guía',
    help: 'Lo que llega de un proveedor con su guía de despacho.' },
  manual: { title: 'Ingreso manual', button: 'Nuevo ingreso', form: 'Nuevo ingreso manual', date: 'Fecha de ingreso', number: 'N° de ingreso',
    help: 'Lo que entra sin guía: compras directas, donaciones, traspasos, garantías, ajustes de inventario o normalización de equipos.' },
  inicial: { title: 'Stock inicial', button: 'Cargar stock inicial', form: 'Carga de stock inicial', date: 'Fecha de corte', number: 'N° de carga',
    help: 'Lo que la empresa ya tenía al empezar a usar el sistema. Cada artículo se carga una sola vez.' }
}
// Fecha de hoy.
const today = () => new Date().toLocaleDateString('en-CA')
// Monto en pesos.
const money = v => v == null ? '—' : '$' + Number(v).toLocaleString('es-CL')

// Pantalla de ingreso: arma las líneas, valida y crea el ingreso con sus equipos.
export default function Intake({ kind, admin, company }) {
  const def = KINDS[kind]
  const [rows, load] = useData('/guides?kind=' + kind)
  const [versions] = useData('/doc-versions')
  const [cancel, setCancel] = useState(null)
  const [types] = useData('/asset_types/options')
  const [models] = useData('/models')
  const [modelNames] = useData('/models/options')
  const [suppliers] = useData('/suppliers/options')
  const [areas] = useData('/areas/options')
  const [consumables] = useData('/consumables/options')
  const [form, setForm] = useState(null)
  const [detail, setDetail] = useState(null)
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState(null) // resultado de «Revisar»; cualquier cambio lo descarta
  const [doc, setDoc] = useState(null) // comprobante abierto (solo ingreso manual)
  const openDoc = id => run(async () => setDoc(await api('/guides/' + id)))
  // Sube el comprobante firmado y con las etiquetas pegadas.
  const scan = (g, e) => {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    run(async () => {
      if (file.size > 20 * 1048576) throw new Error('El archivo supera los 20 MB')
      await api(`/guides/${g.id}/signed?` + new URLSearchParams({ name: file.name }), { method: 'POST', raw: file })
      load()
      notify(`Escaneado del ingreso ${g.number} guardado`)
    })
  }
  const download = g => run(async () => {
    const url = URL.createObjectURL(await api(`/guides/${g.id}/signed`, { blob: true }))
    Object.assign(document.createElement('a'), { href: url, download: g.signed_name || g.number }).click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  })
  const set = (k, v) => { setErrors(null); setForm(s => ({ ...s, [k]: v })) }
  const empty = () => ({ number: '', date: today(), supplier_id: '', assets: [], items: [] })
  const start = values => { setErrors(null); setForm({ ...empty(), ...values }) }
  const check = async body => setErrors((await api('/guides', { method: 'POST', body: { ...body, kind, check: true } })).errors)
  const lineErrors = (list, i) => errors?.filter(e => e.list === list && e.i === i).map((e, n) => <p className="line-error" key={n}>{e.text}</p>)

  const template = () => run(async () => {
    const url = URL.createObjectURL(await api('/intake/template', { blob: true }))
    Object.assign(document.createElement('a'), { href: url, download: 'stock-inicial.xlsx' }).click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  })
  // Subir la planilla solo la muestra para revisar y corregir; se guarda con «Guardar carga».
  const upload = e => {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    run(async () => {
      if (file.size > 2 * 1024 * 1024) throw new Error('El archivo supera los 2 MB')
      const parsed = await api('/intake/parse', { method: 'POST', raw: file })
      const values = { ...empty(), ...parsed, file: file.name }
      start(values)
      await check(values)
    })
  }
  const setLine = (list, i, k, v) => set(list, form[list].map((x, j) => j === i ? { ...x, [k]: v } : x))
  const drop = (list, i) => set(list, form[list].filter((_, j) => j !== i))
  const blank = { type_id: '', model_id: '', serial: '', code: '', cost: '', warranty_until: '', status: 'disponible', area_id: '' }

  const modelsFor = type => modelNames.filter(o => {
    const m = models.find(x => x.id === o.id)
    return m?.active && (!type || !m.type_id || m.type_id === Number(type))
  })
  const pickModel = (i, id) => {
    const type = models.find(m => m.id === Number(id))?.type_id
    set('assets', form.assets.map((a, j) => j === i ? { ...a, model_id: id, type_id: type ? String(type) : a.type_id } : a))
  }
  const save = e => {
    e.preventDefault()
    if (!form.assets.length && !form.items.length) return notify('Agregue al menos un equipo o un artículo')
    setBusy(true)
    run(async () => {
      const done = await api('/guides', { method: 'POST', body: { ...form, kind } })
      setForm(null)
      load()
      // El ingreso manual abre de inmediato su comprobante para imprimirlo.
      if (kind === 'manual') openDoc(done.id)
      else notify(`Ingreso ${done.number} registrado`)
    }).finally(() => setBusy(false))
  }

  const head = [def.number, 'Fecha', ...(kind === 'manual' ? ['Motivo'] : []), ...(kind === 'inicial' ? [] : ['Proveedor']),
    ...(kind === 'guia' ? ['Factura', 'Orden de compra'] : []), 'Equipos', 'Unidades', 'Registrado por', 'Estado', ...(kind === 'manual' ? ['Escaneado'] : []), '']
  const cells = g => [<b>{g.number}</b>, fmtDate(g.date), ...(kind === 'manual' ? [g.reason] : []), ...(kind === 'inicial' ? [] : [g.supplier || '—']),
    ...(kind === 'guia' ? [g.invoice || '—', g.purchase_order || '—'] : []), g.assets, g.units, g.username || '—',
    g.voided_at ? <span className="tag baja" title={g.void_reason}>Anulado</span> : <span className="tag disponible">Vigente</span>,
    ...(kind === 'manual' ? [<div className="scan-cell">
      {g.signed_file ? <button className="a-link" onClick={() => download(g)}>Ver archivo</button> : <span className="tag sign">Pendiente</span>}
      {!g.voided_at && <label className="write btn ghost">{g.signed_file ? 'Reemplazar' : 'Subir'}<input type="file" hidden accept="application/pdf,image/png,image/jpeg" onChange={e => scan(g, e)} /></label>}
    </div>] : []),
    <div className="row">{kind === 'manual' && <button className="ghost" onClick={() => openDoc(g.id)}>Comprobante</button>}
      {!g.voided_at && <button className="ghost danger write" onClick={() => setCancel(g)}>Anular</button>}
      {admin && g.voided_at && <button className="ghost danger write" onClick={() => removeDoc('/guides', g, kind === 'guia' ? 'la guía' : 'el ingreso', g.number, load)}>Eliminar</button>}</div>]

  const actions = <>
    {kind === 'inicial' && <>
      <button type="button" className="ghost" onClick={template}>Descargar plantilla</button>
      <label className="write btn ghost">Cargar Excel<input type="file" hidden accept=".xlsx" onChange={upload} /></label>
    </>}
    <button className="write" onClick={() => start({})}>{def.button}</button>
  </>

  return <Page title={def.title} actions={actions}>
    <p className="muted">{def.help}</p>
    <Table head={head} rows={rows.map(g => ({ key: g.id, cells: cells(g) }))} />
    {cancel && <Void path="/guides" doc={cancel} label={kind === 'guia' ? 'guía' : 'ingreso'} name={cancel.number}
      effect="Los artículos salen del stock y los equipos ingresados quedan de baja. El registro se conserva marcado como anulado." onClose={() => setCancel(null)} onDone={() => { setCancel(null); load() }} />}

    {form && <Modal wide title={def.form} onClose={() => setForm(null)}>
      <form className="grid" onSubmit={save}>
        {form.file && <div className="full review">
          <b>{form.file}</b>: {form.assets.length} equipos y {form.items.length} artículos ({form.items.reduce((n, i) => n + (Number(i.qty) || 0), 0)} unidades). Revise y corrija antes de guardar; todavía no se ha guardado nada.
          {form.warnings?.length > 0 && <ul>{form.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
        </div>}
        {kind === 'guia' && <>
          <Field label="Proveedor *"><Select required value={form.supplier_id} options={suppliers} onChange={v => set('supplier_id', v)} /></Field>
          <Field label="N° de guía *"><input required maxLength={60} value={form.number} onChange={e => set('number', e.target.value)} /></Field>
        </>}
        {kind === 'manual' && <Field label="Motivo *"><Select required value={form.reason} options={REASONS} onChange={v => set('reason', v)} /></Field>}
        <Field label={def.date + ' *'}><DateInput required value={form.date} onChange={v => set('date', v)} /></Field>
        {kind === 'manual' && <Field label="Proveedor u origen"><Select value={form.supplier_id} options={suppliers} onChange={v => set('supplier_id', v)} /></Field>}
        {kind !== 'inicial' && <Field label="N° de factura"><input maxLength={60} value={form.invoice || ''} onChange={e => set('invoice', e.target.value)} /></Field>}
        {kind === 'guia' && <Field label="Orden de compra"><input maxLength={60} value={form.purchase_order || ''} onChange={e => set('purchase_order', e.target.value)} /></Field>}
        <Field label={kind === 'inicial' ? 'Área propietaria (si la línea no indica otra)' : 'Comprado para el área'}><Select value={form.area_id} options={areas} onChange={v => set('area_id', v)} /></Field>
        <Field label="Observaciones" full><input maxLength={500} value={form.notes || ''} onChange={e => set('notes', e.target.value)} /></Field>

        <div className="full">
          <h3>Equipos ({form.assets.length})</h3>
          <p className="muted">Uno por línea, con su serie. «Duplicar» copia la línea sin la serie.</p>
          {form.assets.map((a, i) => <React.Fragment key={i}><div className={'intake-line' + (kind === 'inicial' ? ' initial' : '')}>
            <Select value={a.type_id} required placeholder="Tipo" options={types} onChange={v => setLine('assets', i, 'type_id', v)} />
            <Select value={a.model_id} placeholder="Modelo" options={modelsFor(a.type_id)} onChange={v => pickModel(i, v)} />
            <input placeholder="Serie" value={a.serial} onChange={e => setLine('assets', i, 'serial', e.target.value)} />
            {kind === 'inicial' ? <>
              <input placeholder="Código actual (opcional)" value={a.code} onChange={e => setLine('assets', i, 'code', e.target.value)} />
              <Select clearable={false} value={a.status} options={[{ id: 'disponible', text: 'Disponible' }, { id: 'reparacion', text: 'En reparación' }]} onChange={v => setLine('assets', i, 'status', v)} />
              <Select value={a.area_id} placeholder="Área" options={areas} onChange={v => setLine('assets', i, 'area_id', v)} />
            </> : <>
              <input type="number" min="0" placeholder="Costo $" value={a.cost} onChange={e => setLine('assets', i, 'cost', e.target.value)} />
              <DateInput value={a.warranty_until} onChange={v => setLine('assets', i, 'warranty_until', v)} />
            </>}
            <button type="button" className="ghost" onClick={() => set('assets', [...form.assets, { ...a, serial: '', code: '' }])}>Duplicar</button>
            <button type="button" className="ghost" onClick={() => drop('assets', i)}>Quitar</button>
          </div>{lineErrors('assets', i)}</React.Fragment>)}
          {kind !== 'inicial' && form.assets.length > 0 && <p className="muted">La fecha de cada línea es el término de su garantía.</p>}
          <button type="button" className="ghost" onClick={() => set('assets', [...form.assets, blank])}>+ Agregar equipo</button>
        </div>

        <div className="full">
          <h3>Consumibles, accesorios y periféricos ({form.items.length})</h3>
          {form.items.map((it, i) => <React.Fragment key={i}><div className="intake-line items">
            <Select value={it.id} required placeholder="Artículo" options={consumables} onChange={v => setLine('items', i, 'id', v)} />
            <input type="number" min="1" required placeholder={kind === 'inicial' ? 'Cantidad contada' : 'Cantidad'} value={it.qty} onChange={e => setLine('items', i, 'qty', e.target.value)} />
            <button type="button" className="ghost" onClick={() => drop('items', i)}>Quitar</button>
          </div>{lineErrors('items', i)}</React.Fragment>)}
          <button type="button" className="ghost" onClick={() => set('items', [...form.items, { id: '', qty: '' }])}>+ Agregar artículo</button>
        </div>
        <p className="muted full">Los modelos, artículos y proveedores se crean antes en <a href="#/mantenedores">Mantenedores</a>.</p>
        {errors && <p className={'full ' + (errors.length ? 'line-error' : 'line-ok')}>{errors.length ? `Hay ${errors.length} línea(s) por corregir.` : 'Revisión correcta: se puede guardar.'}</p>}
        <div className="full row end">
          <button type="button" className="ghost" onClick={() => run(() => check(form))}>Revisar</button>
          <button disabled={busy}>{kind === 'inicial' ? 'Guardar carga' : 'Registrar ingreso'}</button>
        </div>
      </form>
    </Modal>}

    {doc && <Modal wide title={'Comprobante ' + doc.guide.number} onClose={() => setDoc(null)}>
      <div className="row end"><button onClick={() => window.print()}>Imprimir / guardar PDF</button></div>
      <p className="muted">Al imprimir use escala 100 % (tamaño real) para que los recuadros midan 50 × 30 mm.</p>
      <IntakeSheets detail={doc} company={company} versions={versions} />
      <IntakePrint detail={doc} company={company} versions={versions} />
    </Modal>}

    {detail && <Modal wide title={`${def.title} · ${detail.guide.number}`} onClose={() => setDetail(null)}>
      <p>{[fmtDate(detail.guide.date), detail.guide.reason, detail.guide.supplier, detail.guide.invoice && 'Factura ' + detail.guide.invoice,
        detail.guide.purchase_order && 'OC ' + detail.guide.purchase_order, detail.guide.notes].filter(Boolean).join(' · ')}</p>
      {detail.guide.voided_at && <p><span className="tag baja">Anulado</span> por {detail.guide.voided_by} el {new Date(detail.guide.voided_at).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' })}: {detail.guide.void_reason}</p>}
      {detail.assets.length > 0 && <Table head={['Código', 'Tipo', 'Marca y modelo', 'Serie', 'Costo']}
        rows={detail.assets.map(a => ({ key: a.code, cells: [a.code, a.type, [a.brand, a.model].filter(Boolean).join(' ') || '—', a.serial || '—', money(a.cost)] }))} />}
      {detail.items.length > 0 && <Table head={['Artículo', 'Cantidad']}
        rows={detail.items.map((i, n) => ({ key: n, cells: [i.name, `${i.qty} ${i.unit || ''}`] }))} />}
    </Modal>}
  </Page>
}
