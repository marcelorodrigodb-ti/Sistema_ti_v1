// Versionado de documentos para auditoría: cada tipo tiene código, versión y fecha de implementación.
// Un documento usa la versión que regía en SU fecha, así al reimprimirlo sale igual que cuando se generó.
import React from 'react'
import { fmtDate } from './ui.jsx'

export const DOC_TYPES = [
  { id: 'acta_entrega', text: 'Acta de entrega' },
  { id: 'acta_devolucion', text: 'Acta de devolución' },
  { id: 'acta_renovacion', text: 'Acta de renovación' },
  { id: 'entrega_insumos', text: 'Entrega de insumos y periféricos' },
  { id: 'ingreso', text: 'Comprobante de ingreso manual' }
]

// Versión vigente a la fecha del documento (la de implementación más reciente que no sea posterior). Sin ninguna, null.
export function docVersion(versions, type, date) {
  const day = String(date || '').slice(0, 10)
  return (versions || []).filter(v => v.doc_type === type && v.valid_from <= day).sort((a, b) => b.valid_from.localeCompare(a.valid_from))[0] || null
}

// Casillas [título, valor] que se imprimen en el documento.
export function docCode(versions, type, date) {
  const v = docVersion(versions, type, date)
  return v ? [['Código', v.code], ['Versión', v.version], ['Fecha de implementación', fmtDate(v.valid_from)]] : null
}

// Cuadrícula que va en la parte superior del documento.
export const DocGrid = ({ code }) => code ? React.createElement('div', { className: 'doc-grid' },
  code.map(([title, value]) => React.createElement('div', { key: title }, React.createElement('small', null, title), React.createElement('b', null, value)))) : null
