// Reinicio del servicio desde la pantalla (solo administradores). El proceso se cierra y el guardián
// (scripts/servicio.ps1) lo vuelve a iniciar a los 10 segundos; no necesita permisos sobre Windows.
import { allow, fail, confirmPassword } from './auth.js'
import { audit } from './audit.js'
import { announceRestart } from './alerts.js'
import { backupRunning } from './backups.js'

// Hora en que arrancó este proceso.
const started = Date.now()
// Sin guardián, cerrar el proceso dejaría el sistema abajo: ahí el botón no hace nada.
// ¿Lo ejecuta el guardián (servicio.ps1)? Solo entonces se puede reiniciar desde la pantalla.
const supervised = process.env.SISTEMA_SUPERVISADO === '1'
// Evita pedir dos reinicios seguidos.
let restarting = false

// Rutas de reinicio (solo administradores).
export function restartRoutes(app, wrap) {
  const ADMIN = allow('admin')
  // Desde cuándo está en marcha y si se puede reiniciar.
  app.get('/api/system/status', ADMIN, wrap(async (req, res) => res.json({ started, supervised })))
  // Reinicia el servicio (pide la clave; se niega si hay un respaldo en curso) y lo anota en la auditoría.
  app.post('/api/system/restart', ADMIN, wrap(async (req, res) => {
    await confirmPassword(req.user.id, req.body?.password)
    if (!supervised) throw fail(400, 'El sistema no está corriendo como servicio: reinícielo desde la consola')
    if (backupRunning()) throw fail(409, 'Hay un respaldo en curso; espere a que termine')
    if (restarting) throw fail(409, 'Ya se está reiniciando')
    restarting = true
    await audit(req, 'Reinició', 'Sistema', 'Servicio')
    // El aviso sale antes de cerrar, pero una falla de Telegram o del correo no detiene el reinicio.
    await Promise.race([announceRestart(req.user.username).catch(() => {}), new Promise(r => setTimeout(r, 10_000))])
    res.json({ ok: true })
    setTimeout(() => process.exit(0), 500)
  }))
}
