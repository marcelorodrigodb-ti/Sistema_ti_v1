// Reinicio del servicio desde la pantalla (solo administradores). El proceso se cierra y el guardián
// (scripts/servicio.ps1) lo vuelve a iniciar a los 10 segundos; no necesita permisos sobre Windows.
import { allow, fail, confirmPassword } from './auth.js'
import { audit } from './audit.js'
import { announceRestart } from './alerts.js'
import { backupRunning } from './backups.js'

const started = Date.now()
// Sin guardián, cerrar el proceso dejaría el sistema abajo: ahí el botón no hace nada.
const supervised = process.env.SISTEMA_SUPERVISADO === '1'
let restarting = false

export function restartRoutes(app, wrap) {
  const ADMIN = allow('admin')
  app.get('/api/system/status', ADMIN, wrap(async (req, res) => res.json({ started, supervised })))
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
