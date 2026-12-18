// Libreta documental: archivos de la empresa (facturas, garantías, contratos, manuales) ligados a un equipo.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { q } from './db.js'
import { allow, fail } from './auth.js'
import { audit } from './audit.js'

// Carpeta de los archivos subidos.
const UPLOADS = path.resolve(process.env.DB_DRIVER === 'pglite' ? 'storage/demo-files' : 'storage/files')
// Categorías posibles de un documento.
export const DOC_CATEGORIES = { factura: 'Factura', garantia: 'Garantía', contrato: 'Contrato', manual: 'Manual', otro: 'Otro' }
// Tamaño máximo por documento (20 MB).
const MAX = 20 * 1048576
// Valida que el valor sea un entero positivo.
const whole = (v, label) => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw fail(400, `${label} inválido`); return n }

// Solo formatos de oficina y de imagen, reconocidos por su contenido y no por la extensión.
// Reconoce el tipo de archivo por su contenido (PDF, PNG, JPG, Office) y no por su extensión.
function sniff(buf) {
  const head = buf.subarray(0, 8)
  if (head.subarray(0, 4).toString('latin1') === '%PDF') return 'pdf'
  if (head[0] === 0x89 && head.subarray(1, 4).toString() === 'PNG') return 'png'
  if (head[0] === 0xff && head[1] === 0xd8) return 'jpg'
  if (head[0] === 0x50 && head[1] === 0x4b) return 'zip'   // docx, xlsx, pptx
  if (head.subarray(0, 4).toString('hex') === 'd0cf11e0') return 'ole' // doc, xls antiguos
  return null
}

// Rutas de la libreta documental. Ver: admin, TI y RR.HH.; subir y borrar: admin y TI.
export function documentRoutes(app) {
  const view = allow('admin', 'ti', 'rrhh'), edit = allow('admin', 'ti')

  // Lista documentos (filtros por equipo y categoría).
  app.get('/api/documents', view, async (req, res, next) => {
    try {
      const own = await q(`select d.id, d.title, d.category, d.file_name, d.size, d.expires_at, d.created_at, d.uploaded_by, 'file' as source,
          d.asset_id, a.code as asset_code, null::text as related from documents d left join assets a on a.id = d.asset_id where d.company_id = $1`, [req.company])
      const actas = await q(`select a.id, 'Acta firmada ' || case a.kind when 'entrega' then 'ENT' when 'devolucion' then 'DEV' else 'REN' end || '-' || lpad(a.number::text, 6, '0') as title,
          'acta' as category, a.signed_name as file_name, 0 as size, null::date as expires_at, a.signed_at as created_at, null::text as uploaded_by, 'acta' as source,
          null::int as asset_id, null::text as asset_code, coalesce(p.name, a.snapshot->>'area') as related
        from actas a left join people p on p.id = a.person_id where a.company_id = $1 and a.signed_file is not null and a.voided_at is null`, [req.company])
      res.json([...own, ...actas].sort((x, y) => String(y.created_at).localeCompare(String(x.created_at))))
    } catch (e) { next(e) }
  })

  // Sube un documento: valida tamaño y tipo real, lo guarda con nombre aleatorio y lo audita.
  app.post('/api/documents', edit, async (req, res, next) => {
    let stored
    try {
      const name = path.basename(String(req.query.name || '')).slice(0, 200)
      const title = String(req.query.title || name).trim().slice(0, 200)
      const category = String(req.query.category || 'otro')
      if (!name || !title) throw fail(400, 'Falta el nombre del documento')
      if (!DOC_CATEGORIES[category]) throw fail(400, 'Categoría inválida')
      const expires = String(req.query.expires_at || '') || null
      if (expires && (!/^\d{4}-\d{2}-\d{2}$/.test(expires) || Number.isNaN(Date.parse(expires)))) throw fail(400, 'Fecha de vencimiento inválida')
      let assetId = null
      if (req.query.asset_id) {
        assetId = whole(req.query.asset_id, 'Equipo')
        const [a] = await q('select 1 from assets where id = $1 and company_id = $2', [assetId, req.company])
        if (!a) throw fail(400, 'El equipo no existe')
      }
      const chunks = []; let size = 0
      for await (const c of req) { if ((size += c.length) > MAX) throw fail(413, 'El archivo supera los 20 MB'); chunks.push(c) }
      const buf = Buffer.concat(chunks)
      if (!buf.length) throw fail(400, 'El archivo está vacío')
      if (!sniff(buf)) throw fail(400, 'Formato no permitido: suba PDF, imagen (PNG/JPG) o un documento de Office')
      fs.mkdirSync(UPLOADS, { recursive: true })
      stored = crypto.randomUUID()
      fs.writeFileSync(path.join(UPLOADS, stored), buf)
      const [d] = await q(`insert into documents(company_id, title, category, file_name, stored, size, asset_id, expires_at, uploaded_by)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`, [req.company, title, category, name, stored, size, assetId, expires, req.user.username])
      await audit(req, 'Subió', 'Documentos', `${DOC_CATEGORIES[category]} · ${title}`.slice(0, 200))
      res.json({ ok: true, id: d.id })
    } catch (e) { if (stored) fs.rmSync(path.join(UPLOADS, stored), { force: true }); next(e) }
  })

  // Descarga un documento (siempre como archivo adjunto, nunca se ejecuta en el navegador).
  app.get('/api/documents/:id', view, async (req, res, next) => {
    try {
      const [d] = await q('select * from documents where id = $1 and company_id = $2', [whole(req.params.id, 'Documento'), req.company])
      if (!d) throw fail(404, 'No existe')
      await audit(req, 'Descargó', 'Documentos', d.title)
      res.set('X-Content-Type-Options', 'nosniff')
      res.download(path.join(UPLOADS, d.stored), d.file_name)
    } catch (e) { next(e) }
  })

  // Elimina el documento y su archivo del disco.
  app.delete('/api/documents/:id', edit, async (req, res, next) => {
    try {
      const [d] = await q('delete from documents where id = $1 and company_id = $2 returning *', [whole(req.params.id, 'Documento'), req.company])
      if (!d) throw fail(404, 'No existe')
      fs.rmSync(path.join(UPLOADS, d.stored), { force: true })
      await audit(req, 'Eliminó', 'Documentos', d.title)
      res.json({ ok: true })
    } catch (e) { next(e) }
  })
}
