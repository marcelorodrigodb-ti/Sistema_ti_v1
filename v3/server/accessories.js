// Accesorios que se pueden marcar en un equipo. Para agregar otro, basta sumarlo a esta lista.
export const ACCESSORIES = ['Mouse', 'Teclado', 'Mouse inalámbrico', 'Kit teclado y mouse inalámbrico', 'Cargador (transformador de corriente)', 'Mochila']

// Solo valores de la lista, sin repetir y en el mismo orden de la lista.
export function cleanAccessories(v, fail) {
  const list = [].concat(v ?? [])
  if (list.some(x => !ACCESSORIES.includes(x))) throw fail(400, 'Accesorio inválido')
  return ACCESSORIES.filter(a => list.includes(a))
}

// Copias del acta: cada una se imprime con una marca de agua que dice a quién corresponde.
export const COPIES = ['Departamento Sistemas TI', 'Recursos Humanos', 'Auditoría', 'Jefatura', 'Trabajador']
