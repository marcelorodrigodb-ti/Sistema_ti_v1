// Impresión directa en impresoras Zebra (ZPL) a través de «Zebra Browser Print», el programa gratuito de Zebra
// que se instala en el PC donde está conectada la impresora. Cada fila del rollo se dibuja aquí como imagen
// en los puntos exactos de la impresora y se envía tal cual: el navegador no interviene en tamaño, giro ni escala.
import QRCode from 'qrcode'
import JsBarcode from 'jsbarcode'

// Direcciones del servicio local: según si el sistema se abrió por http o por https.
const SERVICES = location.protocol === 'https:' ? ['https://127.0.0.1:9101', 'http://127.0.0.1:9100'] : ['http://127.0.0.1:9100', 'https://127.0.0.1:9101']
const TOKEN = /\{\{([^{}]+)\}\}/g
const fill = (text, data) => String(text ?? '').replace(TOKEN, (_, k) => data[k.trim()] ?? '')
const FONTS = { sans: 'Arial, Helvetica, sans-serif', serif: 'Georgia, "Times New Roman", serif', mono: '"Courier New", monospace' }

// Busca la impresora predeterminada de Browser Print.
export async function findZebra() {
  for (const base of SERVICES) {
    let res
    try { res = await fetch(base + '/default?type=printer') } catch { continue }
    const text = await res.text()
    if (!res.ok || !text.trim()) throw new Error('Browser Print está abierto, pero no tiene una impresora predeterminada. Elíjala en su icono junto al reloj.')
    return { base, device: JSON.parse(text) }
  }
  throw new Error('No se pudo conectar con Zebra Browser Print. Instálelo y ábralo en este equipo, y acepte el permiso que pide para esta página.')
}

// Envía el ZPL a la impresora. El cuerpo va como texto plano, igual que la biblioteca de Zebra.
export async function sendZebra({ base, device }, zpl) {
  const res = await fetch(base + '/write', { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify({ device, data: zpl }) })
  if (!res.ok) throw new Error('La impresora rechazó el envío: ' + (await res.text()).slice(0, 200))
}

const loadImage = src => new Promise(done => {
  const img = new Image()
  img.onload = () => done(img)
  img.onerror = () => done(null)
  img.src = src
})

// Imagen centrada sin deformarse dentro del recuadro (como object-fit: contain).
function contain(g, img, w, h) {
  const k = Math.min(w / img.width, h / img.height)
  g.drawImage(img, (w - img.width * k) / 2, (h - img.height * k) / 2, img.width * k, img.height * k)
}

// Texto con el mismo tamaño, alineación y ajuste de línea que en la vista previa.
function drawText(g, el, text, w, h, dpmm) {
  const size = (el.size || 8) * 0.3528 * dpmm, line = size * 1.15
  g.font = `${el.italic ? 'italic ' : ''}${el.bold ? 700 : 400} ${size}px ${FONTS[el.font] || FONTS.sans}`
  g.textBaseline = 'middle'
  let lines = [text]
  if (el.wrap) {
    lines = []
    for (const paragraph of text.split('\n')) {
      let now = ''
      for (const word of paragraph.split(' ')) {
        const next = now ? now + ' ' + word : word
        if (now && g.measureText(next).width > w) { lines.push(now); now = word } else now = next
      }
      lines.push(now)
    }
  }
  const total = lines.length * line
  const top = el.valign === 'middle' ? (h - total) / 2 : el.valign === 'bottom' ? h - total : 0
  lines.forEach((t, i) => {
    const width = g.measureText(t).width
    const x = el.align === 'center' ? (w - width) / 2 : el.align === 'right' ? w - width : 0
    g.fillText(t, x, top + line * i + line / 2)
    if (el.underline) g.fillRect(x, top + line * i + line / 2 + size * 0.42, width, Math.max(1, size / 14))
  })
}

// Dibuja un elemento de la plantilla en un lienzo de w x h puntos.
async function drawElement(g, el, data, logo, w, h, dpmm) {
  const text = fill(el.text, data)
  g.fillStyle = g.strokeStyle = '#000'
  if (el.type === 'qr') {
    // Cada cuadrito del QR ocupa un número entero de puntos: así sale nítido y se lee bien.
    const { modules } = QRCode.create(text || ' ', { errorCorrectionLevel: 'M' })
    const cell = Math.max(1, Math.floor(Math.min(w, h) / modules.size))
    const x0 = Math.round((w - cell * modules.size) / 2), y0 = Math.round((h - cell * modules.size) / 2)
    for (let y = 0; y < modules.size; y++) for (let x = 0; x < modules.size; x++) if (modules.get(y, x)) g.fillRect(x0 + x * cell, y0 + y * cell, cell, cell)
  } else if (el.type === 'barcode') {
    const canvas = document.createElement('canvas')
    try { JsBarcode(canvas, text || ' ', { displayValue: false, margin: 0, height: Math.max(1, Math.round(h)), width: 2 }) } catch { return }
    g.imageSmoothingEnabled = false
    g.drawImage(canvas, 0, 0, w, h)
  } else if (el.type === 'logo' || el.type === 'image') {
    const src = el.type === 'logo' ? logo : el.src
    const img = src && await loadImage(src)
    if (img) contain(g, img, w, h)
  } else if (el.type === 'box' || el.type === 'ellipse') {
    const stroke = (el.stroke ?? 0.3) * dpmm
    g.lineWidth = stroke
    g.beginPath()
    if (el.type === 'ellipse') g.ellipse(w / 2, h / 2, Math.max(0, (w - stroke) / 2), Math.max(0, (h - stroke) / 2), 0, 0, Math.PI * 2)
    else g.roundRect(stroke / 2, stroke / 2, w - stroke, h - stroke, (el.radius || 0) * dpmm)
    if (stroke) g.stroke()
  } else if (el.type === 'line') g.fillRect(0, 0, w, Math.max(1, h))
  else drawText(g, el, text, w, h, dpmm)
}

// Convierte una fila del rollo (una o más etiquetas lado a lado) en un comando ZPL.
export async function rowZpl(tpl, row, logo, { cols, gap, dx, dy, dpmm, inverted, speed }) {
  const width = Math.round((cols * tpl.width_mm + (cols - 1) * gap) * dpmm), height = Math.round(tpl.height_mm * dpmm)
  const canvas = document.createElement('canvas')
  canvas.width = width; canvas.height = height
  const g = canvas.getContext('2d', { willReadFrequently: true })
  g.fillStyle = '#fff'; g.fillRect(0, 0, width, height)
  for (const [i, data] of row.entries()) {
    g.save()
    g.translate((i * (tpl.width_mm + gap) + dx) * dpmm, dy * dpmm)
    g.beginPath(); g.rect(0, 0, tpl.width_mm * dpmm, height); g.clip()
    for (const el of tpl.elements) {
      const w = el.w * dpmm, h = el.h * dpmm
      g.save()
      g.translate(el.x * dpmm + w / 2, el.y * dpmm + h / 2)
      if (el.rotate) g.rotate(el.rotate * Math.PI / 180)
      g.translate(-w / 2, -h / 2)
      await drawElement(g, el, data, logo, w, h, dpmm)
      g.restore()
    }
    g.restore()
  }
  // Imagen de 1 bit: cada punto oscuro es un 1 (formato ^GFA en hexadecimal).
  const pixels = g.getImageData(0, 0, width, height).data
  const bytes = Math.ceil(width / 8)
  let hex = ''
  for (let y = 0; y < height; y++) {
    for (let b = 0; b < bytes; b++) {
      let v = 0
      for (let bit = 0; bit < 8; bit++) {
        const x = b * 8 + bit, at = (y * width + x) * 4
        if (x < width && pixels[at] * 0.3 + pixels[at + 1] * 0.59 + pixels[at + 2] * 0.11 < 150) v |= 128 >> bit
      }
      hex += v.toString(16).padStart(2, '0').toUpperCase()
    }
  }
  // ^PR fija la velocidad en pulgadas por segundo; sin él vale la configurada en la impresora.
  return `^XA${speed ? '^PR' + speed : ''}^PW${width}^LL${height}^LH0,0^PO${inverted ? 'I' : 'N'}^FO0,0^GFA,${bytes * height},${bytes * height},${bytes},${hex}^FS^XZ\n`
}
