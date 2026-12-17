// Adjuntos de un ticket: subir (botón o pegando una captura), ver las imágenes y descargar.
import React, { useEffect, useState } from 'react'
import { FileText, Lock, Paperclip } from 'lucide-react'
import { api } from '../api.js'
import { run } from '../ui.jsx'

// Tamaño máximo por archivo (igual que en el servidor).
const MAX = 10 * 1024 * 1024
// Extensiones que se muestran como imagen.
const IMAGES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }
// Tipo MIME de una imagen según la extensión de su nombre.
const imageType = name => IMAGES[name.toLowerCase().split('.').pop()]
// Tamaño legible (KB o MB).
const size = n => n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(1) + ' MB'

// Sube archivos a un ticket; devuelve los que no se pudieron subir.
export async function uploadFiles(ticket, files, internal = false) {
  for (const file of files) {
    if (file.size > MAX) throw new Error(`«${file.name}» pesa más de 10 MB`)
    await api(`/helpdesk/${ticket}/attachments?name=${encodeURIComponent(file.name || 'captura.png')}${internal ? '&internal=1' : ''}`, { method: 'POST', raw: file })
  }
}
// Capturas pegadas con Ctrl+V.
// Archivos pegados desde el portapapeles (capturas de pantalla).
export const pasted = e => [...(e.clipboardData?.files || [])]

// Botón para elegir archivos.
export function FileButton({ onFiles, label = 'Adjuntar' }) {
  return <label className="btn ghost write hd-attach"><Paperclip size={14} /> {label}
    <input type="file" multiple hidden onChange={e => { const files = [...e.target.files]; e.target.value = ''; if (files.length) onFiles(files) }} /></label>
}

// Un adjunto: miniatura si es imagen y descarga.
function File({ ticket, f }) {
  const [src, setSrc] = useState(null)
  const type = imageType(f.name)
  const get = () => api(`/helpdesk/${ticket}/attachments/${f.id}`, { blob: true })
  useEffect(() => {
    if (!type) return
    let url = null, alive = true
    get().then(b => { if (alive) setSrc(url = URL.createObjectURL(new Blob([b], { type }))) }).catch(() => {})
    return () => { alive = false; if (url) URL.revokeObjectURL(url) }
  }, [f.id])
  const download = () => run(async () => {
    const url = URL.createObjectURL(await get())
    Object.assign(document.createElement('a'), { href: url, download: f.name }).click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  })
  return <button type="button" className={'hd-file' + (f.internal ? ' internal' : '')} onClick={download} data-tip={`Descargar · ${f.author || ''}`}>
    {src ? <img src={src} alt="" /> : <FileText size={22} />}
    <span>{f.internal && <Lock size={11} />} {f.name}</span><em>{size(f.size)}</em>
  </button>
}

// Lista de adjuntos de un ticket.
export default function Attachments({ ticket, files }) {
  if (!files?.length) return null
  return <div className="hd-files">{files.map(f => <File key={f.id} ticket={ticket} f={f} />)}</div>
}
