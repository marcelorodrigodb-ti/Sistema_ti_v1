// Mantenedor "Equipamiento TI": agrupa los submenús (tipos, marcas y modelos, listas, formularios...).
import React from 'react'
import { Shapes, Tag, MapPin, Truck, ListChecks, Cable, Wallet, Building2, FileSignature } from 'lucide-react'
import Crud from '../Crud.jsx'
import BrandsModels from './BrandsModels.jsx'
import Lists from './Lists.jsx'
import Forms from './Forms.jsx'
import Articles from './Articles.jsx'
import { Companies } from './Admin.jsx'
import ActaTexts from './ActaTexts.jsx'
import DocVersions from './DocVersions.jsx'

// Grupos de mantenedores en pestañas: [ruta, nombre, icono, botón nuevo, roles (si no son todos los que entran)].
// Pestañas del mantenedor y lo que muestra cada una.
const GROUPS = {
  equipos: ['Equipamiento TI', 'Catálogos que describen los equipos.', [
    ['asset_types', 'Formularios', Shapes], ['lists', 'Listas', ListChecks], ['brands', 'Marcas y modelos', Tag],
    ['consumables', 'Accesorios e insumos', Cable]]],
  cost_centers: ['Centros de costo y proveedores', 'A qué se imputan los equipos y a quién se compran.', [
    ['cost_centers', 'Centros de costo', Wallet, 'Nuevo centro de costo'], ['suppliers', 'Proveedores', Truck, 'Nuevo proveedor', ['admin', 'ti']]]],
  companies: ['Empresa', 'Datos de la empresa, sus ubicaciones y los textos de las actas.', [
    ['companies', 'Empresas', Building2, null, ['admin']], ['locations', 'Ubicaciones', MapPin, 'Nueva ubicación'], ['acta_texts', 'Textos de actas', FileSignature, null, ['admin']]]]
}

// Pantalla del grupo con sus pestañas.
export default function Equipos({ group, tab, entities, user, companies, reload }) {
  const [title, subtitle, all] = GROUPS[group]
  const tabs = all.filter(t => !t[4] || t[4].includes(user.role))
  const [id, , , newLabel] = tabs.find(t => t[0] === tab) || tabs[0]
  return <div className="container">
    <a className="back" href="#/mantenedores">← Mantenedores</a>
    <h1>{title}</h1>
    <p className="subtitle">{subtitle}</p>
    <div className="tabs" role="tablist">{tabs.map(([key, label, Icon]) =>
      <a key={key} role="tab" aria-selected={key === id} className={key === id ? 'on' : ''} href={`#/${group}/${key}`}><Icon size={16} /> {label}</a>)}</div>
    {id === 'companies' ? <Companies companies={companies} reload={reload} /> : id === 'acta_texts' ? <><ActaTexts companies={companies} reload={reload} /><DocVersions /></> : id === 'brands' ? <BrandsModels /> : id === 'asset_types' ? <Forms /> : id === 'lists' ? <Lists /> : id === 'consumables' ? <Articles def={entities.consumables} user={user} /> : <Crud key={id} name={id} def={entities[id]} user={user} inline embedded newLabel={newLabel} />}
  </div>
}
