// Descifra el paquete de migración del Sistema TI. Uso: node decifrar.mjs paquete.enc paquete.tar.gz
// La frase de contraseña se lee de la variable de entorno MIGRACION_FRASE (el instalador la pide y no queda escrita en ningún archivo).
import fs from 'node:fs'
import crypto from 'node:crypto'
import { pipeline } from 'node:stream/promises'

const [input, output] = process.argv.slice(2)
const pass = process.env.MIGRACION_FRASE
if (!input || !output || !pass) { console.error('Uso: MIGRACION_FRASE=... node decifrar.mjs paquete.enc paquete.tar.gz'); process.exit(2) }
const MAGIC = 'STIMIG01', HEADER = 8 + 16 + 12, TAG = 16
const size = fs.statSync(input).size
if (size < HEADER + TAG) { console.error('El archivo está incompleto o no es un paquete de migración.'); process.exit(1) }
const fd = fs.openSync(input, 'r')
const header = Buffer.alloc(HEADER), tag = Buffer.alloc(TAG)
fs.readSync(fd, header, 0, HEADER, 0); fs.readSync(fd, tag, 0, TAG, size - TAG); fs.closeSync(fd)
if (header.subarray(0, 8).toString() !== MAGIC) { console.error('No es un paquete de migración del Sistema TI.'); process.exit(1) }
const key = crypto.scryptSync(pass, header.subarray(8, 24), 32, { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 })
const d = crypto.createDecipheriv('aes-256-gcm', key, header.subarray(24, 36))
d.setAAD(header); d.setAuthTag(tag)
try {
  await pipeline(fs.createReadStream(input, { start: HEADER, end: size - TAG - 1 }), d, fs.createWriteStream(output))
} catch {
  fs.rmSync(output, { force: true })
  console.error('La frase de contraseña es incorrecta o el archivo está dañado.')
  process.exit(1)
}
