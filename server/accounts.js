// Cuentas de envío de los avisos (bot de Telegram y correo) configurables desde Redes → Alertas.
// El token y la clave se guardan cifrados (AES-256-GCM). La llave de cifrado vive en un archivo aparte
// (storage/secret.key), que no entra en la base de datos ni en los respaldos: una copia de la base no basta
// para leerlos. Al restaurar en otro servidor sin ese archivo, hay que volver a escribirlos.
// Al iniciar, TELEGRAM_BOT_TOKEN y SMTP_USER / SMTP_PASSWORD de .env se copian (cifrados) a la tabla una sola vez;
// desde entonces manda la tabla. El archivo .env no se modifica.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { q } from './db.js'
import { setSmtpAccount } from './smtp.js'

const env = process.env
const KEY_FILE = path.resolve(env.DB_DRIVER === 'pglite' ? 'storage/demo-secret.key' : 'storage/secret.key')

function key(create) {
  if (!fs.existsSync(KEY_FILE)) {
    if (!create) throw new Error('Falta el archivo de la llave de cifrado (storage/secret.key)')
    fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true })
    fs.writeFileSync(KEY_FILE, crypto.randomBytes(32), { mode: 0o600, flag: 'wx' })
  }
  return fs.readFileSync(KEY_FILE)
}
export const seal = text => {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key(true), iv)
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64')
}
export const unseal = sealed => open(sealed)
const open = sealed => {
  const b = Buffer.from(sealed, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key(false), b.subarray(0, 12))
  d.setAuthTag(b.subarray(12, 28))
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
}

let current = { token: String(env.TELEGRAM_BOT_TOKEN || '').trim(), tokenFrom: env.TELEGRAM_BOT_TOKEN ? 'env' : null, smtpUser: env.SMTP_USER || '', smtpFrom: env.SMTP_USER && env.SMTP_PASSWORD ? 'env' : null, error: null }
export const account = () => current

// Copia a la tabla lo que haya en .env y todavía no se haya copiado ni cambiado en pantalla.
export async function importEnvAccounts() {
  const [row] = await q('select telegram_token, smtp_user, token_imported, smtp_imported from notify_accounts where id = 1')
  const token = String(env.TELEGRAM_BOT_TOKEN || '').trim()
  const update = {}
  if (token && !row?.telegram_token && !row?.token_imported) update.token = token
  if (env.SMTP_USER && env.SMTP_PASSWORD && !row?.smtp_user && !row?.smtp_imported)
    Object.assign(update, { smtpUser: env.SMTP_USER.trim(), smtpPassword: env.SMTP_PASSWORD.replace(/\s+/g, '') })
  if (!Object.keys(update).length) return []
  await saveAccounts(update)
  return Object.keys(update)
}

export async function loadAccounts() {
  const [row] = await q('select telegram_token, smtp_user, smtp_password from notify_accounts where id = 1')
  const next = { token: String(env.TELEGRAM_BOT_TOKEN || '').trim(), tokenFrom: env.TELEGRAM_BOT_TOKEN ? 'env' : null, smtpUser: env.SMTP_USER || '', smtpFrom: env.SMTP_USER && env.SMTP_PASSWORD ? 'env' : null, error: null }
  let smtp = null
  try {
    if (row?.telegram_token) Object.assign(next, { token: open(row.telegram_token), tokenFrom: 'sistema' })
    if (row?.smtp_user && row.smtp_password) {
      smtp = { user: row.smtp_user, password: open(row.smtp_password) }
      Object.assign(next, { smtpUser: smtp.user, smtpFrom: 'sistema' })
    }
  } catch { next.error = 'No se pudieron descifrar las claves guardadas: vuelve a escribirlas.' }
  current = next
  setSmtpAccount(smtp)
}

// Un valor undefined conserva lo guardado; null lo borra (vuelve a regir .env, si lo tiene).
export async function saveAccounts({ token, smtpUser, smtpPassword }) {
  const [row] = await q('select telegram_token, smtp_user, smtp_password from notify_accounts where id = 1')
  const next = {
    token: token === undefined ? row?.telegram_token ?? null : token && seal(token),
    user: smtpUser === undefined ? row?.smtp_user ?? null : smtpUser,
    password: smtpPassword === undefined ? row?.smtp_password ?? null : smtpPassword && seal(smtpPassword)
  }
  await q(`insert into notify_accounts(id, telegram_token, smtp_user, smtp_password, token_imported, smtp_imported) values (1,$1,$2,$3,$4,$5)
    on conflict (id) do update set telegram_token = excluded.telegram_token, smtp_user = excluded.smtp_user, smtp_password = excluded.smtp_password,
      token_imported = notify_accounts.token_imported or excluded.token_imported, smtp_imported = notify_accounts.smtp_imported or excluded.smtp_imported, updated_at = now()`,
    [next.token, next.user, next.password, token !== undefined, smtpUser !== undefined])
  await loadAccounts()
}
