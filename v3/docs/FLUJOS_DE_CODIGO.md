# Flujos de código

Cómo está construido el Sistema TI y por dónde pasa cada cosa. Para el uso diario vea [FLUJOS_DE_TRABAJO.md](FLUJOS_DE_TRABAJO.md).

## 1. Vista general

```
 Navegador (React 19 + Vite)                    Servidor (Node.js 22 + Express 5)             PostgreSQL 18
 ┌──────────────────────────┐   HTTPS / HTTP    ┌──────────────────────────────────┐        ┌───────────────┐
 │ web/src                  │ ───── :3501 ────► │ server/index.js                  │ ─ pg ─►│ schema "data" │
 │  main.jsx  → pantallas   │ ◄──── JSON ────── │  sesión → permisos → rutas /api  │        │ (usuario      │
 │  api.js (fetch + token)  │                   │  dist/ (interfaz compilada)      │        │  sistema_ti)  │
 └──────────────────────────┘                   └──────────────────────────────────┘        └───────────────┘
```

- **Un solo proceso, un solo puerto (3501).** El mismo proceso entrega la interfaz compilada (`dist/`) y la API (`/api/...`).
- **Modo demo:** `npm run demo` usa PGlite (PostgreSQL embebido en `storage/demo-db`) en el puerto 3100, sin instalar nada.

### Mapa de carpetas

| Ruta | Contenido |
|---|---|
| `server/` | Todo el servidor. Un archivo por tema (ver tabla del punto 8). |
| `server/schema.sql` | Estructura de la base. Se ejecuta **en cada inicio**; es idempotente y solo agrega. |
| `server/migracion/` | Plantilla del paquete de migración (instalar.ps1, decifrar.mjs). |
| `web/src/` | Interfaz React. `main.jsx` (menú y rutas), `pages/` (una pantalla por archivo), `ui.jsx` y `system.jsx` (piezas compartidas). |
| `scripts/` | Instalación y operación en Windows (PowerShell). |
| `instalador/` y `instalar.bat` | Accesos directos `.bat` que llaman a `scripts/`. |
| `dist/` | Interfaz compilada (la genera `npm run build`; no se versiona). |
| `.env`, `certs/`, `storage/`, `backups/`, `logs/` | Datos del equipo: **nunca** se publican ni el actualizador los toca. |

## 2. Arranque del servidor

`npm start` → `node --env-file=.env server/index.js`:

1. `db.init()`: crea el schema `data` si falta, ejecuta `schema.sql` (tablas, columnas nuevas, índices) y deja listos `q()` (consulta) y `tx()` (transacción).
2. Se arma `app` (Express) con la cadena de middleware del punto 3.
3. Arrancan los procesos de fondo: `startMonitor()`, `startBackups()`, `startReports()`, `startMail()` y los barridos de sesiones y auditoría.
4. Se elige cómo escuchar:
   - Hay `certs/server.key` → HTTPS **y** HTTP en el mismo puerto con `dualport.js` (mira el primer byte de la conexión: `0x16` es TLS, cualquier otro es HTTP). `HTTP_PLAIN=0` deja solo HTTPS.
   - No hay certificado → escucha solo en `127.0.0.1` (sin cifrado no se atiende a la red).
5. En HTTPS se vigila el certificado (`certs.watch`) y se renueva y recarga en caliente.

## 3. Ciclo de una petición `/api`

```
request ─► cabeceras de seguridad ─► no-store ─► gzip de JSON grande
        ─► rutas públicas (/version, /setup, /login, /login/verify, /cert)
        ─► session (token → usuario)  ─► permitted() si tiene perfil  ─► JSON (límite 3 MB)
        ─► ruta concreta o crud genérico ─► audit() ─► respuesta
```

1. **Cabeceras** (CSP, X-Frame-Options, etc.) y `Cache-Control: no-store` en la API. Sobre HTTPS se manda `Strict-Transport-Security: max-age=0` para que el navegador **no** fuerce HTTPS (el puerto atiende ambos).
2. **Rutas públicas**, antes de la sesión: versión, primera configuración (`/api/setup`, solo desde localhost y solo sin usuarios), `login`, `login/verify` (segundo factor) y descarga del certificado público.
3. **`session` (auth.js):** lee `Authorization: Bearer <token>`, busca el hash del token en `sessions` y exige sesión vigente (30 min sin actividad), usuario activo y dentro de su vigencia. Si no, `401`. Resuelve además:
   - `must_change_password` / `tg_required`: solo deja pasar a las rutas de cambio de clave o de activación del segundo factor.
   - **`lectura`**: se trata como administrador pero solo con `GET` (más cerrar sesión y registrar impresión).
   - **Perfil** (`profile_id`): el usuario actúa como `ti` y cada petición debe pasar `permitted(method, path, perms)` de `permissions.js`; lo que no esté en `RULES` queda **prohibido**.
   - `req.company`: la empresa del usuario (el administrador puede cambiarla con `X-Company`).
4. **`allow(...roles)`:** guarda de cada ruta (`403 Sin permiso`).
5. **Errores:** `fail(status, mensaje)` los lanza; el manejador final traduce códigos de PostgreSQL a mensajes claros y los 500 no revelan detalles.

## 4. CRUD genérico (el corazón de los mantenedores)

```
server/entities.js ──► server/crud.js  (API: /api/:entidad)
        └────────────► web/src/Crud.jsx (pantalla: listado, formulario, árbol)
```

- `entities.js` describe cada módulo: etiqueta, **quién lee**, **quién escribe** y sus **campos** (`text`, `date`, `bool`, `select`, `ref` a otro módulo, `form`...).
- `crud.js` crea **un solo conjunto de rutas** (`GET/POST/PUT/DELETE /api/:entidad`) que sirve a todos: valida tipos, requeridos y referencias según los campos, aplica reglas propias de algunos módulos (RUT de personas, equipos, proveedores...), limita lo que ve cada rol con `scope()` y audita cada cambio con antes y después.
- `Crud.jsx` recibe la misma definición (`/api/me` la entrega) y dibuja el formulario sin código por módulo.

**Para agregar un módulo simple:** (1) tabla en `schema.sql`, (2) entrada en `entities.js`, (3) permisos en `permissions.js` si debe poder delegarse, (4) un ítem de menú en `main.jsx`. No hace falta escribir rutas.

## 5. Permisos

Tres capas, siempre en el servidor (la interfaz solo oculta botones):

1. **Rol** (`admin`, `ti`, `rrhh`, `jefe`, `usuario`, `lectura`): `allow()` por ruta y `read/write` en `entities.js`.
2. **Perfil** (`permissions.js`): matriz menú × acción (`v` ver, `c` crear/editar, `d` eliminar/anular). `RULES` mapea método + ruta → menú y acción. **Todo lo que no figura es 403.**
3. **Alcance** (`scope()` en `crud.js`): un `jefe` o `usuario` solo ve su equipo o lo asignado a sí mismo.

En la interfaz, `/api/me` entrega los permisos y `main.jsx` pone las clases `no-create` / `no-delete` / `readonly` en `<html>`; el CSS oculta lo que lleva `.write`.

## 6. Procesos de fondo

| Proceso | Archivo | Qué hace | Frecuencia |
|---|---|---|---|
| Monitoreo | `monitor.js`, `netstatus.js` | Ping a cada host según su intervalo; guarda fallas y resumen diario; avisa cambios de estado. | `PING_SECONDS` (60 s) |
| Alertas | `alerts.js` | Envía por Telegram y correo (caída, recuperación, certificado). | al ocurrir |
| Reportes | `weekly.js` | Insumos entregados y stock en el día y hora configurados. | revisa cada minuto |
| Respaldos | `backups.js`, `offsite.js` | `pg_dump` + código + archivos; retención; envío a servidor externo. | revisa cada minuto |
| Correo → tickets | `mail.js`, `mailbox.js` | Lee el buzón (Graph o IMAP), crea ticket o añade respuesta; envía respuestas por SMTP/Graph. | periódico |
| Sesiones | `auth.js` | Cierra sesiones vencidas y deja el motivo. | cada minuto |
| Auditoría | `audit.js` | Limpieza de registros viejos. | diario |
| Certificado | `certs.js` | Renueva y recarga el certificado antes de vencer. | al vigilar |

Todos usan `setInterval(...).unref()`, así no impiden que el proceso termine.

## 7. Flujos concretos

### 7.1 Inicio de sesión
```
POST /api/login ─► auth.login(): busca usuario, compara hash (scrypt), cuenta intentos fallidos y bloquea
   ├─ sin segundo factor ─► createSession() ─► {token}
   └─ con segundo factor ─► startSecondFactor() envía código por Telegram ─► POST /api/login/verify ─► {token}
Navegador: guarda el token en sessionStorage (muere al cerrar la pestaña) y lo envía en cada petición.
idle.js: avisa actividad cada pocos segundos y cierra la pantalla al vencer el tiempo.
```

### 7.2 Primera configuración
`GET /api/setup` informa si hace falta; `POST /api/setup` exige `remoteAddress` local y que no exista ningún usuario, y en una transacción crea la empresa y el administrador.

### 7.3 Crear un acta (`POST /api/actas`)
Todo dentro de **una transacción** (`tx`): valida tipo y vigencia → resuelve área y persona y quién firma (la jefatura; nadie firma su propia acta) → bloquea cada equipo con `for update` y valida su estado → actualiza equipos (`asignado` / `disponible` / nueva fecha de renovación) → bloquea la empresa para numerar sin choques → guarda el acta con un **snapshot JSON** (datos congelados) → agrega un evento al historial de cada equipo → audita. Si algo falla, no queda nada a medias.

### 7.4 Ingreso de stock
`/api/intake/template` genera la plantilla XLSX con listas desplegables (`xlsx.js`); `/api/intake/parse` la lee y devuelve errores por fila para corregirlos **antes** de guardar; el guardado crea equipos, códigos y eventos en una transacción.

### 7.5 Ticket por correo
`mail.js`: lista correos nuevos del buzón → si el asunto o los encabezados corresponden a un ticket, agrega la respuesta; si no, crea un ticket → guarda adjuntos (`attachments.js`) → marca el correo como leído. Las credenciales del buzón se guardan **cifradas** (`accounts.js`) y nunca se devuelven al navegador.

### 7.6 Cables entre switches y mapa
`PUT /api/switches/:id/ports/:puerto` guarda tipo, equipo/VLAN o el `peer_switch_id` + `peer_port` (un enlace entre switches se guarda una sola vez y se busca por cualquiera de sus dos extremos, y el servidor impide usar un puerto ya ocupado). `PUT /api/switches/:id/pos {x,y}` guarda la posición de la ficha en el mapa. En la interfaz (`Switches.jsx`, `SwitchMap.jsx`) las líneas se calculan midiendo las posiciones reales en pantalla y **dividiendo por el factor de zoom** (`html { zoom }` en pantallas grandes).

### 7.7 Respaldo
`backups.js` → `pg_dump` (formato comprimido) + ZIP del código y de `storage/` → carpeta `BACKUP_DIR` → retención → (opcional) `offsite.js` sube por SFTP/FTP/FTPS/SMB. Una sola ejecución a la vez (`409` si ya hay una).

### 7.8 Actualización
`actualizar.ps1` se copia a una carpeta temporal y corre desde ahí (porque reemplaza `scripts/`): respalda la base → detiene la tarea → copia el código **sin** `.env`, `certs`, `storage`, `backups`, `logs` ni `node_modules` → `npm ci` + `npm run build` → inicia la tarea. Al arrancar, `schema.sql` agrega lo nuevo.

## 8. Qué hace cada archivo del servidor

| Archivo | Responsabilidad |
|---|---|
| `index.js` | Arranque, cadena de middleware, rutas de empresa, guías, actas, trazabilidad, archivos, auditoría y escucha. |
| `db.js` | Conexión (PostgreSQL o PGlite), `q`, `tx` y aplicación de `schema.sql`. |
| `auth.js` | Hash de claves, login, sesiones, `allow`, bloqueo por intentos. |
| `twofactor.js` | Segundo factor por Telegram. |
| `permissions.js` | Perfiles de acceso y `permitted()`. |
| `entities.js`, `crud.js` | Catálogo de módulos y rutas genéricas. |
| `users.js`, `accounts.js` | Usuarios y perfiles; credenciales cifradas de correo, Telegram y servidores. |
| `switches.js`, `monitor.js`, `netstatus.js`, `alerts.js` | Switches y puertos; ping; estado; avisos. |
| `tickets.js`, `knowledge.js`, `mail.js`, `mailbox.js`, `smtp.js`, `attachments.js` | Mesa de ayuda y correo. |
| `deliveries.js`, `intake.js`, `accessories.js`, `documents.js` | Entregas, ingreso masivo, accesorios y libreta documental. |
| `reports.js`, `weekly.js`, `export.js`, `xlsx.js` | Reportes, informes semanales y exportaciones. |
| `backups.js`, `offsite.js`, `migration.js` | Respaldos, envío externo y paquete de migración. |
| `cert.js`, `certs.js`, `dualport.js`, `restart.js` | Certificados, puerto doble HTTP/HTTPS y reinicio desde la pantalla. |
| `audit.js` | Registro de movimientos y sesiones. |
| `demo.js` | Modo demo con PGlite. |

## 9. Convenciones del código

- **JavaScript moderno sin TypeScript**, módulos ES (`"type": "module"`).
- **SQL con parámetros** (`$1`, `$2`...): nunca se concatenan datos del usuario. Las pocas partes dinámicas (nombres de tabla) salen de listas fijas en el servidor.
- **Comentarios en español** antes de cada función o bloque: qué hace y por qué.
- **`schema.sql` solo agrega** (`create ... if not exists`, `add column if not exists`): así actualizar nunca pierde datos.
- **Mensajes al usuario en español** y errores con `fail(status, mensaje)`.
- La interfaz **no confía en sí misma**: ocultar un botón no reemplaza el permiso del servidor.
