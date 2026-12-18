// Diseñador de etiquetas: elementos (texto, QR, código de barras, logo) que se arrastran sobre la etiqueta, plantillas guardadas e impresión.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { findZebra, sendZebra, rowZpl } from '../zebra.js'
import QRCode from 'qrcode'
import JsBarcode from 'jsbarcode'
import { Copy, Trash2, ChevronsUp, ChevronsDown, AlignCenterHorizontal, AlignCenterVertical, Undo2, Search } from 'lucide-react'
import { api } from '../api.js'
import { confirmDialog, notify } from '../system.jsx'
import { Page, Modal, Field, Select, useData, run, fmtDate } from '../ui.jsx'

// Píxeles por milímetro en pantalla.
const MM = 3.7795 // px por mm
// Tipos de elemento que se pueden agregar.
const ELEMENTS = [['text', 'Texto'], ['qr', 'QR'], ['barcode', 'Barras'], ['logo', 'Logo'], ['image', 'Imagen'], ['box', 'Marco'], ['ellipse', 'Círculo'], ['line', 'Línea']]
// Estados de equipo para los datos de ejemplo.
const STATUS = { disponible: 'Disponible', asignado: 'Asignado', reparacion: 'En reparación', baja: 'De baja' }
// Fuentes disponibles.
const FONTS = { sans: 'Arial, Helvetica, sans-serif', serif: 'Georgia, "Times New Roman", serif', mono: '"Courier New", monospace' }

// Campos propios de todo equipo. Los datos del tipo (procesador, memoria, MAC…) se suman solos desde «Tipos de equipo».
// Elementos de la plantilla inicial.
const BASE = [
  ['empresa', 'Empresa'], ['codigo', 'Código'], ['tipo', 'Tipo'], ['marca', 'Marca'], ['modelo', 'Modelo'], ['serie', 'N° de serie'], ['hostname', 'Nombre / hostname'],
  ['estado', 'Estado'], ['usuario', 'Asignado a'], ['area', 'Área propietaria'], ['comprado_para', 'Comprado para'], ['centro_costo', 'Centro de costo'],
  ['proveedor', 'Proveedor'], ['costo', 'Costo'], ['ubicacion', 'Ubicación'], ['compra', 'Fecha de compra'], ['garantia', 'Garantía hasta'], ['renovacion', 'Renovar el'],
  ['accesorios', 'Accesorios'], ['especificaciones', 'Otras especificaciones'], ['observaciones', 'Observaciones'], ['hoy', 'Fecha de impresión'], ['url', 'Enlace de trazabilidad']
]
// Marcadores {{dato}} que se reemplazan por los datos del equipo.
const TOKEN = /\{\{([^{}]+)\}\}/g

// Dibuja un código de barras.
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

// Dibuja un código QR con la dirección del equipo.
function Qr({ value, color }) {
  const [src, setSrc] = useState('')
  useEffect(() => { QRCode.toDataURL(value || ' ', { margin: 0, width: 300, color: { dark: color || '#000000', light: '#0000' } }).then(setSrc) }, [value, color])
  return src && <img src={src} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
}

// Reemplaza los marcadores de un texto por los datos del equipo.
const fill = (text, data) => String(text ?? '').replace(TOKEN, (_, k) => data[k.trim()] ?? '')

// Dibuja un elemento de la etiqueta.
function Element({ el, data, logo }) {
  const text = fill(el.text, data)
  const color = el.color || '#000000'
  const full = { width: '100%', height: '100%' }
  if (el.type === 'qr') return <Qr value={text} color={color} />
  if (el.type === 'barcode') return <Barcode value={text} />
  if (el.type === 'logo') return logo ? <img src={logo} alt="" style={{ ...full, objectFit: 'contain' }} /> : <span className="muted">logo</span>
  if (el.type === 'image') return el.src ? <img src={el.src} alt="" style={{ ...full, objectFit: 'contain' }} /> : <span className="muted">imagen</span>
  if (el.type === 'box') return <div style={{ ...full, boxSizing: 'border-box', border: `${el.stroke ?? 0.3}mm solid ${color}`, background: el.bg || 'transparent', borderRadius: (el.radius || 0) + 'mm' }} />
  if (el.type === 'ellipse') return <div style={{ ...full, boxSizing: 'border-box', border: `${el.stroke ?? 0.3}mm solid ${color}`, background: el.bg || 'transparent', borderRadius: '50%' }} />
  if (el.type === 'line') return <div style={{ ...full, background: color }} />
  return <div style={{
    ...full, fontSize: (el.size || 8) + 'pt', fontWeight: el.bold ? 700 : 400, fontStyle: el.italic ? 'italic' : 'normal', textDecoration: el.underline ? 'underline' : 'none',
    fontFamily: FONTS[el.font] || FONTS.sans, textAlign: el.align || 'left', color, background: el.bg || 'transparent', lineHeight: 1.15,
    whiteSpace: el.wrap ? 'pre-wrap' : 'nowrap', overflowWrap: el.wrap ? 'anywhere' : 'normal', display: 'flex', alignItems: ({ middle: 'center', bottom: 'flex-end' })[el.valign] || 'flex-start',
    justifyContent: ({ center: 'center', right: 'flex-end' })[el.align] || 'flex-start', padding: el.bg ? '0 0.6mm' : 0
  }}><span style={{ maxWidth: '100%' }}>{text}</span></div>
}

// Dibuja la etiqueta completa con sus elementos.
function Label({ tpl, data, logo, onDown, onResize, selected, scale = 1 }) {
  return <div className="label" style={{ width: tpl.width_mm + 'mm', height: tpl.height_mm + 'mm', background: tpl.bg || '#fff' }}>
    {tpl.elements.map((el, i) => <div key={i} className={'el' + (selected === i ? ' selected' : '')}
      onPointerDown={onDown && (e => onDown(e, i))}
      style={{ left: el.x + 'mm', top: el.y + 'mm', width: el.w + 'mm', height: el.h + 'mm', transform: el.rotate ? `rotate(${el.rotate}deg)` : undefined }}>
      <Element el={el} data={data} logo={logo} />
      {onResize && selected === i && <i className="rh" onPointerDown={e => onResize(e, i)} />}
    </div>)}
  </div>
}

// Ajustes del rollo, recordados en este navegador (dependen de la impresora conectada a este equipo).
const ROLL = { cols: 1, gap: 0, dx: 0, dy: 0, turn: 0, dpmm: 8, inverted: false, speed: 0 }
const savedRoll = () => { try { return { ...ROLL, ...JSON.parse(localStorage.getItem('label-roll')) } } catch { return ROLL } }

// Impresión en rollo: cuántas etiquetas hay a lo ancho, separación entre ellas y corrimiento para calibrar.
// Cada página impresa es una fila completa del rollo (2 columnas de 50 × 30 mm = página de 100 × 30 mm).
function RollPrint({ tpl, items, logo, onPrint }) {
  const [roll, setRoll] = useState(savedRoll)
  const set = (k, v) => setRoll(r => { const next = { ...r, [k]: v }; localStorage.setItem('label-roll', JSON.stringify(next)); return next })
  const cols = Number(roll.cols) || 1, gap = Number(roll.gap) || 0, dx = Number(roll.dx) || 0, dy = Number(roll.dy) || 0
  const width = Math.round((cols * tpl.width_mm + (cols - 1) * gap) * 10) / 10
  // Algunas impresoras de rollo (por ejemplo Zebra) giran las páginas apaisadas: aquí se compensa enviando la página vertical.
  const turn = Number(roll.turn) || 0, page = turn ? [tpl.height_mm, width] : [width, tpl.height_mm]
  const turned = { 0: undefined, 90: `translate(${tpl.height_mm}mm, 0) rotate(90deg)`, 270: `translate(0, ${width}mm) rotate(-90deg)` }[turn]
  const rows = []
  for (let i = 0; i < items.length; i += cols) rows.push(items.slice(i, i + cols))
  const [sending, setSending] = useState(false)
  // Envía las filas directo a la Zebra (ZPL), sin pasar por el diálogo de impresión.
  const zebra = () => run(async () => {
    setSending(true)
    try {
      const printer = await findZebra()
      let zpl = ''
      for (const row of rows) zpl += await rowZpl(tpl, row, logo, { cols, gap, dx, dy, dpmm: Number(roll.dpmm) || 8, inverted: !!roll.inverted, speed: Number(roll.speed) || 0 })
      await sendZebra(printer, zpl)
      onPrint?.()
      notify(`Enviado a ${printer.device.name}: ${rows.length} fila(s)`)
    } finally { setSending(false) }
  })
  const field = (k, label, min, max, step) => <Field label={label}><input type="number" min={min} max={max} step={step} value={roll[k]} onChange={e => set(k, e.target.value)} /></Field>
  return <>
    <div className="roll-options">
      <Field label="Etiquetas a lo ancho"><Select clearable={false} value={cols} options={[{ id: 1, text: '1 columna' }, { id: 2, text: '2 columnas' }, { id: 3, text: '3 columnas' }]} onChange={v => set('cols', Number(v))} /></Field>
      {cols > 1 && field('gap', 'Separación (mm)', 0, 10, 0.5)}
      {field('dx', 'Mover a la derecha (mm)', -10, 10, 0.5)}
      {field('dy', 'Mover hacia abajo (mm)', -10, 10, 0.5)}
      <Field label="Girar"><Select clearable={false} value={turn} options={[{ id: 0, text: 'Normal' }, { id: 90, text: '90°' }, { id: 270, text: '270°' }]} onChange={v => set('turn', Number(v))} /></Field>
    </div>
    {['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) && <p className="line-error">Está usando el sistema como «{location.hostname}»: el QR quedará con esa dirección y un celular no podrá abrirlo. Antes de imprimir, entre por la IP o el nombre del servidor (por ejemplo https://192.168.1.10:{location.port || 443}).</p>}
    <p className="muted">Si la etiqueta sale de lado, cambie «Girar» a 90° (y si queda al revés, a 270°).</p>
    <p className="muted">En la impresora elija papel de {width} × {tpl.height_mm} mm, márgenes «Ninguno», escala 100 % y sin encabezados. Si sale corrido, ajuste con «Mover» (admite negativos).</p>
    <div className="zebra-box">
      <b>Impresora Zebra (directo, recomendado)</b>
      <div className="roll-options">
        <Field label="Resolución"><Select clearable={false} value={Number(roll.dpmm) || 8} options={[{ id: 8, text: '203 dpi' }, { id: 12, text: '300 dpi' }]} onChange={v => set('dpmm', Number(v))} /></Field>
        <Field label="Sentido"><Select clearable={false} value={roll.inverted ? 1 : 0} options={[{ id: 0, text: 'Normal' }, { id: 1, text: 'Girado 180°' }]} onChange={v => set('inverted', Number(v) === 1)} /></Field>
        <Field label="Velocidad"><Select clearable={false} value={Number(roll.speed) || 0} options={[{ id: 0, text: 'La de la impresora' }, { id: 2, text: 'Lenta (50 mm/s)' }, { id: 3, text: '76 mm/s' }, { id: 4, text: '102 mm/s' }, { id: 6, text: 'Rápida (152 mm/s)' }]} onChange={v => set('speed', Number(v))} /></Field>
      </div>
      <p className="muted">Requiere <a href="https://www.zebra.com/us/en/software/printer-software/browser-print.html" target="_blank" rel="noreferrer">Zebra Browser Print</a> abierto en este equipo. Usa las columnas, la separación y «Mover» de arriba.</p>
      <div className="row end"><button disabled={!items.length || sending} onClick={zebra}>{sending ? 'Enviando…' : 'Imprimir en Zebra'}</button></div>
    </div>
    <div className="row end"><button className="ghost" disabled={!items.length} onClick={() => { onPrint?.(); window.print() }}>Imprimir con el navegador</button></div>
    {createPortal(<div className="label-print print-area">
      <style>{`@media print { @page { size: ${page[0]}mm ${page[1]}mm; margin: 0 } }`}</style>
      {rows.map((row, n) => <div className="label-page" key={n} style={{ width: page[0] + 'mm', height: page[1] + 'mm' }}>
        <div className="label-row" style={{ width: width + 'mm', height: tpl.height_mm + 'mm', gap: gap + 'mm', transform: turned }}>
          {row.map((data, i) => <div key={i} style={{ position: 'relative', left: dx + 'mm', top: dy + 'mm' }}><Label tpl={tpl} data={data} logo={logo} /></div>)}
        </div>
      </div>)}
    </div>, document.body)}
  </>
}

// Plantilla en blanco.
const NEW = () => ({ name: 'Etiqueta 50x25', width_mm: 50, height_mm: 25, elements: [
  { type: 'qr', x: 1.5, y: 3, w: 18, h: 18, text: '{{url}}' },
  { type: 'text', x: 21, y: 3, w: 28, h: 4, text: '{{empresa}}', size: 7, bold: true },
  { type: 'text', x: 21, y: 8, w: 28, h: 5, text: '{{codigo}}', size: 11, bold: true },
  { type: 'text', x: 21, y: 14, w: 28, h: 4, text: 'S/N {{serie}}', size: 6 }] })

// Valores por defecto de un elemento nuevo.
const DEFAULTS = {
  text: { w: 25, h: 4, text: '{{codigo}}', size: 8 }, qr: { w: 15, h: 15, text: '{{url}}' }, barcode: { w: 30, h: 8, text: '{{codigo}}' },
  logo: { w: 12, h: 8 }, image: { w: 12, h: 12 }, box: { w: 20, h: 10, stroke: 0.3 }, ellipse: { w: 10, h: 10, stroke: 0.3 }, line: { w: 20, h: 0.4 }
}

// Los datos de un equipo para rellenar una etiqueta (campos propios y los del tipo de equipo).
// Hook: datos y logo de la empresa para rellenar etiquetas.
export function useLabelData(company) {
  const [types] = useData('/asset_types')
  const [lists] = useData('/lists')
  const [options] = useData('/list_options')
  const [people] = useData('/people/options')
  const [centers] = useData('/cost_centers/options')
  const [areas] = useData('/areas/options')
  const [suppliers] = useData('/suppliers/options')
  const name = (list, id) => list.find(x => String(x.id) === String(id))?.text || ''
  const money = v => v == null || v === '' ? '' : new Intl.NumberFormat('es-CL').format(Number(v))

  // Datos del tipo: una entrada por cada nombre distinto (el valor se busca por nombre en el tipo de cada equipo).
  const itemLabel = item => item.kind === 'list' ? lists.find(l => l.id === item.list_id)?.name ?? '' : item.label + (item.unit ? ` (${item.unit})` : '')
  const dynamic = useMemo(() => {
    const seen = new Map()
    for (const t of types) for (const item of t.form || []) { const l = itemLabel(item); if (l && !seen.has(l)) seen.set(l, t.name) }
    return [...seen].map(([label, from]) => ({ key: label, label, from }))
  }, [types, lists])

  const dataFor = a => {
    if (!a) return null
    const type = types.find(t => t.id === a.type_id)
    const out = {
      empresa: company.name, codigo: a.code, tipo: type?.name || '', marca: a.brand || '', modelo: a.model || '', serie: a.serial || '', hostname: a.hostname || '',
      estado: STATUS[a.status] || a.status || '', usuario: name(people, a.person_id), area: name(areas, a.owner_area_id), comprado_para: name(areas, a.bought_area_id),
      centro_costo: name(centers, a.cost_center_id), proveedor: name(suppliers, a.supplier_id), costo: money(a.cost), ubicacion: a.location || '',
      compra: fmtDate(a.purchase_date), garantia: fmtDate(a.warranty_until), renovacion: fmtDate(a.renewal_date),
      accesorios: (a.accessories || []).join(', '), especificaciones: a.specs || '', observaciones: a.notes || '', hoy: fmtDate(new Date().toISOString()),
      url: `${location.origin}/#/trace/${encodeURIComponent(a.code)}`
    }
    for (const item of type?.form || []) {
      const v = a.attrs?.[item.key]
      if (v === undefined || v === null || v === '') continue
      out[itemLabel(item)] = item.kind === 'list' ? options.find(o => String(o.id) === String(v))?.name ?? ''
        : item.kind === 'date' ? fmtDate(v) : item.kind === 'bool' ? (v === 'Sí' || v === true ? 'Sí' : '') : String(v)
    }
    return out
  }
  return { types, dynamic, dataFor }
}

// Diseñador de etiquetas.
export default function Labels({ company }) {
  const [templates, load] = useData('/labels')
  const [assets] = useData('/assets')
  const [sizes, loadSizes] = useData('/label-sizes')
  const [sizeName, setSizeName] = useState('')
  const [tpl, setTpl] = useState(NEW)
  const [sel, setSel] = useState(null)
  const [zoom, setZoom] = useState(2)
  const [chosen, setChosen] = useState([])
  const [copies, setCopies] = useState(1)
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [fieldSearch, setFieldSearch] = useState('')
  const [printing, setPrinting] = useState(false)
  const history = useRef([])
  const imageInput = useRef()

  const { types, dynamic, dataFor } = useLabelData(company)
  const sample = dataFor(assets.find(a => chosen.includes(a.id)) || assets[0]) ||
    { empresa: company.name, codigo: 'LAP-00001', serie: 'ABC123', url: location.origin }


  // Historial para deshacer.
  const remember = () => { history.current = [...history.current.slice(-39), JSON.stringify(tpl)] }
  const undo = () => { const last = history.current.pop(); if (last) { setTpl(JSON.parse(last)); setSel(null) } }
  const change = (i, patch) => setTpl(t => ({ ...t, elements: t.elements.map((e, j) => j === i ? { ...e, ...patch } : e) }))
  const edit = (i, patch) => { remember(); change(i, patch) }
  const snap = v => Math.round(v * 2) / 2

  const drag = (e, i) => {
    e.preventDefault(); e.stopPropagation()
    setSel(i); remember()
    const start = { x: e.clientX, y: e.clientY, el: tpl.elements[i] }
    const move = ev => change(i, { x: snap(start.el.x + (ev.clientX - start.x) / MM / zoom), y: snap(start.el.y + (ev.clientY - start.y) / MM / zoom) })
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up) }
    addEventListener('pointermove', move); addEventListener('pointerup', up)
  }
  const resize = (e, i) => {
    e.preventDefault(); e.stopPropagation(); remember()
    const start = { x: e.clientX, y: e.clientY, el: tpl.elements[i] }
    const move = ev => change(i, {
      w: Math.max(0.5, snap(start.el.w + (ev.clientX - start.x) / MM / zoom)),
      h: Math.max(0.2, snap(start.el.h + (ev.clientY - start.y) / MM / zoom)) })
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up) }
    addEventListener('pointermove', move); addEventListener('pointerup', up)
  }
  const add = type => {
    remember()
    setSel(tpl.elements.length)
    setTpl(t => ({ ...t, elements: [...t.elements, { type, x: 2, y: 2, ...DEFAULTS[type] }] }))
    if (type === 'image') setTimeout(() => imageInput.current?.click(), 0)
  }
  const remove = () => { remember(); setTpl(t => ({ ...t, elements: t.elements.filter((_, j) => j !== sel) })); setSel(null) }
  const duplicate = () => { remember(); setTpl(t => ({ ...t, elements: [...t.elements, { ...t.elements[sel], x: t.elements[sel].x + 2, y: t.elements[sel].y + 2 }] })); setSel(tpl.elements.length) }
  const order = dir => {
    remember()
    setTpl(t => {
      const list = [...t.elements], [item] = list.splice(sel, 1)
      list.splice(dir > 0 ? list.length : 0, 0, item)
      return { ...t, elements: list }
    })
    setSel(dir > 0 ? tpl.elements.length - 1 : 0)
  }
  const center = axis => { const e = tpl.elements[sel]; edit(sel, axis === 'x' ? { x: snap((tpl.width_mm - e.w) / 2) } : { y: snap((tpl.height_mm - e.h) / 2) }) }
  const pickImage = e => {
    const file = e.target.files[0]; e.target.value = ''
    if (!file) return
    if (!/^image\/(png|jpe?g|gif|webp)$/.test(file.type)) return notify('Use una imagen PNG, JPG, GIF o WebP', 'error')
    if (file.size > 300 * 1024) return notify('La imagen pesa demasiado (máximo 300 KB)', 'error')
    const reader = new FileReader()
    reader.onload = () => edit(sel, { src: reader.result })
    reader.readAsDataURL(file)
  }

  // Teclado: flechas mueven 0,5 mm, Supr quita, Ctrl+Z deshace (sin interferir cuando se escribe en un campo).
  useEffect(() => {
    const key = e => {
      if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || document.activeElement?.closest('.select')) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); return undo() }
      if (sel === null || !tpl.elements[sel]) return
      const step = e.shiftKey ? 2 : 0.5, el = tpl.elements[sel]
      const move = { ArrowLeft: { x: el.x - step }, ArrowRight: { x: el.x + step }, ArrowUp: { y: el.y - step }, ArrowDown: { y: el.y + step } }[e.key]
      if (move) { e.preventDefault(); edit(sel, move) } else if (e.key === 'Delete') remove()
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })

  const save = (asNew = false) => run(async () => {
    const body = { ...tpl, name: asNew ? `${tpl.name} (copia)` : tpl.name }
    const saved = await api(tpl.id && !asNew ? '/labels/' + tpl.id : '/labels', { method: tpl.id && !asNew ? 'PUT' : 'POST', body })
    setTpl(saved); history.current = []; load(); notify('Plantilla guardada')
  })
  const deleteTemplate = async () => {
    if (await confirmDialog(`¿Eliminar la plantilla «${tpl.name}»?`, 'Eliminar'))
      run(async () => { await api('/labels/' + tpl.id, { method: 'DELETE' }); setTpl(NEW()); setSel(null); load() })
  }
  const el = tpl.elements[sel]
  const mine = sizes.find(z => z.width_mm === tpl.width_mm && z.height_mm === tpl.height_mm)
  const clampSize = v => Math.min(1000, Math.max(5, Math.round((Number(v) || 5) * 10) / 10))
  const saveSize = () => run(async () => {
    if (!(tpl.width_mm >= 5 && tpl.height_mm >= 5)) throw new Error('Ancho y alto deben ser de al menos 5 mm')
    await api('/label-sizes', { method: 'POST', body: { name: sizeName.trim() || `Rollo ${tpl.width_mm}×${tpl.height_mm}`, width_mm: tpl.width_mm, height_mm: tpl.height_mm } })
    setSizeName(''); loadSizes(); notify('Medida guardada')
  })
  const removeSize = async () => {
    if (await confirmDialog(`¿Eliminar la medida «${mine.name}»? Las plantillas que la usan no cambian.`, 'Eliminar'))
      run(async () => { await api('/label-sizes/' + mine.id, { method: 'DELETE' }); loadSizes() })
  }
  const num = (value, onChange, step = 0.5, onBlur) => <input type="number" step={step} value={value ?? ''} onChange={e => onChange(Number(e.target.value))} onBlur={onBlur} />
  const insert = key => edit(sel, { text: (el.text || '') + `{{${key}}}` })

  const fieldList = [...BASE.map(([key, label]) => ({ key, label, group: 'Del equipo' })), ...dynamic.map(d => ({ ...d, group: 'Datos del tipo de equipo' }))]
  const shownFields = fieldList.filter(f => !fieldSearch || f.label.toLowerCase().includes(fieldSearch.toLowerCase()))
  const typeOptions = types.map(t => ({ id: t.id, text: t.name }))
  const filtered = assets.filter(a => (!typeFilter || a.type_id === Number(typeFilter))
    && (!search || [a.code, a.brand, a.model, a.serial, a.hostname].join(' ').toLowerCase().includes(search.toLowerCase())))
  const toPrint = assets.filter(a => chosen.includes(a.id))

  return <Page title="Diseñador de etiquetas" actions={<>
    <Select placeholder="Nueva plantilla" value={tpl.id} options={templates.map(t => ({ id: t.id, text: t.name }))}
      onChange={v => { setSel(null); history.current = []; setTpl(templates.find(t => t.id === Number(v)) || NEW()) }} />
    {tpl.id && <button className="ghost" onClick={() => save(true)}><Copy size={15} /> Guardar como copia</button>}
    {tpl.id && <button className="ghost danger" onClick={deleteTemplate}><Trash2 size={15} /></button>}
    <button className="write" onClick={() => save(false)}>Guardar plantilla</button></>}>
    {['localhost', '127.0.0.1'].includes(location.hostname) && <p className="card danger">Está usando «{location.hostname}»: el QR impreso no abrirá desde un teléfono. Entre por la IP o el nombre del servidor antes de imprimir.</p>}
    <div className="designer">
      <div className="card">
        <div className="grid">
          <Field label="Nombre" full><input value={tpl.name} onChange={e => setTpl({ ...tpl, name: e.target.value })} /></Field>
          <Field label="Mis medidas guardadas" full><Select value={mine?.id ?? ''} placeholder="Medida personalizada"
            options={sizes.map(z => ({ id: z.id, text: `${z.name} · ${z.width_mm} × ${z.height_mm} mm` }))}
            onChange={v => { const z = sizes.find(x => x.id === Number(v)); if (z) setTpl({ ...tpl, width_mm: z.width_mm, height_mm: z.height_mm }) }} /></Field>
          <Field label="Ancho (mm)">{num(tpl.width_mm, v => setTpl({ ...tpl, width_mm: v }), 0.1, () => setTpl(t => ({ ...t, width_mm: clampSize(t.width_mm) })))}</Field>
          <Field label="Alto (mm)">{num(tpl.height_mm, v => setTpl({ ...tpl, height_mm: v }), 0.1, () => setTpl(t => ({ ...t, height_mm: clampSize(t.height_mm) })))}</Field>
          <div className="full size-save">
            <input placeholder={`Nombre (ej.: Rollo ${tpl.width_mm}×${tpl.height_mm})`} maxLength={60} value={sizeName} onChange={e => setSizeName(e.target.value)} />
            <button className="ghost sm" onClick={saveSize}>Guardar esta medida</button>
            {mine && <button className="ghost danger sm" onClick={removeSize} title="Eliminar la medida guardada"><Trash2 size={14} /></button>}
          </div>
          <Field label="Fondo"><input type="color" value={tpl.bg || '#ffffff'} onChange={e => setTpl({ ...tpl, bg: e.target.value })} /></Field>
          <Field label="Zoom"><Select clearable={false} value={zoom} options={[1, 2, 3, 4].map(z => ({ id: z, text: z * 100 + '%' }))} onChange={v => setZoom(Number(v))} /></Field>
        </div>
        <h4 className="dz-h">Agregar</h4>
        <div className="row wrap">{ELEMENTS.map(([t, l]) => <button key={t} className="ghost" onClick={() => add(t)}>+ {l}</button>)}
          <button className="ghost" disabled={!history.current.length} onClick={undo} title="Deshacer (Ctrl+Z)"><Undo2 size={15} /> Deshacer</button></div>
        <h4 className="dz-h">Capas ({tpl.elements.length})</h4>
        <div className="layers">{[...tpl.elements].map((e, i) => i).reverse().map(i => <button key={i} type="button" className={'ghost' + (sel === i ? ' on' : '')} onClick={() => setSel(i)}>
          {ELEMENTS.find(x => x[0] === tpl.elements[i].type)?.[1]}{tpl.elements[i].type === 'text' && `: ${fill(tpl.elements[i].text, sample).slice(0, 22)}`}</button>)}</div>
      </div>
      <div className="card canvas" onPointerDown={() => setSel(null)}><div style={{ zoom }}><Label tpl={tpl} data={sample} logo={company.logo} onDown={drag} onResize={resize} selected={sel} /></div></div>
      <div className="card">
        {!el && <p className="muted">Seleccione un elemento para editarlo. Arrástrelo para moverlo, tire de la esquina para cambiar su tamaño. Flechas = mover 0,5 mm, Supr = quitar.</p>}
        {el && <div className="grid">
          {(el.type === 'text' || el.type === 'qr' || el.type === 'barcode') && <>
            <Field label={el.type === 'text' ? 'Contenido' : 'Dato que codifica'} full>
              {el.type === 'text' ? <textarea rows={2} value={el.text ?? ''} onChange={e => edit(sel, { text: e.target.value })} />
                : <input value={el.text ?? ''} onChange={e => edit(sel, { text: e.target.value })} />}</Field>
            <div className="full fieldbox">
              <div className="search"><Search size={14} /><input placeholder="Buscar campo del equipo…" value={fieldSearch} onChange={e => setFieldSearch(e.target.value)} /></div>
              {['Del equipo', 'Datos del tipo de equipo'].map(g => {
                const items = shownFields.filter(f => f.group === g)
                return items.length > 0 && <div key={g}><small className="muted">{g}</small>
                  <div className="chips">{items.map(f => <button type="button" key={f.key} className="chip" title={sample[f.key] ? `Ejemplo: ${sample[f.key]}` : f.from ? `Tipo: ${f.from}` : ''} onClick={() => insert(f.key)}>{f.label}</button>)}</div></div>
              })}
            </div></>}
          {el.type === 'image' && <><button className="ghost full" onClick={() => imageInput.current?.click()}>{el.src ? 'Cambiar imagen' : 'Elegir imagen'}</button></>}
          <Field label="X (mm)">{num(el.x, v => edit(sel, { x: v }))}</Field><Field label="Y (mm)">{num(el.y, v => edit(sel, { y: v }))}</Field>
          <Field label="Ancho">{num(el.w, v => edit(sel, { w: v }))}</Field><Field label="Alto">{num(el.h, v => edit(sel, { h: v }))}</Field>
          <Field label="Girar"><Select clearable={false} value={el.rotate || 0} options={[0, 90, 180, 270].map(d => ({ id: d, text: d + '°' }))} onChange={v => edit(sel, { rotate: Number(v) })} /></Field>
          {el.type !== 'image' && el.type !== 'logo' && <Field label="Color"><input type="color" value={el.color || '#000000'} onChange={e => edit(sel, { color: e.target.value })} /></Field>}
          {(el.type === 'text' || el.type === 'box' || el.type === 'ellipse') && <Field label="Relleno">
            <div className="row"><input type="color" value={el.bg || '#ffffff'} onChange={e => edit(sel, { bg: e.target.value })} /><button className="ghost sm" onClick={() => edit(sel, { bg: '' })}>Sin</button></div></Field>}
          {(el.type === 'box' || el.type === 'ellipse') && <Field label="Grosor (mm)">{num(el.stroke ?? 0.3, v => edit(sel, { stroke: Math.max(0, v) }), 0.1)}</Field>}
          {el.type === 'box' && <Field label="Esquinas (mm)">{num(el.radius || 0, v => edit(sel, { radius: Math.max(0, v) }))}</Field>}
          {el.type === 'text' && <>
            <Field label="Letra (pt)">{num(el.size, v => edit(sel, { size: v }))}</Field>
            <Field label="Tipo de letra"><Select clearable={false} value={el.font || 'sans'} options={[{ id: 'sans', text: 'Sans' }, { id: 'serif', text: 'Serif' }, { id: 'mono', text: 'Monoespaciada' }]} onChange={v => edit(sel, { font: v })} /></Field>
            <Field label="Alineación"><Select clearable={false} value={el.align || 'left'} options={[{ id: 'left', text: 'Izquierda' }, { id: 'center', text: 'Centro' }, { id: 'right', text: 'Derecha' }]} onChange={v => edit(sel, { align: v })} /></Field>
            <Field label="Vertical"><Select clearable={false} value={el.valign || 'top'} options={[{ id: 'top', text: 'Arriba' }, { id: 'middle', text: 'Medio' }, { id: 'bottom', text: 'Abajo' }]} onChange={v => edit(sel, { valign: v })} /></Field>
            <div className="full row wrap">
              <label className="check"><input type="checkbox" checked={!!el.bold} onChange={e => edit(sel, { bold: e.target.checked })} /> Negrita</label>
              <label className="check"><input type="checkbox" checked={!!el.italic} onChange={e => edit(sel, { italic: e.target.checked })} /> Cursiva</label>
              <label className="check"><input type="checkbox" checked={!!el.underline} onChange={e => edit(sel, { underline: e.target.checked })} /> Subrayado</label>
              <label className="check"><input type="checkbox" checked={!!el.wrap} onChange={e => edit(sel, { wrap: e.target.checked })} /> Varias líneas</label>
            </div></>}
          <div className="full row wrap">
            <button className="ghost sm" onClick={() => center('x')} title="Centrar horizontalmente"><AlignCenterVertical size={15} /></button>
            <button className="ghost sm" onClick={() => center('y')} title="Centrar verticalmente"><AlignCenterHorizontal size={15} /></button>
            <button className="ghost sm" onClick={() => order(1)} title="Traer al frente"><ChevronsUp size={15} /></button>
            <button className="ghost sm" onClick={() => order(-1)} title="Enviar al fondo"><ChevronsDown size={15} /></button>
            <button className="ghost sm" onClick={duplicate}><Copy size={15} /> Duplicar</button>
          </div>
          <button className="ghost danger full" onClick={remove}>Quitar elemento</button>
        </div>}
      </div>
    </div>
    <input ref={imageInput} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={pickImage} />
    <h2>Imprimir para equipos</h2>
    <div className="card">
      <div className="toolbar">
        <div className="search"><Search size={15} /><input placeholder="Buscar equipo (código, marca, serie…)" value={search} onChange={e => setSearch(e.target.value)} /></div>
        <Select placeholder="Todos los tipos" value={typeFilter} options={typeOptions} onChange={setTypeFilter} />
      </div>
      <div className="checks">{filtered.map(a => <label key={a.id} className="check">
        <input type="checkbox" checked={chosen.includes(a.id)} onChange={() => setChosen(c => c.includes(a.id) ? c.filter(x => x !== a.id) : [...c, a.id])} />
        {a.code} {a.brand} {a.model}</label>)}
        {!filtered.length && <p className="muted">Ningún equipo coincide.</p>}</div>
      <div className="row end wrap">
        <label className="check">Copias de cada una <input className="copies" type="number" min="1" max="20" value={copies} onChange={e => setCopies(Math.min(20, Math.max(1, Number(e.target.value) || 1)))} /></label>
        <button className="ghost" onClick={() => setChosen(c => [...new Set([...c, ...filtered.map(a => a.id)])])}>Marcar los {filtered.length} mostrados</button>
        <button className="ghost" disabled={!chosen.length} onClick={() => setChosen([])}>Quitar marcas</button>
        <button disabled={!chosen.length} onClick={() => setPrinting(true)}>Vista de impresión ({chosen.length * copies})</button>
      </div>
    </div>
    {printing && <Modal wide title="Etiquetas" onClose={() => setPrinting(false)}>
      <div className="labels">{toPrint.flatMap(a => Array.from({ length: copies }, (_, n) => <Label key={a.id + '-' + n} tpl={tpl} data={dataFor(a)} logo={company.logo} />))}</div>
      <RollPrint tpl={tpl} logo={company.logo} items={toPrint.flatMap(a => Array.from({ length: copies }, () => dataFor(a)))}
        onPrint={() => api('/print', { method: 'POST', body: { labels: chosen.length * copies } }).catch(() => {})} />
    </Modal>}
  </Page>
}

// Imprimir la etiqueta de un equipo desde el inventario: solo se elige la plantilla.
// Ventana para imprimir las etiquetas de un equipo.
export function PrintLabels({ asset, company, onClose }) {
  const [templates] = useData('/labels')
  const { dataFor } = useLabelData(company)
  const [id, setId] = useState(() => localStorage.getItem('label-template') || '')
  const [copies, setCopies] = useState(1)
  const tpl = templates.find(t => String(t.id) === String(id)) || templates[0]
  const choose = v => { setId(v); localStorage.setItem('label-template', v) }
  const data = dataFor(asset)
  return <Modal title={`Imprimir etiqueta · ${asset.code}`} onClose={onClose}>
    {!templates.length ? <p className="muted">Aún no hay plantillas. Créelas en <a href="#/labels">Etiquetas</a>.</p> : <>
      <div className="grid">
        <Field label="Plantilla"><Select clearable={false} value={tpl?.id} options={templates.map(t => ({ id: t.id, text: `${t.name} · ${t.width_mm} × ${t.height_mm} mm` }))} onChange={choose} /></Field>
        <Field label="Copias"><input type="number" min="1" max="20" value={copies} onChange={e => setCopies(Math.min(20, Math.max(1, Number(e.target.value) || 1)))} /></Field>
      </div>
      {tpl && <>
        <div className="canvas lbl-preview"><div style={{ zoom: Math.min(3, Math.max(1, 360 / (tpl.width_mm * MM))) }}><Label tpl={tpl} data={data} logo={company.logo} /></div></div>
        <RollPrint tpl={tpl} logo={company.logo} items={data ? Array.from({ length: copies }, () => data) : []}
          onPrint={() => api('/print', { method: 'POST', body: { labels: copies } }).catch(() => {})} /></>}
    </>}
  </Modal>
}
