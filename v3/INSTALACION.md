# Instalación mínima (Windows Server)

Todo se hace **en el servidor**, con una cuenta de administrador. Tiempo aproximado: 10 minutos.

## Antes de empezar

| Necesita | Versión |
|---|---|
| Windows Server | 2019 o superior |
| Node.js (instalador normal, ruta por defecto) | 22.12 o superior — https://nodejs.org |
| PostgreSQL (instalador normal, ruta por defecto) | 18 recomendado — https://www.postgresql.org/download/windows |
| Clave del usuario `postgres` | la definió al instalar PostgreSQL |
| Internet | solo durante la instalación |

## Pasos

1. **Descargar.** En GitHub: *Code → Download ZIP*. Descomprimir en una ruta definitiva, por ejemplo `C:\sistema_ti` (la tarea programada queda apuntando ahí).
2. **Instalar.** Clic derecho en `instalar.bat` → *Ejecutar como administrador*. Pedirá **una sola clave**: la de `postgres`. El script hace, en orden:
   verifica requisitos → crea la base y el usuario `sistema_ti` (solo localhost) → instala dependencias y compila → genera el certificado HTTPS → abre el firewall (TCP 3501, solo redes privadas) → deja el sistema iniciando con Windows.
3. **Primer inicio.** En el propio servidor abrir `https://localhost:3501` (aceptar el aviso del certificado) y crear la empresa y el administrador. La clave debe tener 10 caracteres o más, con mayúsculas, minúsculas y números.
4. **Usar desde otros equipos:** `https://IP-DEL-SERVIDOR:3501`. Para quitar el aviso del certificado, instalar el `ca.crt` que se descarga desde la pantalla de ingreso.

Listo. El sistema parte **vacío**: siga el orden de carga del [README](README.md#4-primer-inicio).

## Si algo falla

| Síntoma | Qué hacer |
|---|---|
| El paso 1 dice que falta algo | Instale lo que indica y vuelva a ejecutar `instalar.bat`. |
| Error de clave de PostgreSQL | Ejecute `instalador\02_base_datos.bat` y escriba la clave correcta. |
| No abre desde otro equipo | Revise que el firewall de **su red** (router, VPN, VLAN) permita TCP 3501 hacia el servidor. |
| Cualquier paso | Se puede repetir sin perder datos. Registro en `logs\servidor.log`. |

## Actualizar desde una versión anterior (por ejemplo, de v2 a v3)

No hace falta reinstalar ni borrar nada: la base, `.env`, certificados, archivos y respaldos se conservan.

1. Haga un respaldo (`instalador\respaldar.bat`).
2. Descargue el repositorio (*Code → Download ZIP*) y descomprímalo en una carpeta temporal.
3. Como administrador, en la carpeta `instalador` de **su sistema ya instalado**, ejecute apuntando a la carpeta de la versión nueva:

```
actualizar.bat C:\Descargas\Sistema_ti_v1-main\v3
```

El actualizador guarda una copia previa, detiene el sistema, reemplaza el código, instala dependencias, compila e inicia. Si algo falla, vuelve solo a la versión anterior.

## Día a día (carpeta `instalador`)

`iniciar.bat` · `detener.bat` · `estado.bat` · `respaldar.bat` · `actualizar.bat <zip>` · `desinstalar.bat`

## Probar sin instalar nada (demo)

Solo requiere Node.js: `npm ci`, `npm run build`, `npm run demo` y abrir `http://localhost:3100`. Usa una base embebida; no sirve para producción.

---

Más: [Flujos de trabajo](docs/FLUJOS_DE_TRABAJO.md) · [Flujos de código](docs/FLUJOS_DE_CODIGO.md) · [README completo](README.md)
