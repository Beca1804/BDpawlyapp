import assert from 'node:assert/strict';
import { lookup } from 'node:dns/promises';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rootCertificates } from 'node:tls';
import test from 'node:test';
import { configuracionScylla, opcionesScylla } from '../src/infrastructure/database/scylla.js';

test('ScyllaDB usa los valores de Docker y acepta un host local con otro puerto', async () => {
  assert.deepEqual(await opcionesScylla({}), {
    contactPoints: ['scylladb'], localDataCenter: 'datacenter1',
    keyspace: 'auditoria', protocolOptions: { port: 9042 }
  });
  assert.deepEqual((await opcionesScylla({ SCYLLA_HOST: ' localhost ', SCYLLA_PORT: '9043' })).protocolOptions,
    { port: 9043 });
});

const cloud = {
  SCYLLA_HOST: ' db1.example, , db2.example, db1.example ',
  SCYLLA_PORT: '9142', SCYLLA_DATACENTER: 'AWS_US_EAST_2', SCYLLA_KEYSPACE: 'auditoria_qa',
  SCYLLA_TLS: 'true', SCYLLA_CA_PATH: '/tmp/test-ca.pem',
  SCYLLA_USER: 'scylla', SCYLLA_PASSWORD: '  ficticia!  '
};

test('conserva el DC, keyspace y los espacios de la contraseña en la configuración remota', () => {
  assert.deepEqual(configuracionScylla(cloud), {
    contactPoints: ['db1.example', 'db2.example'], localDataCenter: 'AWS_US_EAST_2',
    keyspace: 'auditoria_qa', protocolOptions: { port: 9142 }, caPath: '/tmp/test-ca.pem',
    credentials: { username: 'scylla', password: '  ficticia!  ' }
  });
});

test('rechaza configuraciones inválidas y exige TLS para destinos remotos y producción', () => {
  for (const [env, causa] of [
    [{ SCYLLA_HOST: ' ,, ' }, /SCYLLA_HOST/],
    [{ SCYLLA_HOST: 'https://db.example' }, /SCYLLA_HOST/],
    [{ SCYLLA_PORT: '65536' }, /SCYLLA_PORT/],
    [{ SCYLLA_TLS: 'yes' }, /SCYLLA_TLS/],
    [{ NODE_ENV: 'production' }, /requiere SCYLLA_TLS/],
    [{ ...cloud, SCYLLA_TLS: 'false' }, /requiere SCYLLA_TLS/],
    [{ ...cloud, SCYLLA_DATACENTER: '' }, /SCYLLA_DATACENTER/],
    [{ ...cloud, SCYLLA_PASSWORD: '' }, /SCYLLA_PASSWORD/],
    [{ ...cloud, SCYLLA_CA_PATH: '' }, /SCYLLA_CA_PATH/],
    [{ ...cloud, SCYLLA_KEYSPACE: 'foo; bar' }, /SCYLLA_KEYSPACE/]
  ]) assert.throws(() => configuracionScylla(env), causa);
});

test('TLS exige una CA legible y comprueba el DNS asociado al endpoint IP', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'pawly-ca-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const caPath = join(dir, 'ca.pem');
  const env = { SCYLLA_HOST: 'localhost', SCYLLA_TLS: 'true', SCYLLA_CA_PATH: caPath };
  await assert.rejects(opcionesScylla(env), /certificado CA PEM/);
  await writeFile(caPath, 'PEM inválido');
  await assert.rejects(opcionesScylla(env), /certificado CA PEM/);
  await writeFile(caPath, rootCertificates[0]);

  const opciones = await opcionesScylla(env);
  const direcciones = await lookup('localhost', { all: true });
  assert.deepEqual(new Set(opciones.contactPoints), new Set(direcciones.map(({ address }) => address)));
  const { rejectUnauthorized, ca, checkServerIdentity } = opciones.sslOptions;
  assert.equal(rejectUnauthorized, true);
  assert.equal(ca[0].toString(), rootCertificates[0]);
  const cert = { subjectaltname: 'DNS:localhost', subject: {} };
  assert.equal(checkServerIdentity(opciones.contactPoints[0], cert), undefined);
  assert.equal(checkServerIdentity('192.0.2.9', cert).code, 'ERR_TLS_CERT_ALTNAME_INVALID');
  assert.equal(checkServerIdentity(opciones.contactPoints[0], { ...cert, subjectaltname: 'DNS:otro.example' }).code,
    'ERR_TLS_CERT_ALTNAME_INVALID');
});
