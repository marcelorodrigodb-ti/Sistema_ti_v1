// Comprobante imprimible de un ingreso manual: la hoja 1 muestra lo registrado y la hoja 2 lista los equipos
// con un espacio de 50 x 30 mm por cada uno para pegar su etiqueta de inventario. Es un documento interno, sin validez legal.
import { docCode } from '../docVersions.js'
import React from 'react'
import { createPortal } from 'react-dom'
import { fmtDate } from '../ui.jsx'

// Monto en pesos.
const money = v => v == null ? '—' : '$' + Number(v).toLocaleString('es-CL')
// Marca y modelo en un solo texto.
const model = a => [a.brand, a.model].filter(Boolean).join(' ') || '—'

// Encabezado común de las dos hojas: título, número, fecha y logo de la empresa.
const Head = ({ company, title, guide, code }) => <header className="doc-head">
  <div><h2>{title}</h2><p><strong>N° {guide.number}</strong><br />{fmtDate(guide.date)}</p></div>
  {company?.logo ? <img src={company.logo} alt={company.name} /> : <b>{company?.name}</b>}
  {code && <p className="doc-code">{code.map(l => <span key={l}>{l}</span>)}</p>}
</header>

// Las dos hojas del comprobante.
export function IntakeSheets({ detail, company, versions }) {
  const { guide, assets, items } = detail
  const code = docCode(versions, 'ingreso', detail.guide.date)
  const title = 'Ingreso · ' + (guide.reason || 'Manual')
  const data = [['Tipo de ingreso', guide.reason], ['Proveedor u origen', guide.supplier], ['N° de factura', guide.invoice],
    ['Área', assets.find(a => a.area)?.area], ['Registrado por', guide.registered_by || guide.username], ['Fecha de ingreso', fmtDate(guide.date)]]
  return <div className={'intake-doc' + (guide.voided_at ? ' voided' : '')}>
    <section className="acta doc">
      <Head company={company} title={title} guide={guide} code={code} />
      <section className="doc-info"><h3>Datos del ingreso</h3>
        <dl>{data.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || '—'}</dd></div>)}</dl></section>
      {assets.length > 0 && <table><thead><tr><th>Código</th><th>Tipo</th><th>Marca y modelo</th><th>Serie</th><th>Garantía</th><th className="num">Costo</th></tr></thead>
        <tbody>{assets.map(a => <tr key={a.code}><td>{a.code}</td><td>{a.type}</td><td>{model(a)}</td><td>{a.serial || '—'}</td>
          <td>{a.warranty_until ? fmtDate(String(a.warranty_until).slice(0, 10)) : '—'}</td><td className="num">{money(a.cost)}</td></tr>)}</tbody></table>}
      {items.length > 0 && <table><thead><tr><th>Artículo</th><th className="num">Cantidad</th></tr></thead>
        <tbody>{items.map((i, n) => <tr key={n}><td>{i.name}</td><td className="num">{i.qty} {i.unit}</td></tr>)}</tbody></table>}
      {guide.notes && <div className="doc-note"><b>Observaciones</b><p>{guide.notes}</p></div>}
      {guide.voided_at && <div className="doc-note"><b>Ingreso anulado</b><p>{guide.void_reason}</p></div>}
      <div className="doc-signs">{['Entrega', 'Recibe'].map(role => <div key={role}><b>&nbsp;</b><small>{role}</small></div>)}</div>
      <footer className="doc-foot">Documento interno de control, sin validez tributaria ni legal - {company?.name}</footer>
    </section>
    {assets.length > 0 && <section className="acta doc stickers">
      <Head company={company} title="Etiquetas de inventario" guide={guide} code={code} />
      <p>Pegue en cada recuadro (50 × 30 mm) la etiqueta del equipo indicado.</p>
      {assets.map(a => <div className="sticker-row" key={a.code}>
        <div><b>{a.code}</b><span>{a.type}</span><span>{model(a)}</span><span>Serie: {a.serial || '—'}</span></div>
        <div className="sticker-box">Etiqueta {a.code}</div>
      </div>)}
      <footer className="doc-foot">Ingreso {guide.number} - {company?.name}</footer>
    </section>}
  </div>
}

// Copia solo para la impresora: cuelga directamente del body para que las hojas se paginen sin el resto de la pantalla.
export const IntakePrint = props => createPortal(<div className="intake-print print-area"><IntakeSheets {...props} /></div>, document.body)
