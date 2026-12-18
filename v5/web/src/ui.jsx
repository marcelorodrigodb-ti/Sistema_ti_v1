// Piezas de interfaz compartidas por todas las pantallas.
import React, { useCallback, useEffect, useState } from 'react'
import { api } from './api.js'
import { notify, Select, DateInput } from './system.jsx'
export { Select, DateInput }

// Carga datos de la API; devuelve [datos, recargar].
// Hook: carga una ruta de la API y devuelve [datos, recargar]. Los errores se muestran en un aviso.
export function useData(path, initial = []) {
  const [data, setData] = useState(initial)
  const load = useCallback(() => api(path).then(setData).catch(e => notify(e.message)), [path])
  useEffect(() => { load() }, [load])
  return [data, load]
}

// Ejecuta una acción y muestra el error en un aviso si falla (se usa en cada botón que escribe datos).
export const run = async fn => { try { await fn() } catch (e) { await notify(e.message) } }

// Fecha legible (dd-mm-aaaa) a partir de una fecha ISO.
export const fmtDate = v => v ? new Date(v.length === 10 ? v + 'T00:00:00' : v).toLocaleDateString('es') : ''

// Página estándar: título, acciones a la derecha y contenido.
// Versión instalada del sistema (la entrega el servidor desde package.json).
export function Version() {
  const [version, setVersion] = useState('')
  useEffect(() => { api('/version').then(v => setVersion(v.version)).catch(() => {}) }, [])
  return version ? <small className="app-version">Sistema TI v{version}</small> : null
}

export function Page({ title, actions, children }) {
  return <>
    <header className="page"><h1>{title}</h1><div className="row">{actions}</div></header>
    {children}
  </>
}

// Tabla simple con encabezados y filas; muestra un texto cuando no hay registros.
export function Table({ head, rows, empty = 'Sin registros' }) {
  return <div className="card scroll"><table className="rt">
    <thead><tr>{head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
    <tbody>
      {rows.map((r, i) => <tr key={r.key ?? i} className={r.cls} onClick={r.onClick}>{r.cells.map((c, j) => <td key={j} data-label={typeof head[j] === 'string' ? head[j] : undefined}>{c}</td>)}</tr>)}
      {!rows.length && <tr><td colSpan={head.length} className="muted">{empty}</td></tr>}
    </tbody>
  </table></div>
}

// Ventana emergente con título y botón de cerrar.
export function Modal({ title, onClose, children, wide }) {
  return <div className="overlay">
    <div className={'modal' + (wide ? ' wide' : '')}>
      <header className="page"><h2>{title}</h2><button className="ghost" onClick={onClose}>Cerrar</button></header>
      {children}
    </div>
  </div>
}

// Campo de formulario con su etiqueta.
export const Field = ({ label, children, full }) =>
  <label className={full ? 'full' : ''}><span>{label}</span>{children}</label>

// Mover la superficie arrastrando (con el dedo ya lo hace el navegador).
// Arrastrar con el mouse para desplazar un contenedor grande (mapas y dibujos).
export function pan(e) {
  if (e.pointerType !== 'mouse' || e.button !== 0 || e.target.closest('button, a')) return
  const box = e.currentTarget, x = e.clientX + box.scrollLeft, y = e.clientY + box.scrollTop
  const move = m => { box.scrollLeft = x - m.clientX; box.scrollTop = y - m.clientY }
  const stop = () => { box.classList.remove('panning'); removeEventListener('pointermove', move); removeEventListener('pointerup', stop); removeEventListener('pointercancel', stop) }
  box.classList.add('panning')
  addEventListener('pointermove', move)
  addEventListener('pointerup', stop)
  addEventListener('pointercancel', stop)
}
