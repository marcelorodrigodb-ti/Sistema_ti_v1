// Genera y descarga el PDF de actas y hojas de entrega, sin librerías externas:
// texto con Helvetica (viene en todo lector de PDF) y el logo como JPEG.

// Hoja carta en puntos, con márgenes normales de 2,5 cm: nada queda en la zona que la impresora recorta.
// Medidas de la página (carta, en puntos) y márgenes.
const W = 612, H = 792, M = 71, WIDE = W - M * 2
// Colores del PDF.
const INK = '#0369a1', SOFT = '#f0f8fd', RULE = '#d6eaf8', GREY = '#555555', BLACK = '#000000'

// Caracteres fuera de Latin-1 que sí existen en la codificación del PDF.
// Caracteres fuera de Latin-1 que Helvetica sí tiene (€, comillas, viñetas) y su código.
const EXTRA = { '€': 128, '…': 133, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151 }
// Texto a bytes WinAnsi para el PDF.
const encode = text => [...String(text)].map(c => {
  const code = EXTRA[c] ?? (c.charCodeAt(0) < 256 && c >= ' ' ? c.charCodeAt(0) : 63)
  const char = String.fromCharCode(code)
  return '()\\'.includes(char) ? '\\' + char : char
}).join('')

// Color hexadecimal a componentes RGB de PDF.
const rgb = hex => [1, 3, 5].map(i => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(3)).join(' ')

// Arial mide igual que Helvetica: sirve para centrar y cortar líneas.
// Lienzo invisible para medir el ancho de los textos.
const ruler = document.createElement('canvas').getContext('2d')
// Ancho de un texto en puntos.
const widthOf = (text, size, bold, space = 0) => {
  ruler.font = `${bold ? 'bold ' : ''}100px Arial, Helvetica, sans-serif`
  return ruler.measureText(text).width * size / 100 + space * [...String(text)].length
}

// Corta un texto en líneas que quepan en el ancho; una palabra demasiado larga se parte.
// Parte un texto en líneas que quepan en un ancho.
function wrap(text, width, size, bold) {
  const lines = []
  for (const paragraph of String(text ?? '').split(/\r?\n/)) {
    let line = ''
    for (let word of paragraph.split(/\s+/).filter(Boolean)) {
      const joined = line ? `${line} ${word}` : word
      if (widthOf(joined, size, bold) <= width) { line = joined; continue }
      if (line) lines.push(line)
      while (widthOf(word, size, bold) > width && word.length > 1) {
        let cut = word.length - 1
        while (cut > 1 && widthOf(word.slice(0, cut), size, bold) > width) cut--
        lines.push(word.slice(0, cut))
        word = word.slice(cut)
      }
      line = word
    }
    lines.push(line)
  }
  return lines
}

// El logo se pasa a JPEG sobre blanco, que es lo que un PDF admite directamente.
// Carga el logo de la empresa y lo convierte a JPEG.
function loadLogo(src) {
  return new Promise(done => {
    if (!src) return done(null)
    const img = new Image()
    img.onerror = () => done(null)
    img.onload = () => {
      const w = img.naturalWidth || 400, h = img.naturalHeight || 140
      const scale = Math.min(1, 600 / w)
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(w * scale)); canvas.height = Math.max(1, Math.round(h * scale))
      const g = canvas.getContext('2d')
      g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height)
      g.drawImage(img, 0, 0, canvas.width, canvas.height)
      done({ w: canvas.width, h: canvas.height, data: atob(canvas.toDataURL('image/jpeg', .92).split(',')[1]) })
    }
    img.src = src
  })
}

// Marca de agua cruzada y translúcida: «COPIA» y debajo a quién corresponde.
// Marca de agua diagonal de cada copia (a quién corresponde).
function stamp(page, mark) {
  const c = Math.cos(Math.PI / 4).toFixed(4), s = Math.sin(Math.PI / 4).toFixed(4), name = mark.toUpperCase()
  const top = 34, bottom = Math.min(46, 600 / widthOf(name, 1, true))
  page.push(`q /GS gs ${rgb('#000000')} rg ${c} ${s} -${s} ${c} ${W / 2} ${H / 2} cm`,
    `BT /B ${top} Tf ${(-widthOf('COPIA', top, true) / 2).toFixed(2)} 10 Td (COPIA) Tj ET`,
    `BT /B ${bottom.toFixed(1)} Tf ${(-widthOf(name, bottom, true) / 2).toFixed(2)} -${(bottom + 6).toFixed(1)} Td (${encode(name)}) Tj ET Q`)
}

// Cuadrícula pequeña de código, versión y fecha de implementación, pegada a la derecha en «right».
function grid(page, text, code, right, top) {
  const widths = code.map(([title, value]) => Math.max(widthOf(title.toUpperCase(), 5.5, false), widthOf(value, 7, true)) + 12)
  const width = widths.reduce((sum, w) => sum + w, 0), at = v => (H - v).toFixed(2), stroke = '0.796 0.835 0.882 RG 0.5 w'
  let x = right - width
  page.push(`${stroke} ${x.toFixed(2)} ${at(top + 19)} ${width.toFixed(2)} 19 re S ${x.toFixed(2)} ${at(top + 9)} m ${right} ${at(top + 9)} l S`)
  code.forEach(([title, value], i) => {
    if (i) page.push(`${stroke} ${x.toFixed(2)} ${at(top)} m ${x.toFixed(2)} ${at(top + 19)} l S`)
    text(title.toUpperCase(), x + widths[i] / 2, top + 6.8, { size: 5.5, color: '#475569', align: 'center' })
    text(value, x + widths[i] / 2, top + 16, { size: 7, bold: true, color: '#475569', align: 'center' })
    x += widths[i]
  })
}

// Arma las páginas de una hoja de entrega o documento tipo tabla.
function build(doc, logo, mark) {
  const pages = []
  let page, y // y se mide desde arriba

  const text = (value, x, top, { size = 10, bold = false, color = BLACK, align = 'left', space = 0 } = {}) => {
    const shift = align === 'left' ? 0 : widthOf(value, size, bold, space) / (align === 'center' ? 2 : 1)
    page.push(`BT /${bold ? 'B' : 'R'} ${size} Tf ${space} Tc ${rgb(color)} rg ${(x - shift).toFixed(2)} ${(H - top).toFixed(2)} Td (${encode(value)}) Tj ET`)
  }
  const box = (x, top, w, h, color) => page.push(`${rgb(color)} rg ${x} ${(H - top - h).toFixed(2)} ${w} ${h.toFixed(2)} re f`)
  const line = (x1, x2, top, color = RULE, thick = 1) => page.push(`${rgb(color)} RG ${thick} w ${x1} ${(H - top).toFixed(2)} m ${x2} ${(H - top).toFixed(2)} l S`)
  const newPage = () => { page = []; pages.push(page); y = M }
  const room = (need, again) => { if (y + need > H - M - 30) { newPage(); again?.() } }

  newPage()
  box(M, y, WIDE, 4, INK)
  y += 14

  // Encabezado: título, número y fecha a la izquierda; logo al centro.
  text(doc.title.toUpperCase(), M, y + 12, { size: 10.5, bold: true, color: INK, space: 1 })
  text(`N° ${doc.number}`, M, y + 32, { size: 15, bold: true })
  text(doc.date, M, y + 47, { size: 9, color: GREY })
  if (logo) {
    const scale = Math.min(94 / logo.w, 29 / logo.h), w = logo.w * scale, h = logo.h * scale
    page.push(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${((W - w) / 2).toFixed(2)} ${(H - (y + 25 - h / 2) - h).toFixed(2)} cm /Logo Do Q`)
  } else text(doc.company, W / 2, y + 30, { size: 12, bold: true, align: 'center' })
  y += 60
  line(M, W - M, y)
  y += 14

  // Ficha del receptor: título y cuatro datos en dos columnas.
  const half = WIDE / 2 - 24
  const cells = doc.info.map(([label, value]) => ({ label, lines: wrap(value || '—', half, 10.5, true) }))
  const rows = [cells.slice(0, 2), cells.slice(2, 4)].map(row => ({ row, h: 18 + Math.max(...row.map(c => c.lines.length)) * 13 }))
  const infoHeight = 36 + rows.reduce((sum, r) => sum + r.h + 4, 0)
  box(M, y, WIDE, infoHeight, SOFT)
  text(doc.infoTitle, M + 14, y + 20, { size: 10.5, bold: true, color: INK })
  line(M + 14, W - M - 14, y + 28)
  let top = y + 36
  for (const { row, h } of rows) {
    row.forEach((c, i) => {
      const x = M + 14 + i * (WIDE / 2)
      text(c.label.toUpperCase(), x, top + 9, { size: 7.5, bold: true, color: INK, space: .8 })
      c.lines.forEach((l, n) => text(l, x, top + 23 + n * 13, { size: 10.5, bold: true }))
    })
    top += h + 4
  }
  y += infoHeight + 16

  // Tabla de artículos, que repite su encabezado si pasa de página.
  const columns = []
  let x = M
  for (const c of doc.columns) { columns.push({ ...c, x, w: c.width * WIDE }); x += c.width * WIDE }
  const put = (value, c, top, style) => text(value, c.right ? c.x + c.w - 10 : c.x + 10, top, { ...style, align: c.right ? 'right' : 'left' })
  const head = () => {
    box(M, y, WIDE, 26, INK)
    columns.forEach(c => put(c.label.toUpperCase(), c, y + 16, { size: 8, bold: true, color: '#ffffff', space: .5 }))
    y += 26
  }
  head()
  for (const row of doc.rows) {
    const wrapped = columns.map((c, i) => wrap(row[i], c.w - 20, 9.5, c.bold))
    const h = 14 + Math.max(...wrapped.map(w => w.length)) * 12
    room(h, head)
    columns.forEach((c, i) => wrapped[i].forEach((l, n) => put(l, c, y + 17 + n * 12, { size: 9.5, bold: c.bold })))
    y += h
    line(M, W - M, y)
  }
  if (doc.total !== undefined) {
    room(26)
    text('Total entregado', M + 10, y + 17, { size: 9.5, bold: true })
    text(String(doc.total), W - M - 10, y + 17, { size: 9.5, bold: true, align: 'right' })
    y += 26
    line(M, W - M, y, INK, 1.5)
  }

  if (doc.notes) {
    const lines = wrap(doc.notes, WIDE - 20, 10, false)
    y += 14
    room(30)
    text('OBSERVACIONES', M + 12, y + 8, { size: 7.5, bold: true, color: INK, space: .8 })
    box(M, y, 2.5, 14, INK)
    y += 14
    for (const l of lines) { room(14); box(M, y, 2.5, 14, INK); text(l, M + 12, y + 10, { size: 10 }); y += 14 }
  }

  // Texto legal: párrafos, listas «1.» y **negrita**, igual que en la vista previa.
  if (doc.legal?.some(l => l.trim())) {
    y += 16
    const blocks = []
    for (const raw of doc.legal) {
      const item = raw.trim().match(/^(\d+\.)\s+(.*)$/)
      if (!raw.trim()) blocks.push(null)
      else if (item) blocks.push({ mark: item[1], text: item[2] })
      else if (blocks.at(-1) && !blocks.at(-1).mark) blocks.at(-1).text += ' ' + raw.trim()
      else blocks.push({ text: raw.trim() })
    }
    for (const block of blocks.filter(Boolean)) {
      const left = M + (block.mark ? 18 : 0)
      const words = block.text.split(/\*\*(.+?)\*\*/g).flatMap((part, i) => part.split(/\s+/).filter(Boolean).map(w => ({ w, bold: i % 2 === 1 })))
      let current = [], used = 0, first = true
      const flush = () => {
        room(14)
        if (first && block.mark) text(block.mark, M + 2, y + 10, { size: 9.5 })
        let at = left
        for (const part of current) { text(part.w, at, y + 10, { size: 9.5, bold: part.bold }); at += widthOf(part.w + ' ', 9.5, part.bold) }
        y += 14; current = []; used = 0; first = false
      }
      for (const part of words) {
        const w = widthOf(part.w + ' ', 9.5, part.bold)
        if (current.length && used + w > W - M - left) flush()
        current.push(part); used += w
      }
      if (current.length) flush()
      y += 6
    }
  }

  // Firmas, siempre juntas.
  room(110)
  y += 70
  const each = Math.min(200, WIDE / doc.signatures.length - 16)
  doc.signatures.forEach(([role, name, detail], i) => {
    const center = M + (WIDE / doc.signatures.length) * (i + .5)
    line(center - each / 2, center + each / 2, y, BLACK, .8)
    let at = y + 14
    for (const l of wrap(name || ' ', each, 10, true)) { text(l, center, at, { size: 10, bold: true, align: 'center' }); at += 12 }
    if (detail) for (const l of wrap(detail, each, 8.5, false)) { text(l, center, at, { size: 8.5, color: GREY, align: 'center' }); at += 11 }
    text(role.toUpperCase(), center, at + 4, { size: 7.5, bold: true, color: INK, align: 'center', space: 1 })
  })

  pages.forEach((content, i) => {
    page = content
    if (doc.code) grid(page, text, doc.code, W - M, 40)
    // Marca de agua cruzada y translúcida: «COPIA» y debajo a quién corresponde.
    if (mark) stamp(page, mark)
    line(M, W - M, H - M - 16)
    text(doc.footer, W / 2, H - M, { size: 8.5, color: GREY, align: 'center' })
    if (pages.length > 1) text(`${i + 1} / ${pages.length}`, W - M, H - M + 12, { size: 8.5, color: GREY, align: 'right' })
  })
  return pages.map(p => p.join('\n'))
}


// Diseño del acta: banda de color con logo y número, datos de la persona, detalle de equipos,
// condiciones, vigencia, firmas y pie con fecha de generación y página.
// Arma las páginas de un acta (datos, equipos, texto legal y firmas).
function buildActa(doc, logo, mark) {
  const X = 45, WD = W - X * 2, BLUE = '#3b5bdb', PALE_BLUE = '#dbe4ff', DARK = '#1f2430', MUTE = '#667085', PALE = '#f6f8fb', RULE2 = '#d9dde6'
  const LIMIT = 722
  const pages = []
  let page, y
  const text = (value, x, top, { size = 10, bold = false, color = DARK, align = 'left', space = 0 } = {}) => {
    const shift = align === 'left' ? 0 : widthOf(value, size, bold, space) / (align === 'center' ? 2 : 1)
    page.push(`BT /${bold ? 'B' : 'R'} ${size} Tf ${space} Tc ${rgb(color)} rg ${(x - shift).toFixed(2)} ${(H - top).toFixed(2)} Td (${encode(value)}) Tj ET`)
  }
  const line = (x1, x2, top, color = RULE2, thick = 0.6) => page.push(`${rgb(color)} RG ${thick} w ${x1} ${(H - top).toFixed(2)} m ${x2} ${(H - top).toFixed(2)} l S`)
  const rbox = (x, top, w, h, r, fill, stroke) => {
    const b = H - top - h, k = r * 0.5523
    page.push(`${rgb(fill)} rg ${stroke ? rgb(stroke) + ' RG 0.6 w ' : ''}${x + r} ${b} m ${x + w - r} ${b} l ${x + w - r + k} ${b} ${x + w} ${b + r - k} ${x + w} ${b + r} c ${x + w} ${b + h - r} l`
      + ` ${x + w} ${b + h - r + k} ${x + w - r + k} ${b + h} ${x + w - r} ${b + h} c ${x + r} ${b + h} l ${x + r - k} ${b + h} ${x} ${b + h - r + k} ${x} ${b + h - r} c ${x} ${b + r} l ${x} ${b + r - k} ${x + r - k} ${b} ${x + r} ${b} c h ${stroke ? 'B' : 'f'}`)
  }
  const section = (title, top) => { page.push(`${rgb(BLUE)} rg ${X} ${(H - top - 2).toFixed(2)} 3 11 re f`); text(title, X + 10, top + 7, { size: 9, bold: true, color: BLUE, space: .4 }) }
  const newPage = first => {
    page = []; pages.push(page)
    if (first) return
    rbox(X, 36, WD, 26, 6, BLUE)
    text(`${doc.company} · Acta ${doc.number}`, X + 14, 53, { size: 10, bold: true, color: '#ffffff' })
    y = 86
  }
  const room = need => { if (y + need > LIMIT) newPage() }

  // Banda de encabezado
  newPage(true)
  const SIDE = WD * .32, MID = WD - SIDE * 2 - 24
  const company = wrap(doc.company, SIDE - 14, 12, true), tagline = wrap(doc.tagline, SIDE - 14, 7.5, false), title = wrap(doc.title.toUpperCase(), MID, 11.5, true)
  const left = company.length * 14 + tagline.length * 10 + 11
  const band = Math.max(72, left + 24, title.length * 14 + 46)
  rbox(X, 36, WD, band, 8, BLUE)
  let at = 36 + (band - left) / 2
  for (const l of company) { text(l, X + 14, at + 11, { size: 12, bold: true, color: '#ffffff' }); at += 14 }
  for (const l of tagline) { text(l, X + 14, at + 8, { size: 7.5, color: PALE_BLUE }); at += 10 }
  text(doc.longDate, X + 14, at + 9, { size: 8, color: PALE_BLUE })
  at = 36 + (band - (title.length * 14 + 20)) / 2
  for (const l of title) { text(l, W / 2, at + 11, { size: 11.5, bold: true, color: '#ffffff', align: 'center' }); at += 14 }
  text(`N° ${doc.number}`, W / 2, at + 17, { size: 15, bold: true, color: '#ffffff', align: 'center' })
  // Tabla del código a la derecha: títulos en la primera columna y datos en la segunda.
  if (doc.code) {
    const c1 = Math.max(...doc.code.map(([k]) => widthOf(k, 7.5, false))) + 12, c2 = Math.max(...doc.code.map(([, v]) => widthOf(v, 7.5, true))) + 12
    const x = W - X - 14 - c1 - c2, top = 36 + (band - 45) / 2, v = y0 => (H - y0).toFixed(2), stroke = `${rgb('#a5b4fc')} RG 0.6 w`
    page.push(`${stroke} ${x.toFixed(2)} ${v(top + 45)} ${(c1 + c2).toFixed(2)} 45 re S ${(x + c1).toFixed(2)} ${v(top)} m ${(x + c1).toFixed(2)} ${v(top + 45)} l S`)
    doc.code.forEach(([k, value], i) => {
      if (i) page.push(`${stroke} ${x.toFixed(2)} ${v(top + i * 15)} m ${(x + c1 + c2).toFixed(2)} ${v(top + i * 15)} l S`)
      text(k, x + 6, top + i * 15 + 10, { size: 7.5, color: PALE_BLUE })
      text(value, x + c1 + 6, top + i * 15 + 10, { size: 7.5, bold: true, color: '#ffffff' })
    })
  }

  // Descripción del documento
  y = 36 + band + 22
  for (const l of wrap(doc.subtitle, WD, 9.5, false)) { text(l, W / 2, y, { size: 9.5, color: MUTE, align: 'center' }); y += 12 }
  y += 14

  // Datos de la persona
  section(doc.infoTitle.toUpperCase(), y)
  y += 12
  const rowH = 19, boxH = doc.fields.length * rowH + 12
  rbox(X, y, WD, boxH, 6, PALE)
  doc.fields.forEach(([label, value], i) => {
    const base = y + 20 + i * rowH
    text(label.toUpperCase(), X + 12, base, { size: 7.5, color: MUTE, space: .4 })
    text(wrap(value || '—', WD - 150, 9.5, true)[0], X + 132, base + 1, { size: 9.5, bold: true })
  })
  y += boxH + 22

  // Detalle de equipos
  section(doc.tableTitle.toUpperCase(), y)
  y += 12
  const cols = [['CÓDIGO INVENTARIO', 6, .2], ['MARCA', 84, .15], ['MODELO', 154, .2], ['N° DE SERIE', 246, .2], ['ACCESORIOS', 340, .25]]
    .map(([label, , share]) => ({ label, share }))
  let cx = X + 6
  for (const c of cols) { c.x = cx; c.w = share(c.share); cx += c.w }
  function share(f) { return f * (WD - 12) }
  const head = () => {
    rbox(X, y, WD, 26, 5, PALE)
    cols.forEach(c => text(c.label, c.x, y + 16, { size: 7.5, bold: true, space: .3 }))
    y += 30
  }
  head()
  for (const it of doc.items) {
    const cells = [it.brand, it.model, it.serial, it.accessories].map((v, i) => wrap(v || '—', cols[i + 1].w - 8, 8.5, false))
    const h = 12 + Math.max(2, ...cells.map(c => c.length)) * 11 + 4
    room(h + 4)
    if (y === 86) head()
    text(it.code, cols[0].x, y + 10, { size: 8.5, bold: true })
    text(it.type || '', cols[0].x, y + 21, { size: 7.5, color: MUTE })
    cells.forEach((lines, i) => lines.forEach((l, n) => text(l, cols[i + 1].x, y + 10 + n * 11, { size: 8.5 })))
    y += h
    line(X, W - X, y - 2)
  }
  y += 22

  if (doc.notes) {
    room(40)
    section('OBSERVACIONES', y); y += 16
    for (const l of wrap(doc.notes, WD - 10, 9, false)) { room(12); text(l, X + 4, y, { size: 9 }); y += 12 }
    y += 12
  }

  // Condiciones: párrafos, listas «1.» y **negrita**.
  const blocks = []
  for (const raw of doc.legal || []) {
    const item = raw.trim().match(/^(\d+\.)\s+(.*)$/)
    if (!raw.trim()) blocks.push(null)
    else if (item) blocks.push({ mark: item[1], text: item[2] })
    else if (blocks.at(-1) && !blocks.at(-1).mark) blocks.at(-1).text += ' ' + raw.trim()
    else blocks.push({ text: raw.trim() })
  }
  for (const block of blocks.filter(Boolean)) {
    const left = X + (block.mark ? 18 : 0)
    const words = block.text.split(/\*\*(.+?)\*\*/g).flatMap((part, i) => part.split(/\s+/).filter(Boolean).map(w => ({ w, bold: i % 2 === 1 })))
    let current = [], used = 0, first = true
    const flush = () => {
      room(14)
      if (first && block.mark) text(block.mark, X, y, { size: 9, bold: true })
      let at = left
      for (const part of current) { text(part.w, at, y, { size: 9, bold: part.bold }); at += widthOf(part.w + ' ', 9, part.bold) }
      y += 11.6; current = []; used = 0; first = false
    }
    for (const part of words) {
      const w = widthOf(part.w + ' ', 9, part.bold)
      if (current.length && used + w > W - X - left) flush()
      current.push(part); used += w
    }
    if (current.length) flush()
    y += 4.5
  }

  // Vigencia
  if (doc.validity) {
    const lines = wrap(doc.validity, WD - 80, 9, false)
    const h = Math.max(30, lines.length * 11 + 18)
    room(h + 20); y += 8
    rbox(X, y, WD, h, 6, '#fff7e0', '#f2d58a')
    text('Vigencia', X + 14, y + 17, { size: 9, bold: true, color: '#8a5a00' })
    lines.forEach((l, n) => text(l, X + 64, y + 17 + n * 11, { size: 9, color: '#5c4300' }))
    y += h + 10
  }

  // Firmas, juntas y con la fecha de firma debajo.
  room(150); y += 34
  const n = doc.signatures.length, each = Math.min(170, WD / n - 16)
  doc.signatures.forEach(([role, name, detail], i) => {
    const center = X + (WD / n) * (i + .5)
    text(role.toUpperCase(), center, y, { size: 8.5, bold: true, align: 'center', space: .6 })
    line(center - each / 2, center + each / 2, y + 52, '#000000', .7)
    let at = y + 64
    for (const l of wrap(name || ' ', each, 8.5, true)) { text(l, center, at, { size: 8.5, bold: true, align: 'center' }); at += 10.5 }
    if (detail) for (const l of wrap(detail, each, 7.5, false)) { text(l, center, at, { size: 7.5, color: MUTE, align: 'center' }); at += 9.5 }
  })
  y += 112
  text('Fecha de firma:   ______ / ______ / __________', W / 2, y, { size: 9, align: 'center' })

  // Marca de agua y pie de cada página
  pages.forEach((content, i) => {
    page = content
    if (mark) stamp(page, mark)
    line(X, W - X, 736, RULE2, .5)
    text(`Generado el ${doc.generated}`, X, 749, { size: 7.5, color: MUTE })
    text(doc.number, W / 2, 749, { size: 7.5, color: MUTE, align: 'center' })
    text(`Página ${i + 1} de ${pages.length}`, W - X, 749, { size: 7.5, color: MUTE, align: 'right' })
  })
  return pages.map(p => p.join('\n'))
}

// Arma el archivo: objetos, tabla de posiciones y cierre. Cada carácter es un byte.
// Une páginas, fuentes e imagen en la estructura binaria de un PDF.
function assemble(contents, logo) {
  const objects = []
  const add = body => objects.push(body)
  // Hoja carta: el lector propone ese papel al imprimir y no la reescala.
  add('<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PickTrayByPDFSize true /PrintScaling /None >> >>')
  add('') // el índice de páginas se completa al final
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')
  const image = logo ? add(`<< /Type /XObject /Subtype /Image /Width ${logo.w} /Height ${logo.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${logo.data.length} >>\nstream\n${logo.data}\nendstream`) : 0
  const resources = `<< /ExtGState << /GS << /Type /ExtGState /ca 0.09 >> >> /Font << /R 3 0 R /B 4 0 R >>${image ? ` /XObject << /Logo ${image} 0 R >>` : ''} >>`
  const kids = contents.map(content => {
    const stream = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
    return add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources ${resources} /Contents ${stream} 0 R >>`)
  })
  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] >>`
  let out = '%PDF-1.4\n'
  const offsets = objects.map((body, i) => { const at = out.length; out += `${i + 1} 0 obj\n${body}\nendobj\n`; return at })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return Uint8Array.from(out, c => c.charCodeAt(0))
}

// Con copias, el archivo trae el documento una vez por cada una, cada vez con su marca de agua.
// Genera el PDF (una copia por cada destinatario indicado) y lo descarga.
export async function downloadPdf(doc, filename, copies = []) {
  const logo = await loadLogo(doc.logo)
  const make = doc.layout === 'acta' ? buildActa : build
  const pages = copies.length ? copies.flatMap(c => make(doc, logo, c)) : make(doc, logo)
  const url = URL.createObjectURL(new Blob([assemble(pages, logo)], { type: 'application/pdf' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
