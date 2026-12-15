// Del texto leído solo se toma el código de inventario; nunca se abre una dirección externa.
export function parseCode(text) {
  const raw = String(text || '').trim()
  const match = raw.match(/#\/trace\/([^/?#]+)/)
  if (match) { try { return decodeURIComponent(match[1]) } catch { return '' } }
  return /^[\w .\-/]{1,60}$/.test(raw) ? raw : ''
}
