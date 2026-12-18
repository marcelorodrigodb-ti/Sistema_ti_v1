# Flujos de trabajo

Cómo se usa el Sistema TI en el día a día, de principio a fin. Cada flujo dice **quién** lo hace, **dónde** (menú) y **qué pasa** en el sistema. Para saber cómo está hecho por dentro, vea [FLUJOS_DE_CODIGO.md](FLUJOS_DE_CODIGO.md).

## Quién puede hacer qué

| Rol | Qué puede hacer |
|---|---|
| `admin` | Todo: usuarios, perfiles, configuración, respaldos, auditoría, reinicio, borrado definitivo. |
| `ti` | Operación completa de TI (equipos, actas, tickets, redes), sin lo exclusivo del administrador. |
| `rrhh` | Personas, áreas, cargos, centros de costo y actas. |
| `jefe` | Ve lo que tienen su área y su equipo. |
| `usuario` | Ve lo que tiene asignado y abre tickets. |
| `lectura` | Ve todo como el administrador, pero no puede cambiar nada. |
| **Perfil** | Un usuario con perfil actúa como TI, limitado a los menús y acciones (ver / crear y editar / eliminar o anular) que el perfil permite. |

Todo cambio queda en **Auditoría** (quién, qué, antes y después). La sesión se cierra tras 30 minutos sin actividad.

---

## 1. Puesta en marcha (una sola vez)

```
Instalar (README) ─► abrir https://localhost:3501 EN EL SERVIDOR ─► crear empresa y administrador
      ─► crear usuarios ─► cargar mantenedores ─► cargar equipos ─► escribir textos de acta
```

1. **Primer inicio.** Se abre la dirección desde el propio servidor. La pantalla pide nombre de empresa, usuario y clave del administrador. Esto **solo funciona desde el servidor** (localhost) y solo mientras no exista ningún usuario: nadie de la red puede tomar la instalación.
2. **Usuarios** (Administración → Usuarios). El administrador crea cuentas con clave temporal; la persona debe cambiarla al entrar. Opcional: vigencia, perfil de acceso y verificación en dos pasos por Telegram.
3. **Mantenedores** (todo viene vacío): áreas → cargos → personas → centros de costo y proveedores → marcas y modelos → tipos de equipo y sus formularios → ubicaciones → VLAN.
4. **Textos del acta** (Administración → Mantenedores → Empresa): el texto legal de entrega, devolución y renovación lo escribe cada empresa. Vienen vacíos a propósito.
5. **Certificado:** instalar `ca.crt` en los equipos cliente para quitar el aviso del navegador (se descarga desde la pantalla de ingreso; el estado y la renovación están en Administración → Respaldos).

## 2. Ingreso de activos y stock

Tres caminos, todos terminan en equipos con un **código de inventario único**:

| Camino | Menú | Cuándo |
|---|---|---|
| **Guía de ingreso** | Carga de activos → Guías de ingreso | Llega mercadería con guía de despacho del proveedor. |
| **Ingreso manual** | Carga de activos → Ingreso manual | Un equipo suelto (donación, traspaso, reposición). |
| **Stock inicial** | Carga de activos → Stock inicial | Primera carga masiva: se descarga la **plantilla Excel** (con listas desplegables), se completa, se sube y el sistema la **revisa** antes de guardar. |

Qué pasa al guardar: se crean los equipos (estado *disponible*), se asignan códigos, se anota el evento "ingreso" en su historial y, si corresponde, se suman insumos al stock. Una guía se puede **anular** (con motivo) y quedan sus registros.

## 3. Asignar un equipo a una persona (acta)

```
Elegir área/persona ─► elegir equipos disponibles ─► accesorios ─► Crear acta
        ─► Imprimir / PDF ─► firma en papel ─► Subir acta firmada ─► vigente
```

1. Menú **Asignaciones → Actas → Nueva**, tipo **Entrega**.
2. Se elige el área (obligatoria) y la persona. Firma la **jefatura del área**; si quien recibe es la propia jefatura, firma otra persona habilitada ("autorizada a firmar"). Nadie firma su propia acta.
3. Se eligen los equipos *disponibles* y los accesorios entregados.
4. Al crear: los equipos pasan a **asignado**, el acta recibe un número correlativo (`ENT-000123`) y queda una **copia fija** de los datos (aunque después cambie el nombre de la persona).
5. Se imprime o descarga el PDF (una copia por destinatario) y se firma.
6. Se sube el acta firmada: el acta queda **vigente** hasta cumplir los meses de renovación del tipo de equipo (o la vigencia indicada).

Estados del acta: sin firmar → vigente → por vencer → vencida; o **anulada** (con motivo).

## 4. Devolución y renovación

- **Devolución:** se elige a quien tiene los equipos; vuelven a *disponible*. El sistema valida que realmente los tenga esa persona o área.
- **Renovación:** extiende la fecha de renovación del equipo (solo para tipos con meses de renovación configurados) y genera un acta nueva ligada a la anterior.
- Todo queda en la **Trazabilidad** del equipo (escaneando su etiqueta se llega a su historial completo).

## 5. Entrega de insumos y periféricos

Menú **Asignaciones → Entrega de insumos**. Se usa una **hoja de entrega** (no acta): área obligatoria, persona opcional, líneas de artículo y cantidad. Descuenta del **stock** de insumos. Se imprime y se puede anular. El **reporte semanal** resume lo entregado y el stock.

## 6. Etiquetas y trazabilidad

1. **Gestión TI → Etiquetas:** diseñar la plantilla (texto, QR, código de barras, logo) con datos del equipo como `{{code}}`.
2. Imprimir desde la ficha del equipo.
3. Quien escanea el QR (cámara del celular o lector) llega a **Trazabilidad**: quién lo tuvo, cuándo, tickets y actas.

## 7. Mesa de ayuda (tickets)

```
Usuario o correo ─► ticket nuevo ─► asignado a grupo/agente ─► respuestas y notas internas
        ─► pendiente / en proceso ─► resuelto ─► (opcional) artículo de conocimiento
```

- Se crean desde **Tickets**, desde la ficha de un equipo o **automáticamente desde un correo** (buzón Microsoft 365 o Google conectado en Tickets → Correo; el manual está en el sistema).
- Cada ticket tiene categoría, prioridad, responsable y **plazo** según la prioridad (se configuran en Administración → Mantenedores → Mesa de ayuda).
- El hilo separa respuestas **públicas** (llegan por correo al solicitante) de **notas internas**. Se pueden adjuntar archivos y pegar capturas.
- Al escribir un ticket el sistema sugiere artículos de la **Base de conocimiento**.

## 8. Base de conocimiento

Artículos por categoría con visibilidad (pública, por área o solo el autor), estados (borrador/publicado), vigencia, versiones y votos "me sirvió". Se busca por relevancia (el título pesa más).

## 9. Redes: hosts, monitoreo y alertas

1. **Redes → Hosts:** registrar IP y nombre de cada equipo a vigilar y su frecuencia de ping; puede ligarse a un equipo del inventario.
2. El servidor hace **ping** continuo; cada falla y cada recuperación quedan registradas y se arma un resumen diario de disponibilidad (Monitoreo / Problemas).
3. **Alertas** (Telegram y/o correo): se avisa cuando un host cae y cuando vuelve. También hay reportes programados (día y hora configurables).
4. La **campana** del encabezado muestra hosts caídos, equipos por vencer y stock bajo.

## 10. Redes: switches y mapa

1. **Redes → Switches → Nuevo:** nombre, IP y **grupos de puertos** (cantidad, velocidad, PoE o SFP). Los puertos se numeran seguidos.
2. Vista **Frontales:** dibuja cada switch con sus puertos. Se asigna a cada puerto un equipo, una VLAN o **otro switch**; los enlaces entre switches se ven como cables.
3. Vista **Mapa:** las fichas se arrastran (la posición se guarda); se arrastra el conector de una ficha hasta otra para **conectarlas**, eligiendo los puertos libres. Pulsar un cable permite desconectarlo.
4. **Topologías:** mapas de red libres (ISP, firewall, switches, APs...) con el estado de cada enlace en vivo.

## 11. Respaldos y migración

- **Respaldos** (Administración → Respaldos; "Gestión TI → Backups" es la carpeta de archivos subidos): base de datos, código y archivos subidos. Automáticos según programación y retención; manuales en cualquier momento. Opcional: enviarlos a otro servidor (SFTP, FTP, FTPS o carpeta de red).
- **Paquete de migración:** el administrador crea un paquete **cifrado con una frase de contraseña** y lo instala en otro servidor con `instalar.ps1` del paquete. La frase no se guarda: si se pierde, el paquete no se abre.
- Recomendado: guardar siempre una copia **fuera** del servidor.

## 12. Perfiles de acceso

**Administración → Perfiles:** una matriz *menú × acción* (ver / crear y editar / eliminar o anular). Un usuario con perfil actúa como TI limitado a esa matriz. Lo exclusivo del administrador nunca se puede delegar.

## 13. Actualizar a una versión nueva

```
doble clic en ACTUALIZAR.bat ─► respondes S ─► copia previa ─► detiene ─► reemplaza código ─► inicia
```

El actualizador **no borra nada**: conserva `.env`, certificados, archivos subidos, respaldos y registros. Los cambios de base de datos se aplican solos al iniciar (solo agregan). Ver el README.

## 14. Seguridad en el uso diario

- Entrada solo con usuario y clave (reglas de clave obligatorias), con **segundo factor opcional** por Telegram.
- El servidor funciona en **HTTPS y HTTP** en el mismo puerto (3501). Para cámara y escáner del navegador se necesita HTTPS (o localhost).
- El firewall solo abre redes privadas; **no** exponer a internet sin una VPN o un proxy inverso administrado por quien instala.
