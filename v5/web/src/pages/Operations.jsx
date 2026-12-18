// Operaciones con equipos e insumos: actas de entrega, devolución y renovación, hojas de entrega, anulaciones,
// firma del acta, impresión/PDF y trazabilidad. Es la pantalla más larga porque reúne todo el flujo de documentos.
import React, { Suspense, lazy, useState } from 'react'
import { api } from '../api.js'
import { parseCode } from '../code.js'
import { Page, Table, Modal, Field, Select, DateInput, useData, run, fmtDate } from '../ui.jsx'
import { confirmDialog } from '../system.jsx'

import { downloadPdf } from '../pdf.js'
import { docCode } from '../docVersions.js'
import { ACTA_KINDS, parseActaText, ActaBody } from '../actaText.jsx'

// El escáner de cámara se baja solo cuando se usa.
const Scanner = lazy(() => import('./Scanner.jsx'))

// Líneas de artículos de una entrega (artículo y cantidad).
function Lines({ items, setItems, options }) {
  const update = (i, k, v) => setItems(items.map((x, j) => j === i ? { ...x, [k]: v } : x))
  return <div className="full">
    <h3>Insumos, accesorios y periféricos</h3>
    {items.map((it, i) => <div className="row" key={i}>
      <Select value={it.id} required options={options} onChange={v => update(i, 'id', v)} />
      <input type="number" min="1" value={it.qty} required onChange={e => update(i, 'qty', e.target.value)} />
      <button type="button" className="ghost" onClick={() => setItems(items.filter((_, j) => j !== i))}>Quitar</button>
    </div>)}
    <button type="button" className="ghost" onClick={() => setItems([...items, { id: '', qty: 1 }])}>+ Agregar artículo</button>
  </div>
}

// Código legible (ENT-2026-0003), vigencia desde la firma y estado de un acta.
// Prefijo del número de cada tipo de acta.
const KIND_CODE = { entrega: 'ENT', devolucion: 'DEV', renovacion: 'REN' }
// Nombre de cada tipo de acta.
const KIND_NAME = { entrega: 'Entrega', devolucion: 'Devolución', renovacion: 'Renovación' }
// Código visible de un acta (ENT-000123).
export const actaCode = a => `${KIND_CODE[a.kind]}-${String(a.number).padStart(6, '0')}`
// Meses de vigencia del acta según el tipo de equipo.
export const actaMonths = a => {
  if (a.kind === 'devolucion') return null
  if (a.snapshot.validity_months) return a.snapshot.validity_months
  const m = Math.min(...a.snapshot.lines.map(l => l.renewal_months).filter(Boolean), Infinity)
  return Number.isFinite(m) ? m : null
}
// Suma meses a una fecha.
const addMonths = (iso, n) => {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number), t = new Date(y, m - 1 + n, d)
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`
}
// Fecha en que vence el acta (desde su firma).
export const actaDue = a => a.signed_at && actaMonths(a) ? addMonths(a.signed_at, actaMonths(a)) : null
// Estado de un acta: sin firmar, vigente, por vencer, vencida, anulada.
export const actaState = a => {
  if (a.voided_at) return { text: 'Anulada', cls: 'baja' }
  if (!a.signed_at) return { text: 'Pendiente de firma', cls: 'sign' }
  const due = actaDue(a)
  if (due && due < new Date().toISOString().slice(0, 10)) return { text: 'Vencida', cls: 'baja' }
  return { text: a.kind === 'devolucion' ? 'Firmada' : 'Vigente', cls: 'disponible' }
}
// Cadena de renovaciones: qué acta lo renovó y a cuál renueva este.
// Actas relacionadas con una (la que renueva o devuelve a otra).
const actaChain = (a, all) => {
  const ids = a.snapshot.lines.map(l => l.asset_id), shares = x => !x.voided_at && x.snapshot.lines.some(l => ids.includes(l.asset_id))
  const by = all.filter(x => x.kind === 'renovacion' && x.number > a.number && shares(x)).sort((p, q) => p.number - q.number)[0]
  const of = a.kind === 'renovacion' ? all.filter(x => x.kind !== 'devolucion' && x.number < a.number && shares(x)).sort((p, q) => q.number - p.number)[0] : null
  return { by, of }
}

// Área de un documento (propia o de la persona).
const areaOf = s => s.area || s.person?.area || ''
// Número con ceros a la izquierda.
const number = n => String(n).padStart(5, '0')

// Pide el motivo y anula: el documento no se borra, queda marcado.
// Borra para siempre un documento anulado, de a uno y con confirmación.
// Elimina para siempre un documento ya anulado (administradores).
export async function removeDoc(path, doc, label, name, reload) {
  if (!await confirmDialog(`¿Eliminar para siempre ${label} N° ${name}? Ya está anulado; el registro dejará de verse y no se puede deshacer.`, 'Eliminar')) return
  run(async () => { await api(`${path}/${doc.id}`, { method: 'DELETE' }); reload() })
}

// Ventana para anular un documento indicando el motivo.
export function Void({ path, doc, label, name = number(doc.number), effect, onClose, onDone }) {
  const [reason, setReason] = useState('')
  return <Modal title={`Anular ${label} N° ${name}`} onClose={onClose}>
    <form className="grid" onSubmit={e => { e.preventDefault(); run(async () => { await api(`${path}/${doc.id}/void`, { method: 'POST', body: { reason } }); onDone() }) }}>
      <p className="full muted">{effect}</p>
      <Field label="Motivo *" full><input required autoFocus maxLength={300} value={reason} onChange={e => setReason(e.target.value)} /></Field>
      <div className="full row end"><button type="button" className="ghost" onClick={onClose}>Cancelar</button><button className="danger">Anular</button></div>
    </form>
  </Modal>
}

// Un documento anulado solo se mira: marca de agua encima y el motivo abajo.
// Nota de anulación (quién, cuándo y por qué) para mostrar en el documento.
const VoidNote = ({ doc }) => doc.voided_at ? <>
  <div className="doc-mark" aria-hidden="true">ANULADA</div>
  <div className="doc-void"><b>Motivo de la anulación</b><span>{doc.void_reason}</span>
    <small>Anulada por {doc.voided_by} el {new Date(doc.voided_at).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' })}</small></div>
</> : null

// Firma de quien registró el documento. Sin persona vinculada, queda el nombre de usuario.
// Datos de la firma de quien entrega.
const authorSign = (s, role) => [role, s.by_person?.name || s.by, s.by_person?.position]
// En una hoja de entrega recibe la persona o, si es solo para el área, su jefatura.
// Datos de quien recibe en una hoja de entrega.
const sheetReceiver = s => ['Recibe', s.person?.name || s.boss?.name, s.person ? s.person.position : s.boss ? `Jefatura de ${areaOf(s)}` : 'Nombre y RUT']
// En la devolución quien registra recibe; en la renovación solo deja constancia.
// Firmas de un acta.
function actaSigns(acta) {
  const s = acta.snapshot
  const role = acta.kind === 'devolucion' ? 'Entrega' : 'Recibe'
  const holder = s.by_head ? [role, s.signer.name, `Jefatura de ${areaOf(s)}`] : [role, s.person?.name, s.person ? s.person.position : `Área ${areaOf(s)} · Nombre y RUT`]
  const mine = authorSign(s, { entrega: 'Entrega', devolucion: 'Recibe', renovacion: 'Registra' }[acta.kind])
  // Si la jefatura firma por el área, no se repite como quien autoriza.
  return s.by_head ? [mine, holder] : [mine, holder, ['Autoriza', s.signer.name, s.signer.position]]
}

// Los datos del PDF son los mismos de la vista previa.
// Datos del receptor para el PDF.
const receiverData = s => [['Área', areaOf(s)], ['Persona', s.person?.name], ['RUT', s.person?.doc], ['Cargo', s.person?.position]]

// Estructura de una hoja de entrega para generar el PDF.
function sheetDocument(sheet, company, versions) {
  const s = sheet.snapshot
  return {
    title: 'Entrega de insumos', number: number(sheet.number), date: fmtDate(sheet.date), company: company.name, logo: company.logo,
    infoTitle: 'Entregado a', info: receiverData(s), notes: s.notes,
    columns: [{ label: 'Artículo', width: .5 }, { label: 'Categoría', width: .3 }, { label: 'Cantidad', width: .2, right: true }],
    rows: s.lines.map(l => [l.name, l.category, `${l.qty} ${l.unit || ''}`]),
    total: s.lines.reduce((sum, l) => sum + l.qty, 0),
    signatures: [authorSign(s, 'Entrega'), sheetReceiver(s)],
    footer: `Entrega de insumos y periféricos - ${company.name}`,
    code: docCode(versions, 'entrega_insumos', sheet.date)
  }
}

// Estructura de un acta para generar el PDF.
function actaDocument(acta, company, versions) {
  const s = acta.snapshot
  const kind = ACTA_KINDS.find(k => k.kind === acta.kind)
  const { title, lines } = parseActaText(s.text !== undefined ? s.text || kind.text : company[kind.field] || kind.text)
  const when = new Date(String(acta.date).slice(0, 10) + 'T00:00:00')
  const signs = actaSigns(acta)
  // En una entrega a una persona, los firmantes llevan los nombres de siempre: trabajador, jefatura y departamento TI.
  const names = !s.by_head && acta.kind === 'entrega' ? ['Departamento TI', 'Trabajador', 'Jefatura'] : null
  const months = actaMonths(acta) || Infinity
  const holder = { devolucion: 'Datos de quien devuelve', renovacion: 'Datos de quien conserva el equipo' }[acta.kind] || 'Datos del trabajador'
  return {
    layout: 'acta', title: title || kind.title, number: actaCode(acta), company: company.name, logo: company.logo,
    tagline: 'Gestión de Tecnologías de la Información',
    longDate: when.toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' }),
    generated: new Date().toLocaleString('es-CL', { day: '2-digit', month: '2-digit', year: '2-digit', hour: 'numeric', minute: '2-digit' }),
    subtitle: { entrega: 'Constancia de los bienes que la empresa pone a disposición del trabajador.', devolucion: 'Constancia de los bienes que el trabajador devuelve a la empresa.',
      renovacion: 'Constancia de que el trabajador mantiene los bienes entregados por la empresa.' }[acta.kind],
    infoTitle: holder,
    fields: [['Nombre', s.person?.name || `Área ${areaOf(s)}`], ['RUT / Documento', s.person?.doc], ['Cargo', s.person?.position], ['Área', areaOf(s)], ['Jefatura', s.signer?.name]],
    tableTitle: { devolucion: 'Detalle de devolución', renovacion: 'Detalle de renovación' }[acta.kind] || 'Detalle de entrega',
    items: s.lines.map(l => ({ code: l.code, type: l.type, brand: l.brand, model: l.model, serial: l.serial, accessories: (l.accessories || []).join(', ') })),
    notes: s.notes, legal: lines,
    validity: Number.isFinite(months) ? `Este documento tiene una vigencia de ${months} mes(es) desde la fecha de firma. Cuando se cumpla ese plazo te pediremos confirmar que el equipo sigue contigo y en buen estado, mediante un acta de renovación.` : null,
    signatures: names ? [[names[1], signs[1][1], signs[1][2]], [names[2], signs[2]?.[1], signs[2]?.[2]], [names[0], signs[0][1], signs[0][2]]].filter(x => x[1] !== undefined) : signs,
    footer: `${title || kind.title} - ${company.name}`,
    code: docCode(versions, 'acta_' + acta.kind, acta.date)
  }
}

// Encabezado común: título, número y fecha a la izquierda y el logo al centro. Sin logo, el nombre.
// Encabezado de un documento impreso.
function Head({ company, title, n, date, code }) {
  return <header className="doc-head">
    <div><h2>{title}</h2><p><strong>N° {number(n)}</strong><br />{fmtDate(date)}</p></div>
    {company.logo ? <img src={company.logo} alt={company.name} /> : <b>{company.name}</b>}
    {code && <p className="doc-code">{code.map(l => <span key={l}>{l}</span>)}</p>}
  </header>
}

// Pie de un documento impreso.
const Foot = ({ text, company }) => <footer className="doc-foot">{text} - {company.name}</footer>

// A quién se entrega: los cuatro datos siempre, para que la ficha mantenga su forma.
// Bloque con los datos de quien recibe.
function Receiver({ s, title = 'Entregado a' }) {
  const data = receiverData(s)
  return <section className="doc-info"><h3>{title}</h3>
    <dl>{data.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || '—'}</dd></div>)}</dl>
  </section>
}

// Observaciones.
const Notes = ({ text }) => text ? <div className="doc-note"><b>Observaciones</b><p>{text}</p></div> : null

// Recuadros de firma.
function Signatures({ people }) {
  return <div className="doc-signs">{people.map(([role, name, detail]) => <div key={role}>
    <b>{name || '\u00a0'}</b>{detail && <span>{detail}</span>}<small>{role}</small>
  </div>)}</div>
}

// Vista imprimible de una hoja de entrega.
function SheetPrint({ sheet, company, versions }) {
  const s = sheet.snapshot
  const total = s.lines.reduce((sum, l) => sum + l.qty, 0)
  return <div className={'print-area acta doc' + (sheet.voided_at ? ' voided' : '')}>
    <Head company={company} title="Entrega de insumos" n={sheet.number} date={sheet.date} code={docCode(versions, 'entrega_insumos', sheet.date)} />
    <Receiver s={s} />
    <table><thead><tr><th>Artículo</th><th>Categoría</th><th className="num">Cantidad</th></tr></thead>
      <tbody>{s.lines.map((l, i) => <tr key={i}><td>{l.name}</td><td>{l.category}</td><td className="num">{l.qty} {l.unit}</td></tr>)}</tbody>
      <tfoot><tr><td colSpan={2}>Total entregado</td><td className="num">{total}</td></tr></tfoot>
    </table>
    <Notes text={s.notes} />
    <Signatures people={[authorSign(s, 'Entrega'), sheetReceiver(s)]} />
    <VoidNote doc={sheet} />
    <Foot text="Entrega de insumos y periféricos" company={company} />
  </div>
}

// Área obligatoria y persona opcional (solo las de esa área).
// Selector de área y persona que reciben.
function Recipient({ form, setForm, areas, people, leaving }) {
  const list = people.filter(p => (leaving || p.active) && (p.area_id === Number(form.area_id) || (leaving && !p.area_id)))
  return <>
    <Field label="Área *"><Select required value={form.area_id} options={areas.map(a => ({ id: a.id, text: a.name }))}
      onChange={v => setForm(s => ({ ...s, area_id: v, person_id: '', assets: [], signer_id: String(areas.find(a => a.id === Number(v))?.manager_id || '') }))} /></Field>
    <Field label="Persona (opcional)"><Select placeholder={form.area_id ? 'Solo el área' : 'Elija primero el área'} value={form.person_id} options={list.map(p => ({ id: p.id, text: p.name }))}
      onChange={v => setForm(s => {
        const boss = people.find(p => p.id === Number(v))?.boss_id || areas.find(a => a.id === Number(s.area_id))?.manager_id
        return { ...s, person_id: v, assets: [], signer_id: boss && boss !== Number(v) ? String(boss) : '' }
      })} /></Field>
  </>
}

// Solo administradores. Pide escribir el nombre de la empresa para evitar un borrado por error.
// Ventana para borrar todas las entregas (administrador).
function Reset({ company, onClose, onDone }) {
  const [form, setForm] = useState({ stock: 'devolver', intakes: false, confirm: '' })
  const set = (k, v) => setForm(s => ({ ...s, [k]: v }))
  return <Modal title="Reiniciar entregas y movimientos" onClose={onClose}>
    <form className="grid" onSubmit={e => { e.preventDefault(); run(async () => { await api('/deliveries/reset', { method: 'POST', body: form }); onDone() }) }}>
      <p className="full muted">Se eliminan todas las hojas de entrega y sus movimientos de stock, y la numeración vuelve a empezar en 1. Las actas y los equipos no cambian. <b>No se puede deshacer.</b></p>
      <Field label="¿Qué pasa con el stock?" full><Select clearable={false} value={form.stock} onChange={v => set('stock', v)} options={[
        { id: 'devolver', text: 'Devolver lo entregado, como si no se hubiera entregado' },
        { id: 'mantener', text: 'Mantener las cantidades actuales' },
        { id: 'cero', text: 'Dejar todos los insumos en cero' }]} /></Field>
      <label className="check full"><input type="checkbox" checked={form.intakes} onChange={e => set('intakes', e.target.checked)} /> Borrar también los ingresos de insumos (los que trajeron equipos se conservan)</label>
      <Field label={`Escriba «${company.name}» para confirmar *`} full><input required autoComplete="off" value={form.confirm} onChange={e => set('confirm', e.target.value)} /></Field>
      <div className="full row end"><button type="button" className="ghost" onClick={onClose}>Cancelar</button><button className="danger" disabled={form.confirm.trim() !== company.name}>Eliminar definitivamente</button></div>
    </form>
  </Modal>
}

// Pantalla de entregas de insumos y periféricos.
export function Deliveries({ company, user }) {
  const staff = ['admin', 'ti'].includes(user.role)
  const [sheets, load] = useData('/deliveries')
  const [versions] = useData('/doc-versions')
  const [people] = useData('/people')
  const [areas] = useData('/areas')
  const [consumables, loadConsumables] = useData('/consumables/options')
  const [form, setForm] = useState(null)
  const [view, setView] = useState(null)
  const [cancel, setCancel] = useState(null)
  const [resetting, setResetting] = useState(false)
  const set = (k, v) => setForm(s => ({ ...s, [k]: v }))
  const save = e => {
    e.preventDefault()
    run(async () => {
      const sheet = await api('/deliveries', { method: 'POST', body: form })
      setForm(null); load(); loadConsumables(); setView(sheet)
    })
  }
  return <Page title="Entrega de insumos" actions={staff && <>
    {user.role === 'admin' && <button className="ghost danger write" onClick={() => setResetting(true)}>Reiniciar</button>}
    <button className="write" onClick={() => { loadConsumables(); setForm({ area_id: '', person_id: '', items: [{ id: '', qty: 1 }], notes: '' }) }}>Nueva entrega</button></>}>
    {resetting && <Reset company={company} onClose={() => setResetting(false)} onDone={() => { setResetting(false); load(); loadConsumables() }} />}
    <p className="muted">Insumos, accesorios y periféricos: se entregan con una hoja de entrega. Los equipos van por acta.</p>
    <Table head={['N°', 'Fecha', 'Área', 'Persona', 'Artículos', 'Estado', '']} rows={sheets.map(d => ({ key: d.id, cells: [
      d.number, fmtDate(d.date), d.snapshot.area, d.snapshot.person?.name || '—', d.snapshot.lines.map(l => `${l.qty} × ${l.name}`).join(', '),
      d.voided_at ? <span className="tag baja" title={d.void_reason}>Anulada</span> : <span className="tag disponible">Vigente</span>,
      <div className="row"><button className="ghost" onClick={() => setView(d)}>{d.voided_at ? 'Ver' : 'Ver / descargar'}</button>
        {staff && !d.voided_at && <button className="ghost danger write" onClick={() => setCancel(d)}>Anular</button>}
        {user.role === 'admin' && d.voided_at && <button className="ghost danger write" onClick={() => removeDoc('/deliveries', d, 'la entrega', d.number, load)}>Eliminar</button>}</div>] }))} />
    {cancel && <Void path="/deliveries" doc={cancel} label="entrega" effect="Los artículos vuelven al stock y la entrega queda marcada como anulada." onClose={() => setCancel(null)} onDone={() => { setCancel(null); load(); loadConsumables() }} />}
    {form && <Modal wide title="Nueva entrega de insumos" onClose={() => setForm(null)}>
      <form className="grid" onSubmit={save}>
        <Recipient form={form} setForm={setForm} areas={areas} people={people} />
        {form.area_id && !form.person_id && <p className="full muted">{(() => {
          const area = areas.find(a => a.id === Number(form.area_id))
          const head = people.find(p => p.active && p.id === area?.manager_id)
          return head ? `Firma por el área: ${head.name} (jefatura).` : 'El área no tiene jefatura: asígnela en Mantenedores antes de entregar.'
        })()}</p>}
        <Lines items={form.items} setItems={v => set('items', v)} options={consumables} />
        <Field label="Observaciones" full><input maxLength={300} value={form.notes} onChange={e => set('notes', e.target.value)} /></Field>
        <div className="full row end"><button>Generar hoja de entrega</button></div>
      </form>
    </Modal>}
    {view && <Modal wide title="Vista previa" onClose={() => setView(null)}>
      <SheetPrint sheet={view} company={company} versions={versions} />
      {!view.voided_at && <div className="row end"><button onClick={() => run(() => downloadPdf(sheetDocument(view, company, versions), `Entrega-insumos-${number(view.number)}.pdf`))}>Descargar PDF</button></div>}
    </Modal>}
  </Page>
}

// Vista previa del acta: mismo diseño y mismos datos que el PDF (banda, datos, detalle, condiciones, vigencia y firmas).
// Vista imprimible de un acta.
function ActaPrint({ acta, company, versions }) {
  const d = actaDocument(acta, company, versions)
  const { lines } = parseActaText(acta.snapshot.text !== undefined ? acta.snapshot.text || ACTA_KINDS.find(k => k.kind === acta.kind).text : company[ACTA_KINDS.find(k => k.kind === acta.kind).field] || ACTA_KINDS.find(k => k.kind === acta.kind).text)
  return <div className={'print-area acta2' + (acta.voided_at ? ' voided' : '')}>
    <header className="a2-band">
      {company.logo && <span className="a2-logo"><img src={company.logo} alt={company.name} /></span>}
      <div className="a2-co"><b>{d.company}</b><small>{d.tagline}</small></div>
      <div className="a2-num"><small>ACTA N°</small><b>{d.number}</b><small>{d.longDate}</small></div>
    </header>
    <h2 className="a2-title">{d.title}</h2>
    <p className="a2-sub">{d.subtitle}</p>
    {d.code && <p className="a2-code">{d.code.join(' · ')}</p>}
    <h3 className="a2-sec">{d.infoTitle}</h3>
    <dl className="a2-data">{d.fields.map(([k, v]) => <React.Fragment key={k}><dt>{k}</dt><dd>{v || '—'}</dd></React.Fragment>)}</dl>
    <h3 className="a2-sec">{d.tableTitle}</h3>
    <table className="a2-table"><thead><tr><th>Código inventario</th><th>Marca</th><th>Modelo</th><th>N° de serie</th><th>Accesorios</th></tr></thead>
      <tbody>{d.items.map((l, i) => <tr key={i}><td><b>{l.code}</b><small>{l.type}</small></td><td>{l.brand || '—'}</td><td>{l.model || '—'}</td><td>{l.serial || '—'}</td><td>{l.accessories || '—'}</td></tr>)}</tbody></table>
    {d.notes && <><h3 className="a2-sec">Observaciones</h3><p>{d.notes}</p></>}
    <ActaBody lines={lines} />
    {d.validity && <div className="a2-valid"><b>Vigencia</b><span>{d.validity}</span></div>}
    <div className="a2-signs">{d.signatures.map(([role, name, detail], i) => <div key={i}><small>{role}</small><span /><b>{name}</b>{detail && <em>{detail}</em>}</div>)}</div>
    <p className="a2-date">Fecha de firma: ______ / ______ / __________</p>
    <VoidNote doc={acta} />
    <footer className="a2-foot"><span>Generado el {d.generated}</span><span>{d.number}</span><span>Página 1 de 1</span></footer>
  </div>
}

// Qué copias lleva el PDF: una por cada destino marcado, cada una con su marca de agua.
// Ventana para elegir las copias del acta que se imprimen.
function CopiesDialog({ copyList, onClose, onPrint }) {
  const [chosen, setChosen] = useState(copyList.slice(0, 1))
  const toggle = n => setChosen(c => c.includes(n) ? c.filter(x => x !== n) : [...c, n])
  return <Modal title="Imprimir acta" onClose={onClose}>
    <p className="muted">Se genera un documento por cada copia elegida, con una marca de agua que indica a quién corresponde.</p>
    <div className="copy-list">{copyList.map((n, i) => <label key={n} className={'copy-row' + (chosen.includes(n) ? ' on' : '')}>
      <input type="checkbox" checked={chosen.includes(n)} onChange={() => toggle(n)} />
      <span><b>Copia {n}</b><small>Para {n}{i === 0 ? ' (archivo)' : ''}</small></span></label>)}</div>
    <div className="row between">
      <button type="button" className="link" onClick={() => setChosen(chosen.length === copyList.length ? [] : [...copyList])}>{chosen.length === copyList.length ? 'Quitar todas' : 'Seleccionar todas'}</button>
      <div className="row"><span className="muted">{chosen.length} copia(s)</span>
        <button type="button" className="ghost" onClick={onClose}>Cancelar</button>
        <button type="button" disabled={!chosen.length} onClick={() => onPrint(copyList.filter(n => chosen.includes(n)))}>Descargar PDF</button></div>
    </div>
  </Modal>
}

// Pantalla de actas: crear, listar, filtrar, firmar, anular, imprimir y descargar PDF.
export function Actas({ company, user }) {
  const staff = ['admin', 'ti'].includes(user.role)
  const [actas, load] = useData('/actas')
  const [versions] = useData('/doc-versions')
  const [people] = useData('/people')
  const [assets, loadAssets] = useData(staff ? '/assets' : '/assets/options')
  const [areas] = useData('/areas')
  const [types] = useData('/asset_types')
  const [accessories] = useData('/accessories')
  const [copyList] = useData('/acta-copies')
  const [form, setForm] = useState(null)      // pantalla «nueva acta»
  const [viewId, setViewId] = useState(null)  // pantalla de detalle
  const [preview, setPreview] = useState(false)
  const [printing, setPrinting] = useState(false)
  const [cancel, setCancel] = useState(null)
  const [f, setF] = useState({ q: '', kind: '', state: '' })
  const [pick, setPick] = useState({ q: '', type: '' })
  const set = (k, v) => setForm(s => ({ ...s, [k]: v }))
  const opt = list => list.map(p => ({ id: p.id, text: p.name }))
  const view = actas.find(a => a.id === viewId)
  const area = form && areas.find(a => a.id === Number(form.area_id))
  const person = form && people.find(p => p.id === Number(form.person_id))
  const candidates = !form || !area ? [] : assets.filter(a => form.kind === 'entrega' ? a.status === 'disponible'
    : person ? a.person_id === person.id : a.status === 'asignado' && !a.person_id && a.owner_area_id === area.id)
  const shown = candidates.filter(a => (!pick.type || a.type_id === Number(pick.type))
    && (!pick.q || [a.code, a.brand, a.model, a.serial].join(' ').toLowerCase().includes(pick.q.toLowerCase())))
  const head = people.find(p => p.active && p.id === area?.manager_id)
  const headSigns = head && head.id !== person?.id
  const signers = people.filter(p => p.active && p.can_sign && p.id !== person?.id)
  const toggle = id => setForm(s => {
    const on = s.assets.includes(id), c = candidates.find(a => a.id === id)
    return { ...s, assets: on ? s.assets.filter(x => x !== id) : [...s.assets, id], acc: { ...s.acc, [id]: on ? [] : c?.accessories || [] } }
  })
  const toggleAcc = (id, n) => setForm(s => { const cur = s.acc[id] || []; return { ...s, acc: { ...s.acc, [id]: cur.includes(n) ? cur.filter(x => x !== n) : [...cur, n] } } })
  const start = kind => { loadAssets(); setPick({ q: '', type: '' }); setForm({ kind, area_id: '', person_id: '', signer_id: '', assets: [], acc: {}, notes: '', validity: kind === 'devolucion' ? '' : '12' }) }
  const save = e => {
    e.preventDefault()
    run(async () => {
      const { acc, validity, ...rest } = form
      const acta = await api('/actas', { method: 'POST', body: { ...rest, accessories: acc, validity_months: validity || undefined } })
      setForm(null); load(); loadAssets(); setViewId(acta.id)
    })
  }
  const back = () => { setForm(null); setViewId(null); setPreview(false) }
  const Back = () => <button type="button" className="a-back" onClick={back}>← Actas</button>

  const effects = { entrega: 'Los equipos vuelven a quedar disponibles.', devolucion: 'Los equipos vuelven a quedar asignados como antes.', renovacion: 'La fecha de renovación vuelve a la anterior.' }
  const dialogs = <>
    {cancel && <Void path="/actas" doc={cancel} label="acta" name={actaCode(cancel)} effect={effects[cancel.kind]} onClose={() => setCancel(null)} onDone={() => { setCancel(null); load(); loadAssets() }} />}
  </>

  // ----- Nueva acta (página completa) -----
  if (form) return <>
    <header className="page a-head"><div><Back /><h1>{{ entrega: 'Nueva acta de entrega', devolucion: 'Registrar devolución', renovacion: 'Nueva acta de renovación' }[form.kind]}</h1>
      <p className="muted">{{ entrega: 'Al guardar se asigna el equipo al trabajador y se genera el PDF para firmar.', devolucion: 'Al guardar el equipo vuelve a quedar disponible y se genera el PDF para firmar.', renovacion: 'Al guardar se renueva la fecha de vencimiento del equipo y se genera el PDF para firmar.' }[form.kind]}</p></div></header>
    <form className="card grid" onSubmit={save}>
      <Recipient form={form} setForm={setForm} areas={areas} people={people} leaving={form.kind !== 'entrega'} />
      {head && !headSigns
        ? <Field label="Autoriza (firmantes) *"><Select required value={form.signer_id} options={opt(signers)} onChange={v => set('signer_id', v)} /></Field>
        : <Field label={person ? 'Autoriza (jefatura del área)' : 'Firma por el área (jefatura)'}><input disabled value={head?.name || ''} placeholder={area ? 'El área no tiene jefatura' : 'Elija primero el área'} />
          {area && !head && <small className="help">Asígnela en Mantenedores antes de entregar.</small>}</Field>}
      {form.kind !== 'devolucion' && <Field label="Vigencia del acta (meses)"><input type="number" min="1" max="120" value={form.validity} onChange={e => set('validity', e.target.value)} />
        <small className="help">Cada cuántos meses se debe renovar. Déjalo vacío para usar la del tipo de equipo.</small></Field>}
      <div className="full">
        <label className="a-label">{form.kind === 'entrega' ? 'Equipos a entregar (en stock) *' : 'Equipos *'}</label>
        <div className="a-pick">
          <input placeholder="Buscar código, modelo o serie…" value={pick.q} onChange={e => setPick(s => ({ ...s, q: e.target.value }))} />
          <Select placeholder="Todos los tipos" value={pick.type} options={opt(types)} onChange={v => setPick(s => ({ ...s, type: v }))} />
          <span className="muted">{form.assets.length} seleccionado(s)</span>
        </div>
        {shown.length > 0 && <div className="acta-assets"><table>
          <thead><tr><th><input type="checkbox" aria-label="Seleccionar todos" checked={shown.every(a => form.assets.includes(a.id))}
            onChange={e => setForm(s => {
              const ids = shown.map(a => a.id), keep = s.assets.filter(x => !ids.includes(x))
              return { ...s, assets: e.target.checked ? [...keep, ...ids] : keep,
                acc: e.target.checked ? { ...s.acc, ...Object.fromEntries(shown.map(a => [a.id, s.acc[a.id] || a.accessories || []])) } : Object.fromEntries(Object.entries(s.acc).filter(([k]) => !ids.includes(Number(k)))) }
            })} /></th><th>Tipo</th><th>Código inventario</th><th>Marca</th><th>Modelo</th><th>Serie</th><th>Accesorios</th></tr></thead>
          <tbody>{shown.map(a => <tr key={a.id} className={form.assets.includes(a.id) ? 'sel' : ''} onClick={() => toggle(a.id)}>
            <td><input type="checkbox" checked={form.assets.includes(a.id)} onChange={() => toggle(a.id)} onClick={e => e.stopPropagation()} /></td>
            <td>{types.find(t => t.id === a.type_id)?.name || '—'}</td><td><b>{a.code}</b></td><td>{a.brand || '—'}</td><td>{a.model || '—'}</td><td>{a.serial || '—'}</td>
            <td className="acc-cell" onClick={e => e.stopPropagation()}>{form.assets.includes(a.id)
              ? <div className="acc-chips">{accessories.map(n => <label key={n} className={'acc-chip' + (form.acc[a.id]?.includes(n) ? ' on' : '')}>
                  <input type="checkbox" checked={!!form.acc[a.id]?.includes(n)} onChange={() => toggleAcc(a.id, n)} />{n}</label>)}</div>
              : <span className="muted">Elija el equipo</span>}</td>
          </tr>)}</tbody></table></div>}
        {!shown.length && <p className="a-empty">{!area ? 'Elija el área para ver los equipos.' : candidates.length ? 'Ningún equipo coincide con la búsqueda.' : form.kind === 'entrega' ? 'No hay equipos en stock disponibles para entregar.' : person ? 'La persona seleccionada no tiene equipos.' : 'El área no tiene equipos asignados sin persona.'}</p>}
      </div>
      <Field label="Observaciones del acta" full><textarea rows="2" maxLength={500} value={form.notes} onChange={e => set('notes', e.target.value)} /></Field>
      <div className="full row"><button>Generar acta</button><button type="button" className="ghost" onClick={back}>Cancelar</button></div>
    </form>
  </>

  // ----- Detalle del acta -----
  if (view) {
    const st = actaState(view), due = actaDue(view), { by, of } = actaChain(view, actas), sn = view.snapshot
    const code = actaCode(view)
    return <>
      <header className="page a-head"><div><Back /><h1>{KIND_NAME[view.kind]} {code}</h1>
        <p className="muted">{sn.person ? `${sn.person.name}${sn.person.doc ? ' · ' + sn.person.doc : ''}` : `Área ${areaOf(sn)}`}</p></div>
        <div className="row">
          {!view.voided_at && <button onClick={() => setPrinting(true)}>Imprimir acta</button>}
          <button className="ghost" onClick={() => setPreview(true)}>Vista previa</button>
          {by && <button className="ghost" onClick={() => setViewId(by.id)}>{by.signed_at ? 'Ver renovación' : 'Ver renovación pendiente'}</button>}
          {staff && !view.voided_at && <button className="ghost danger write" onClick={() => setCancel(view)}>Anular</button>}
          {user.role === 'admin' && view.voided_at && <button className="ghost danger write" onClick={() => removeDoc('/actas', view, 'el acta', code, () => { load(); back() })}>Eliminar</button>}
        </div></header>
      <div className="a-tiles">
        <div><small>Estado</small><span className={'tag ' + st.cls} title={view.void_reason}>{st.text}</span></div>
        <div><small>Emitida</small><b>{fmtDate(String(view.date).slice(0, 10))}</b></div>
        <div><small>Firmada</small><b>{view.signed_at ? fmtDate(String(view.signed_at).slice(0, 10)) : '—'}</b></div>
        <div><small>Vence</small><b>{due ? fmtDate(due) : actaMonths(view) && !view.voided_at ? `${actaMonths(view)} meses desde la firma` : '—'}</b></div>
      </div>
      {staff && !view.voided_at && !view.signed_at && <SignedUpload acta={view} months={actaMonths(view)} onDone={load} />}
      <h3>Detalle</h3>
      <Table head={['Código', 'Descripción', 'Serie', 'Cant.', 'Observaciones']} rows={sn.lines.map((l, i) => ({ key: i, cells: [
        <b>{l.code}</b>, [l.type, [l.brand, l.model].filter(Boolean).join(' ')].filter(Boolean).join(' · '), l.serial || '—', l.qty || 1, (l.accessories || []).join(', ') || '—'] }))} />
      {sn.notes && <p className="muted">Observaciones: {sn.notes}</p>}
      <div className="a-two">
        <div className="card"><h3>Archivos</h3>
          {view.signed_file
            ? <p><button className="a-link" onClick={() => run(async () => { const url = URL.createObjectURL(await api(`/actas/${view.id}/signed`, { blob: true })); Object.assign(document.createElement('a'), { href: url, download: view.signed_name || code + '-firmada' }).click(); URL.revokeObjectURL(url) })}>{view.signed_name || 'Acta firmada'}</button>
              <span className="muted"> · acta firmada · {fmtDate(String(view.signed_at).slice(0, 10))}</span></p>
            : <p className="muted">Aún no se ha subido el acta firmada.</p>}
          {!view.voided_at && <p><button className="a-link" onClick={() => setPrinting(true)}>{code}.pdf</button><span className="muted"> · para imprimir · {fmtDate(String(view.date).slice(0, 10))}</span></p>}</div>
        <div className="card"><h3>Cadena de renovaciones</h3>
          {!by && !of && <p className="muted">Sin renovaciones.</p>}
          {of && <p>Renueva a <button className="a-link" onClick={() => setViewId(of.id)}>{actaCode(of)}</button></p>}
          {by && <p>Renovada por <button className="a-link" onClick={() => setViewId(by.id)}>{actaCode(by)}</button></p>}</div>
      </div>
      {preview && !printing && <Modal wide title="Vista previa" onClose={() => setPreview(false)}><ActaPrint acta={view} company={company} versions={versions} /></Modal>}
      {printing && <CopiesDialog copyList={copyList} onClose={() => setPrinting(false)} onPrint={copies => {
        setPrinting(false)
        api('/print', { method: 'POST', body: { acta_id: view.id } }).catch(() => {})
        run(() => downloadPdf(actaDocument(view, company, versions), `${code}${copies.length > 1 ? '-' + copies.length + '-copias' : ''}.pdf`, copies))
      }} />}
      {dialogs}
    </>
  }

  // ----- Listado -----
  const q = f.q.trim().toLowerCase()
  const rows = actas.filter(a => (!f.kind || a.kind === f.kind) && (!f.state || actaState(a).text === f.state)
    && (!q || [actaCode(a), a.snapshot.person?.name, a.snapshot.person?.doc, areaOf(a.snapshot)].join(' ').toLowerCase().includes(q)))
  return <Page title="Actas" actions={staff && <>
    <button className="ghost write" onClick={() => start('devolucion')}>Registrar devolución</button>
    <button className="ghost write" onClick={() => start('renovacion')}>Renovación</button>
    <button className="write" onClick={() => start('entrega')}>+ Nueva entrega</button></>}>
    <p className="muted">Entregas, devoluciones y renovaciones. La vigencia corre desde la fecha de firma. Insumos y periféricos se entregan en «Entrega de insumos».</p>
    <div className="a-filters">
      <input placeholder="N° de acta, nombre o RUT…" value={f.q} onChange={e => setF(s => ({ ...s, q: e.target.value }))} />
      <Select placeholder="Todos los tipos" value={f.kind} options={Object.entries(KIND_NAME).map(([id, text]) => ({ id, text }))} onChange={v => setF(s => ({ ...s, kind: v }))} />
      <Select placeholder="Todos los estados" value={f.state} options={['Pendiente de firma', 'Vigente', 'Firmada', 'Vencida', 'Anulada'].map(t => ({ id: t, text: t }))} onChange={v => setF(s => ({ ...s, state: v }))} />
    </div>
    <Table head={['N°', 'Tipo', 'Trabajador', 'Ítems', 'Emitida', 'Firmada', 'Vence', 'Estado', '']} empty="No hay actas con esos filtros" rows={rows.map(a => {
      const st = actaState(a), due = actaDue(a)
      return { key: a.id, cells: [
        <button className="a-link" onClick={() => setViewId(a.id)}>{actaCode(a)}</button>, KIND_NAME[a.kind], a.snapshot.person?.name || `Área ${areaOf(a.snapshot)}`, a.snapshot.lines.length,
        fmtDate(String(a.date).slice(0, 10)), a.signed_at ? fmtDate(String(a.signed_at).slice(0, 10)) : '—', due ? fmtDate(due) : '—',
        <span className={'tag ' + st.cls} title={a.void_reason}>{st.text}</span>,
        <div className="row">{staff && !a.voided_at && !a.signed_at && <button className="ghost write" onClick={() => setViewId(a.id)}>Subir firmada</button>}
          {staff && !a.voided_at && <button className="ghost danger write" onClick={() => setCancel(a)}>Anular</button>}
          {user.role === 'admin' && a.voided_at && <button className="ghost danger write" onClick={() => removeDoc('/actas', a, 'el acta', actaCode(a), load)}>Eliminar</button>}</div>] }
    })} />
    {dialogs}
  </Page>
}

// Se imprime el acta, se firma y se sube el escaneo con la fecha de firma: desde ahí corre la vigencia.
// Ventana para subir el acta firmada.
function SignedUpload({ acta, months, onDone }) {
  const [file, setFile] = useState(null)
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10))
  const [busy, setBusy] = useState(false)
  const send = async e => {
    e.preventDefault()
    setBusy(true)
    await run(async () => { await api(`/actas/${acta.id}/signed?` + new URLSearchParams({ date, name: file.name }), { method: 'POST', raw: file }); onDone() })
    setBusy(false)
  }
  return <form className="card grid" onSubmit={send}>
    <h3 className="full">Subir acta firmada</h3>
    <p className="full muted">Imprime el PDF, hazlo firmar y sube el escaneo. La vigencia{months ? ` (${months} meses)` : ''} comienza desde la fecha de firma.</p>
    <Field label="Archivo escaneado (PDF o imagen) *"><span className="btn ghost">Elegir archivo<input type="file" hidden accept="application/pdf,image/png,image/jpeg" onChange={e => setFile(e.target.files[0] || null)} /></span>
      <small className="help">{file ? `${file.name} · ${(file.size / 1048576).toFixed(2)} MB` : 'Ningún archivo seleccionado. Máximo 20 MB.'}</small></Field>
    <Field label="Fecha de firma *"><DateInput required value={date} onChange={setDate} /></Field>
    <div className="full"><button disabled={!file || busy}>{busy ? 'Subiendo…' : 'Registrar acta firmada'}</button></div>
  </form>
}

// Trazabilidad de un equipo por su código.
export function Trace({ code }) {
  const [text, setText] = useState('')
  const [scanning, setScanning] = useState(false)
  return <Page title="Trazabilidad" actions={<form className="row" onSubmit={e => {
    e.preventDefault()
    // Un lector de QR o pistola escribe la dirección completa del sticker: se toma solo el código.
    const found = parseCode(text) || text.trim()
    if (found) location.hash = '#/trace/' + encodeURIComponent(found)
    setText('')
  }}>
    <input autoFocus placeholder="Escanee el sticker o escriba código/serie" value={text} onChange={e => setText(e.target.value)} />
    <button>Buscar</button>
    <button type="button" className="ghost" onClick={() => setScanning(true)}>Escanear QR</button>
  </form>}>
    {scanning && <Suspense fallback={null}><Scanner onClose={() => setScanning(false)} onCode={c => { setScanning(false); location.hash = '#/trace/' + encodeURIComponent(c) }} /></Suspense>}
    {code ? <History code={code} key={code} /> : <p className="muted">Busque un equipo para ver su historial completo.</p>}
  </Page>
}

// Línea de tiempo con los movimientos del equipo.
function History({ code }) {
  const [d] = useData('/trace/' + encodeURIComponent(code), null)
  if (!d) return null
  const a = d.asset
  return <>
    <div className="card"><h2>{a.code} · {[a.type, a.brand, a.model].filter(Boolean).join(' ')}</h2>
      <p>Serie: {a.serial || '—'} · Estado: <span className={'tag ' + a.status}>{a.status}</span> · Asignado a: {a.person || (a.status === 'asignado' && a.area ? `Área ${a.area}` : '—')}</p>
      <p>Compra: {fmtDate(a.purchase_date) || '—'} · Garantía: {fmtDate(a.warranty_until) || '—'} · Renovación: {fmtDate(a.renewal_date) || '—'}</p>
    </div>
    <Table head={['Fecha', 'Evento', 'Detalle', 'Registrado por']} rows={d.events.map(e => ({ key: e.id, cells: [
      new Date(e.at).toLocaleString('es'), <span className="tag">{e.kind}</span>, e.detail, e.username] }))} />
  </>
}
