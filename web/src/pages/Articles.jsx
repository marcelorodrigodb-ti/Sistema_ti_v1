// Catálogo de accesorios e insumos: comparten tabla y se separan por categoría.
import React, { useState } from 'react'
import Crud from '../Crud.jsx'

// Las dos vistas del catálogo: accesorios e insumos, con las columnas de cada una.
const VIEWS = {
  accesorios: { label: 'Accesorios', newLabel: 'Nuevo accesorio', category: 'accesorio',
    match: r => r.category !== 'consumible', fields: ['name', 'sku', 'unit', 'min_stock', 'active'] },
  insumos: { label: 'Insumos (tóner, tinta…)', newLabel: 'Nuevo insumo', category: 'consumible',
    match: r => r.category === 'consumible', fields: ['name', 'sku', 'kind', 'compatible', 'unit', 'min_stock', 'active'] }
}

// Catálogo de accesorios e insumos (misma tabla, separados por categoría).
export default function Articles({ def, user }) {
  const [view, setView] = useState('accesorios')
  const { newLabel, category, match, fields } = VIEWS[view]
  const shown = { ...def, columns: fields, fields: fields.map(n => def.fields.find(f => f.name === n)) }
  return <>
    <p className="subtitle">Qué accesorios e insumos existen. Su stock entra por las guías de ingreso.</p>
    <div className="segmented standalone">{Object.entries(VIEWS).map(([key, v]) =>
      <button type="button" key={key} className={key === view ? 'on' : ''} aria-pressed={key === view} onClick={() => setView(key)}>{v.label}</button>)}</div>
    <Crud key={view} name="consumables" def={shown} user={user} inline embedded newLabel={newLabel} filter={match} preset={{ category }} />
  </>
}
