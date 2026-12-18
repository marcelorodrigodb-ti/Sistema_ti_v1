// Manual para conectar el buzón de tickets (#/netalerts/manual). Se puede imprimir.
import React from 'react'
import { ArrowLeft, Printer } from 'lucide-react'

// Enlace externo.
const Link = ({ url }) => <a href={url} target="_blank" rel="noreferrer">{url.replace('https://', '')}</a>
// Sección del manual.
const Section = ({ title, children }) => <section className="card manual-part"><h2>{title}</h2>{children}</section>

// Errores frecuentes al conectar el buzón y su solución.
const ERRORS = [
  ['AADSTS7000218', 'No se activó «Permitir flujos de cliente públicos» (paso 2).'],
  ['AADSTS50194 o AADSTS50059', 'La aplicación es solo de su empresa: complete el campo «Inquilino» con el Id. de directorio.'],
  ['AADSTS700016', 'El Id. de aplicación o el de directorio está mal copiado.'],
  ['AADSTS65001', 'Falta el consentimiento de administrador (paso 3).'],
  ['AADSTS53003', 'Su empresa bloquea el inicio con código (Acceso condicional). Un administrador debe autorizarlo o se usa la alternativa por .env.'],
  ['MailboxNotEnabledForRESTAPI', 'La cuenta no tiene buzón de Exchange Online: asígnele una licencia con correo.'],
  ['El código venció sin usarse', 'Pida un código nuevo; dura unos 15 minutos.']
]

// Manual paso a paso para conectar el buzón de tickets (Microsoft o Google); se puede imprimir.
export default function MailManual() {
  return <div className="manual print-area">
    <div className="row manual-bar">
      <a className="hd-back" href="#/netalerts"><ArrowLeft size={15} /> Alertas</a>
      <button className="ghost" onClick={() => window.print()}><Printer size={15} /> Imprimir</button>
    </div>
    <h1>Manual: correo de avisos y tickets</h1>
    <p className="muted">Cómo conectar el buzón que envía los avisos y convierte los correos en tickets. Es una sola conexión, y la hace un administrador una vez.</p>

    <Section title="Antes de empezar (Microsoft 365)">
      <ul className="mail-steps">
        <li>Una cuenta <b>administradora</b> de Microsoft 365, para registrar la aplicación.</li>
        <li>La cuenta del buzón de soporte: debe ser un <b>usuario con licencia y clave propia</b>. Un buzón compartido no puede iniciar sesión, así que no sirve con este método.</li>
        <li>Un usuario <b>administrador</b> de este sistema.</li>
      </ul>
    </Section>

    <Section title="1. Registrar la aplicación">
      <ol className="mail-steps">
        <li>Entre a <Link url="https://entra.microsoft.com" /> con la cuenta administradora.</li>
        <li>Abra <b>Registros de aplicaciones → Nuevo registro</b>.</li>
        <li>Nombre: <code>Sistema TI - Tickets</code>.</li>
        <li>Tipos de cuenta: <b>solo las cuentas de este directorio organizativo</b>.</li>
        <li>Deje vacío el URI de redirección y pulse <b>Registrar</b>.</li>
        <li>Copie el <b>Id. de aplicación (cliente)</b> y el <b>Id. de directorio (inquilino)</b>.</li>
      </ol>
    </Section>

    <Section title="2. Permitir el inicio con código">
      <ol className="mail-steps">
        <li>En la aplicación abra <b>Autenticación</b>.</li>
        <li>Ponga <b>Permitir flujos de cliente públicos</b> en <b>Sí</b> y guarde.</li>
      </ol>
      <p className="muted">No se crea ningún secreto.</p>
    </Section>

    <Section title="3. Dar permisos">
      <ol className="mail-steps">
        <li>Abra <b>Permisos de API → Agregar un permiso → Microsoft Graph → Permisos delegados</b>.</li>
        <li>Marque <code>Mail.ReadWrite</code>, <code>Mail.Send</code>, <code>User.Read</code> y <code>offline_access</code>.</li>
        <li>Pulse <b>Conceder consentimiento de administrador</b>.</li>
      </ol>
      <p className="muted">Son permisos delegados: el sistema solo puede entrar al buzón que inicie sesión.</p>
    </Section>

    <Section title="4. Conectar el buzón">
      <ol className="mail-steps">
        <li>Aquí, vaya a <b>Administración → Alertas → Configurar correo → Microsoft 365 / Outlook / Hotmail</b>.</li>
        <li>Pegue los dos Id., escriba su clave de este sistema y pulse <b>Obtener código</b>.</li>
        <li>En una ventana privada abra <Link url="https://microsoft.com/devicelogin" /> y escriba el código.</li>
        <li>Inicie sesión <b>con la cuenta de soporte</b> y acepte. La pantalla pasa sola a «Conectado».</li>
      </ol>
    </Section>

    <Section title="5. Configurar y probar">
      <ol className="mail-steps">
        <li>En <b>Dominios que pueden crear tickets</b> escriba el de su empresa y guarde. Las personas registradas en <b>Personas</b> con correo ya pueden crearlos.</li>
        <li>Envíe un correo a soporte desde otra cuenta y pulse <b>Revisar ahora</b>.</li>
        <li>Responda el ticket y compruebe que la respuesta llega por correo.</li>
      </ol>
      <p className="muted">Solo entran los correos que lleguen después de conectar. Los de remitentes no autorizados quedan sin leer en el buzón.</p>
    </Section>

    <Section title="Outlook o Hotmail personal">
      <p>Los pasos son los mismos, con dos cambios: en el paso 1 elija <b>cuentas de cualquier organización y cuentas personales</b>, y al conectar deje vacío el campo <b>Inquilino</b>.</p>
    </Section>

    <Section title="Gmail o Google Workspace">
      <ol className="mail-steps">
        <li>En la cuenta del buzón active la <b>verificación en dos pasos</b>.</li>
        <li>En <Link url="https://myaccount.google.com/apppasswords" /> cree una contraseña de aplicación.</li>
        <li>En <b>Administración → Alertas → Configurar correo → Gmail / Google Workspace</b> escriba la dirección, esa contraseña y su clave de este sistema.</li>
      </ol>
      <p className="muted">En Workspace, el administrador puede tener bloqueadas las contraseñas de aplicación.</p>
    </Section>

    <Section title="Si algo falla">
      <dl className="manual-errors">{ERRORS.map(([code, text]) => <React.Fragment key={code}><dt><code>{code}</code></dt><dd>{text}</dd></React.Fragment>)}</dl>
      <p className="muted">El último error de lectura aparece en <b>Alertas → Configurar correo</b>. Si cambia la clave de la cuenta de soporte, puede que tenga que volver a conectarla.</p>
    </Section>
  </div>
}
