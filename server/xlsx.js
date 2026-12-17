// Excel (.xlsx) sin dependencias: lo justo para entregar plantillas con listas desplegables y leerlas de vuelta.
import zlib from 'node:zlib'
import { fail } from './auth.js'

// Escapa texto para XML.
const esc = v => String(v ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
// Letra de columna de Excel (0 -> A).
export const column = i => i < 26 ? String.fromCharCode(65 + i) : column(Math.floor(i / 26) - 1) + column(i % 26)
// Cabecera XML y espacios de nombres del formato de Excel.
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

// Empaqueta archivos en un ZIP sin comprimir.
function zip(files) {
  const parts = [], central = []
  let offset = 0
  for (const [name, text] of files) {
    const data = Buffer.from(text), packed = zlib.deflateRawSync(data), file = Buffer.from(name)
    const meta = Buffer.alloc(26)
    meta.writeUInt16LE(20, 0)
    meta.writeUInt16LE(8, 4) // comprimido con deflate
    meta.writeUInt32LE(0x00210000, 6) // fecha fija: 1980-01-01
    meta.writeUInt32LE(zlib.crc32(data), 10)
    meta.writeUInt32LE(packed.length, 14)
    meta.writeUInt32LE(data.length, 18)
    meta.writeUInt16LE(file.length, 22)
    const local = Buffer.concat([Buffer.from('504b0304', 'hex'), meta, file, packed])
    const tail = Buffer.alloc(14)
    tail.writeUInt32LE(offset, 10)
    central.push(Buffer.concat([Buffer.from('504b01021400', 'hex'), meta, tail, file]))
    parts.push(local)
    offset += local.length
  }
  const directory = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, directory, end])
}

// sheets: [{ name, rows, widths, hidden, lists: [{ col, formula }], numbers: [col], upTo }]
// Crea un .xlsx con una o varias hojas, listas desplegables y estilos.
export function writeXlsx(sheets) {
  const sheet = ({ rows, widths = [], lists = [], numbers = [], upTo = 501 }) => {
    const validations = [
      ...lists.map(l => `<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="Valor no válido" error="Elija un valor de la lista." sqref="${column(l.col)}2:${column(l.col)}${upTo}"><formula1>${esc(l.formula)}</formula1></dataValidation>`),
      ...numbers.map(col => `<dataValidation type="whole" operator="greaterThan" allowBlank="1" showErrorMessage="1" errorTitle="Valor no válido" error="Escriba un número mayor que cero." sqref="${column(col)}2:${column(col)}${upTo}"><formula1>0</formula1></dataValidation>`)]
    const cells = (row, r) => row.map((v, i) => v === '' || v == null ? '' :
      `<c r="${column(i)}${r + 1}" t="inlineStr"${r === 0 ? ' s="1"' : ''}><is><t xml:space="preserve">${esc(v)}</t></is></c>`).join('')
    return `${XML}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>`
      // Las celdas van como texto para que Excel no altere series ni códigos (ceros a la izquierda).
      + `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" style="2" customWidth="1"/>`).join('')}</cols>`
      + `<sheetData>${rows.map((row, r) => `<row r="${r + 1}">${cells(row, r)}</row>`).join('')}</sheetData>`
      + (validations.length ? `<dataValidations count="${validations.length}">${validations.join('')}</dataValidations>` : '') + '</worksheet>'
  }
  const ct = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
  return zip([
    ['[Content_Types].xml', `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${ct}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${ct}.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${ct}.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${XML}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${XML}<styleSheet xmlns="${MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDDE3FF"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="1" fillId="2" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheet(s)])
  ])
}

// Tamaño máximo al descomprimir: defensa contra archivos trampa (zip bombs).
const MAX = 8 * 1024 * 1024 // tamaño máximo descomprimido, contra archivos trampa
// Error estándar de archivo inválido.
const bad = () => fail(400, 'El archivo no es un Excel (.xlsx) válido')

// Lee un ZIP en memoria (solo lo que necesita un .xlsx), con límite de tamaño.
function unzip(buf) {
  let end = buf.length - 22
  while (end >= 0 && end > buf.length - 65_600 && buf.readUInt32LE(end) !== 0x06054b50) end--
  if (end < 0 || buf.readUInt32LE(end) !== 0x06054b50) throw bad()
  const files = new Map()
  let at = buf.readUInt32LE(end + 16), left = MAX
  for (let n = Math.min(buf.readUInt16LE(end + 10), 200); n > 0; n--) {
    const method = buf.readUInt16LE(at + 10), size = buf.readUInt32LE(at + 20)
    const nameLength = buf.readUInt16LE(at + 28), local = buf.readUInt32LE(at + 42)
    const name = buf.toString('utf8', at + 46, at + 46 + nameLength)
    at += 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32)
    if (!/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(name)) continue
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const raw = buf.subarray(start, start + size)
    const data = method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, left) }) : raw
    left -= data.length
    if (left < 0) throw bad()
    files.set(name, data.toString('utf8'))
  }
  return files
}

// Deshace el escape de XML.
const unescape = s => s.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (_, e) =>
  e[0] === '#' ? String.fromCodePoint(Number(e[1] === 'x' ? '0x' + e.slice(2) : e.slice(1))) : { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e.toLowerCase()])
// Lee un atributo de una etiqueta XML.
const attr = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]
// Recorre el XML una sola vez: [etiqueta, nombre, cierra] o [texto].
// Parte un XML en etiquetas y textos.
const tokens = xml => (xml || '').match(/<[^<>]*>|[^<]+/g) || []
// Nombre de una etiqueta sin prefijo.
const tagName = t => t.match(/^<\/?(?:\w+:)?([\w]+)/)?.[1]

// Devuelve { nombreDeHoja: [[celdas por fila]] }, hasta maxRows filas por hoja.
// Lee un .xlsx y devuelve las filas como texto (máximo maxRows).
export function readXlsx(buf, maxRows = 1001) {
  let files
  try { files = unzip(buf) } catch { throw bad() }
  const shared = []
  let text = null, inT = false
  for (const t of tokens(files.get('xl/sharedStrings.xml'))) {
    if (t[0] !== '<') { if (inT && text !== null) text += unescape(t); continue }
    const name = tagName(t), closing = t[1] === '/'
    if (name === 'si') { if (closing) shared.push(text ?? ''); text = closing ? null : '' }
    if (name === 't') inT = !closing && !t.endsWith('/>')
  }
  const targets = new Map()
  for (const t of tokens(files.get('xl/_rels/workbook.xml.rels')))
    if (tagName(t) === 'Relationship') targets.set(attr(t, 'Id'), attr(t, 'Target')?.replace(/^\/?(xl\/)?/, 'xl/'))
  const sheets = {}
  for (const t of tokens(files.get('xl/workbook.xml'))) {
    if (tagName(t) !== 'sheet' || t[1] === '/') continue
    const rows = []
    let cell = null, collect = false
    for (const token of tokens(files.get(targets.get(attr(t, 'r:id'))))) {
      if (token[0] !== '<') { if (collect && cell) cell.value += unescape(token); continue }
      const name = tagName(token), closing = token[1] === '/', alone = token.endsWith('/>')
      if (name === 'c') {
        if (!closing && !alone) cell = { ref: attr(token, 'r') || '', type: attr(token, 't'), value: '' }
        else if (closing && cell) {
          const [, letters, number] = cell.ref.match(/^([A-Z]{1,2})(\d+)$/) || []
          const row = Number(number), col = letters ? [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1 : -1
          const value = (cell.type === 's' ? shared[Number(cell.value)] ?? '' : cell.value).trim()
          if (value && col >= 0 && col < 50 && row >= 1 && row <= maxRows) (rows[row - 1] ??= [])[col] = value
          cell = null
        }
      }
      if (name === 'v' || name === 't') collect = !closing && !alone
    }
    sheets[unescape(attr(t, 'name') || '')] = rows
  }
  if (!Object.keys(sheets).length) throw bad()
  return sheets
}
