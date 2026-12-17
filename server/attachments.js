// Archivos adjuntos de los tickets. Se guardan con un nombre aleatorio junto a los demás archivos subidos
// (el nombre original queda solo en la base) y siempre se entregan como descarga.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { q } from './db.js'

export const UPLOADS = path.resolve(process.env.DB_DRIVER === 'pglite' ? 'storage/demo-files' : 'storage/files')
export const MAX_ATTACHMENT = 10 * 1024 * 1024
export const MAX_PER_TICKET = 30

export const cleanName = name => path.basename(String(name || '').replace(/\\/g, '/')).replace(/[\x00-\x1f<>:"|?*]/g, '').trim().slice(0, 200) || 'adjunto'

export const countAttachments = async (ticket, run = q) =>
  (await run('select count(*)::int as n from ticket_attachments where ticket_id = $1', [ticket]))[0].n

// Devuelve false (sin guardar) si el archivo viene vacío, es demasiado grande o el ticket ya está lleno.
export async function saveAttachment({ company, ticket, name, data, internal = false, userId = null, author }) {
  if (!data?.length || data.length > MAX_ATTACHMENT || await countAttachments(ticket) >= MAX_PER_TICKET) return false
  const stored = crypto.randomUUID()
  fs.mkdirSync(UPLOADS, { recursive: true })
  await fs.promises.writeFile(path.join(UPLOADS, stored), data, { flag: 'wx' })
  try {
    await q('insert into ticket_attachments(company_id, ticket_id, name, size, stored, internal, user_id, author) values ($1,$2,$3,$4,$5,$6,$7,$8)',
      [company, ticket, cleanName(name), data.length, stored, internal, userId, author])
  } catch (e) { fs.rmSync(path.join(UPLOADS, stored), { force: true }); throw e }
  return true
}

export const removeFiles = rows => { for (const r of rows) fs.rmSync(path.join(UPLOADS, r.stored), { force: true }) }
