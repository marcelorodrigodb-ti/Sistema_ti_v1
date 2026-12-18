# Sistema TI

Gestión para el área de TI: inventario de equipos, tickets, documentos, redes y respaldos.
Node.js + React + PostgreSQL. Pensado para personal de TI sobre **Windows Server**.

> **¿Primera vez?** Lea la [instalación mínima](INSTALACION.md). Para entender el sistema: [flujos de trabajo](docs/FLUJOS_DE_TRABAJO.md) y [flujos de código](docs/FLUJOS_DE_CODIGO.md).

## 1. Requisitos

| Programa | Versión | Descarga |
|---|---|---|
| Windows Server | 2019 o superior | |
| Node.js (instalador de Windows, en la ruta por defecto) | 22.12 o superior | https://nodejs.org |
| PostgreSQL | probado con 18 | https://www.postgresql.org/download/windows |

Además: permisos de administrador, la clave del usuario `postgres` e internet para descargar dependencias.

## 2. Carpeta

Descargue el proyecto (botón *Code → Download ZIP*) y descomprímalo en `C:\sistema_ti`.
Elija una ruta definitiva: la tarea programada queda apuntando a esa carpeta.

## 3. Instalación

**Rápida:** clic derecho en `instalar.bat` → *Ejecutar como administrador*.

**Paso a paso** (carpeta `instalador`, siempre como administrador):

| Paso | Archivo | Qué hace |
|---|---|---|
| 1 | `01_verificar.bat` | Comprueba requisitos y el puerto. No cambia nada |
| 2 | `02_base_datos.bat` | Pide la clave de `postgres`; crea el usuario `sistema_ti` (sin privilegios, solo desde `localhost`), la base, el schema `data`, las tablas y el archivo `.env` |
| 3 | `03_dependencias.bat` | Instala dependencias y compila |
| 4 | `04_certificado.bat` | Genera el certificado HTTPS |
| 5 | `05_firewall.bat` | Abre el puerto TCP 3501 para redes internas |
| 6 | `06_instalar_servicio.bat` | Restringe los permisos de la carpeta e inicia el sistema como tarea programada |

Si un paso falla, corrija la causa y vuelva a ejecutarlo: no borra datos.

El paso 2 agrega reglas al comienzo de `pg_hba.conf` (deja una copia `pg_hba.conf.antes-de-sistema-ti`).

## 4. Primer inicio

En **el propio servidor** abra https://localhost:3501, ignore la advertencia del certificado y cree la
empresa y el usuario administrador (clave de 10 caracteres o más, con mayúsculas, minúsculas y números).
Desde otros equipos no se puede crear el administrador.

El sistema parte vacío. Orden sugerido para cargarlo:

1. **Mantenedores → Empresa** (datos y logo), **Gestión de personas** (áreas y cargos) y **Centros de costo y proveedores**.
2. **Personas.**
3. **Mantenedores → Equipamiento TI → Formularios:** tipos de equipo (nombre, prefijo y meses de renovación).
4. Marcas, modelos y listas (en Equipamiento TI).
5. Equipos.
6. **Textos de actas** (en Mantenedores → Empresa): escriba el texto legal de entrega, devolución y renovación antes de emitir actas; vienen vacíos.

## 5. Uso diario (carpeta `instalador`)

`iniciar.bat` · `detener.bat` · `estado.bat` (muestra la versión instalada) · `respaldar.bat` · `actualizar.bat` · `desinstalar.bat`

El sistema arranca solo con Windows. Registro en `logs\servidor.log`.

### Actualizar a una versión nueva

Los datos (base, `.env`, `certs`, `storage`, `backups`, `logs`) nunca se tocan.

En el servidor, haga doble clic en **`ACTUALIZAR.bat`** (o en el acceso **Actualizar Sistema TI** del escritorio), acepte el permiso de Windows y responda **S**. Busca la ultima version, respalda la base y los archivos, actualiza y, si algo falla, vuelve a la version anterior. No borra datos.

**La primera vez desde una version anterior (v2, v3 o v4):** descargue el repositorio (*Code → Download ZIP*), descomprimalo y haga doble clic en `v5\ACTUALIZAR.bat`. Ese actualizador encuentra su sistema instalado y lo actualiza.

El actualizador, en orden: comprueba que la versión sea mayor; guarda una copia de la base y del código en
`backups\antes-de-actualizar\`; detiene el sistema; reemplaza el código; instala dependencias, compila e inicia.
Las tablas y columnas nuevas se agregan solas al arrancar. **Si algo falla, vuelve solo a la versión anterior**
y deja el motivo en pantalla. Lea `CHANGELOG.md` antes de actualizar.

## 6. Acceso desde otros equipos y VLAN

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

## 7. Certificado

Cada equipo cliente puede descargar el certificado desde la pantalla de ingreso e instalarlo en
*Entidades de certificación raíz de confianza*. Vence en unos 27 meses.

- Si cambia la IP o el nombre del servidor: `.\instalador\04_certificado.bat -Renovar`
- Para incluir un nombre DNS: `.\instalador\04_certificado.bat -Renovar -Nombres sistema.midominio.local`
- Con un certificado propio: reemplace `certs\server.crt` y `certs\server.key` (formato PEM) y borre `certs\ca.crt`.

Después de cambiarlo, reinicie el sistema.

## 8. Respaldos

El sistema respalda base y código todos los días (ver pantalla de respaldos). `respaldar.bat` deja además
una copia en `backups\manual` con la base y la carpeta `storage`, que contiene la llave que cifra las
claves guardadas. Guarde esas copias fuera del servidor y protegidas.

## 9. Tickets por correo (Microsoft 365, opcional)

1. En Microsoft Entra, cree un *Registro de aplicación* y copie el ID de inquilino y el ID de aplicación.
2. Cree un secreto de cliente.
3. Permisos de API → Microsoft Graph → *Permisos de aplicación*: `Mail.ReadWrite` (y `Mail.Send` para acuse de recibo) y otorgue el consentimiento de administrador.
4. Restrinja la aplicación a ese buzón con una *Application Access Policy* de Exchange Online (si no, podría leer todos los buzones).
5. Complete las variables `MAIL_*` en `.env` y reinicie. El estado se ve en Tickets → Correo.

Solo crean tickets los remitentes registrados en Personas o en `MAIL_ALLOWED_DOMAINS`. Un asunto con `[#12]`
se agrega al ticket 12. Cada remitente tiene un tope de 10 tickets por hora.

## 10. Problemas comunes

- **`node` o `npm` no se reconoce:** cierre la ventana y abra otra después de instalar Node.js.
- **El paso 2 rechaza la clave:** es la del usuario `postgres` definida al instalar PostgreSQL.
- **No abre desde otro equipo:** ejecute `estado.bat`, revise el paso 5 y el firewall entre VLAN.
- **Puerto en uso:** cambie `PORT` en `.env` y repita los pasos 5 y 6.

## Notas

- La zona horaria por defecto es `America/Santiago` (`APP_TZ` en `.env`) y la identificación de personas usa formato RUT de Chile.

## Autor y licencia

Creado por [marcelorodrigodb-ti](https://github.com/marcelorodrigodb-ti).
Licencia [GNU AGPL v3 o posterior](https://www.gnu.org/licenses/agpl-3.0.html). Se entrega sin garantías.
