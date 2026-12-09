# Contrato GraphQL de Cuenta Pawly para Android y Web

Envía `POST` al endpoint GraphQL configurado de BDpawlyapp. En la API actual la ruta es `/`. Usa `Content-Type: application/json` y un cuerpo con `query`, `variables` y, opcionalmente, `operationName`. Usa HTTPS en producción.

Lee `errors[0].extensions.code` para decidir qué hacer. Un error de resolver puede llegar con HTTP 200. Si falta autenticación o el JWT fue revocado, la API también puede responder HTTP 401. Un valor vacío en `data` no es confirmación de éxito. `RATE_LIMITED` incluye `extensions.retryAfter` en segundos. Los textos son ejemplos para mostrar al usuario. Mantén contraseñas, códigos, tickets y autorizaciones fuera de logs, URL y almacenamiento persistente del cliente.

Los nombres admiten de 2 a 100 caracteres después de recortar espacios. El servidor recorta y normaliza el correo a minúsculas. Las contraseñas nuevas requieren al menos 8 caracteres, un máximo de 72 bytes UTF-8 y un símbolo de `!@#$%^&*(),.?":{}|<>_-+=`. Los códigos son `String` de seis dígitos, con ceros iniciales. Vencen en 300 segundos y se invalidan al quinto fallo, al reenviar o al usarse. Entre envíos se requieren 60 segundos, con un máximo de cinco en una hora móvil por correo y propósito. Hay límites adicionales por IP, usuario autenticado o correo según la operación. Redis debe estar disponible para todas las operaciones de cuenta que usan códigos.

La mutación anterior `crearUsuario` está marcada como obsoleta y sigue disponible durante la transición. El registro nuevo verifica el correo antes de activar la cuenta. Para cuentas existentes, `login(correo: String!, password: String!): AuthPayload!` y `logout: Boolean!` conservan sus firmas. Un JWT previo sigue vigente con su sesión Redis hasta su vencimiento o un cambio de credenciales. `logout` revoca la sesión actual.

## Tipos del esquema

```graphql
input IniciarRegistroInput { nombre: String!, correo: String!, password: String! }
input ActualizarPerfilInput { nombre: String, telefono: String, ciudad: String }
type Usuario {
  id: ID!
  nombre: String!
  correo: String!
  telefono: String
  fotoPerfil: String
  ciudad: String
  estado: String!
  rol: String!
  correoVerificado: Boolean
}
type ResultadoRegistro { aceptado: Boolean! }
type InicioRegistro {
  aceptado: Boolean!
  expiraEnSegundos: Int!
  reenvioEnSegundos: Int!
  ticketRegistro: String!
}
type EnvioCodigoCuenta { aceptado: Boolean!, expiraEnSegundos: Int!, reenvioEnSegundos: Int! }
type AutorizacionRecuperacion { autorizacion: String!, expiraEnSegundos: Int! }
type CredencialActualizada { requiereNuevoLogin: Boolean! }
```

## `me`

`me: Usuario!`

Requiere `Authorization: Bearer <token>`. Conserva las sesiones existentes.

Lee el estado actual guardado en MongoDB. `correoVerificado: null` indica que la cuenta histórica carece de constancia de verificación. `true` indica verificación registrada.

```graphql
query Me {
  me {
    id nombre correo telefono ciudad fotoPerfil correoVerificado
  }
}
```

Variables

```json
{}
```

Respuesta exitosa

```json
{
  "data": {
    "me": {
      "id": "665000000000000000000001",
      "nombre": "Ana Pérez",
      "correo": "tutor@example.org",
      "telefono": "+52 555 555 5555",
      "ciudad": "Chihuahua",
      "fotoPerfil": "",
      "correoVerificado": true
    }
  }
}
```

Respuesta con error

```json
{
  "errors": [
    {
      "message": "No estás autenticado o tu sesión ha sido revocada.",
      "extensions": {
        "code": "UNAUTHENTICATED"
      }
    }
  ]
}
```

## `iniciarRegistro`

`iniciarRegistro(input: IniciarRegistroInput!): InicioRegistro!`

Pública. Omite `Authorization`. Todavía no se crea una cuenta activa ni se emite una sesión.

Valida nombre, correo y contraseña. Guarda temporalmente el registro y entrega un código. Conserva el ticket en memoria en el mismo dispositivo que inició el registro. Otros errores: `BAD_USER_INPUT`, `RATE_LIMITED`, `SERVICE_UNAVAILABLE`.

```graphql
mutation IniciarRegistro($input: IniciarRegistroInput!) {
  iniciarRegistro(input: $input) {
    aceptado expiraEnSegundos reenvioEnSegundos ticketRegistro
  }
}
```

Variables

```json
{
  "input": {
    "nombre": "Ana Pérez",
    "correo": "tutor@example.org",
    "password": "HuellaSegura!23"
  }
}
```

Respuesta exitosa

```json
{
  "data": {
    "iniciarRegistro": {
      "aceptado": true,
      "expiraEnSegundos": 300,
      "reenvioEnSegundos": 60,
      "ticketRegistro": "pA3pU4e1dJbRbp5IzxY5AJhWOJk6cAQUx1RHfFw_d2M"
    }
  }
}
```

Respuesta con error

```json
{
  "data": null,
  "errors": [
    {
      "message": "Ese correo no está disponible.",
      "extensions": {
        "code": "EMAIL_UNAVAILABLE"
      }
    }
  ]
}
```

## `verificarCorreo`

`verificarCorreo(correo: String!, ticketRegistro: String!, codigo: String!): ResultadoRegistro!`

Pública. Omite `Authorization`. Al completar el registro, llama a `login` con el correo y contraseña elegidos. Esta operación no emite sesión.

El código se consume una sola vez. Se crea un usuario con ID estable y se habilita cuando Neo4j confirma TUTOR. Si falla Neo4j después de guardar, `login` con la contraseña correcta reintenta activar esa misma cuenta. Si el guardado nunca ocurrió, inicia el registro de nuevo. Otros errores: `RATE_LIMITED`, `EMAIL_UNAVAILABLE`, `SERVICE_UNAVAILABLE`.

```graphql
mutation VerificarCorreo($correo: String!, $ticketRegistro: String!, $codigo: String!) {
  verificarCorreo(correo: $correo, ticketRegistro: $ticketRegistro, codigo: $codigo) {
    aceptado
  }
}
```

Variables

```json
{
  "correo": "tutor@example.org",
  "ticketRegistro": "pA3pU4e1dJbRbp5IzxY5AJhWOJk6cAQUx1RHfFw_d2M",
  "codigo": "042781"
}
```

Respuesta exitosa

```json
{
  "data": {
    "verificarCorreo": {
      "aceptado": true
    }
  }
}
```

Respuesta con error

```json
{
  "data": null,
  "errors": [
    {
      "message": "El código es incorrecto, expiró o ya se utilizó.",
      "extensions": {
        "code": "INVALID_CODE"
      }
    }
  ]
}
```

## `reenviarCodigoVerificacion`

`reenviarCodigoVerificacion(ticketRegistro: String!): EnvioCodigoCuenta!`

Pública. Omite `Authorization`. Continúa el registro sin crear sesión.

El envío válido reemplaza el anterior. Funciona después de expirar el código mientras exista el registro temporal, que dura hasta 24 horas desde el último envío admitido. Otros errores: `REGISTRATION_EXPIRED`, `INVALID_CODE`, `EMAIL_UNAVAILABLE`, `SERVICE_UNAVAILABLE`.

```graphql
mutation ReenviarCodigoVerificacion($ticketRegistro: String!) {
  reenviarCodigoVerificacion(ticketRegistro: $ticketRegistro) {
    aceptado expiraEnSegundos reenvioEnSegundos
  }
}
```

Variables

```json
{
  "ticketRegistro": "pA3pU4e1dJbRbp5IzxY5AJhWOJk6cAQUx1RHfFw_d2M"
}
```

Respuesta exitosa

```json
{
  "data": {
    "reenviarCodigoVerificacion": {
      "aceptado": true,
      "expiraEnSegundos": 300,
      "reenvioEnSegundos": 60
    }
  }
}
```

Respuesta con error

```json
{
  "data": null,
  "errors": [
    {
      "message": "Espera antes de volver a intentarlo.",
      "extensions": {
        "code": "RATE_LIMITED",
        "retryAfter": 42
      }
    }
  ]
}
```

## `solicitarRecuperacionPassword`

`solicitarRecuperacionPassword(correo: String!): EnvioCodigoCuenta!`

Pública. Omite `Authorization`. Conserva las sesiones existentes.

La respuesta de aceptación tiene la misma forma para correos conocidos, desconocidos e inhabilitados, incluidos los que ya alcanzaron su cuota de envíos. Muestra «Si el correo es elegible, recibirás un código». Para reenviar, llama a esta misma operación. Puede devolver `RATE_LIMITED` por IP, `SERVICE_UNAVAILABLE` por infraestructura y `BAD_USER_INPUT` por formato.

```graphql
mutation SolicitarRecuperacionPassword($correo: String!) {
  solicitarRecuperacionPassword(correo: $correo) {
    aceptado expiraEnSegundos reenvioEnSegundos
  }
}
```

Variables

```json
{
  "correo": "tutor@example.org"
}
```

Respuesta exitosa

```json
{
  "data": {
    "solicitarRecuperacionPassword": {
      "aceptado": true,
      "expiraEnSegundos": 300,
      "reenvioEnSegundos": 60
    }
  }
}
```

Respuesta con error

```json
{
  "data": null,
  "errors": [
    {
      "message": "Escribe un correo electrónico válido.",
      "extensions": {
        "code": "BAD_USER_INPUT"
      }
    }
  ]
}
```

## `verificarCodigoRecuperacion`

`verificarCodigoRecuperacion(correo: String!, codigo: String!): AutorizacionRecuperacion!`

Pública. Omite `Authorization`. Conserva las sesiones existentes.

Devuelve una autorización opaca vinculada al usuario y a su versión de credenciales. Consérvala solamente en memoria hasta el paso siguiente. Otros errores: `BAD_USER_INPUT`, `RATE_LIMITED`, `SERVICE_UNAVAILABLE`.

```graphql
mutation VerificarCodigoRecuperacion($correo: String!, $codigo: String!) {
  verificarCodigoRecuperacion(correo: $correo, codigo: $codigo) {
    autorizacion expiraEnSegundos
  }
}
```

Variables

```json
{
  "correo": "tutor@example.org",
  "codigo": "042781"
}
```

Respuesta exitosa

```json
{
  "data": {
    "verificarCodigoRecuperacion": {
      "autorizacion": "nBAFdjku85LwujbPhj5GltCmF9PKTg8JSYXPKQLjZfQ",
      "expiraEnSegundos": 300
    }
  }
}
```

Respuesta con error

```json
{
  "data": null,
  "errors": [
    {
      "message": "El código es incorrecto, expiró o ya se utilizó.",
      "extensions": {
        "code": "INVALID_CODE"
      }
    }
  ]
}
```

## `restablecerPassword`

`restablecerPassword(autorizacion: String!, nuevaPassword: String!): CredencialActualizada!`

Pública. Omite `Authorization`. Revoca todas las sesiones al guardar, incluida la que llamó a la operación. No devuelve token.

Consume la autorización con un solo uso. Si la cuenta cambió desde la solicitud, el servidor rechaza la autorización. Ante `INVALID_CODE`, vuelve a solicitar un código. Una contraseña con formato inválido se rechaza antes de consumir la autorización. Otros errores: `BAD_USER_INPUT`, `RATE_LIMITED`, `SERVICE_UNAVAILABLE`.

```graphql
mutation RestablecerPassword($autorizacion: String!, $nuevaPassword: String!) {
  restablecerPassword(autorizacion: $autorizacion, nuevaPassword: $nuevaPassword) {
    requiereNuevoLogin
  }
}
```

Variables

```json
{
  "autorizacion": "nBAFdjku85LwujbPhj5GltCmF9PKTg8JSYXPKQLjZfQ",
  "nuevaPassword": "HuellaSegura!23"
}
```

Respuesta exitosa

```json
{
  "data": {
    "restablecerPassword": {
      "requiereNuevoLogin": true
    }
  }
}
```

Respuesta con error

```json
{
  "data": null,
  "errors": [
    {
      "message": "El código es incorrecto, expiró o ya se utilizó.",
      "extensions": {
        "code": "INVALID_CODE"
      }
    }
  ]
}
```

## `actualizarPerfil`

`actualizarPerfil(input: ActualizarPerfilInput!): Usuario!`

Requiere `Authorization: Bearer <token>`. Conserva las sesiones existentes.

Envía los campos que quieras modificar. El nombre no puede vaciarse. Envía `null` o `""` para limpiar teléfono o ciudad. Los campos omitidos conservan su valor. La lectura de `fotoPerfil` sigue disponible. La API no recibe archivos ni URL de fotos en esta mutación. Otros errores: `UNAUTHENTICATED`, `RATE_LIMITED`, `SERVICE_UNAVAILABLE`.

```graphql
mutation ActualizarPerfil($input: ActualizarPerfilInput!) {
  actualizarPerfil(input: $input) {
    id nombre correo telefono ciudad fotoPerfil correoVerificado
  }
}
```

Variables

```json
{
  "input": {
    "nombre": "Ana Pérez",
    "telefono": "+52 555 555 5555",
    "ciudad": "Chihuahua"
  }
}
```

Respuesta exitosa

```json
{
  "data": {
    "actualizarPerfil": {
      "id": "665000000000000000000001",
      "nombre": "Ana Pérez",
      "correo": "tutor@example.org",
      "telefono": "+52 555 555 5555",
      "ciudad": "Chihuahua",
      "fotoPerfil": "",
      "correoVerificado": true
    }
  }
}
```

Respuesta con error

```json
{
  "data": null,
  "errors": [
    {
      "message": "El nombre debe tener de 2 a 100 caracteres.",
      "extensions": {
        "code": "BAD_USER_INPUT"
      }
    }
  ]
}
```

## `cambiarPassword`

`cambiarPassword(passwordActual: String!, nuevaPassword: String!): CredencialActualizada!`

Requiere `Authorization: Bearer <token>`. Revoca todas las sesiones al guardar, incluida la que llamó a la operación. No devuelve token.

Exige una contraseña nueva distinta. Si otra sesión cambió las credenciales durante esta operación, vuelve al login. Otros errores: `BAD_USER_INPUT`, `UNAUTHENTICATED`, `STALE_AUTHORIZATION`, `RATE_LIMITED`, `SERVICE_UNAVAILABLE`.

```graphql
mutation CambiarPassword($passwordActual: String!, $nuevaPassword: String!) {
  cambiarPassword(passwordActual: $passwordActual, nuevaPassword: $nuevaPassword) {
    requiereNuevoLogin
  }
}
```

Variables

```json
{
  "passwordActual": "MiClaveActual!2026",
  "nuevaPassword": "HuellaSegura!23"
}
```

Respuesta exitosa

```json
{
  "data": {
    "cambiarPassword": {
      "requiereNuevoLogin": true
    }
  }
}
```

Respuesta con error

```json
{
  "data": null,
  "errors": [
    {
      "message": "La contraseña actual no es correcta.",
      "extensions": {
        "code": "INVALID_CREDENTIALS"
      }
    }
  ]
}
```

## `solicitarCambioCorreo`

`solicitarCambioCorreo(nuevoCorreo: String!, passwordActual: String!): EnvioCodigoCuenta!`

Requiere `Authorization: Bearer <token>`. Conserva las sesiones existentes.

Envía el código al nuevo correo. El correo actual sigue vigente hasta confirmar. Para reenviar, llama a la misma operación con la contraseña actual. Otros errores: `INVALID_CREDENTIALS`, `BAD_USER_INPUT`, `UNAUTHENTICATED`, `STALE_AUTHORIZATION`, `RATE_LIMITED`, `SERVICE_UNAVAILABLE`.

```graphql
mutation SolicitarCambioCorreo($nuevoCorreo: String!, $passwordActual: String!) {
  solicitarCambioCorreo(nuevoCorreo: $nuevoCorreo, passwordActual: $passwordActual) {
    aceptado expiraEnSegundos reenvioEnSegundos
  }
}
```

Variables

```json
{
  "nuevoCorreo": "nuevo@example.org",
  "passwordActual": "MiClaveActual!2026"
}
```

Respuesta exitosa

```json
{
  "data": {
    "solicitarCambioCorreo": {
      "aceptado": true,
      "expiraEnSegundos": 300,
      "reenvioEnSegundos": 60
    }
  }
}
```

Respuesta con error

```json
{
  "data": null,
  "errors": [
    {
      "message": "Ese correo no está disponible.",
      "extensions": {
        "code": "EMAIL_UNAVAILABLE"
      }
    }
  ]
}
```

## `confirmarCambioCorreo`

`confirmarCambioCorreo(nuevoCorreo: String!, codigo: String!): CredencialActualizada!`

Requiere `Authorization: Bearer <token>`. Revoca todas las sesiones al guardar, incluida la que llamó a la operación. No devuelve token.

Conserva el ID y las relaciones. Registra la verificación del nuevo correo, programa un aviso para el correo anterior e invalida las sesiones. Si el nuevo correo se ocupó antes de confirmar, devuelve `EMAIL_UNAVAILABLE`. Otros errores: `BAD_USER_INPUT`, `UNAUTHENTICATED`, `RATE_LIMITED`, `SERVICE_UNAVAILABLE`.

```graphql
mutation ConfirmarCambioCorreo($nuevoCorreo: String!, $codigo: String!) {
  confirmarCambioCorreo(nuevoCorreo: $nuevoCorreo, codigo: $codigo) {
    requiereNuevoLogin
  }
}
```

Variables

```json
{
  "nuevoCorreo": "nuevo@example.org",
  "codigo": "042781"
}
```

Respuesta exitosa

```json
{
  "data": {
    "confirmarCambioCorreo": {
      "requiereNuevoLogin": true
    }
  }
}
```

Respuesta con error

```json
{
  "data": null,
  "errors": [
    {
      "message": "El código es incorrecto, expiró o ya se utilizó.",
      "extensions": {
        "code": "INVALID_CODE"
      }
    }
  ]
}
```

## Android y credenciales biométricas

En `PawlyGraphQl.request`, envía `token = null` para registro y recuperación. Usa el token de `SessionPreferences.pawlySession()` para `me` y las operaciones autenticadas. Entre la pantalla del código y la nueva contraseña conserva la autorización en el ViewModel en memoria. Si se pierde al recrear el proceso, reinicia la recuperación. Vuelve a consultar `me` al abrir el perfil y actualiza la vista con la respuesta de `actualizarPerfil`.

Al recibir `requiereNuevoLogin: true`, limpia la sesión local de Cuenta Pawly. Si las credenciales biométricas pertenecen a esa misma Cuenta Pawly, usa `BiometricCredentials.clearCredentials()` para eliminar el registro cifrado y el alias de Android Keystore. Durante la recuperación pública, vincula la limpieza a la cuenta afectada mediante el correo normalizado que se recuperó y la identidad local, si puedes comprobarla. Si no puedes identificar el registro, exige inicio manual y limpia las credenciales obsoletas cuando se detecte que su acceso falla con credenciales inválidas. No borres los datos de mascotas, Salud, cartillas ni placas.

Argel debe agregar a `SessionPreferences` una operación que permita ofrecer el enrolamiento de nuevo. `setBiometricEnabled(false)` por sí sola marca `biometric_asked` como `true`. Para volver a mostrar el diálogo de `LoginViewModel.loginToPawly`, restablece esa marca para la cuenta afectada o habilita la configuración desde Perfil después de un login manual exitoso. Guarda únicamente las nuevas credenciales por el flujo existente de Android Keystore y AES-256-GCM. Mantén las identidades de Cuenta Pawly y Acceso anterior separadas. Un `UNAUTHENTICATED` también puede representar vencimiento normal de sesión. Si la cuenta inicia sesión biométricamente con credenciales antiguas y el backend contesta `INVALID_CREDENTIALS`, elimina el registro de esa identidad y abre el login manual. Conserva el registro ante fallos de red.

## Pawly Web

Configura `VITE_PREVIEW=false` y `VITE_API_URL` con el endpoint de BDpawlyapp. El token, el ticket de registro y la autorización temporal viven en memoria. Después de una revocación, limpia el estado local y vuelve a login. Web y Android consultan el mismo perfil mediante `me`.
