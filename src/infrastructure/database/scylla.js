import cassandra from 'cassandra-driver';
import { X509Certificate } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { readFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { checkServerIdentity } from 'node:tls';

const localHosts = new Set(['scylladb', 'localhost', '127.0.0.1', '::1']);
const hostname = /^[a-z0-9_](?:[a-z0-9_.-]*[a-z0-9_])?$/i;

export class ScyllaConfigError extends Error {}

export function configuracionScylla(env = process.env) {
  const contactPoints = [...new Set((env.SCYLLA_HOST ?? 'scylladb').split(',').map(host => host.trim()).filter(Boolean))];
  if (!contactPoints.length || contactPoints.some(host => !isIP(host) && !hostname.test(host))) {
    throw new ScyllaConfigError('SCYLLA_HOST requiere nombres o IP separados por comas, sin puerto ni protocolo.');
  }
  const tls = env.SCYLLA_TLS?.trim() || 'false';
  if (tls !== 'true' && tls !== 'false') {
    throw new ScyllaConfigError('SCYLLA_TLS debe ser true o false.');
  }
  const caPath = env.SCYLLA_CA_PATH?.trim();
  const port = env.SCYLLA_PORT?.trim() || (tls === 'true' ? '9142' : '9042');
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new ScyllaConfigError('SCYLLA_PORT debe ser un puerto entre 1 y 65535.');
  }
  const datacenter = env.SCYLLA_DATACENTER?.trim();
  const remoto = env.NODE_ENV === 'production' || contactPoints.some(host => !localHosts.has(host)) ||
    (datacenter && datacenter !== 'datacenter1');
  if ((remoto || caPath || Number(port) === 9142) && tls !== 'true') {
    throw new ScyllaConfigError('Este destino requiere SCYLLA_TLS=true y SCYLLA_CA_PATH.');
  }
  if ((remoto && !datacenter) || (datacenter && !/^[a-z0-9_-]+$/i.test(datacenter))) {
    throw new ScyllaConfigError('Configura SCYLLA_DATACENTER con el nombre exacto del datacenter.');
  }
  const keyspace = env.SCYLLA_KEYSPACE?.trim() || 'auditoria';
  if (!/^[a-z][a-z0-9_]{0,47}$/.test(keyspace)) {
    throw new ScyllaConfigError('SCYLLA_KEYSPACE debe ser un identificador CQL de hasta 48 caracteres en minúsculas.');
  }
  const username = env.SCYLLA_USER?.trim();
  const password = env.SCYLLA_PASSWORD;
  if ((remoto || username || password) && (!username || !password?.trim())) {
    throw new ScyllaConfigError('Configura SCYLLA_USER y SCYLLA_PASSWORD juntos.');
  }
  if (tls === 'true' && !caPath) {
    throw new ScyllaConfigError('SCYLLA_TLS=true requiere SCYLLA_CA_PATH con el certificado CA.');
  }
  return {
    contactPoints,
    localDataCenter: datacenter || 'datacenter1',
    keyspace,
    protocolOptions: { port: Number(port) },
    ...(username && { credentials: { username, password } }),
    caPath
  };
}

export async function opcionesScylla(env = process.env) {
  const { caPath, ...opciones } = configuracionScylla(env);
  if (!caPath) return opciones;

  let ca;
  try {
    ca = await readFile(caPath);
    if (!new X509Certificate(ca).ca) throw new Error();
  } catch {
    throw new ScyllaConfigError('SCYLLA_CA_PATH debe apuntar a un certificado CA PEM válido y legible.');
  }

  // El driver abre TLS contra una IP. Vinculamos esa IP con los DNS de la configuración.
  const nombresPorIp = new Map();
  const resoluciones = await Promise.allSettled(opciones.contactPoints.map(async nombre => ({
    nombre,
    direcciones: isIP(nombre) ? [{ address: nombre }] : await lookup(nombre, { all: true })
  })));
  for (const resolucion of resoluciones) {
    if (resolucion.status !== 'fulfilled') continue;
    const { nombre, direcciones } = resolucion.value;
    for (const { address } of direcciones) {
      const nombres = nombresPorIp.get(address) || [];
      nombresPorIp.set(address, [...nombres, nombre]);
    }
  }
  if (!nombresPorIp.size) {
    throw new ScyllaConfigError('No se pudo resolver ningún contact point de SCYLLA_HOST.');
  }
  return {
    ...opciones,
    contactPoints: [...nombresPorIp.keys()],
    sslOptions: {
      ca: [ca],
      rejectUnauthorized: true,
      checkServerIdentity(address, cert) {
        const nombres = nombresPorIp.get(address) || [address];
        const errores = nombres.map(nombre => checkServerIdentity(nombre, cert));
        return errores.includes(undefined) ? undefined : errores[0];
      }
    }
  };
}

export async function crearClienteScylla({ seleccionarKeyspace = true } = {}) {
  const { keyspace, ...opciones } = await opcionesScylla();
  return new cassandra.Client(seleccionarKeyspace ? { ...opciones, keyspace } : opciones);
}

export function errorScylla(error) {
  if (error instanceof ScyllaConfigError) return error.message;
  const tipo = error?.name;
  const codigo = error?.code;
  return [tipo, codigo].filter(valor => /^\w+$/.test(String(valor ?? ''))).join(' ') || 'Error de conexión u operación';
}
