import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { configuracionScylla, crearClienteScylla, errorScylla, ScyllaConfigError } from '../src/infrastructure/database/scylla.js';

const columnas = {
  fecha_dia: ['date', 'partition_key', 0, 'none'],
  tipo_evento: ['text', 'partition_key', 1, 'none'],
  timestamp: ['timestamp', 'clustering', 0, 'desc'],
  evento_id: ['timeuuid', 'clustering', 1, 'desc'],
  usuario_id: ['text', 'regular', -1, 'none'],
  jti: ['text', 'regular', -1, 'none'],
  resultado: ['text', 'regular', -1, 'none']
};
const tabla = 'logs_eventos';

async function revisarKeyspace(client, keyspace, datacenter, replicas, nodos) {
  const { rows: [fila] } = await client.execute(
    'SELECT replication, durable_writes FROM system_schema.keyspaces WHERE keyspace_name = ?', [keyspace], { prepare: true }
  );
  if (!fila) return false;
  const rf = Number(fila.replication[datacenter]);
  if (fila.replication.class?.split('.').at(-1) !== 'NetworkTopologyStrategy' || !fila.durable_writes ||
      !Number.isInteger(rf) || rf < 1 || rf > nodos || (replicas && replicas !== rf)) {
    throw new ScyllaConfigError('El keyspace existente no coincide con la estrategia, durabilidad o RF esperado. Revisa el esquema manualmente.');
  }
  console.log(`Keyspace ${keyspace} verificado. RF ${rf} en ${datacenter}.`);
  return true;
}

async function revisarTabla(client, keyspace) {
  const params = [keyspace, tabla];
  const { rows } = await client.execute(
    'SELECT table_name FROM system_schema.tables WHERE keyspace_name = ? AND table_name = ?', params, { prepare: true }
  );
  if (!rows.length) return false;
  const { rows: esquema } = await client.execute(
    'SELECT column_name, type, kind, position, clustering_order FROM system_schema.columns WHERE keyspace_name = ? AND table_name = ?', params, { prepare: true }
  );
  if (esquema.length !== Object.keys(columnas).length || esquema.some(col =>
    JSON.stringify([col.type, col.kind, col.position, col.clustering_order?.toLowerCase()]) !== JSON.stringify(columnas[col.column_name]))) {
    throw new ScyllaConfigError('La tabla existente no coincide con las columnas, tipos, claves u orden de auditoría. Revisa el esquema manualmente.');
  }
  console.log(`Tabla ${keyspace}.${tabla} verificada.`);
  return true;
}

async function inicializar(client, args) {
  const aplicar = args.length === 2 && args[0] === '--apply' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(args[1]);
  if (!aplicar && !(args.length === 1 && args[0] === '--check')) {
    throw new ScyllaConfigError('Uso: scripts/init-scylla-cloud.js --check | --apply <host_id confirmado>');
  }
  const { keyspace, localDataCenter: datacenter } = configuracionScylla();
  await client.connect();
  const { rows: [local] } = await client.execute('SELECT cluster_name, data_center FROM system.local');
  const hosts = client.hosts.values().filter(host => host.datacenter === datacenter);
  const ids = hosts.map(host => host.hostId?.toString()).filter(Boolean);
  if (local?.data_center !== datacenter || (aplicar && !ids.includes(args[1].toLowerCase()))) {
    throw new ScyllaConfigError('El datacenter o host_id no coincide con la topología CQL. No se aplicó DDL.');
  }
  const nodos = hosts.length;
  const racks = new Set(hosts.map(host => host.rack).filter(Boolean)).size;
  console.log(`Clúster CQL: ${local.cluster_name || '(sin nombre)'}. Datacenter: ${datacenter}. Nodos: ${nodos}. Racks: ${racks}.`);
  console.log(`Host IDs del datacenter: ${ids.join(', ')}.`);

  const rf = process.env.SCYLLA_REPLICATION_FACTOR?.trim();
  const replicas = rf ? Number(rf) : undefined;
  if ((aplicar || rf) && (!rf || !/^[1-9]\d*$/.test(rf) || replicas > nodos)) {
    throw new ScyllaConfigError('Confirma el RF del clúster en la consola y configura SCYLLA_REPLICATION_FACTOR dentro de la topología detectada.');
  }
  const keyspaceExiste = await revisarKeyspace(client, keyspace, datacenter, replicas, nodos);
  const tablaExiste = keyspaceExiste && await revisarTabla(client, keyspace);
  if (tablaExiste) return;
  if (!aplicar) {
    console.log(keyspaceExiste ? 'La tabla aún no existe.' : 'El keyspace y la tabla aún no existen.');
    return;
  }

  const cqlLocal = await readFile(new URL('./init/init-scylla.cql', import.meta.url), 'utf8');
  const crearTabla = cqlLocal.split(';').map(cql => cql.trim()).find(cql =>
    cql.startsWith(`CREATE TABLE IF NOT EXISTS auditoria.${tabla} (`));
  if (!crearTabla) throw new ScyllaConfigError('No se encontró el esquema de auditoría en init-scylla.cql.');
  if (!keyspaceExiste) {
    await client.execute(`CREATE KEYSPACE IF NOT EXISTS "${keyspace}" WITH replication =
      {'class':'NetworkTopologyStrategy','${datacenter}':${replicas}} AND durable_writes = true`);
    if (!await revisarKeyspace(client, keyspace, datacenter, replicas, nodos)) {
      throw new ScyllaConfigError('No se pudo verificar el keyspace después de crearlo.');
    }
  }
  await client.execute(crearTabla.replace(`auditoria.${tabla}`, `"${keyspace}".${tabla}`));
  if (!await revisarTabla(client, keyspace)) {
    throw new ScyllaConfigError('No se pudo verificar la tabla después de crearla.');
  }
}

let client;
try {
  client = await crearClienteScylla({ seleccionarKeyspace: false });
  await inicializar(client, process.argv.slice(2));
} catch (error) {
  console.error(`[SCYLLA] ${errorScylla(error)}`);
  process.exitCode = 1;
} finally {
  await client?.shutdown();
}
