// Genera el certificado raíz y el del servidor: npm run cert
import fs from 'node:fs'
import os from 'node:os'
import crypto from 'node:crypto'
import forge from 'node-forge'

const names = new Set(['localhost', '127.0.0.1', '::1', os.hostname().toLowerCase()])
for (const list of Object.values(os.networkInterfaces()))
  for (const i of list) if (i.family === 'IPv4' && !i.internal) names.add(i.address)
for (const n of (process.env.CERT_HOSTS || '').split(',')) if (n.trim()) names.add(n.trim())
const isIp = n => /^[\d.]+$/.test(n) || n.includes(':')

function certificate(cn, publicKey, days) {
  const c = forge.pki.createCertificate()
  c.publicKey = publicKey
  c.serialNumber = '01' + crypto.randomBytes(15).toString('hex')
  c.validity.notBefore = new Date(Date.now() - 86_400_000)
  c.validity.notAfter = new Date(Date.now() + days * 86_400_000)
  c.setSubject([{ name: 'commonName', value: cn }, { name: 'organizationName', value: 'Sistema TI' }])
  return c
}

const caKeys = forge.pki.rsa.generateKeyPair(2048)
const ca = certificate(`Sistema TI CA (${os.hostname()})`, caKeys.publicKey, 825)
ca.setIssuer(ca.subject.attributes)
ca.setExtensions([
  { name: 'basicConstraints', cA: true, pathLenConstraint: 0, critical: true },
  { name: 'keyUsage', keyCertSign: true, critical: true },
  { name: 'subjectKeyIdentifier' }])
ca.sign(caKeys.privateKey, forge.md.sha256.create())

const keys = forge.pki.rsa.generateKeyPair(2048)
const server = certificate(os.hostname(), keys.publicKey, 824)
server.setIssuer(ca.subject.attributes)
server.setExtensions([
  { name: 'basicConstraints', cA: false },
  { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
  { name: 'extKeyUsage', serverAuth: true },
  { name: 'subjectAltName', altNames: [...names].map(n => isIp(n) ? { type: 7, ip: n } : { type: 2, value: n }) }])
server.sign(caKeys.privateKey, forge.md.sha256.create())

// La clave privada de la CA no se guarda: nadie puede firmar otros certificados con ella.
fs.mkdirSync('certs', { recursive: true })
fs.writeFileSync('certs/ca.crt', forge.pki.certificateToPem(ca))
fs.writeFileSync('certs/server.crt', forge.pki.certificateToPem(server))
fs.writeFileSync('certs/server.key', forge.pki.privateKeyToPem(keys.privateKey))
console.log('Certificado creado en certs/ para:', [...names].join(', '))
