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

En `pawly-redis`, abre **Connect** y copia la **Internal URL**. En **Environment** del servicio web que ejecuta `node src/index.js` (`api` en Docker Compose), guarda esa URL como `REDIS_URL`. El servicio web y `pawly-redis` deben estar en el mismo workspace y región. Conserva la URL completa y su esquema, incluido `rediss://` si corresponde.

La API da prioridad a `REDIS_URL`. Solo la API usa Redis para las sesiones y la caché de razas. `worker-auditoria`, `init-rbac`, `init-scylla` y `demo` no requieren variables de Redis en Render. En local, Docker Compose conecta la API a `redis-stack:6379` con `REDIS_PASSWORD`.

Conserva el `JWT_SECRET` del servicio web. `SESSION_TTL` y `HISTORY_CACHE_TTL` son variables opcionales, expresadas en segundos. Sus valores predeterminados son `3600` para JWT y sesión, y `60` para la caché de razas. Si la instancia gratuita de Render se reinicia, se pierden las sesiones activas y los usuarios deben iniciar sesión de nuevo.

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
