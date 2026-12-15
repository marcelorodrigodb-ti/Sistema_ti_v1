import React, { useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import JsBarcode from 'jsbarcode'
import { api } from '../api.js'
import { Page, Modal, Field, Select, useData, run, fmtDate } from '../ui.jsx'

const FIELDS = ['empresa', 'codigo', 'tipo', 'marca', 'modelo', 'serie', 'usuario', 'centro_costo', 'compra', 'garantia', 'url']
const MM = 3.7795 // px por mm

function Barcode({ value }) {
  const svg = useRef()
  useEffect(() => {
    try {
      JsBarcode(svg.current, value || ' ', { displayValue: false, margin: 0, height: 100 })
      const el = svg.current
      el.setAttribute('viewBox', `0 0 ${parseFloat(el.getAttribute('width'))} 100`)
      el.setAttribute('preserveAspectRatio', 'none')
      el.setAttribute('width', '100%'); el.setAttribute('height', '100%')
    } catch { /* caracteres no soportados por CODE128 */ }
  }, [value])
  return <svg ref={svg} />
}

function Qr({ value }) {
  const [src, setSrc] = useState('')
  useEffect(() => { QRCode.toDataURL(value || ' ', { margin: 0, width: 300 }).then(setSrc) }, [value])
  return src && <img src={src} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
}

function Element({ el, data, logo }) {
  const text = el.text?.replace(/\{\{(\w+)\}\}/g, (_, k) => data[k] ?? '')
  if (el.type === 'qr') return <Qr value={text} />
  if (el.type === 'barcode') return <Barcode value={text} />
  if (el.type === 'logo') return logo ? <img src={logo} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} /> : <span className="muted">logo</span>
  if (el.type === 'box') return <div style={{ border: '1px solid #000', width: '100%', height: '100%' }} />
  return <div style={{ fontSize: el.size + 'pt', fontWeight: el.bold ? 700 : 400, lineHeight: 1.15, whiteSpace: 'nowrap' }}>{text}</div>
}

function Label({ tpl, data, logo, onDown, selected }) {
  return <div className="label" style={{ width: tpl.width_mm + 'mm', height: tpl.height_mm + 'mm' }}>
    {tpl.elements.map((el, i) => <div key={i} className={'el' + (selected === i ? ' selected' : '')}
      onPointerDown={onDown && (e => onDown(e, i))}
      style={{ left: el.x + 'mm', top: el.y + 'mm', width: el.w + 'mm', height: el.h + 'mm' }}>
      <Element el={el} data={data} logo={logo} />
    </div>)}
  </div>
}

const NEW = () => ({ name: 'Etiqueta 50x25', width_mm: 50, height_mm: 25, elements: [
  { type: 'qr', x: 1.5, y: 3, w: 18, h: 18, text: '{{url}}' },
  { type: 'text', x: 21, y: 3, w: 28, h: 4, text: '{{empresa}}', size: 7, bold: true },
  { type: 'text', x: 21, y: 8, w: 28, h: 5, text: '{{codigo}}', size: 11, bold: true },
  { type: 'text', x: 21, y: 14, w: 28, h: 4, text: 'S/N {{serie}}', size: 6 }] })

export default function Labels({ company }) {
  const [templates, load] = useData('/labels')
  const [assets] = useData('/assets')
  const [types] = useData('/asset_types/options')
  const [people] = useData('/people/options')
  const [centers] = useData('/cost_centers/options')
  const [tpl, setTpl] = useState(NEW)
  const [sel, setSel] = useState(null)
  const [chosen, setChosen] = useState([])
  const [printing, setPrinting] = useState(false)

  const name = (list, id) => list.find(x => x.id === id)?.text || ''
  const dataFor = a => a && {
    empresa: company.name, codigo: a.code, tipo: name(types, a.type_id), marca: a.brand, modelo: a.model, serie: a.serial,
    usuario: name(people, a.person_id), centro_costo: name(centers, a.cost_center_id),
    compra: fmtDate(a.purchase_date), garantia: fmtDate(a.warranty_until),
    url: `${location.origin}/#/trace/${encodeURIComponent(a.code)}`
  }
  const sample = dataFor(assets.find(a => chosen.includes(a.id)) || assets[0]) ||
    { empresa: company.name, codigo: 'LAP-00001', serie: 'ABC123', url: location.origin }

  const change = (i, patch) => setTpl(t => ({ ...t, elements: t.elements.map((e, j) => j === i ? { ...e, ...patch } : e) }))
  const drag = (e, i) => {
    e.preventDefault()
    setSel(i)
    const start = { x: e.clientX, y: e.clientY, el: tpl.elements[i] }
    const move = ev => change(i, {
      x: Math.round((start.el.x + (ev.clientX - start.x) / MM / 2) * 2) / 2,
      y: Math.round((start.el.y + (ev.clientY - start.y) / MM / 2) * 2) / 2 })
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up) }
    addEventListener('pointermove', move); addEventListener('pointerup', up)
  }
  const add = type => {
    const base = { text: { w: 25, h: 4, text: '{{codigo}}', size: 8 }, qr: { w: 15, h: 15, text: '{{url}}' }, barcode: { w: 30, h: 8, text: '{{codigo}}' }, logo: { w: 12, h: 8 }, box: { w: 20, h: 10 } }
    setSel(tpl.elements.length)
    setTpl(t => ({ ...t, elements: [...t.elements, { type, x: 2, y: 2, ...base[type] }] }))
  }
  const save = () => run(async () => {
    const saved = await api(tpl.id ? '/labels/' + tpl.id : '/labels', { method: tpl.id ? 'PUT' : 'POST', body: tpl })
    setTpl(saved); load()
  })
  const el = tpl.elements[sel]
  const num = (value, onChange) => <input type="number" step="0.5" value={value} onChange={e => onChange(Number(e.target.value))} />

  return <Page title="Diseñador de etiquetas" actions={<>
    <Select placeholder="Nueva plantilla" value={tpl.id} options={templates.map(t => ({ id: t.id, text: t.name }))}
      onChange={v => { setSel(null); setTpl(templates.find(t => t.id === Number(v)) || NEW()) }} />
    <button className="write" onClick={save}>Guardar plantilla</button></>}>
    {['localhost', '127.0.0.1'].includes(location.hostname) && <p className="card danger">Está usando «{location.hostname}»: el QR impreso no abrirá desde un teléfono. Entre por la IP o el nombre del servidor antes de imprimir.</p>}
    <div className="designer">
      <div className="card">
        <div className="grid">
          <Field label="Nombre" full><input value={tpl.name} onChange={e => setTpl({ ...tpl, name: e.target.value })} /></Field>
          <Field label="Ancho (mm)">{num(tpl.width_mm, v => setTpl({ ...tpl, width_mm: Math.round(v) }))}</Field>
          <Field label="Alto (mm)">{num(tpl.height_mm, v => setTpl({ ...tpl, height_mm: Math.round(v) }))}</Field>
        </div>
        <div className="row wrap">{[['text', 'Texto'], ['qr', 'QR'], ['barcode', 'Barras'], ['logo', 'Logo'], ['box', 'Marco']].map(([t, l]) =>
          <button key={t} className="ghost" onClick={() => add(t)}>+ {l}</button>)}</div>
      </div>
      <div className="card canvas"><div style={{ zoom: 2 }}><Label tpl={tpl} data={sample} logo={company.logo} onDown={drag} selected={sel} /></div></div>
      <div className="card">
        {!el && <p className="muted">Seleccione un elemento para editarlo. Arrástrelo para moverlo.</p>}
        {el && <div className="grid">
          {'text' in el && <>
            <Field label="Contenido" full><input value={el.text} onChange={e => change(sel, { text: e.target.value })} /></Field>
            <Field label="Insertar campo" full><Select value="" options={FIELDS} onChange={f => f && change(sel, { text: el.text + `{{${f}}}` })} /></Field></>}
          <Field label="X">{num(el.x, v => change(sel, { x: v }))}</Field><Field label="Y">{num(el.y, v => change(sel, { y: v }))}</Field>
          <Field label="Ancho">{num(el.w, v => change(sel, { w: v }))}</Field><Field label="Alto">{num(el.h, v => change(sel, { h: v }))}</Field>
          {el.type === 'text' && <><Field label="Letra (pt)">{num(el.size, v => change(sel, { size: v }))}</Field>
            <Field label="Negrita"><input type="checkbox" checked={!!el.bold} onChange={e => change(sel, { bold: e.target.checked })} /></Field></>}
          <button className="ghost danger full" onClick={() => { setTpl(t => ({ ...t, elements: t.elements.filter((_, j) => j !== sel) })); setSel(null) }}>Quitar elemento</button>
        </div>}
      </div>
    </div>
    <h2>Imprimir para equipos</h2>
    <div className="card">
      <div className="checks">{assets.map(a => <label key={a.id} className="check">
        <input type="checkbox" checked={chosen.includes(a.id)} onChange={() => setChosen(c => c.includes(a.id) ? c.filter(x => x !== a.id) : [...c, a.id])} />
        {a.code} {a.brand} {a.model}</label>)}</div>
      <div className="row end">
        <button className="ghost" onClick={() => setChosen(assets.map(a => a.id))}>Todos</button>
        <button disabled={!chosen.length} onClick={() => setPrinting(true)}>Vista de impresión ({chosen.length})</button>
      </div>
    </div>
    {printing && <Modal wide title="Etiquetas" onClose={() => setPrinting(false)}>
      <style>{`@media print { @page { size: ${tpl.width_mm}mm ${tpl.height_mm}mm; margin: 0 } }`}</style>
      <div className="print-area labels">{assets.filter(a => chosen.includes(a.id)).map(a => <Label key={a.id} tpl={tpl} data={dataFor(a)} logo={company.logo} />)}</div>
      <div className="row end"><button onClick={() => { api('/print', { method: 'POST', body: { labels: chosen.length } }).catch(() => {}); window.print() }}>Imprimir</button></div>
    </Modal>}
  </Page>
}
