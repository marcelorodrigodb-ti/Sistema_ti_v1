import React from 'react'
import { Users, Wallet, Shapes, Building2, Network, LifeBuoy } from 'lucide-react'

// Tarjetas de acceso a cada mantenedor.
const CARDS = [
  ['personas', 'Gestión de personas', 'Áreas, cargos, trabajadores y organigrama.', Users, ['admin', 'ti', 'rrhh']],
  ['cost_centers', 'Centros de costo y proveedores', 'Códigos de imputación y datos de proveedores.', Wallet, ['admin', 'ti', 'rrhh']],
  ['equipos', 'Equipamiento TI', 'Formularios de ingreso, listas, marcas y modelos, accesorios.', Shapes, ['admin', 'ti']],
  ['vlans', 'VLAN', 'Redes y puertas de enlace.', Network, ['admin', 'ti']],
  ['mesa', 'Mesa de ayuda', 'Categorías, plazos y respuestas predefinidas de los tickets.', LifeBuoy, ['admin', 'ti']],
  ['companies', 'Empresa', 'Logo, datos, texto de las actas y ubicaciones.', Building2, ['admin', 'ti']]
]

// Permiso del perfil para cada tarjeta.
// Sección de Mantenedores -> módulo de permisos.
const SECTION = { personas: 'm_personas', cost_centers: 'm_costs', equipos: 'm_equipos', vlans: 'm_vlans', companies: 'm_company', mesa: 'm_tickets' }

// Portada de Mantenedores: muestra solo las secciones que el usuario puede ver.
export default function Mantenedores({ user, perms }) {
  return <div className="container">
    <h1>Mantenedores</h1>
    <p className="subtitle">Datos base que usa el resto del sistema.</p>
    <div className="tiles">{CARDS.filter(c => perms ? perms[SECTION[c[0]]]?.includes('v') : c[4].includes(user.role)).map(([id, title, text, Icon]) =>
      <a key={id} className="card tile" href={'#/' + id}><i><Icon size={22} /></i><b>{title}</b><span>{text}</span></a>)}</div>
  </div>
}
