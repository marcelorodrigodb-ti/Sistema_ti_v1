// La sesión dura lo que dura la pestaña: sobrevive al actualizar, no al abrir una nueva.
localStorage.removeItem('token') // sesiones guardadas por versiones anteriores

export const store = {
  get token() { return sessionStorage.getItem('token') },
  set token(v) { v ? sessionStorage.setItem('token', v) : sessionStorage.removeItem('token') },
  get company() { return localStorage.getItem('company') || '' },
  set company(v) { localStorage.setItem('company', v) },
  readonly: false // perfil de solo lectura; el servidor es quien lo hace cumplir
}

export async function api(path, { method = 'GET', body, raw, blob } = {}) {
  const headers = { Authorization: `Bearer ${store.token}`, 'X-Company': store.company }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetch('/api' + path, { method, headers, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined) })
  if (res.status === 401 && path !== '/login') { if (store.token) sessionStorage.setItem('closed', '1'); store.token = null; location.reload() }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText)
  return blob ? res.blob() : res.json()
}
