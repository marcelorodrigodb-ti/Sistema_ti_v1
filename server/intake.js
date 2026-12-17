// Carga masiva del stock inicial: plantilla Excel con listas desplegables y lectura para revisarla.
import express from 'express'
import { q } from './db.js'
import { fail } from './auth.js'
import { writeXlsx, readXlsx, column } from './xlsx.js'

// Estados con los que se puede cargar un equipo en la plantilla.
const STATUS = [{ id: 'disponible', text: 'Disponible' }, { id: 'reparacion', text: 'En reparación' }]
// Columnas de la plantilla de equipos: [campo, título, catálogo de opciones].
const ASSET_COLUMNS = [['type_id', 'Tipo', 'types'], ['model_id', 'Modelo', 'models'], ['serial', 'Serie'], ['code', 'Código actual'],
  ['status', 'Estado', 'status'], ['area_id', 'Área propietaria', 'areas']]
// Columnas de la plantilla de insumos.
const ITEM_COLUMNS = [['id', 'Artículo', 'items'], ['qty', 'Cantidad']]
// Normaliza texto (sin tildes, minúsculas, espacios simples) para comparar lo escrito con el catálogo.
const norm = s => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase()

// Opciones que ya existen en el sistema; los nombres repetidos se distinguen con su número.
// Opciones que ya existen en el sistema (tipos, modelos, áreas...) para las listas desplegables.
async function catalog(company) {
  const list = async sql => {
    const rows = await q(sql, [company])
    const count = new Map()
    for (const r of rows) count.set(norm(r.text), (count.get(norm(r.text)) || 0) + 1)
    return rows.map(r => ({ ...r, text: count.get(norm(r.text)) > 1 ? `${r.text} (#${r.id})` : r.text }))
  }
  const areas = await list('select id, name as text, parent_id from areas where company_id = $1 order by name')
  return {
    types: await list('select id, name as text from asset_types where company_id = $1 and active order by name'),
    models: await list("select m.id, b.name || ' ' || m.name as text, m.type_id from models m join brands b on b.id = m.brand_id where m.company_id = $1 and m.active order by 2"),
    status: STATUS,
    areas,
    items: await list('select id, name as text from consumables where company_id = $1 and active order by name')
  }
}

// Rutas de la carga masiva de stock inicial.
export function intakeRoutes(app, IT, wrap) {
  // Genera la plantilla Excel con listas desplegables.
  app.get('/api/intake/template', IT, wrap(async (req, res) => {
    const data = await catalog(req.company)
    const sources = ['types', 'models', 'status', 'areas', 'items']
    const height = Math.max(1, ...sources.map(s => data[s].length))
    const lists = [['Tipos', 'Modelos', 'Estados', 'Áreas', 'Artículos'],
      ...Array.from({ length: height }, (_, i) => sources.map(s => data[s][i]?.text ?? ''))]
    const dropdowns = columns => columns.flatMap(([, , source], col) => {
      if (!source || !data[source].length) return []
      const letter = column(sources.indexOf(source))
      return [{ col, formula: `Listas!$${letter}$2:$${letter}$${data[source].length + 1}` }]
    })
    const file = writeXlsx([
      { name: 'Equipos', rows: [ASSET_COLUMNS.map(c => c[1])], widths: [20, 32, 22, 18, 16, 26], lists: dropdowns(ASSET_COLUMNS) },
      { name: 'Artículos', rows: [ITEM_COLUMNS.map(c => c[1])], widths: [44, 14], lists: dropdowns(ITEM_COLUMNS), numbers: [1] },
      { name: 'Listas', rows: lists, widths: [20, 32, 16, 26, 44], hidden: true }
    ])
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.set('Content-Disposition', 'attachment; filename="stock-inicial.xlsx"')
    res.send(file)
  }))

  // Lee la planilla y la devuelve como líneas para revisar; no guarda nada.
  app.post('/api/intake/parse', IT, express.raw({ type: () => true, limit: '2mb' }), wrap(async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw fail(400, 'Seleccione un archivo Excel')
    const book = readXlsx(req.body)
    const data = await catalog(req.company)
    const warnings = []
    const read = (sheetName, columns) => {
      const rows = Object.entries(book).find(([n]) => norm(n) === norm(sheetName))?.[1]
      if (!rows?.[0]) throw fail(400, `Falta la hoja «${sheetName}»: use la plantilla descargada`)
      const header = Array.from(rows[0], norm)
      const at = columns.map(([, label]) => header.indexOf(norm(label)))
      if (at.some(i => i < 0)) throw fail(400, `La hoja «${sheetName}» no tiene las columnas de la plantilla`)
      const lines = []
      rows.forEach((row, r) => {
        if (!r || !row || at.every(i => !row[i])) return
        const line = {}
        columns.forEach(([key, label, source], c) => {
          const value = row[at[c]] || ''
          if (!source) return void (line[key] = value.slice(0, 120))
          const found = value && data[source].find(o => norm(o.text) === norm(value))
          if (value && !found) warnings.push(`${sheetName}, fila ${r + 1}: ${label.toLowerCase()} «${value.slice(0, 60)}» no existe en el sistema`)
          line[key] = found ? String(found.id) : ''
        })
        lines.push({ ...line, row: r + 1 })
      })
      if (lines.length > 500) throw fail(400, `La hoja «${sheetName}» tiene más de 500 líneas: divídala en varias cargas`)
      return lines
    }
    const assets = read('Equipos', ASSET_COLUMNS).map(({ row, ...a }) => {
      const type = data.models.find(m => String(m.id) === a.model_id)?.type_id
      if (type && a.type_id && a.type_id !== String(type)) warnings.push(`Equipos, fila ${row}: el modelo es de otro tipo de equipo; revise`)
      return { ...a, type_id: a.type_id || (type ? String(type) : ''), status: a.status || 'disponible' }
    })
    const items = read('Artículos', ITEM_COLUMNS).map(({ row, ...i }) => i)
    if (!assets.length && !items.length) throw fail(400, 'La planilla está vacía')
    res.json({ assets, items, warnings: warnings.slice(0, 100) })
  }))
}
