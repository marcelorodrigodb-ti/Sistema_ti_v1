// Reglas de clave (las mismas que exige el servidor) y generador de claves temporales.
// Reglas de clave (las mismas que exige el servidor) con su verificación.
export const RULES = [
  ['Al menos 10 caracteres', p => p.length >= 10],
  ['Una mayúscula', p => /[A-ZÁÉÍÓÚÑ]/.test(p)],
  ['Una minúscula', p => /[a-záéíóúñ]/.test(p)],
  ['Un número', p => /\d/.test(p)]
]

// Sin caracteres que se confunden al dictarlos o copiarlos (0 y O, 1, l e I).
// Caracteres usados por el generador (sin los que se confunden, como l, 1, O y 0).
const SETS = ['abcdefghijkmnopqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789']
// Todos los caracteres posibles.
const ALL = SETS.join('')

// Azar criptográfico sin sesgo: se descartan los valores que favorecerían a las primeras letras.
// Número aleatorio seguro (criptográfico).
function random(n) {
  const box = new Uint32Array(1), limit = 2 ** 32 - (2 ** 32 % n)
  do crypto.getRandomValues(box); while (box[0] >= limit)
  return box[0] % n
}

// Genera una clave temporal que cumple todas las reglas.
export function generatePassword(length = 12) {
  for (;;) {
    const p = Array.from({ length }, () => ALL[random(ALL.length)]).join('')
    if (SETS.every(set => [...p].some(c => set.includes(c)))) return p
  }
}
