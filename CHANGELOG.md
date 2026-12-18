# Cambios

## 5.1.0
- **Versiones de documentos** (Mantenedores → Empresa → Textos de actas): código, versión y fecha de implementación para actas, entregas de insumos y comprobante de ingreso. Cada documento se imprime con la versión que regía en su fecha.

## 5.0.0
- **Eliminar movimientos por activo** (solo administrador): en la ficha del equipo borra sus entregas, renovaciones, devoluciones y anulaciones, y lo saca de las actas. No se puede deshacer; queda registrado en la auditoría.
- **Vista `v_stock` en PostgreSQL:** stock, mínimo, ingresado y entregado por cada consumible, accesorio y periférico. Incluye los activos contados por tipo, marca y modelo (disponibles, asignados, en reparación y total).

## 4.5.0
- **Ficha pública del equipo:** al leer el QR, sin ingresar, se ven marca, modelo, serie, estado, a quién está asignado, su área y cuándo vence la asignación. El historial sigue pidiendo ingreso.
- **Imprimir en Zebra:** se puede elegir la velocidad de impresión.

## 4.4.0
- **Imprimir en Zebra:** las etiquetas se envían directo a la impresora en ZPL mediante Zebra Browser Print, sin el diálogo del navegador (sin problemas de giro, escala ni tamaño de papel).

## 4.3.0
- **Etiquetas:** opción «Girar» (90° / 270°) para impresoras de rollo que sacan la etiqueta de lado.

## 4.2.1
- **Trazabilidad:** la casilla de búsqueda entiende la dirección completa que escribe un lector de QR (antes no encontraba el equipo).
- Al imprimir etiquetas se avisa si se entró como «localhost», porque ese QR no abre desde un celular.

## 4.2.0
- **Etiquetas en rollo:** al imprimir se elige cuántas van a lo ancho (1, 2 o 3), la separación entre ellas y un ajuste fino de posición. Para un rollo de 2 columnas de 50 x 30 mm la página es de 100 x 30 mm.

## 4.1.0
- La versión instalada se muestra al pie del menú y en la pantalla de ingreso.

## 4.0.0
- **Actualizar con doble clic:** `ACTUALIZAR.bat` pide permiso de administrador, encuentra el sistema instalado, descarga la ultima version (o usa la carpeta descargada), pregunta, respalda la base y los archivos, actualiza y deja un acceso directo en el escritorio.

## 3.1.0
- **Comprobante de ingreso manual:** hoja imprimible con el tipo de ingreso y lo registrado (documento interno, sin validez legal) y una segunda hoja con un recuadro de 50 x 30 mm por equipo para pegar su etiqueta.
- El comprobante firmado y con las etiquetas se puede **subir escaneado** (PDF o imagen) y descargar desde la lista de ingresos.

## 3.0.0
- **Sin duplicados:** ya no se puede crear ni renombrar un registro con un nombre repetido, sin importar mayúsculas ni espacios de más ("iPhone" e "Iphone" son el mismo modelo). Se aplica en marcas, modelos, tipos de equipo, áreas, cargos, centros de costo, proveedores, ubicaciones, listas, opciones y categorías. Dos modelos iguales sí pueden existir en marcas distintas.
- Los datos antiguos repetidos no se tocan ni bloquean: solo se revisa al crear o al cambiar el nombre.

## 2.2.1
- El verificador acepta Node.js instalado fuera de Program Files (PATH, winget, nvm) y versiones de prueba como v27.0.0-rc.1.

## 2.2.0
- **Código comentado:** todo el servidor, la interfaz y los scripts llevan comentarios en español que explican qué hace cada pieza (solo comentarios; el programa compilado es idéntico).
- **Documentación nueva:** `INSTALACION.md` (instalación mínima), `docs/FLUJOS_DE_TRABAJO.md` (cómo se usa) y `docs/FLUJOS_DE_CODIGO.md` (cómo está hecho).
- **Switches:** vista de mapa para mover los equipos y conectarlos arrastrando; puertos del mismo tamaño y SFP con forma propia; cables que siguen a los puertos aun con zoom del navegador.
- El puerto 3501 atiende HTTP y HTTPS a la vez (`HTTP_PLAIN=0` deja solo HTTPS).

## 2.1.0
- Se sincroniza con la versión en producción: tickets con mesa de ayuda y adjuntos, correo (Microsoft 365 y buzones IMAP), segundo factor, respaldos a otro servidor (FTP/SFTP), certificados con renovación automática, paquete de migración a otro servidor y mejoras de pantalla.
- **Switches:** el frontal de puertos se ajusta al ancho de la pantalla (notebook, ventana angosta): los grupos pasan a otra línea en vez de aplastarse.
- Nuevas dependencias (se instalan solas con `actualizar.bat`): basic-ftp, imapflow, mailparser y ssh2.
- El servicio también puede escribir en `certs` para renovar su certificado.

## 2.0.0
- Actualizador (`instalador\actualizar.bat`): instala una versión nueva desde un ZIP sin tocar datos, con copia previa de la base y el código, y regreso automático a la versión anterior si falla.
- `estado.bat` y `/api/version` muestran la versión instalada; el registro del servidor la indica al iniciar.
- Al detener el sistema se espera a que el puerto quede libre.

### Pasar de 1.0.0 a 2.0.0 (una sola vez)
La 1.0.0 no trae el actualizador nuevo. Descomprima el ZIP de la 2.0.0, copie su contenido sobre la carpeta instalada
(los datos no se pisan porque no vienen en el ZIP) y ejecute `instalador\actualizar.bat` sin argumentos. Desde la 2.0.0 se usa el ZIP.
Antes ejecute `respaldar.bat`.

## 1.0.0
- Primera versión pública: instalador por pasos para Windows Server, base de datos vacía, creación del administrador en el primer inicio solo desde el propio servidor, textos de actas y tipos de equipo vacíos.

## Para quien mantiene el proyecto
- Suba la versión en `package.json` y `package-lock.json` en cada publicación.
- Los cambios de `server/schema.sql` deben **agregar, nunca borrar**, y poder ejecutarse muchas veces (`create ... if not exists`, `add column if not exists`). Se ejecuta en cada arranque.
- No agregue datos de ninguna empresa, claves ni certificados al repositorio.
