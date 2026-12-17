// Textos del acta: el administrador los escribe con un formato sencillo ("# Título" y **negrita**) y aquí se convierten en líneas para la pantalla y el PDF.
import React from 'react'

// Texto legal de cada tipo de acta. Parte vacío: cada empresa escribe el suyo en Mantenedores → Empresa → Textos de actas.
// Tipos de acta y su texto por defecto (vacío: cada empresa escribe el suyo).
export const ACTA_KINDS = [
  { kind: 'entrega', field: 'acta_text', title: 'Acta de entrega', label: 'Texto del acta de entrega',
    help: 'Texto legal que se imprime sobre las firmas.',
    text: '' },
  { kind: 'devolucion', field: 'acta_return_text', title: 'Acta de devolución', label: 'Texto del acta de devolución',
    help: 'Párrafo legal del acta de devolución.',
    text: '' },
  { kind: 'renovacion', field: 'acta_renewal_text', title: 'Acta de renovación', label: 'Texto del acta de renovación',
    help: 'Párrafo legal del acta de renovación (revalidación).',
    text: '' }
]

// Primera línea «# Título»: reemplaza el título del acta.
// Separa el texto en título y párrafos.
export function parseActaText(text) {
  const lines = String(text || '').trim().split(/\r?\n/)
  const title = lines[0]?.startsWith('# ') ? lines.shift().slice(2).trim() : null
  return { title, lines }
}

// Convierte **texto** en negrita.
const bold = line => line.split(/\*\*(.+?)\*\*/g).map((part, i) => i % 2 ? <b key={i}>{part}</b> : part)

// Admite párrafos, listas «1.» y **negrita**. Se arma con elementos, nunca con HTML escrito por el usuario.
// Dibuja el cuerpo del acta (párrafos y listas) en pantalla.
export function ActaBody({ lines }) {
  const blocks = []
  for (const raw of lines) {
    const line = raw.trim()
    const item = line.match(/^(\d+)\.\s+(.*)$/)
    const last = blocks[blocks.length - 1]
    if (!line) blocks.push(null)
    else if (item) {
      const list = last?.list ? last : blocks[blocks.push({ list: [], start: Number(item[1]) }) - 1]
      list.list.push(item[2])
    } else if (last?.text) last.text.push(line)
    else blocks.push({ text: [line] })
  }
  // Una línea en blanco entre dos puntos no corta la numeración (cada lista conserva su número inicial).
  return <div className="acta-text">{blocks.filter(Boolean).map((b, i) => b.list
    ? <ol key={i} start={b.start}>{b.list.map((t, n) => <li key={n}>{bold(t)}</li>)}</ol>
    : <p key={i}>{bold(b.text.join(' '))}</p>)}</div>
}
