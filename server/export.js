// Descarga del inventario de activos en Excel (.xlsx) o CSV. El .xlsx se arma aquí mismo (es un ZIP con XML),
// sin librerías. Los textos se escriben como texto, nunca como fórmulas.
import zlib from 'node:zlib'
import { q } from './db.js'
import { fail, allow } from './auth.js'
import { audit } from './audit.js'

// Nombres legibles de los estados de un equipo.
const STATUS = { disponible: 'Disponible', asignado: 'Asignado', reparacion: 'En reparación', baja: 'De baja' }

// Arma la tabla del inventario (encabezados + filas) con los filtros pedidos, lista para Excel o CSV.
export async function assetSheet(company, filter = {}) {
  const byId = async sql => new Map((await q(sql, [company])).map(r => [r.id, r]))
  const types = await byId('select id, name, form from asset_types where company_id = $1')
  const areas = await byId('select id, name from areas where company_id = $1')
  const people = await byId("select id, case when coalesce(last_names, '') <> '' then last_names || ', ' || first_names else name end as name, location from people where company_id = $1")
  const suppliers = await byId('select id, name from suppliers where company_id = $1')
  const centers = await byId("select id, code || ' - ' || name as name from cost_centers where company_id = $1")
  const lists = await byId('select id, name from lists where company_id = $1')
  const options = await byId('select id, name from list_options where company_id = $1')
  const assets = await q(`select *, purchase_date::text as bought_on, warranty_until::text as warranty_on, renewal_date::text as renews_on
    from assets where company_id = $1 order by code`, [company])

  const name = (map, id) => map.get(id)?.name || ''
  const needle = String(filter.q || '').trim().toLowerCase()
  const rows = assets.filter(a => (!filter.type || a.type_id === Number(filter.type)) && (!filter.status || a.status === filter.status)
    && (!filter.area || a.owner_area_id === Number(filter.area)) && (!filter.bought || a.bought_area_id === Number(filter.bought))
    && (!needle || [a.code, a.serial, a.hostname, `${a.brand || ''} ${a.model || ''}`.trim(), name(people, a.person_id), name(areas, a.owner_area_id)].join(' ').toLowerCase().includes(needle)))

  // Las características dependen del tipo: una columna por cada dato que aparezca en los equipos exportados.
  const extra = new Map()
  const values = rows.map(a => {
    const out = new Map()
    for (const item of types.get(a.type_id)?.form || []) {
      const label = item.kind === 'list' ? name(lists, item.list_id) : item.label + (item.unit ? ` (${item.unit})` : '')
      const v = a.attrs?.[item.key]
      if (!label || v === undefined || v === null || v === '') continue
      extra.set(label, true)
      out.set(label, item.kind === 'list' ? name(options, Number(v)) : item.kind === 'date' ? { date: String(v) } : item.kind === 'bool' ? ([true, 'true', 1, '1'].includes(v) ? 'Sí' : 'No') : item.kind === 'number' && !isNaN(v) ? Number(v) : String(v))
    }
    return out
  })

  const date = v => v ? { date: v } : ''
  const head = ['Código', 'Tipo', 'Marca', 'Modelo', 'Nombre / hostname', 'N° de serie', 'Estado', 'Asignado a', 'Ubicación', 'Área propietaria', 'Comprado para',
    'Centro de costo', 'Proveedor', 'Fecha de compra', 'Garantía hasta', 'Renovar el', 'Costo', 'Accesorios', ...extra.keys(), 'Otras especificaciones', 'Observaciones']
  const data = rows.map((a, i) => [a.code, name(types, a.type_id), a.brand, a.model, a.hostname, a.serial, STATUS[a.status] || a.status, name(people, a.person_id),
    a.person_id ? people.get(a.person_id)?.location : a.status === 'asignado' ? name(areas, a.owner_area_id) : 'TI',
    name(areas, a.owner_area_id), name(areas, a.bought_area_id), name(centers, a.cost_center_id), name(suppliers, a.supplier_id),
    date(a.bought_on), date(a.warranty_on), date(a.renews_on), a.cost ?? '', (a.accessories || []).join(', '),
    ...[...extra.keys()].map(k => values[i].get(k) ?? ''), a.specs, a.notes])
  return [head, ...data]
}

// CSV con punto y coma y BOM (así lo abre Excel en español). Una celda que empiece como fórmula se antecede con un apóstrofo.
// Convierte la tabla a CSV (punto y coma y BOM, como lo abre Excel en español); neutraliza fórmulas.
export function toCsv(table) {
  const cell = v => {
    let s = v?.date !== undefined ? v.date.split('-').reverse().join('-') : String(v ?? '')
    if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = "'" + s
    return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return Buffer.from('\ufeff' + table.map(r => r.map(cell).join(';')).join('\r\n') + '\r\n', 'utf8')
}

// Escapa texto para XML y quita caracteres no válidos.
const xml = s => String(s).replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
// Letra de columna de Excel (0 -> A, 26 -> AA).
const column = i => (i >= 26 ? column(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + i % 26)
// Fecha ISO a número de serie de Excel.
const serialDay = s => (Date.parse(s.slice(0, 10) + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86_400_000

// Construye el archivo .xlsx a mano (un ZIP de XML) sin librerías externas.
export function toXlsx(table, title) {
  const width = table[0].map((_, i) => Math.min(50, Math.max(10, ...table.map(r => r[i]?.date !== undefined ? 12 : String(r[i] ?? '').length + 2))))
  const cell = (v, ref, head) => {
    if (v === null || v === undefined || v === '') return ''
    if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`
    if (v.date !== undefined) { const n = serialDay(v.date); if (Number.isFinite(n)) return `<c r="${ref}" s="2"><v>${n}</v></c>`; v = v.date }
    return `<c r="${ref}" t="inlineStr"${head ? ' s="1"' : ''}><is><t xml:space="preserve">${xml(String(v).slice(0, 32000))}</t></is></c>`
  }
  const last = column(table[0].length - 1) + table.length
  const NS = 'http://schemas.openxmlformats.org', MAIN = `${NS}/spreadsheetml/2006/main`, DOC = `${NS}/officeDocument/2006/relationships`
  const files = {
    '[Content_Types].xml': `<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    '_rels/.rels': `<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${DOC}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${MAIN}" xmlns:r="${DOC}"><sheets><sheet name="${xml(title)}" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${xml(title)}'!$A$1:$${column(table[0].length - 1)}$${table.length}</definedName></definedNames></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${DOC}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${DOC}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd-mm-yyyy"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F4E78"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs></styleSheet>`,
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${width.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${table.map((r, y) => `<row r="${y + 1}">${r.map((v, x) => cell(v, column(x) + (y + 1), !y)).join('')}</row>`).join('')}</sheetData><autoFilter ref="A1:${last}"/></worksheet>`
  }
  return zip(files)
}

// Empaqueta archivos en un ZIP sin comprimir (suficiente para un .xlsx).
function zip(files) {
  const parts = [], index = []
  let offset = 0
  for (const [path, content] of Object.entries(files)) {
    const file = Buffer.from(path), raw = Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + content), data = zlib.deflateRawSync(raw)
    // Campos comunes a la cabecera local y al índice: versión, banderas, método (deflate), hora, fecha, CRC y tamaños.
    const info = Buffer.alloc(26)
    info.writeUInt16LE(20, 0); info.writeUInt16LE(8, 4); info.writeUInt16LE(0x21, 8)
    info.writeUInt32LE(zlib.crc32(raw), 10); info.writeUInt32LE(data.length, 14); info.writeUInt32LE(raw.length, 18); info.writeUInt16LE(file.length, 22)
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), info, file, data)
    const tail = Buffer.alloc(14)
    tail.writeUInt32LE(offset, 10)
    index.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00', 'latin1'), info, tail, file]))
    offset += 4 + info.length + file.length + data.length
  }
  const dir = Buffer.concat(index), end = Buffer.alloc(22)
  end.write('PK\x05\x06', 'latin1'); end.writeUInt16LE(index.length, 8); end.writeUInt16LE(index.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, dir, end])
}

// Ruta de descarga del inventario (solo admin y TI).
export function exportRoutes(app, wrap) {
  app.get('/api/export/assets', allow('admin', 'ti'), wrap(async (req, res) => {
    const format = req.query.format === 'csv' ? 'csv' : req.query.format === 'xlsx' ? 'xlsx' : null
    if (!format) throw fail(400, 'Formato no válido')
    const table = await assetSheet(req.company, req.query)
    const file = format === 'csv' ? toCsv(table) : toXlsx(table, 'Activos')
    await audit(req, 'Descargó', 'Activos', `Inventario en ${format.toUpperCase()} (${table.length - 1} equipos)`)
    res.set('Content-Type', format === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.set('Content-Disposition', `attachment; filename="activos.${format}"`)
    res.send(file)
  }))
}
