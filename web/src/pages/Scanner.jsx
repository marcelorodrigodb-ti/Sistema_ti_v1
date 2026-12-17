import React, { useEffect, useRef, useState } from 'react'
import jsQR from 'jsqr'
import { Camera, ImageUp } from 'lucide-react'
import { Modal } from '../ui.jsx'
import { parseCode } from '../code.js'

// Dice la causa real en vez de un mensaje genérico.
// Traduce los errores de la cámara a un mensaje claro (la cámara exige HTTPS o localhost).
function cameraProblem(e) {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)
    return location.protocol === 'https:'
      ? 'El navegador no confía en el certificado del sitio, y sin eso bloquea la cámara. Instale el certificado en este teléfono (pantalla de ingreso → Certificado SSL) y abra de nuevo el sitio.'
      : 'La cámara solo funciona con HTTPS. Abra el sitio como https://… (no http://).'
  if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') return 'El permiso de la cámara está bloqueado. Toque el candado junto a la dirección, permita la cámara y vuelva a intentar.'
  if (e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError') return 'Este dispositivo no tiene una cámara disponible.'
  if (e?.name === 'NotReadableError' || e?.name === 'AbortError') return 'La cámara está en uso por otra aplicación. Ciérrela y vuelva a intentar.'
  return 'No se pudo usar la cámara.'
}

// Lee un código QR o de barras de una imagen.
function decode(source, width, height) {
  const scale = Math.min(1, 1000 / Math.max(width, height))
  const canvas = Object.assign(document.createElement('canvas'), { width: width * scale, height: height * scale })
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)?.data
}

// Escáner con la cámara del equipo: devuelve el código leído.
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
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } })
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
    start().catch(e => !closed && setError(cameraProblem(e) + ' También puede usar «Leer desde una foto».'))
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
