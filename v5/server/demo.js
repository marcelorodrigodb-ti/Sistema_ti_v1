// Modo demo: Postgres embebido (PGlite), sin tocar el servidor real.
// Fuerza la base embebida (PGlite): sirve para probar sin instalar PostgreSQL. Se inicia con "npm run demo".
process.env.DB_DRIVER = 'pglite'
process.env.PORT ||= '3100'
await import('./index.js')
