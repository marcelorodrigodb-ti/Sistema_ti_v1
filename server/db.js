// Acceso a PostgreSQL (o a PGlite en modo demo).
// Exporta dos funciones que el resto del servidor usa para todo:
//   q(sql, params)  -> ejecuta una consulta y devuelve las filas.
//   tx(fn)          -> ejecuta fn dentro de una transacción; fn recibe su propio "run" con la misma forma que q.
// Al iniciar (init) se aplica server/schema.sql, que es idempotente, así que actualizar el sistema nunca borra datos.
import fs from 'node:fs'

// Esquema donde viven todas las tablas (por defecto "data").
const schema = process.env.PGSCHEMA || 'data'
// Zona horaria de las fechas del sistema (día de la entrega, del ping, etc.). No depende de la configuración del servidor PostgreSQL.
// Zona horaria usada por las fechas de entregas, pings, etc.
const tz = process.env.APP_TZ || 'America/Santiago'
if (!/^[A-Za-z_]+(\/[A-Za-z_+-]+)*$/.test(tz)) throw new Error('APP_TZ inválida')
if (!/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error('PGSCHEMA inválido')

// Se asignan en init(): según el modo (demo o PostgreSQL real) apuntan a una implementación u otra.
export let q, tx

// Prepara la base: crea el esquema, aplica schema.sql y deja listas q y tx.
export async function init() {
  const ddl = fs.readFileSync(new URL('./schema.sql', import.meta.url), 'utf8')
  // Modo demo: base embebida en storage/demo-db, sin instalar PostgreSQL.
  if (process.env.DB_DRIVER === 'pglite') {
    const { PGlite } = await import('@electric-sql/pglite')
    fs.mkdirSync('storage', { recursive: true })
    const db = new PGlite('storage/demo-db', { parsers: { 1082: v => v } })
    await db.exec(`create schema if not exists ${schema}; set search_path to ${schema}; set timezone to '${tz}'`)
    await db.exec(ddl)
    q = async (sql, params) => (await db.query(sql, params)).rows
    tx = fn => db.transaction(t => fn(async (sql, params) => (await t.query(sql, params)).rows))
  // Modo normal: un pool de conexiones a PostgreSQL con límites de tiempo para que nada quede colgado.
  } else {
    const { default: pg } = await import('pg')
    pg.types.setTypeParser(1082, v => v) // date como texto
    const pool = new pg.Pool({ // Una consulta no puede quedar colgada más de 2 minutos ni una transacción abierta sin actividad más de 1 minuto.
      options: `-c search_path=${schema} -c timezone=${tz} -c statement_timeout=120000 -c idle_in_transaction_session_timeout=60000`, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 30_000 })
    // Sin esto, un reinicio de PostgreSQL botaría el servidor.
    pool.on('error', e => console.error('Conexión a la base perdida:', e.message))
    await pool.query(`create schema if not exists ${schema}`).catch(e => { if (e.code !== '42501') throw e })
    await pool.query(ddl)
    // q: consulta simple; devuelve solo las filas.
    q = async (sql, params) => (await pool.query(sql, params)).rows
    // tx: begin / commit; si fn falla se hace rollback y se relanza el error.
    tx = async fn => {
      const c = await pool.connect()
      try {
        await c.query('begin')
        const out = await fn(async (sql, params) => (await c.query(sql, params)).rows)
        await c.query('commit')
        return out
      } catch (e) {
        await c.query('rollback')
        throw e
      } finally {
        c.release()
      }
    }
  }
}
