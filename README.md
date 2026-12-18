# Sistema TI

Gestión para el área de TI sobre **Windows Server**: inventario de equipos, actas, tickets, redes y respaldos.
Node.js + React + PostgreSQL. Licencia AGPL-3.0.

**Versión actual: 5.1.0** · Está en la carpeta [`v5`](v5) · [Cambios](v5/CHANGELOG.md)

1. [Instalación](#1-instalación)
2. [Actualización](#2-actualización)
3. [Qué puede hacer el sistema](#3-qué-puede-hacer-el-sistema)
4. [Configuración y ayuda](#4-configuración-y-ayuda)

---

## 1. Instalación

Todo se hace **en el servidor**, con una cuenta de administrador. Tiempo aproximado: 10 minutos.

| Necesita | Versión |
|---|---|
| Windows Server | 2019 o superior |
| Node.js (instalador de Windows, ruta por defecto) | 22.12 o superior — https://nodejs.org |
| PostgreSQL (ruta por defecto) | 18 recomendado — https://www.postgresql.org/download/windows |
| Clave del usuario `postgres` | la definida al instalar PostgreSQL |
| Internet | solo durante la instalación |

### Pasos

1. **Descargar:** botón *Code → Download ZIP* y descomprimir en una ruta definitiva, por ejemplo `C:\sistema_ti`; todo está en la carpeta `v5` (la tarea programada queda apuntando ahí).
2. **Instalar:** en la carpeta `v5`, clic derecho en `instalar.bat` → *Ejecutar como administrador*. Pide una sola clave, la de `postgres`, y hace todo: verifica requisitos, crea la base y el usuario `sistema_ti` (solo `localhost`), instala dependencias, compila, genera el certificado, abre el puerto 3501 para redes internas y deja el sistema iniciando con Windows.
3. **Primer inicio:** en el propio servidor abrir `https://localhost:3501`, aceptar el aviso del certificado y crear la empresa y el administrador (clave de 10 caracteres o más, con mayúsculas, minúsculas y números). Desde otros equipos no se puede crear el administrador.
4. **Usar desde otros equipos:** `https://IP-DEL-SERVIDOR:3501`.

El sistema parte **vacío**. Orden sugerido para cargarlo:

1. **Mantenedores → Empresa** (datos y logo), áreas, cargos y centros de costo.
2. Personas.
3. Tipos de equipo, marcas, modelos y listas (**Equipamiento TI**).
4. Equipos.
5. Textos de actas y, si su auditoría lo pide, código y versión de los documentos.

La instalación paso a paso, archivo por archivo, está en [v5/INSTALACION.md](v5/INSTALACION.md).

---

## 2. Actualización

La actualización **no borra datos**: conserva la base, `.env`, certificados, archivos subidos, respaldos y registros.

1. En el servidor, doble clic en **`ACTUALIZAR.bat`** (o en el acceso **Actualizar Sistema TI** del escritorio).
2. Aceptar el permiso de Windows y responder **S**.

Busca la última versión, respalda la base y los archivos, actualiza y, si algo falla, vuelve sola a la versión anterior. Al terminar, el menú muestra la versión instalada.

**Desde una versión 2 o 3** (no tienen ese acceso): descargue el repositorio (*Code → Download ZIP*), descomprímalo y haga doble clic en `v5\ACTUALIZAR.bat` de la descarga. Encuentra su sistema instalado y lo actualiza.

Sin internet en el servidor, el actualizador le pide elegir el ZIP descargado en otro equipo.

---

## 3. Qué puede hacer el sistema

### Inventario de equipos
- Ingreso por **guía de despacho**, **ingreso manual** o **carga masiva desde Excel** (stock inicial).
- Código de inventario único por equipo, con tipos, marcas, modelos y campos propios por tipo de equipo.
- Comprobante de ingreso manual con hoja para pegar las etiquetas, que se puede subir escaneada.
- No permite nombres repetidos en mantenedores (por ejemplo «iPhone» e «iphone»).

### Actas y entregas
- Actas de **entrega, devolución y renovación**, con texto legal propio de cada empresa, PDF por destinatario y carga del acta firmada.
- **Vigencia** por tipo de equipo, con aviso de actas por vencer y vencidas.
- **Código, versión y fecha** del documento para auditoría: cada documento sale con la versión que regía en su fecha.
- **Entrega de insumos y periféricos** con descuento de stock.
- Anulación con motivo; el administrador puede borrar los movimientos de un activo.

### Etiquetas y trazabilidad
- Diseñador de etiquetas con texto, QR, código de barras y logo.
- Impresión en rollo de 1, 2 o 3 columnas, y **directo en impresoras Zebra**.
- Al leer el QR se ve la **ficha del equipo** (marca, modelo, serie, asignado a, área y vencimiento); con usuario, su historial completo.

### Personas y organización
- Personas, áreas, cargos, centros de costo, proveedores y ubicaciones; organigrama.
- Vista de «quién tiene qué» y varias empresas en la misma instalación.

### Mesa de ayuda y conocimiento
- Tickets con categoría, prioridad, plazo, responsables, notas internas y adjuntos.
- Creación automática desde un buzón de **correo**.
- Base de conocimiento con versiones, visibilidad y sugerencias al escribir un ticket.

### Redes
- Registro de hosts, **monitoreo por ping** y alertas por Telegram o correo.
- Switches con vista de puertos, VLAN y mapa para conectarlos arrastrando.
- Topologías con el estado de los enlaces en vivo.

### Administración y seguridad
- Roles y **perfiles de acceso** por menú y acción; segundo factor opcional por Telegram.
- **Auditoría** de los cambios.
- **Respaldos** automáticos, envío a otro servidor y paquete de migración cifrado.
- Panel y reportes; libreta documental.
- Vista `data.v_stock` en PostgreSQL con el stock de insumos, accesorios, periféricos y activos.

El detalle de cada uso está en [flujos de trabajo](v5/docs/FLUJOS_DE_TRABAJO.md) y, para quien quiera modificar el código, en [flujos de código](v5/docs/FLUJOS_DE_CODIGO.md).

---

## 4. Configuración y ayuda

### Uso diario (carpeta `v5\instalador`)

`iniciar.bat` · `detener.bat` · `estado.bat` · `respaldar.bat` · `actualizar.bat` · `desinstalar.bat`

El sistema arranca solo con Windows. Registro en `logs\servidor.log`.

### Acceso desde otros equipos y VLAN

Entre con `https://IP-del-servidor:3501`. Use IP fija en el servidor.
El mismo puerto 3501 acepta también `http://IP-del-servidor:3501`, pero HTTP no cifra las claves en la red y la cámara del navegador solo funciona con HTTPS: use HTTPS siempre que pueda. Para dejar solo HTTPS agregue `HTTP_PLAIN=0` en `.env` y reinicie.
El firewall queda abierto para `10.0.0.0/8`, `172.16.0.0/12` y `192.168.0.0/16`. Para otro rango:

```powershell
.\instalador\05_firewall.bat -RedesExtra 100.64.0.0/10
```

Prueba desde un equipo de otra VLAN:

```powershell
Test-NetConnection IP-del-servidor -Port 3501
```

> **Alcance de la red.** El instalador abre el puerto TCP 3501 en el firewall de Windows del servidor
> para redes internas. La comunicación entre VLAN, el acceso remoto o desde internet, la VPN y la
> configuración de routers o firewalls externos son responsabilidad de quien instala.
> No se recomienda exponer el sistema directamente a internet.

### Certificado

Cada equipo cliente puede descargar el certificado desde la pantalla de ingreso e instalarlo en
*Entidades de certificación raíz de confianza*. Vence en unos 27 meses.

- Si cambia la IP o el nombre del servidor: `.\instalador\04_certificado.bat -Renovar`
- Para incluir un nombre DNS: `.\instalador\04_certificado.bat -Renovar -Nombres sistema.midominio.local`
- Con un certificado propio: reemplace `certs\server.crt` y `certs\server.key` (formato PEM) y borre `certs\ca.crt`.

Después de cambiarlo, reinicie el sistema.

### Respaldos

El sistema respalda base y código todos los días (ver pantalla de respaldos). `respaldar.bat` deja además
una copia en `backups\manual` con la base y la carpeta `storage`, que contiene la llave que cifra las
claves guardadas. Guarde esas copias fuera del servidor y protegidas.

### Tickets por correo (Microsoft 365, opcional)

1. En Microsoft Entra, cree un *Registro de aplicación* y copie el ID de inquilino y el ID de aplicación.
2. Cree un secreto de cliente.
3. Permisos de API → Microsoft Graph → *Permisos de aplicación*: `Mail.ReadWrite` (y `Mail.Send` para acuse de recibo) y otorgue el consentimiento de administrador.
4. Restrinja la aplicación a ese buzón con una *Application Access Policy* de Exchange Online (si no, podría leer todos los buzones).
5. Complete las variables `MAIL_*` en `.env` y reinicie. El estado se ve en Tickets → Correo.

Solo crean tickets los remitentes registrados en Personas o en `MAIL_ALLOWED_DOMAINS`. Un asunto con `[#12]`
se agrega al ticket 12. Cada remitente tiene un tope de 10 tickets por hora.

### Problemas comunes

- **`node` o `npm` no se reconoce:** cierre la ventana y abra otra después de instalar Node.js.
- **El paso 2 rechaza la clave:** es la del usuario `postgres` definida al instalar PostgreSQL.
- **No abre desde otro equipo:** ejecute `estado.bat`, revise el paso 5 y el firewall entre VLAN.
- **Puerto en uso:** cambie `PORT` en `.env` y repita los pasos 5 y 6.

### Notas

- La zona horaria por defecto es `America/Santiago` (`APP_TZ` en `.env`) y la identificación de personas usa formato RUT de Chile.
- Para probar sin instalar (solo requiere Node.js): `npm ci`, `npm run build`, `npm run demo` y abrir `http://localhost:3100`. No sirve para producción.

## Autor y licencia

Creado por [marcelorodrigodb-ti](https://github.com/marcelorodrigodb-ti).
Licencia [GNU AGPL v3 o posterior](https://www.gnu.org/licenses/agpl-3.0.html). Se entrega sin garantías.
