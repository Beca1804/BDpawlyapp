# ScyllaDB Cloud y el worker de auditoría

La API GraphQL publica eventos en RabbitMQ y el worker los escribe en ScyllaDB. La API conserva el `CMD` del Dockerfile y su configuración actual. Docker Compose conserva `scylladb:9042`, `datacenter1`, `auditoria`, la conexión local sin TLS y el inicializador `scripts/init/init-scylla.cql`.

## Preparar el acceso

Usa el clúster `pawly-scylla` de AWS Ohio. En la consola de ScyllaDB confirma que esté activo, coteja sus tres contact points, el datacenter `AWS_US_EAST_2` y el RF seleccionado. El RF debe coincidir con el del clúster y caber en los nodos detectados. ScyllaDB comprueba los permisos CQL de la cuenta y aplica las restricciones de su plan. [Buenas prácticas de ScyllaDB Cloud](https://cloud.docs.scylladb.com/master/use-scylladb/application-best-practices.html)

En `.local/scylla.env`, completa `SCYLLA_PASSWORD` en un editor. Usa `SCYLLA_REPLICATION_FACTOR` solo después de confirmar el RF en la consola. Guarda el CA descargado en `.local/scylladb_cluster_56522_ca.pem`. Los dos archivos están ignorados por Git y Docker. Para usar CloudAMQP en una verificación separada, carga además `.local/rabbitmq.env` sin copiar ni imprimir su contenido.

Ejecuta los comandos desde la raíz del repositorio, con Node.js 22 y las dependencias de `npm ci`, en un entorno cuya IP de salida esté autorizada. Las variables ya exportadas en la terminal tienen prioridad sobre `--env-file`, así que usa una terminal sin `SCYLLA_*` exportadas. No amplíes el acceso público al clúster para una prueba. [Conexión a ScyllaDB Cloud](https://cloud.docs.scylladb.com/master/cloud-setup/connect-to-cluster.html)

## Inicializar y verificar el esquema

Primero ejecuta el modo de solo lectura. Conecta sin seleccionar el keyspace y muestra el nombre CQL detectado, el datacenter y la topología. Si el esquema ya existe, comprueba replicación, durabilidad, tipos, claves y orden de clustering.

```sh
node --env-file=.local/scylla.env scripts/init-scylla-cloud.js --check
```

En la consola CQL de `pawly-scylla`, ejecuta `SELECT host_id, data_center FROM system.local;` y confirma que el `host_id` aparece entre los de `--check`. Guarda el RF aprobado en el archivo local. Con una cuenta que tenga permisos CQL para crear los objetos, ejecuta:

```sh
node --env-file=.local/scylla.env scripts/init-scylla-cloud.js --apply "host_id confirmado"
node --env-file=.local/scylla.env scripts/init-scylla-cloud.js --check
```

El script crea solo los objetos ausentes mediante `IF NOT EXISTS`, usa `NetworkTopologyStrategy` por datacenter y verifica el resultado. Si el esquema existente difiere, reporta la discrepancia para resolverla antes de ejecutar DDL adicional. La tabla se define en el mismo CQL de Docker y conserva `((fecha_dia, tipo_evento), timestamp, evento_id)` con `timestamp` y `evento_id` descendentes.

## Desplegar el worker en Render

Con la autorización del plan, crea un **Background Worker** independiente en Ohio con una instancia, repositorio `Beca1804/BDpawlyapp`, rama `master` una vez integrado el cambio, runtime **Docker** y el Dockerfile existente. En **Advanced → Docker Command** especifica `npm run worker`. Configura estas variables en el worker. [Worker de Render](https://render.com/docs/background-workers) · [Docker Command](https://render.com/docs/docker) · [Planes de cómputo](https://render.com/docs/compute-plans)

| Variable | Valor en el worker |
| --- | --- |
| `NODE_ENV` | `production` |
| `SCYLLA_HOST` | Los tres nombres DNS completos que figuran en `.local/scylla.env`, separados por comas |
| `SCYLLA_PORT` | `9142` |
| `SCYLLA_DATACENTER` | `AWS_US_EAST_2` |
| `SCYLLA_USER` | `scylla` o el rol CQL autorizado |
| `SCYLLA_PASSWORD` | Contraseña CQL, guardada como secreto |
| `SCYLLA_KEYSPACE` | `auditoria` |
| `SCYLLA_TLS` | `true` |
| `SCYLLA_CA_PATH` | `/etc/secrets/scylladb_cluster_56522_ca.pem` |
| `RABBITMQ_URL` | URL AMQPS completa de CloudAMQP, con el vhost de auditoría |

En **Environment → Secret Files**, crea `scylladb_cluster_56522_ca.pem` con el contenido del CA original. Render lo monta en `/etc/secrets/` y `.dockerignore` lo excluye de la imagen aunque Render lo copie al contexto de compilación. El cliente exige una CA válida y comprueba la identidad TLS del nodo contra su DNS configurado o contra el SAN IP del endpoint cuando el nodo se descubre por IP. Usa todos los contact points para dar cobertura a la topología. Si cambian las IP de los nodos, reinicia el worker para actualizar la resolución DNS. [Secret Files](https://render.com/docs/configure-environment-variables#secret-files) · [Secretos y Docker](https://render.com/docs/docker-secrets)

En el worker abre **Connect → Outbound** y coteja todos sus CIDR con la allowlist de ScyllaDB. Los rangos `74.220.50.0/24` y `74.220.58.0/24` se registraron para la API. Autoriza los del worker que falten antes de arrancarlo. [IPs salientes de Render](https://render.com/docs/outbound-ip-addresses)

## Verificar auditoría

1. Ejecuta `--check` desde un origen autorizado y revisa la identidad y el esquema. Prueba AMQPS con una cola temporal exclusiva, confirmación de publicación, consumo, ACK y limpieza. Mantén la cola real fuera de la prueba.
2. Para probar el worker completo con ScyllaDB Cloud antes de habilitar producción, usa un broker o vhost de pruebas autorizado con una cola `auditoria.eventos` propia y publica un evento sintético identificable. Comprueba que el evento se escribe con la clave primaria esperada y que el ACK ocurre después del éxito de la escritura. Simula fallos de conexión solo en ese entorno.
3. Coordina con Argel la prueba definitiva en `auditoria.eventos`. Arranca el worker en Render y comprueba que aparece como consumidor. Usa una cuenta de prueba autorizada y un login. Correlaciona el `jti` del JWT de ese login, leído localmente sin mostrar el token, con el resultado de esta consulta por partición. Usa la fecha UTC y coteja `evento_id`, `resultado` y `jti` de la fila.

```sql
SELECT evento_id, jti, resultado FROM auditoria.logs_eventos
WHERE fecha_dia = 'AAAA-MM-DD' AND tipo_evento = 'LOGIN_EXITOSO';
```

4. Comprueba registro, login, `me`, logout y una consulta protegida de mascotas con una cuenta de prueba y conforme a la autorización del equipo.

El worker usa `LOCAL_QUORUM` y envía ACK solo cuando la escritura termina correctamente. Una reentrega conserva la misma clave primaria y hace upsert. Los mensajes inválidos se rechazan sin reencolar. Los fallos de escritura admiten reentregas seguidas tras una pausa de tres segundos, sin límite ni cola de fallos. Conserva una alerta operativa para fallos persistentes y considera una política de reintentos acotados y DLQ en otro cambio. Si AMQP se cae, el proceso sale con código no cero para que el supervisor lo reinicie. Con SIGTERM cancela el consumo y da hasta 25 segundos a las escrituras en curso. Las entregas sin ACK quedan disponibles para reentrega cuando se cierra la conexión. [Apagado de Render](https://render.com/docs/deploys)

Si la API no recibe confirmación de RabbitMQ, el login sigue funcionando. Hoy no hay un registro duradero de eventos pendientes de publicación, por lo que una interrupción del broker puede dejar logins sin auditoría. Para una garantía de entrega mayor, un cambio separado puede persistir el evento pendiente con su identificador estable y reintentar la publicación hasta la confirmación. Las métricas de éxito, errores y profundidad de cola pueden incorporarse junto con ese trabajo. El `prefetch` se conserva en 50.

## Expiración y respaldo

El clúster informado tiene una ventana de prueba de 96 horas. Verifica la fecha y hora exactas en la consola y agenda un respaldo con margen antes del vencimiento. Comprueba si hay backups disponibles para ese clúster y si se pueden restaurar en un destino autorizado. Para una copia independiente, desde `cqlsh` conectado por TLS exporta `auditoria.logs_eventos` con `COPY ... TO` a almacenamiento cifrado autorizado y conserva el CQL del esquema. Comprueba que una muestra se pueda recuperar. No cuentes con acceso al clúster después de que termine la prueba. Elige con Argel un destino duradero autorizado antes de depender del clúster para la auditoría operativa. [Backups de ScyllaDB Cloud](https://cloud.docs.scylladb.com/stable/service-behavior/cloud-backup.html) · [Exportación con cqlsh](https://docs.scylladb.com/manual/stable/cql/cqlsh.html#copy-to)
