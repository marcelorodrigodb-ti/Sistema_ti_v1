import React, { useEffect, useRef, useState } from 'react'
import jsQR from 'jsqr'
import { Camera, ImageUp } from 'lucide-react'
import { Modal } from '../ui.jsx'
import { parseCode } from '../code.js'

function decode(source, width, height) {
  const scale = Math.min(1, 1000 / Math.max(width, height))
  const canvas = Object.assign(document.createElement('canvas'), { width: width * scale, height: height * scale })
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)?.data
}

export default function Scanner({ onCode, onClose }) {
  const video = useRef()
  const [error, setError] = useState('')
  const [text, setText] = useState('')
  const done = useRef(false)

  const accept = value => {
    const code = parseCode(value)
    if (!code) return setError('Ese QR no corresponde a un código de inventario.')
    if (done.current) return
    done.current = true
    onCode(code)
  }

  useEffect(() => {
    let stream, timer, closed = false
    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('sin cámara')
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
      if (closed) return stream.getTracks().forEach(t => t.stop())
      video.current.srcObject = stream
      await video.current.play()
      timer = setInterval(() => {
        const v = video.current
        if (!v?.videoWidth) return
        const value = decode(v, v.videoWidth, v.videoHeight)
        if (value) accept(value)
      }, 250)
    }
    start().catch(() => !closed && setError('No se pudo usar la cámara. Revise el permiso y que el sitio abra con HTTPS, o use una de las otras opciones.'))
    return () => { closed = true; clearInterval(timer); stream?.getTracks().forEach(t => t.stop()) }
  }, [])

  const fromImage = async e => {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    try {
      const image = await createImageBitmap(file)
      const value = decode(image, image.width, image.height)
      value ? accept(value) : setError('No se encontró un QR en la imagen.')
    } catch { setError('No se pudo leer la imagen.') }
  }

  return <Modal title="Escanear equipo" onClose={onClose}>
    <div className="scanner">
      <div className="viewfinder"><video ref={video} muted playsInline /><Camera size={40} /><i /></div>
      {error && <p className="alert" role="alert">{error}</p>}
      {/* Un lector USB escribe el código aquí y envía Enter. */}
      <form className="row" onSubmit={e => { e.preventDefault(); accept(text) }}>
        <input autoFocus placeholder="Código o lector USB" value={text} onChange={e => setText(e.target.value)} />
        <button>Validar</button>
      </form>
      <label className="btn ghost"><ImageUp size={16} /> Leer desde una foto<input type="file" accept="image/*" capture="environment" hidden onChange={fromImage} /></label>
    </div>
  </Modal>
}
