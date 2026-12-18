// Cierre por inactividad en el navegador: avisa al servidor cuando hay actividad y cierra la pantalla al vencer el tiempo.
import { api } from './api.js'

// Mismo límite que el servidor (30 minutos).
const LIMIT = 30 * 60_000 // igual que en el servidor, que es quien realmente cierra la sesión

// Avisa al servidor cuando el usuario usa la pantalla y, tras 30 minutos quieta, comprueba si la sesión se cerró.
// Empieza a vigilar la actividad del usuario; devuelve la función que la detiene.
export function watchIdle() {
  let last = Date.now(), sent = 0
  const active = () => {
    last = Date.now()
    if (last - sent < 30_000) return
    sent = last
    api('/session/activity', { method: 'POST' }).catch(() => {})
  }
  const check = async () => {
    if (Date.now() - last < LIMIT) return
    // Otra pestaña con la misma sesión puede seguir en uso; si venció, la respuesta 401 lleva al ingreso.
    try { last = Date.now() - (await api('/session/status')).idle * 1000 } catch {}
  }
  const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'scroll', 'touchstart']
  events.forEach(e => window.addEventListener(e, active, { capture: true, passive: true }))
  document.addEventListener('visibilitychange', check)
  const timer = setInterval(check, 15_000)
  return () => {
    events.forEach(e => window.removeEventListener(e, active, { capture: true }))
    document.removeEventListener('visibilitychange', check)
    clearInterval(timer)
  }
}
