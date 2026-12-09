# Correo de Cuenta Pawly en Render

La API de Pawly ofrece dos proveedores de correo transaccional a través de HTTPS. Configura uno en el servicio Web existente de BDpawlyapp. Render Free bloquea los puertos SMTP 25, 465 y 587. Ambos proveedores funcionan por HTTPS en el puerto 443. [Restricciones de Render Free](https://render.com/docs/free)

| Proveedor | Plan gratuito | Remitente y restricciones |
| --- | --- | --- |
| Resend | 100 correos al día, 3,000 al mes y hasta tres dominios. | Para entregar a usuarios reales, verifica un dominio propio por DNS. El dominio de prueba `resend.dev` solo permite enviar a la dirección de la cuenta de Resend. [Precios](https://resend.com/pricing) · [Dominios verificados](https://resend.com/docs/dashboard/domains/introduction) · [Restricciones de resend.dev](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain) |
| Brevo | 300 correos al día, con marca de Brevo. Los transaccionales que exceden la cuota pueden entrar en una cola de hasta 1,000 mensajes. | Verifica el remitente y autentica su dominio. Brevo puede sustituir temporalmente las direcciones gratuitas o no autenticadas por una de Brevo. Si un código llega después de cinco minutos, habrá expirado. [Cuota y restricciones](https://help.brevo.com/hc/en-us/articles/208580669-FAQs-What-are-the-limits-of-the-Free-plan) · [Remitentes y dominios](https://developers.brevo.com/docs/getting-started-with-senders-and-domains) · [Sustitución de remitentes](https://help.brevo.com/hc/en-us/articles/14925263522578-Comply-with-Gmail-Yahoo-and-Microsoft-s-requirements-for-email-senders) |

Resend es la primera opción cuando Pawly tiene acceso al DNS de un dominio existente. Su límite diario facilita detectar y gestionar el agotamiento de cuota en flujos con códigos de cinco minutos. Brevo conserva una alternativa con más envíos diarios. El subdominio `onrender.com` puede alojar el logo y la API, pero el equipo necesita control del DNS del dominio remitente para verificarlo.

## Configuración manual

1. En el proveedor elegido, crea una cuenta gratuita o usa la del equipo. Si Pawly ya tiene un dominio, añade el dominio o un subdominio dedicado, como `cuentas.tudominio.mx`. Si todavía no hay acceso al DNS de un dominio, el envío real con remitente Pawly sigue pendiente.
2. En Resend, añade el dominio en **Domains**, copia a tu DNS los registros que muestra para SPF, DKIM y Return-Path y espera el estado **Verified**. Crea una clave con permiso **Sending access**, limitada a ese dominio si está disponible. Usa una dirección de ese dominio, como `cuenta@cuentas.tudominio.mx`. [Claves de Resend](https://resend.com/docs/dashboard/api-keys/introduction)
3. Si eliges Brevo, autentica el dominio con los valores de verificación, DKIM y DMARC que indica su panel. En **Senders, Domains & Dedicated IPs** crea el remitente PawlyApp y completa su verificación si el panel la solicita. Genera la clave de la API en **SMTP & API → API Keys**. [Autenticación de dominios](https://developers.brevo.com/docs/domain-authentication-and-verification) · [Envío transaccional](https://developers.brevo.com/reference/send-transac-email)
4. En **Render → servicio existente de la API → Environment**, configura las variables siguientes. Mantén las conexiones existentes de MongoDB Atlas, Redis, Neo4j Aura y CloudAMQP. El worker de auditoría conserva sus variables de CloudAMQP y ScyllaDB.

| Variable | Valor |
| --- | --- |
| `ACCOUNT_MAIL_PROVIDER` | `resend` o `brevo` |
| `ACCOUNT_MAIL_API_KEY` | Clave del proveedor elegido |
| `ACCOUNT_MAIL_FROM` | Dirección del remitente verificado, sin nombre de pantalla |
| `ACCOUNT_CODE_SECRET` | Secreto independiente de `JWT_SECRET`. Genéralo localmente con `node -p "require('node:crypto').randomBytes(32).toString('hex')"` |
| `ACCOUNT_MAIL_ASSET_ORIGIN` | Opcional en Render. Origen HTTPS de la API que sirve `/pawly-mail-logo.png`. Por defecto usa `RENDER_EXTERNAL_URL`. `PAWLY_PUBLIC_URL` sigue controlando las URL de Dog ID. |
| `ACCOUNT_TRUST_PROXY_HOPS` | En Render, configura `1` para su proxy directo y comprueba el origen de las solicitudes si hay proxies adicionales. Para acceso directo local usa `0`. [Configuración Express en Render](https://render.com/articles/how-to-implement-authentication-and-authorization) |
| `NODE_ENV` | `production` |

5. Comprueba que el catálogo RBAC de Aura tenga el rol `TUTOR` y la restricción única de `User.id`. Si falta el catálogo, ejecuta el inicializador existente con `npm run init:rbac -- --catalog-only` apuntando a ese entorno. MongoDB usa el índice único existente para `Usuario.correo`. Los usuarios históricos mantienen su estado de verificación desconocido.
6. Despliega la API existente y realiza un registro, recuperación y cambio de correo con buzones del equipo. Confirma en el proveedor que se entregó cada mensaje, incluida la notificación al correo anterior. Un HTTP exitoso del proveedor confirma aceptación del envío. En recuperación, la API responde de forma uniforme para proteger la existencia de cuentas.

En local, `ACCOUNT_MAIL_PROVIDER=mock` y `NODE_ENV=test` o `development` permiten probar el flujo sin enviar mensajes. El mock integrado descarta el mensaje. Las pruebas que necesitan leer el código interceptan el transporte en memoria. El modo mock queda deshabilitado en Render y producción.

MongoDB conserva los avisos de seguridad pendientes junto a la actualización de credenciales. La API existente intenta enviarlos en segundo plano y reintenta si el proveedor falla. RabbitMQ publica los eventos de auditoría con el identificador de usuario y sin contraseñas, códigos ni correos. El worker existente continúa guardándolos en ScyllaDB.
