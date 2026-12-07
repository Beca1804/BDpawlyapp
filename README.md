# PawlyApp

Backend GraphQL para el cuidado de mascotas con MongoDB, sesiones en Redis, autorización RBAC en Neo4j y auditoría mediante RabbitMQ y ScyllaDB.

## Iniciar el proyecto

Requiere Docker Compose y Node.js 22 o posterior para preparar la configuración local.

```sh
node scripts/configurar-local.js
docker compose up -d --build
```

La configuración genera claves locales y conserva las existentes. Los inicializadores preparan el catálogo RBAC y la tabla de auditoría antes de iniciar sus consumidores. Los datos se conservan en volúmenes. No se requiere cargar el respaldo del parcial anterior.

- Aplicación y menú por usuario: http://localhost:8080
- GraphQL y Apollo Sandbox: http://localhost:4000
- Neo4j Browser: http://localhost:7474
- RabbitMQ Management: http://localhost:15672

Las tres cuentas locales son `tutor@pawly.local`, `admin@pawly.local` y `superadmin@pawly.local`. Sus claves y los accesos administrativos están en `.local/cuentas-demo.txt`, excluido de Git. El inicializador solo habilita estas cuentas si se configura `DEMO_PASSWORD`. No usar estas cuentas en producción.

## Dog ID

`GET /p/{public_id}` sirve la ficha pública. `misDogIds` lista las mascotas
propias y `configurarDogId` guarda la publicación, el modo extraviado y los
permisos de contacto. El teléfono se captura en formato internacional.
La imagen de perfil se puede configurar mediante un enlace HTTPS.

El equipo puede abrir la ficha en `http://localhost:4000` y el emulador en
`http://10.0.2.2:4000`. Para descargar o compartir un QR que funcione desde otro
dispositivo, configura `PAWLY_PUBLIC_URL` con un origen HTTPS que sirva `/p/`.

## Alertas de extravío y registro de mascotas

`configurarAlertasExtravios` registra el consentimiento de la cuenta con su
sesión de Pawly. `misAlertasExtravios` devuelve hasta 50 avisos activos de
otras cuentas que se publicaron desde el consentimiento. Una ficha pública
marcada como extraviada conserva su identificador de alerta aunque se edite.
Despublicar la ficha o marcar al perro como encontrado cierra el aviso. Un
nuevo extravío genera otro identificador. Si una ficha ya estaba extraviada
antes de esta actualización, el aviso empieza cuando el propietario guarda
de nuevo la configuración.

Android usa `listarRazas` y `crearPerro` para registrar mascotas en la cuenta
autenticada. El servidor aplica el permiso RBAC existente de creación y
comprueba que la cuenta sea la propietaria.

## Pruebas

```sh
docker compose exec -T api npm test
sh scripts/defensa.sh
```

La defensa detiene y vuelve a iniciar el worker y RabbitMQ para comprobar la persistencia y el modo fail-safe. Debe ejecutarse en este entorno local de demostración. Al finalizar restaura ambos servicios. En caso de interrupción se puede recuperar todo con `docker compose up -d`.

El diseño y la matriz de permisos están en [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md).

## Copia privada de Salud para Android

Android elige la mascota con `listarPerrosPorUsuario` y usa el mismo token de sesión en `HEAD`, `GET` y `PUT /salud/movil/{perroId}`. El servidor comprueba el propietario en cada petición. Si aún no hay copia, `HEAD` responde `204`.

`PUT` recibe un ZIP de hasta 100 MB y exige `If-None-Match: *` para la primera copia o el `If-Match` de la última revisión conocida. La revisión es un `ETag` con el SHA-256 del ZIP. Una revisión desactualizada devuelve `412`. La copia y sus adjuntos se guardan en MongoDB mediante GridFS. El servidor no extrae su contenido ni lo expone en la ficha pública. Los campos previos de cartilla y registros veterinarios conservan su contrato GraphQL.
