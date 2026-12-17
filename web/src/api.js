// Cliente de la API: toda petición al servidor pasa por api(). Agrega el token de sesión y la empresa activa.
// La sesión dura lo que dura la pestaña: sobrevive al actualizar, no al abrir una nueva.
localStorage.removeItem('token') // sesiones guardadas por versiones anteriores

// Estado global mínimo: token de sesión (vive solo en esta pestaña), empresa activa y si el usuario es de solo lectura.
export const store = {
  get token() { return sessionStorage.getItem('token') },
  set token(v) { v ? sessionStorage.setItem('token', v) : sessionStorage.removeItem('token') },
  get company() { return localStorage.getItem('company') || '' },
  set company(v) { localStorage.setItem('company', v) },
  readonly: false // perfil de solo lectura; el servidor es quien lo hace cumplir
}

// Hace la petición a /api/<ruta>. Devuelve el JSON; ante un error lanza Error con el mensaje del servidor (y si la sesión venció, vuelve a la pantalla de ingreso).
export async function api(path, { method = 'GET', body, raw, blob } = {}) {
  const headers = { Authorization: `Bearer ${store.token}`, 'X-Company': store.company }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetch('/api' + path, { method, headers, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined) })
  if (res.status === 401 && path !== '/login') { if (store.token) sessionStorage.setItem('closed', '1'); store.token = null; location.reload() }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText)
  return blob ? res.blob() : res.json()
}
