// Estado en vivo para el mapa de red: un ping a los hosts registrados en «Hosts».
import { execFile } from 'node:child_process'
import { isIP } from 'node:net'
import { q } from './db.js'

// Última medición de cada host. La llena el monitoreo; el mapa la lee sin hacer más ping.
export const latest = new Map()

// Solo direcciones IP válidas y sin intérprete de comandos de por medio.
// Hace un ping a una IP (se valida antes la dirección, sin pasar por un intérprete de comandos).
const ping = ip => new Promise(resolve => {
  const args = process.platform === 'win32' ? ['-n', '1', '-w', '1000', ip] : ['-c', '1', '-W', '1', ip]
  execFile('ping', args, { timeout: 4000, windowsHide: true }, (error, out) => {
    // En Windows «host inaccesible» termina sin error: se exige una respuesta con TTL o tiempo.
    const up = !error && /ttl=|(time|tiempo)[=<]/i.test(out)
    // Windows en español escribe «tiempo<1m»: no siempre aparece la «s».
    const ms = String(out).match(/(?:time|tiempo)[=<]\s*([\d.,]+)\s*m/i)?.[1]
    resolve({ up, ms: up && ms ? Number(ms.replace(',', '.')) : null })
  })
})

// Mide varios hosts a la vez y guarda el resultado en "latest".
export async function measure(hosts) {
  const out = {}
  // De a 20, para no saturar el servidor.
  for (let i = 0; i < hosts.length; i += 20)
    await Promise.all(hosts.slice(i, i + 20).map(async h => {
      out[h.id] = await ping(h.ip.trim())
      latest.set(h.id, { ...out[h.id], ip: h.ip, at: Date.now() })
    }))
  return out
}

// Cada cuántos minutos se mide un host; 0 = no se monitorea.
// Cada cuántos minutos se mide un host (0 = no se monitorea).
export const minutes = host => parseInt(host.ping_every ?? '1', 10) || 0
// Hosts de una empresa que están en monitoreo.
export const monitored = async company => (await q('select id, ip, ping_every from hosts where company_id = $1 and ip is not null order by id limit 300', [company]))
  .filter(h => minutes(h) && isIP(h.ip.trim()))

// Ruta con el estado en vivo de los hosts para los mapas.
export function statusRoutes(app, IT, wrap) {
  // Estado de cada host (responde o no, latencia) leído de la última medición.
  app.get('/api/diagrams/status', IT, wrap(async (req, res) => {
    const hosts = {}
    let at = 0
    for (const h of await monitored(req.company)) {
      const last = latest.get(h.id)
      // Si cambió la IP, la medición anterior ya no vale.
      if (!last || last.ip !== h.ip) continue
      hosts[h.id] = { up: last.up, ms: last.ms }
      at = Math.max(at, last.at)
    }
    res.json({ hosts, at: at ? new Date(at).toISOString() : null })
  }))
}
