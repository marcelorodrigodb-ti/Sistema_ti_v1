// Registro de switches: sus puertos y qué hay conectado en cada uno.
import { q, tx } from './db.js'
import { fail } from './auth.js'
import { audit } from './audit.js'

// Nombre del módulo en la auditoría.
const MODULE = 'Switches'
// Velocidades admitidas para puertos de cobre y de fibra (SFP).
const SPEEDS = ['100M', '1G', '2.5G', '10G']
const SFP_SPEEDS = ['1G', '10G', '25G']
// Tipos de equipo que se pueden conectar a un puerto.
const KINDS = ['pc', 'servidor', 'impresora', 'ap', 'telefono', 'camara', 'router', 'otro']

// Limpia un texto (largo máximo); vacío pasa a null.
const text = (v, max) => String(v ?? '').trim().slice(0, max) || null
// Valida un entero dentro de un rango.
const whole = (v, min, max, label) => {
  const n = Number(v || 0)
  if (!Number.isInteger(n) || n < min || n > max) throw fail(400, `${label}: use un número entre ${min} y ${max}`)
  return n
}

// Un puerto está ocupado si es origen o destino de un cable.
const usedAt = 'select * from switch_conns where (switch_id = $1 and port = $2) or (peer_switch_id = $1 and peer_port = $2)'

// Busca un switch de la empresa activa (404 si no existe).
async function find(id, company, run = q) {
  const [s] = await run('select * from switches where id = $1 and company_id = $2', [Number(id) || 0, company])
  if (!s) throw fail(404, 'No existe')
  return s
}
// Grupos de puertos: {count, kind: 'rj45'|'sfp', speed, poe}. Los puertos se numeran seguidos, grupo por grupo.
// Un switch anterior a las filas se convierte con la misma numeración (PoE primero, de a 12 por fila, y los SFP al final).
// Parte una cantidad en grupos de un tamaño máximo.
const chunks = (n, size) => Array.from({ length: Math.ceil(n / size) }, (_, i) => Math.min(size, n - i * size))
// Grupos de puertos del switch (los antiguos sin grupos se convierten con la misma numeración).
function rowsOf(s) {
  if (Array.isArray(s.layout)) return s.layout
  const poe = Math.min(s.poe_ports, s.ports)
  return [...chunks(poe, 12).map(count => ({ count, kind: 'rj45', speed: s.speed, poe: true })),
    ...chunks(s.ports - poe, 12).map(count => ({ count, kind: 'rj45', speed: s.speed, poe: false })),
    ...chunks(s.sfp_ports, 12).map(count => ({ count, kind: 'sfp', speed: s.sfp_speed, poe: false }))]
}
// Lista de puertos numerados seguidos, con su nombre (1, 2... y SFP1, SFP2...).
function expand(s) {
  const out = []; let rj = 0, sf = 0
  rowsOf(s).forEach((r, row) => { for (let i = 0; i < r.count; i++) out.push({ n: out.length + 1, row, sfp: r.kind === 'sfp', label: r.kind === 'sfp' ? `SFP${++sf}` : String(++rj) }) })
  return out
}
// Cantidad total de puertos.
const total = s => expand(s).length
// Nombre visible de un puerto a partir de su número.
const portName = (s, n) => expand(s)[n - 1]?.label || String(n)

// Valida los grupos de puertos recibidos (máximo 24 grupos y 96 puertos).
function cleanRows(rows) {
  if (!Array.isArray(rows) || rows.length > 24) throw fail(400, 'Máximo 24 grupos de puertos')
  const out = rows.map(r => {
    const kind = r.kind === 'sfp' ? 'sfp' : 'rj45'
    const speed = String(r.speed || (kind === 'sfp' ? '10G' : '1G'))
    if (!(kind === 'sfp' ? SFP_SPEEDS : SPEEDS).includes(speed)) throw fail(400, 'Velocidad inválida')
    return { name: text(r.name, 40) || '', count: whole(r.count, 1, 48, 'Puertos del grupo'), kind, speed, poe: kind === 'rj45' && !!r.poe }
  })
  if (out.reduce((t, r) => t + r.count, 0) > 96) throw fail(400, 'Un switch admite hasta 96 puertos')
  return out
}

// Datos del equipo (sin puertos: esos se arman por filas).
// Valida los datos del equipo (nombre, modelo, IP, ubicación, host).
function clean(b) {
  const out = { name: text(b.name, 80), model: text(b.model, 120), ip: text(b.ip, 45), location: text(b.location, 120), host_id: Number(b.host_id) || null }
  if (!out.name) throw fail(400, 'Falta: Nombre')
  return out
}

// Rutas de Redes → Switches: equipos, grupos de puertos, posición en el mapa y conexiones.
export function switchRoutes(app, IT, wrap) {
  // Todos los switches de la empresa con sus conexiones.
  app.get('/api/switches', IT, wrap(async (req, res) => res.json({
    switches: (await q('select * from switches where company_id = $1 order by lower(name)', [req.company])).map(s => ({ ...s, layout: rowsOf(s) })),
    links: await q('select * from switch_conns where company_id = $1 order by switch_id, port', [req.company])
  })))

  const save = wrap(async (req, res) => {
    const data = clean(req.body)
    if (data.host_id && !(await q('select 1 from hosts where id = $1 and company_id = $2', [data.host_id, req.company])).length) throw fail(400, 'Host inválido')
    const before = req.params.id ? await find(req.params.id, req.company) : null
    const [same] = await q('select 1 from switches where company_id = $1 and lower(name) = lower($2) and id <> $3', [req.company, data.name, before?.id || 0])
    if (same) throw fail(400, 'Ya hay un switch con ese nombre')
    const keys = Object.keys(data), values = Object.values(data)
    const [row] = before
      ? await q(`update switches set ${keys.map((k, i) => `${k} = $${i + 2}`)} where id = $1 returning *`, [before.id, ...values])
      : await q(`insert into switches(company_id, ports, layout, ${keys}) values ($1, 0, '[]', ${keys.map((_, i) => '$' + (i + 2))}) returning *`, [req.company, ...values])
    await audit(req, before ? 'Modificó' : 'Creó', MODULE, row.name)
    res.json(row)
  })
  // Crea un switch.
  app.post('/api/switches', IT, save)
  // Modifica los datos de un switch.
  app.put('/api/switches/:id', IT, save)

  // Posicion de cada switch en el mapa (arrastrar y soltar). Solo guarda coordenadas.
  app.put('/api/switches/:id/pos', IT, wrap(async (req, res) => {
    const s = await find(req.params.id, req.company)
    const x = Number(req.body.x), y = Number(req.body.y)
    if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 20000 || Math.abs(y) > 20000) throw fail(400, 'Posición inválida')
    await q('update switches set map_x = $2, map_y = $3 where id = $1', [s.id, Math.round(x), Math.round(y)])
    res.json({ ok: true })
  }))

  // Grupos de puertos. Agregar al final y cambiar velocidad o PoE es libre; cambiar o quitar una fila
  // renumera lo que sigue, así que no se permite si hay cables desde ese punto en adelante.
  app.put('/api/switches/:id/layout', IT, wrap(async (req, res) => {
    const out = await tx(async run => {
      await run('select 1 from companies where id = $1 for update', [req.company])
      const s = await find(req.params.id, req.company, run)
      const next = cleanRows(req.body.rows), prev = rowsOf(s)
      let i = 0
      while (i < prev.length && i < next.length && prev[i].count === next[i].count && prev[i].kind === next[i].kind) i++
      const start = prev.slice(0, i).reduce((t, r) => t + r.count, 0)
      const used = await run('select port as n from switch_conns where switch_id = $1 union all select peer_port from switch_conns where peer_switch_id = $1', [s.id])
      if (used.some(u => u.n > start)) throw fail(400, `Hay puertos conectados desde el grupo ${i + 1}: desconéctelos antes de cambiarlo o quitarlo`)
      const rj = next.filter(r => r.kind === 'rj45'), sf = next.filter(r => r.kind === 'sfp')
      const [row] = await run(`update switches set layout = $2, ports = $3, poe_ports = $4, sfp_ports = $5, speed = $6, sfp_speed = $7 where id = $1 returning *`,
        [s.id, JSON.stringify(next), rj.reduce((t, r) => t + r.count, 0), rj.filter(r => r.poe).reduce((t, r) => t + r.count, 0),
          sf.reduce((t, r) => t + r.count, 0), rj[0]?.speed || '1G', sf[0]?.speed || '10G'])
      await audit(req, 'Modificó', MODULE, `${row.name}: ${next.length} grupo(s), ${total(row)} puertos`, [], run)
      return row
    })
    res.json(out)
  }))

  // Elimina un switch y sus conexiones.
  app.delete('/api/switches/:id', IT, wrap(async (req, res) => {
    const s = await find(req.params.id, req.company)
    await q('delete from switches where id = $1', [s.id])
    await audit(req, 'Eliminó', MODULE, s.name)
    res.json({ ok: true })
  }))

  // Conecta un puerto (reemplaza lo que tuviera). Un cable entre switches se guarda una sola vez.
  app.put('/api/switches/:id/ports/:port', IT, wrap(async (req, res) => {
    const b = req.body
    const record = await tx(async run => {
      await run('select 1 from companies where id = $1 for update', [req.company]) // dos personas no ocupan el mismo puerto
      const s = await find(req.params.id, req.company, run)
      const port = whole(req.params.port, 1, total(s), 'Puerto')
      const row = { peer_switch_id: null, peer_port: null, host_id: null, device: null, kind: null, vlan_id: Number(b.vlan_id) || null, notes: text(b.notes, 200) }
      let target
      if (b.type === 'switch') {
        const peer = await find(b.peer_switch_id, req.company, run)
        if (peer.id === s.id) throw fail(400, 'No conecte un switch consigo mismo')
        row.peer_switch_id = peer.id
        row.peer_port = whole(b.peer_port, 1, total(peer), 'Puerto de destino')
        const [taken] = await run(usedAt, [peer.id, row.peer_port])
        const mine = taken && ((taken.switch_id === s.id && taken.port === port) || (taken.peer_switch_id === s.id && taken.peer_port === port))
        if (taken && !mine) throw fail(400, `El puerto ${portName(peer, row.peer_port)} de ${peer.name} ya está ocupado`)
        target = `${peer.name} puerto ${portName(peer, row.peer_port)}`
      } else if (b.type === 'device') {
        if (b.host_id) {
          const [host] = await run('select id, hostname from hosts where id = $1 and company_id = $2', [Number(b.host_id), req.company])
          if (!host) throw fail(400, 'Host inválido')
          row.host_id = host.id
          target = host.hostname
        } else {
          row.device = text(b.device, 120)
          if (!row.device) throw fail(400, 'Indique qué equipo está conectado')
          target = row.device
        }
        row.kind = KINDS.includes(b.kind) ? b.kind : 'otro'
      } else throw fail(400, 'Indique qué conectar')
      if (row.vlan_id && !(await run('select 1 from vlans where id = $1 and company_id = $2', [row.vlan_id, req.company])).length) throw fail(400, 'VLAN inválida')
      await run(`delete from switch_conns where id in (select id from (${usedAt}) u)`, [s.id, port])
      const keys = Object.keys(row)
      await run(`insert into switch_conns(company_id, switch_id, port, ${keys}) values ($1,$2,$3, ${keys.map((_, i) => '$' + (i + 4))})`,
        [req.company, s.id, port, ...Object.values(row)])
      return `${s.name} puerto ${portName(s, port)} → ${target}`
    })
    await audit(req, 'Modificó', MODULE, record)
    res.json({ ok: true })
  }))

  // Desconecta un puerto (el cable se borra para ambos extremos).
  app.delete('/api/switches/:id/ports/:port', IT, wrap(async (req, res) => {
    const s = await find(req.params.id, req.company)
    const port = whole(req.params.port, 1, total(s), 'Puerto')
    const gone = await q(`delete from switch_conns where id in (select id from (${usedAt}) u) returning id`, [s.id, port])
    if (gone.length) await audit(req, 'Modificó', MODULE, `${s.name} puerto ${portName(s, port)} desconectado`)
    res.json({ ok: true })
  }))
}
