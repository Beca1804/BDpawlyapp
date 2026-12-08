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

## Redis en Render

En `pawly-redis`, abre **Connect** y copia la **Internal URL** si la API está en el mismo workspace y región. Si la API se conecta desde otra red, usa la **External URL** con los rangos de IP de salida de la API autorizados en `pawly-redis`. En **Environment** del servicio web que ejecuta `node src/index.js` (`api` en Docker Compose), guarda la URL completa como `REDIS_URL`, incluido `rediss://` para la conexión externa.

La API da prioridad a `REDIS_URL`. Solo la API usa Redis para las sesiones y la caché de razas. `worker-auditoria`, `init-rbac`, `init-scylla` y `demo` no requieren variables de Redis en Render. En local, Docker Compose conecta la API a `redis-stack:6379` con `REDIS_PASSWORD`.

Conserva el `JWT_SECRET` del servicio web. `SESSION_TTL` y `HISTORY_CACHE_TTL` son variables opcionales, expresadas en segundos. Sus valores predeterminados son `3600` para JWT y sesión, y `60` para la caché de razas. Si la instancia gratuita de Render se reinicia, se pierden las sesiones activas y los usuarios deben iniciar sesión de nuevo.

## Neo4j AuraDB en Render

En **Environment** del servicio web de la API GraphQL, configura estas variables con los datos de conexión de `pawly-neo4j` en Aura Console:

| Variable | Valor |
| --- | --- |
| `NEO4J_URI` | URI `neo4j+s://` de AuraDB |
| `NEO4J_USER` | Valor de `NEO4J_USERNAME` en el archivo de Aura, normalmente `neo4j` |
| `NEO4J_PASSWORD` | Contraseña de AuraDB |
| `NEO4J_DATABASE` | Base de datos de AuraDB, normalmente `neo4j` (valor predeterminado) |

El driver usa TLS y valida el certificado con `neo4j+s://`. Docker Compose sigue usando `bolt://neo4j:7687` y su contraseña local. Solo la API usa Neo4j en ejecución. Ejecuta el inicializador por separado antes de desplegarla.

### Inicializar el catálogo RBAC

Desde la raíz del repositorio, instala las dependencias con `npm ci`. En una terminal sin variables `NEO4J_*` preexistentes, crea `.local/aura.env` con las cuatro variables de la tabla apuntando a AuraDB. La carpeta `.local/` está excluida de Git. Con la instancia de AuraDB en ejecución, aplica el catálogo:

```sh
node --env-file=.local/aura.env scripts/init-rbac.js --catalog-only
```

Este comando crea las restricciones, roles, rutas, permisos, herencia y relaciones del menú del archivo `scripts/init/init-rbac.cql`. Puede repetirse y solo requiere acceso a AuraDB. Las cuentas nuevas reciben `TUTOR` al registrarse mediante la API.

Si la API ya tiene usuarios en MongoDB, añade al mismo archivo el `MONGO_URI` de la API y una línea `DEMO_PASSWORD=`. Desde una terminal sin `MONGO_URI` ni `DEMO_PASSWORD` preexistentes, ejecuta el modo completo para vincular esas cuentas:

```sh
node --env-file=.local/aura.env scripts/init-rbac.js
```

El modo completo conserva las asignaciones de roles existentes en la base Neo4j de destino. Para cuentas sin rol asigna `ADMIN` o `TUTOR` según MongoDB. Si migras desde otro grafo, traslada también las asignaciones de `SUPER_ADMIN` y las demás asignaciones especiales, que se guardan en el grafo de origen.

Después del despliegue, comprueba `Neo4j conectado correctamente` en los logs. Prueba `miMenu` con un tutor y un administrador y verifica que el acceso a `listarUsuarios` devuelva `FORBIDDEN` para el tutor.

## RabbitMQ en CloudAMQP

En **Environment** del servicio web de la API GraphQL y del **Background Worker** de auditoría, configura `RABBITMQ_URL` con la URL `amqps://` completa de CloudAMQP, incluido el vhost. Usa el puerto TLS `5671` y conserva la contraseña tal como viene codificada en la URL del proveedor. Para una prueba local contra CloudAMQP, guarda la URL en `.local/rabbitmq.env`, que Git ignora. Docker Compose sigue usando el broker local `rabbitmq:5672` con `amqp://`.

La API publica los eventos y el worker los consume con `npm run worker`. El worker también necesita acceso a ScyllaDB con su configuración habitual y la tabla `auditoria.logs_eventos` preparada. Los dos servicios declaran la misma cola durable `auditoria.eventos`. RabbitMQ la enlaza automáticamente al exchange directo predeterminado (`""`) con la routing key `auditoria.eventos`. En RabbitMQ Management, selecciona el vhost de CloudAMQP y revisa **Queues and Streams → auditoria.eventos → Bindings**. Con el worker arrancado, la cola debe mostrar un consumidor.

## Dog ID

`GET /p/{public_id}` sirve la ficha pública. `misDogIds` lista las mascotas
propias y `configurarDogId` guarda la publicación, el modo extraviado y los
permisos de contacto. El teléfono se captura en formato internacional.
La imagen de perfil se puede configurar mediante un enlace HTTPS.

El equipo puede abrir la ficha en `http://localhost:4000` y el emulador en
`http://10.0.2.2:4000`. Para descargar o compartir un QR que funcione desde otro
dispositivo, configura `PAWLY_PUBLIC_URL` con un origen HTTPS que sirva `/p/`.

## Pruebas

```sh
docker compose exec -T api npm test
sh scripts/defensa.sh
```

La defensa detiene y vuelve a iniciar el worker y RabbitMQ para comprobar la persistencia y el modo fail-safe. Debe ejecutarse en este entorno local de demostración. Al finalizar restaura ambos servicios. En caso de interrupción se puede recuperar todo con `docker compose up -d`.

El diseño y la matriz de permisos están en [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md).
