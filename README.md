# Sistema TI

Gestión para el área de TI sobre **Windows Server**: inventario de equipos, actas, tickets, redes y respaldos.
Node.js + React + PostgreSQL. Licencia AGPL-3.0.

Este repositorio tiene una carpeta por versión. Cada una se instala por separado:

| Carpeta | Versión | Para qué |
|---|---|---|
| [`v3/`](v3) | **3.1.0** (actual) | Úsela para instalaciones nuevas y para actualizar. Todo lo de la v2 más la validación de nombres repetidos y el comprobante de ingreso manual con hoja de etiquetas. |
| [`v2/`](v2) | 2.2.1 | Versión anterior: actualizador, HTTP+HTTPS en el puerto 3501, tickets, mapa de switches y documentación. |
| [`v1/`](v1) | 1.0.0 | Primera versión pública, solo por referencia histórica. |

## Empezar (versión 3)

1. Descargue el repositorio (*Code → Download ZIP*) y use solo la carpeta `v3`.
2. Siga [`v3/INSTALACION.md`](v3/INSTALACION.md) (instalación mínima).
3. Para entender el sistema: [flujos de trabajo](v3/docs/FLUJOS_DE_TRABAJO.md) y [flujos de código](v3/docs/FLUJOS_DE_CODIGO.md).
4. ¿Ya tiene la v2 instalada? Siga «Actualizar» en [`v3/INSTALACION.md`](v3/INSTALACION.md): no pierde datos.
5. Detalle completo: [`v3/README.md`](v3/README.md).

Creado por [marcelorodrigodb-ti](https://github.com/marcelorodrigodb-ti). Se entrega sin garantías.
