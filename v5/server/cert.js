// Comando "npm run cert": crea los certificados HTTPS desde la línea de comandos (la lógica está en certs.js).
// Crea o renueva los certificados: npm run cert  (crea todo de cero, con CA nueva)
//                                  npm run cert -- --renew  (renueva solo el del servidor, si la CA lo permite)
import { renew, status, hostNames } from './certs.js'
const only = process.argv.includes('--renew')
const before = status()
if (only && !before.auto) console.log('No hay clave de la CA guardada: se crea una CA nueva (habrá que reinstalarla en los equipos).')
const r = await renew({ full: !only })
console.log('Certificado creado en certs/ para:', hostNames().join(', '))
if (r.caChanged) console.log('La CA es nueva: instale certs/ca.crt en los equipos (pantalla de ingreso → Certificado SSL).')
