import fs from 'node:fs'

const schema = process.env.PGSCHEMA || 'data'
// Zona horaria de las fechas del sistema (día de la entrega, del ping, etc.). No depende de la configuración del servidor PostgreSQL.
const tz = process.env.APP_TZ || 'America/Santiago'
if (!/^[A-Za-z_]+(\/[A-Za-z_+-]+)*$/.test(tz)) throw new Error('APP_TZ inválida')
if (!/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error('PGSCHEMA inválido')

export let q, tx

export async function init() {
  const ddl = fs.readFileSync(new URL('./schema.sql', import.meta.url), 'utf8')
  if (process.env.DB_DRIVER === 'pglite') {
    const { PGlite } = await import('@electric-sql/pglite')
    fs.mkdirSync('storage', { recursive: true })
    const db = new PGlite('storage/demo-db', { parsers: { 1082: v => v } })
    await db.exec(`create schema if not exists ${schema}; set search_path to ${schema}; set timezone to '${tz}'`)
    await db.exec(ddl)
    q = async (sql, params) => (await db.query(sql, params)).rows
    tx = fn => db.transaction(t => fn(async (sql, params) => (await t.query(sql, params)).rows))
  } else {
    const { default: pg } = await import('pg')
    pg.types.setTypeParser(1082, v => v) // date como texto
    const pool = new pg.Pool({ // Una consulta no puede quedar colgada más de 2 minutos ni una transacción abierta sin actividad más de 1 minuto.
      options: `-c search_path=${schema} -c timezone=${tz} -c statement_timeout=120000 -c idle_in_transaction_session_timeout=60000`, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 30_000 })
    // Sin esto, un reinicio de PostgreSQL botaría el servidor.
    pool.on('error', e => console.error('Conexión a la base perdida:', e.message))
    await pool.query(`create schema if not exists ${schema}`).catch(e => { if (e.code !== '42501') throw e })
    await pool.query(ddl)
    q = async (sql, params) => (await pool.query(sql, params)).rows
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
