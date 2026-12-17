// Catálogo de módulos CRUD: la API y la interfaz se generan a partir de esto.
// Roles que pueden usar cada módulo.
const IT = ['admin', 'ti']
const HR = ['admin', 'ti', 'rrhh']
const ALL = ['admin', 'ti', 'rrhh', 'jefe', 'usuario']
// Atajo para describir un campo: nombre, etiqueta, tipo y extras.
const f = (name, label, type = 'text', extra = {}) => ({ name, label, type, ...extra })
// Campo que apunta a otro módulo (id).
const ref = (name, label, to, extra) => f(name, label, 'ref', { to, ...extra })
// Campo de lista fija de opciones.
const sel = (name, label, options, extra) => f(name, label, 'select', { options, ...extra })
// Marca de campo obligatorio.
const req = { required: true }

// Ruta de una categoría de tickets ("Red / Wifi / Oficina") sin límite de niveles. «a» es el alias de su tabla.
// ids = de la raíz hacia abajo; ok = la categoría y todas sus principales están activas.
const CAT = (a, col, t = 'ticket_categories') => `(with recursive p as (select x.parent_id, x.name::text as path, array[x.id] as ids, x.active as ok from ${t} x where x.id = ${a}.id
  union all select y.parent_id, y.name || ' / ' || p.path, y.id || p.ids, y.active and p.ok from ${t} y join p on y.id = p.parent_id) select ${col} from p where parent_id is null)`
export const categoryPath = (a, t) => CAT(a, 'path', t), categoryIds = (a, t) => CAT(a, 'ids', t), categoryActive = (a, t) => CAT(a, 'ok', t)

// Catálogo de módulos: para cada uno, quién lo lee, quién lo escribe y sus campos. La API (crud.js) y las pantallas (Crud.jsx) se generan a partir de esto.
export const entities = {
  areas: { label: 'Áreas', read: HR, write: HR, fields: [
    f('name', 'Nombre', 'text', req), f('code', 'Código'), ref('parent_id', 'Área superior', 'areas'),
    ref('manager_id', 'Jefe de área (firma las actas)', 'people'), f('active', 'Activo', 'bool', { default: true })] },
  positions: { label: 'Cargos', read: HR, write: HR, fields: [
    f('name', 'Nombre del cargo', 'text', req), ref('area_id', 'Área / departamento (vacío = cargo general)', 'areas'),
    ref('parent_id', 'Reporta a', 'positions'), f('active', 'Activo', 'bool', { default: true })] },
  cost_centers: { label: 'Centros de costo', read: HR, write: HR, fields: [
    f('code', 'Código', 'text', req), f('name', 'Nombre', 'text', req),
    ref('area_id', 'Área', 'areas'), ref('manager_id', 'Responsable', 'people')] },
  people: { label: 'Personas', read: HR, write: HR, fields: [
    f('doc', 'RUT / Documento', 'text', { pending: 'RUT por confirmar' }),
    f('first_names', 'Nombres', 'text', req), f('last_names', 'Apellidos', 'text', req),
    f('email', 'Correo'), f('phone', 'Teléfono'), ref('area_id', 'Área / departamento', 'areas'),
    ref('position_id', 'Cargo', 'positions'), ref('location_id', 'Ubicación', 'locations'), f('location', 'Ubicación', 'text', { readonly: true }),
    ref('boss_id', 'Jefatura directa (firma sus actas)', 'people'),
    sel('status', 'Estado', ['activo', 'con licencia', 'desvinculado'], { default: 'activo' }),
    f('can_sign', 'Autorizado a firmar actas de cualquier persona', 'bool', { default: false }),
    f('hire_date', 'Fecha de ingreso', 'date'), f('termination_date', 'Fecha de desvinculación', 'date'),
    f('notes', 'Observaciones', 'textarea')] },
  asset_types: { label: 'Tipos de equipo', read: IT, write: IT, fields: [
    f('name', 'Nombre', 'text', req), f('prefix', 'Prefijo de código', 'text', { required: true, default: 'EQ' }),
    f('renewal_months', 'Renovación (meses)', 'number'), f('active', 'Activo', 'bool', { default: true }),
    f('form', 'Formulario de ingreso', 'form')] },
  brands: { label: 'Marcas', read: IT, write: IT, fields: [
    f('name', 'Marca', 'text', req), f('active', 'Activo', 'bool', { default: true })] },
  models: { label: 'Modelos', read: IT, write: IT, fields: [
    ref('brand_id', 'Marca', 'brands', req), f('name', 'Modelo', 'text', req), ref('type_id', 'Tipo de equipo', 'asset_types'),
    f('active', 'Activo', 'bool', { default: true }), f('specs', 'Características', 'textarea')],
    columns: ['brand_id', 'name', 'type_id', 'active'] },
  locations: { label: 'Ubicaciones', read: HR, write: IT, fields: [
    f('name', 'Ubicación', 'text', req), ref('parent_id', 'Dentro de (vacío = ubicación principal)', 'locations'), f('address', 'Dirección'), f('active', 'Activo', 'bool', { default: true })] },
  lists: { label: 'Listas', read: IT, write: IT, fields: [
    f('name', 'Nombre', 'text', req)] },
  list_options: { label: 'Opciones de listas', read: IT, write: IT, fields: [
    ref('list_id', 'Lista', 'lists', req), f('name', 'Opción', 'text', req), f('detail', 'Detalle'),
    f('type_ids', 'Solo en', 'ids', { to: 'asset_types' })] },
  suppliers: { label: 'Proveedores', read: IT, write: IT, fields: [
    f('rut', 'RUT', 'text', req), f('code', 'ID interno'), f('name', 'Razón social', 'text', req), f('giro', 'Giro'),
    f('address', 'Dirección'), f('contact', 'Contacto'), f('email', 'Correo'), f('phone', 'Teléfono'),
    f('active', 'Activo', 'bool', { default: true })],
    columns: ['rut', 'code', 'name', 'giro', 'address', 'contact', 'email', 'active'] },
  assets: { label: 'Equipos', read: IT, write: IT, fields: [
    f('code', 'Código (vacío = automático)'), ref('type_id', 'Tipo', 'asset_types', req),
    ref('model_id', 'Modelo (del mantenedor)', 'models'), f('brand', 'Marca', 'text', { readonly: true }), f('model', 'Modelo', 'text', { readonly: true }), f('serial', 'Serie'), f('hostname', 'Nombre / hostname'),
    ref('owner_area_id', 'Área propietaria', 'areas'), ref('bought_area_id', 'Comprado para el área', 'areas'),
    ref('supplier_id', 'Proveedor', 'suppliers'), f('cost', 'Costo', 'number'),
    sel('status', 'Estado', ['disponible', 'asignado', 'reparacion', 'baja'], { default: 'disponible' }),
    ref('person_id', 'Asignado a', 'people', { readonly: true }),
    ref('cost_center_id', 'Centro de costo', 'cost_centers'),
    f('attrs', 'Listas', 'attrs'),
    f('purchase_date', 'Fecha de compra', 'date'), f('warranty_until', 'Garantía hasta', 'date'),
    f('renewal_date', 'Renovar el', 'date'), f('accessories', 'Accesorios', 'accs'), f('specs', 'Otras especificaciones', 'textarea'), f('notes', 'Observaciones', 'textarea')],
    columns: ['code', 'type_id', 'brand', 'model', 'serial', 'status', 'person_id', 'renewal_date'] },
  consumables: { label: 'Consumibles y accesorios', read: IT, write: IT, fields: [
    f('name', 'Nombre', 'text', req),
    sel('category', 'Categoría', ['consumible', 'accesorio', 'periferico'], { default: 'consumible' }),
    f('sku', 'SKU'), sel('kind', 'Tipo', ['Tóner', 'Tinta', 'Cinta', 'Tambor', 'Etiquetas', 'Otro']), f('compatible', 'Compatible con'),
    f('unit', 'Unidad', 'text', { default: 'un' }),
    f('stock', 'Stock', 'number', { readonly: true }), f('min_stock', 'Stock mínimo', 'number', { default: 0 }), f('active', 'Activo', 'bool', { default: true })],
    columns: ['name', 'category', 'sku', 'stock', 'min_stock', 'unit'] },
  ticket_categories: { label: 'Categorías de tickets', read: ALL, write: IT, fields: [
    f('name', 'Nombre', 'text', req), ref('parent_id', 'Categoría principal (vacío = es una categoría principal)', 'ticket_categories'),
    f('active', 'Activa', 'bool', { default: true })],
    columns: ['name', 'parent_id', 'active'] },
  kb_categories: { label: 'Categorías de conocimiento', read: ALL, write: IT, fields: [
    f('name', 'Nombre', 'text', req), ref('parent_id', 'Categoría principal (vacío = es una categoría principal)', 'kb_categories'),
    f('active', 'Activa', 'bool', { default: true })],
    columns: ['name', 'parent_id', 'active'] },
  ticket_replies: { label: 'Respuestas predefinidas', read: IT, write: IT, fields: [
    f('name', 'Título', 'text', req), f('body', 'Texto de la respuesta', 'textarea', req), f('active', 'Activa', 'bool', { default: true })],
    columns: ['name', 'active'] },
  vlans: { label: 'VLAN', read: IT, write: IT, fields: [
    f('vid', 'ID VLAN', 'number', req), f('name', 'Nombre', 'text', req),
    f('subnet', 'Subred'), f('gateway', 'Puerta de enlace'), f('color', 'Color de los puertos', 'color')] },
  hosts: { label: 'Tabla de hosts', read: IT, write: IT, fields: [
    f('hostname', 'Host', 'text', req), f('ip', 'IP'), f('mac', 'MAC'),
    sel('ping_every', 'Hacer ping cada', ['1 minuto', '2 minutos', '5 minutos', '10 minutos', '30 minutos', 'Sin monitoreo'], { default: '1 minuto' }),
    sel('device', 'Tipo de equipo', ['PC', 'Notebook', 'Servidor', 'Máquina virtual', 'Switch', 'Router', 'Firewall', 'Access Point', 'Impresora', 'Impresora de tickets', 'Cámara', 'NVR', 'Reloj control', 'Torniquete', 'ISP', 'Starlink', 'Nube', 'Internet']), f('brand', 'Marca'), f('model', 'Modelo'),
    ref('vlan_id', 'VLAN', 'vlans'), ref('asset_id', 'Equipo', 'assets'), f('notes', 'Notas')] }
}

// Texto con el que se muestra un registro cuando otro lo referencia.
// Expresión SQL con la que se muestra un registro cuando otro lo referencia.
export const display = {
  areas: "name || case when active then '' else ' (inactiva)' end", positions: "name || case when active then '' else ' (inactivo)' end", cost_centers: "code || ' - ' || name", people: "case when coalesce(last_names, '') <> '' then last_names || ', ' || first_names else name end",
  asset_types: 'name', brands: 'name', suppliers: 'name',
  models: "(select b.name from brands b where b.id = brand_id) || ' ' || name", assets: "code || coalesce(' ' || brand, '') || coalesce(' ' || model, '')",
  // Ruta completa: "Planta / Bodega / Estante 1".
  locations: `(with recursive p as (select l.parent_id, l.name as path from locations l where l.id = locations.id
    union all select a.parent_id, a.name || ' / ' || p.path from locations a join p on a.id = p.parent_id) select path from p where parent_id is null)`,
  lists: 'name', list_options: 'name',
  ticket_categories: categoryPath('ticket_categories'), kb_categories: categoryPath('kb_categories', 'kb_categories'),
  vlans: "vid || ' - ' || name", hosts: 'hostname', consumables: 'name'
}
