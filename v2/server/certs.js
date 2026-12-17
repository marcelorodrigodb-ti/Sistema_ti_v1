// Certificado propio del sistema: una CA local (10 años) y el certificado del servidor (≈13 meses) firmado por ella.
// La clave de la CA se guarda cifrada (certs/ca.key.sealed, con storage/secret.key): así el servidor puede renovar SOLO el
// certificado del servidor cuando se acerca su vencimiento, sin tocar la CA y SIN volver a instalar nada en los equipos.
// Si la CA está por vencer (o aún no tiene clave guardada, como en instalaciones antiguas), se crea una CA nueva: eso sí exige
// volver a instalarla en los equipos, y se avisa. Renovar no reinicia el servicio: el certificado nuevo se carga en caliente.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import forge from 'node-forge'

// Carpeta de certificados (certs por defecto).
export const DIR = process.env.CERT_DIR || 'certs'
const file = n => path.join(DIR, n)
// Vigencia del certificado del servidor y de la CA, en días.
const LEAF_DAYS = Number(process.env.CERT_LEAF_DAYS) || 397, CA_DAYS = 3650
const RENEW_LEAF_DAYS = 30   // se renueva el del servidor cuando faltan menos de estos días
const RENEW_CA_DAYS = 90     // y se crea CA nueva cuando a la CA le faltan menos de estos días
const DAY = 86_400_000

const KEY_FILE = path.resolve(process.env.DB_DRIVER === 'pglite' ? 'storage/demo-secret.key' : 'storage/secret.key')
// Llave de cifrado compartida con accounts.js para guardar la clave de la CA.
function secret(create) {
  if (!fs.existsSync(KEY_FILE)) {
    if (!create) return null
    fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true })
    fs.writeFileSync(KEY_FILE, crypto.randomBytes(32), { mode: 0o600, flag: 'wx' })
  }
  return fs.readFileSync(KEY_FILE)
}
// Cifra la clave privada de la CA antes de guardarla en disco.
const seal = text => {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', secret(true), iv)
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64')
}
// Descifra la clave de la CA (devuelve null si no se puede).
const unseal = sealed => {
  const key = secret(false)
  if (!key) return null
  try {
    const b = Buffer.from(sealed, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12))
    d.setAuthTag(b.subarray(12, 28))
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
  } catch { return null }
}

// Nombres que debe cubrir el certificado: el equipo, sus IP actuales y los de CERT_HOSTS.
export function hostNames() {
  const names = new Set(['localhost', '127.0.0.1', '::1', os.hostname().toLowerCase()])
  for (const list of Object.values(os.networkInterfaces()))
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) names.add(i.address)
  for (const n of (process.env.CERT_HOSTS || '').split(',')) if (n.trim()) names.add(n.trim())
  return [...names]
}
// Distingue direcciones IP de nombres DNS para el campo SAN del certificado.
const isIp = n => /^[\d.]+$/.test(n) || n.includes(':')

// Genera un par de claves RSA de 2048 bits.
const keyPair = () => new Promise((resolve, reject) => crypto.generateKeyPair('rsa', { modulusLength: 2048 }, (e, pub, priv) => e ? reject(e) :
  resolve({ publicKey: forge.pki.publicKeyFromPem(pub.export({ type: 'spki', format: 'pem' })), privateKey: forge.pki.privateKeyFromPem(priv.export({ type: 'pkcs8', format: 'pem' })) })))

// Crea un certificado X.509 con el nombre y la vigencia dados.
function base(cn, publicKey, days) {
  const c = forge.pki.createCertificate()
  c.publicKey = publicKey
  c.serialNumber = '01' + crypto.randomBytes(15).toString('hex')
  c.validity.notBefore = new Date(Date.now() - DAY)
  c.validity.notAfter = new Date(Date.now() + days * DAY)
  c.setSubject([{ name: 'commonName', value: cn }, { name: 'organizationName', value: 'Sistema TI' }])
  return c
}

// Crea una autoridad certificadora (CA) nueva.
async function newCa() {
  const keys = await keyPair()
  const ca = base(`Sistema TI CA (${os.hostname()})`, keys.publicKey, CA_DAYS)
  ca.setIssuer(ca.subject.attributes)
  ca.setExtensions([{ name: 'basicConstraints', cA: true, pathLenConstraint: 0, critical: true }, { name: 'keyUsage', keyCertSign: true, critical: true }, { name: 'subjectKeyIdentifier' }])
  ca.sign(keys.privateKey, forge.md.sha256.create())
  return { cert: ca, key: keys.privateKey }
}

// Crea el certificado del servidor firmado por la CA, con todos los nombres e IP del equipo.
async function newLeaf(ca) {
  const keys = await keyPair()
  const leaf = base(os.hostname(), keys.publicKey, LEAF_DAYS)
  leaf.setIssuer(ca.cert.subject.attributes)
  leaf.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: hostNames().map(n => isIp(n) ? { type: 7, ip: n } : { type: 2, value: n }) }])
  leaf.sign(ca.key, forge.md.sha256.create())
  return { cert: leaf, key: keys.privateKey }
}

// Escribe un archivo de forma atómica (archivo temporal y renombre) con permisos restringidos.
const put = (name, data) => { const tmp = file(name) + '.new'; fs.writeFileSync(tmp, data, { mode: 0o600 }); fs.renameSync(tmp, file(name)) }

// La CA con su clave, si la clave está guardada y se puede abrir.
// Carga la CA con su clave, si esa clave está guardada y se puede abrir.
function loadCa() {
  if (!fs.existsSync(file('ca.crt')) || !fs.existsSync(file('ca.key.sealed'))) return null
  const pem = unseal(fs.readFileSync(file('ca.key.sealed'), 'utf8'))
  if (!pem) return null
  try { return { cert: forge.pki.certificateFromPem(fs.readFileSync(file('ca.crt'), 'utf8')), key: forge.pki.privateKeyFromPem(pem) } } catch { return null }
}

const days = d => Math.floor((new Date(d) - Date.now()) / DAY)
const read = n => fs.existsSync(file(n)) ? new crypto.X509Certificate(fs.readFileSync(file(n))) : null

// Estado para la pantalla de Certificado SSL: vencimientos y nombres que faltan en el certificado.
export function status() {
  const ca = read('ca.crt'), leaf = read('server.crt')
  if (!ca || !leaf) return { available: false }
  const san = leaf.subjectAltName || ''
  const missing = hostNames().filter(n => !san.includes((isIp(n) ? 'IP Address:' : 'DNS:') + n) && !(n === '::1' && /IP Address:0:0:0:0:0:0:0:1/.test(san)))
  const keyed = !!loadCa()
  const caLeft = days(ca.validTo), leafLeft = days(leaf.validTo)
  return {
    available: true, ca: { from: ca.validFrom, to: new Date(ca.validTo).toISOString(), days: caLeft },
    server: { from: leaf.validFrom, to: new Date(leaf.validTo).toISOString(), days: leafLeft }, names: hostNames(), missing,
    auto: keyed, // puede renovar solo el certificado del servidor sin cambiar la CA
    caChange: !keyed || caLeft < RENEW_CA_DAYS // la próxima renovación necesitará una CA nueva (reinstalarla en los equipos)
  }
}

let busy = false
// Renueva. «full» fuerza una CA nueva. Devuelve { caChanged }.
export async function renew({ full = false } = {}) {
  if (busy) throw new Error('Ya hay una renovación en curso')
  busy = true
  try {
    fs.mkdirSync(DIR, { recursive: true })
    let ca = full ? null : loadCa()
    const caLeft = ca ? days(ca.cert.validity.notAfter) : -1
    const caChanged = !ca || caLeft < RENEW_CA_DAYS
    if (caChanged) {
      ca = await newCa()
      put('ca.key.sealed', seal(forge.pki.privateKeyToPem(ca.key)))
      put('ca.crt', forge.pki.certificateToPem(ca.cert))
    }
    const leaf = await newLeaf(ca)
    put('server.key', forge.pki.privateKeyToPem(leaf.key))
    put('server.crt', forge.pki.certificateToPem(leaf.cert))
    return { caChanged }
  } finally { busy = false }
}

// Carga el certificado actual en un servidor https que ya está escuchando (sin reiniciar).
// Carga el certificado nuevo en el servidor HTTPS en marcha (sin reiniciar).
export const reload = server => server.setSecureContext({ key: fs.readFileSync(file('server.key')), cert: fs.readFileSync(file('server.crt')) })

// Revisión al iniciar y cada 12 horas. «tell» recibe un texto HTML para avisar por Telegram/correo.
let lastWarn = 0
export function watch(server, tell) {
  const check = async () => {
    try {
      const s = status()
      if (!s.available) return
      const soon = s.server.days < RENEW_LEAF_DAYS
      const names = s.missing.length > 0
      if (!soon && !names) return
      // Si no se puede renovar sin cambiar la CA, no se hace por sorpresa mientras falte tiempo: solo se avisa.
      if (s.caChange && s.server.days > 7) {
        if (soon && Date.now() - lastWarn > DAY && (lastWarn = Date.now())) await tell(`⚠️ El certificado del servidor vence en ${s.server.days} días y su CA no permite renovarlo sin cambiarla. Entre a Respaldos → Certificado SSL y genere uno nuevo (habrá que reinstalar el certificado en los equipos).`)
        return
      }
      const r = await renew()
      reload(server)
      const why = soon ? 'estaba por vencer' : 'cambiaron las direcciones del equipo'
      await tell(r.caChanged
        ? `🔐 Certificado SSL renovado (${why}). Se creó una CA nueva: hay que volver a instalar el certificado en los equipos (pantalla de ingreso → Certificado SSL).`
        : `🔐 Certificado SSL del servidor renovado (${why}). La CA no cambió: no hay que hacer nada en los equipos.`)
    } catch (e) { console.error('Renovación del certificado:', e.message) }
  }
  setTimeout(check, 30_000).unref()
  setInterval(check, 12 * 3600_000).unref()
}
