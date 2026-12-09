import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { buildSchema, parse, validate } from 'graphql';

const typedefs = readFileSync(new URL('../src/graphql/schema.graphql', import.meta.url), 'utf8');
// Git puede dejar los ejemplos con saltos de línea de Windows en el checkout.
const contrato = readFileSync(new URL('../docs/Contrato_GraphQL_Android.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');

test('las operaciones documentadas son válidas en el esquema GraphQL', () => {
  const schema = buildSchema(typedefs);
  const examples = [...contrato.matchAll(/```graphql\n((?:query|mutation) [\s\S]*?)\n```/g)];
  assert.equal(examples.length, 11);
  for (const [, query] of examples) assert.deepEqual(validate(schema, parse(query)), []);
});

test('cuentas GraphQL con MongoDB, Redis y Neo4j locales', {
  skip: process.env.PAWLY_TEST_ACCOUNTS !== '1', timeout: 60_000
}, async t => {
  const suffix = randomUUID();
  const mongoUrl = 'mongodb://127.0.0.1:27017/pawly_account_test_' + suffix.replaceAll('-', '');
  Object.assign(process.env, {
    NODE_ENV: 'test', MONGO_URI: mongoUrl, REDIS_URL: '', REDIS_HOST: '127.0.0.1', REDIS_PORT: '6379',
    REDIS_PASSWORD: process.env.PAWLY_TEST_REDIS_PASSWORD || '',
    NEO4J_URI: 'bolt://127.0.0.1:7687', NEO4J_USER: 'neo4j', NEO4J_DATABASE: 'neo4j',
    NEO4J_PASSWORD: process.env.PAWLY_TEST_NEO4J_PASSWORD || '',
    JWT_SECRET: randomBytes(32).toString('hex'), ACCOUNT_CODE_SECRET: randomBytes(32).toString('hex'),
    ACCOUNT_MAIL_PROVIDER: 'resend', ACCOUNT_MAIL_API_KEY: 'test', ACCOUNT_MAIL_FROM: 'pawly@example.org',
    PAWLY_PUBLIC_URL: 'https://pawly.example.org', RABBITMQ_URL: ''
  });
  const { ApolloServer } = await import('@apollo/server');
  const jwt = (await import('jsonwebtoken')).default;
  const mongoose = (await import('mongoose')).default;
  const { UsuarioModel } = await import('../src/infrastructure/mongoose/UsuarioModel.js');
  const { conectarRedis, redisClient } = await import('../src/infrastructure/database/redis.js');
  const { cerrarNeo4j, obtenerSesionNeo4j } = await import('../src/infrastructure/database/neo4j.js');
  const { cerrarRabbitMQ, conectarRabbitMQ } = await import('../src/infrastructure/messaging/rabbitmq.js');
  const { iniciarAvisosCuenta } = await import('../src/services/accounts.js');
  const { crearContexto } = await import('../src/auth/context.js');
  const { emitirCodigo, consumirCodigo } = await import('../src/services/account-codes.js');
  const { resolvers } = await import('../src/graphql/resolvers.js');
  const server = new ApolloServer({ typeDefs: typedefs, resolvers });
  const inbox = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.resend.com/emails');
    inbox.push(JSON.parse(options.body));
    return new Response(JSON.stringify({ id: randomUUID() }), { status: 200 });
  });

  const neo = obtenerSesionNeo4j();
  const stopNotices = iniciarAvisosCuenta();
  t.after(async () => {
    stopNotices();
    await cerrarRabbitMQ();
    if (mongoose.connection.readyState === 1) {
      const ids = (await UsuarioModel.find().select('_id')).map(usuario => usuario.id);
      await neo.run('MATCH (u:User) WHERE u.id IN $ids DETACH DELETE u', { ids });
      await mongoose.connection.dropDatabase();
    }
    await neo.close();
    await cerrarNeo4j();
    if (redisClient.isOpen) redisClient.destroy();
    await mongoose.disconnect();
    await server.stop();
  });
  await mongoose.connect(mongoUrl, { serverSelectionTimeoutMS: 4000 });
  await UsuarioModel.init();
  await conectarRedis();
  await conectarRabbitMQ();
  await server.start();

  const rateEmail = 'limite-' + suffix + '@example.org';
  const { codigo: rateCode } = await emitirCodigo('registro', rateEmail, 't', '{"test":true}');
  const key = (type, ...values) => 'pawly:{cuentas}:' + type + ':' +
    createHmac('sha256', process.env.ACCOUNT_CODE_SECRET).update(JSON.stringify([type, ...values])).digest('hex');
  const otpKey = key('codigo', 'registro', rateEmail);
  const sendKey = key('envios', 'registro', rateEmail);
  assert.ok(await redisClient.ttl(otpKey) >= 299);
  assert.equal(JSON.parse(await redisClient.get(otpKey)).digest.length, 64);
  await assert.rejects(emitirCodigo('registro', rateEmail, 't', '{}'), { extensions: { code: 'RATE_LIMITED', retryAfter: 60 } });
  await assert.rejects(consumirCodigo('cambioCorreo', rateEmail, 't', rateCode), error => error.extensions.code === 'INVALID_CODE');
  const wrongCode = rateCode === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) {
    await assert.rejects(consumirCodigo('registro', rateEmail, 't', wrongCode), error => error.extensions.code === 'INVALID_CODE');
  }
  await assert.rejects(consumirCodigo('registro', rateEmail, 't', rateCode), error => error.extensions.code === 'INVALID_CODE');
  let lastCode = rateCode;
  for (let i = 0; i < 4; i++) {
    const [{ value, score }] = await redisClient.zRangeWithScores(sendKey, -1, -1);
    await redisClient.zAdd(sendKey, { value, score: score - 61_000 });
    const resend = await emitirCodigo('registro', rateEmail, 't', '{"test":true}');
    assert.notEqual(resend.codigo, lastCode);
    await assert.rejects(consumirCodigo('registro', rateEmail, 't', lastCode), error => error.extensions.code === 'INVALID_CODE');
    lastCode = resend.codigo;
  }
  const [{ value, score }] = await redisClient.zRangeWithScores(sendKey, -1, -1);
  await redisClient.zAdd(sendKey, { value, score: score - 61_000 });
  await assert.rejects(emitirCodigo('registro', rateEmail, 't', '{}'), error => error.extensions.code === 'RATE_LIMITED');
  assert.deepEqual(await consumirCodigo('registro', rateEmail, 't', lastCode), { test: true });

  const operations = Object.fromEntries([...contrato.matchAll(/```graphql\n((?:query|mutation) [\s\S]*?)\n```/g)]
    .map(([, query]) => [parse(query).definitions[0].selectionSet.selections[0].name.value, query]));
  operations.login = 'mutation($correo: String!, $password: String!) {login(correo: $correo, password: $password) { token usuario { id correo correoVerificado } }}';
  operations.crearUsuario = 'mutation($input: CrearUsuarioInput!) {crearUsuario(input:$input){id correoVerificado}}';
  async function request(name, variables, token) {
    const contextValue = await crearContexto({
      req: { ip: '127.0.0.1', headers: token ? { authorization: 'Bearer ' + token } : {} }
    });
    return (await server.executeOperation({ query: operations[name], variables }, { contextValue })).body.singleResult;
  }
  async function success(name, variables, token) {
    const result = await request(name, variables, token);
    assert.equal(result.errors, undefined, JSON.stringify(result.errors));
    return result.data[name];
  }
  async function mailCode(correo, subject) {
    for (let i = 0; i < 10; i++) {
      const mail = inbox.findLast(message => message.to[0] === correo && message.subject === subject);
      if (mail) {
        assert.match(mail.html, /#633659/);
        return /\b\d{6}\b/.exec(mail.text)[0];
      }
      await delay(25);
    }
    assert.fail('Se esperaba la entrega simulada del código');
  }
  function errorCode(result) { return result.errors?.[0]?.extensions?.code; }
  function revoked(token) {
    return assert.rejects(request('me', {}, token), error => error.extensions?.code === 'UNAUTHENTICATED');
  }

  const legacy = await UsuarioModel.create({ nombre: 'Cuenta histórica', correo: 'legacy-' + suffix + '@example.org', password: 'Pruebas!123' });
  await UsuarioModel.collection.updateOne({ _id: legacy._id }, { $unset: { versionSesion: '', correoVerificadoEn: '' } });
  const legacyJti = randomUUID();
  const legacyToken = jwt.sign({ sub: legacy.id, jti: legacyJti, rol: 'USUARIO' }, process.env.JWT_SECRET, { expiresIn: 60 });
  await redisClient.set('sesion:' + legacyJti, legacy.id, { EX: 60 });
  assert.equal((await success('me', {}, legacyToken)).correoVerificado, null);
  assert.equal((await success('login', { correo: legacy.correo, password: 'Pruebas!123' })).usuario.correoVerificado, null);

  const correo = suffix + '@example.org';
  const nuevoCorreo = 'nuevo-' + correo;
  const password = 'Pruebas!123';
  const input = { correo, password, nombre: 'Cuenta temporal' };
  const oldProvider = process.env.ACCOUNT_MAIL_PROVIDER;
  const oldCodeSecret = process.env.ACCOUNT_CODE_SECRET;
  delete process.env.ACCOUNT_MAIL_PROVIDER;
  delete process.env.ACCOUNT_CODE_SECRET;
  try {
    assert.equal(errorCode(await request('iniciarRegistro', { input })), 'SERVICE_UNAVAILABLE');
    assert.equal(errorCode(await request('solicitarRecuperacionPassword', { correo })), 'SERVICE_UNAVAILABLE');
    assert.equal(inbox.length, 0);
    assert.equal(await UsuarioModel.exists({ correo }), null);
    const registroAnterior = await success('crearUsuario', { input: { ...input, correo: 'anterior-' + correo } });
    assert.equal(registroAnterior.correoVerificado, null);
    assert.equal((await success('actualizarPerfil', { input: { ciudad: 'Chihuahua' } }, legacyToken)).ciudad, 'Chihuahua');
    assert.equal((await success('cambiarPassword', { passwordActual: password, nuevaPassword: 'OtraPrueba!123' }, legacyToken)).requiereNuevoLogin, true);
    await revoked(legacyToken);
  } finally {
    process.env.ACCOUNT_MAIL_PROVIDER = oldProvider;
    process.env.ACCOUNT_CODE_SECRET = oldCodeSecret;
  }
  const starts = await Promise.all([request('iniciarRegistro', { input }), request('iniciarRegistro', { input })]);
  const { ticketRegistro } = starts.find(result => result.data?.iniciarRegistro).data.iniciarRegistro;
  assert.equal(starts.filter(result => errorCode(result) === 'RATE_LIMITED').length, 1);
  assert.equal(await UsuarioModel.exists({ correo }), null);
  assert.equal(errorCode(await request('login', { correo, password })), 'INVALID_CREDENTIALS');
  const codigoOriginal = await mailCode(correo, 'Verifica tu correo');
  assert.equal(errorCode(await request('reenviarCodigoVerificacion', { ticketRegistro })), 'RATE_LIMITED');
  const registrationSendKey = key('envios', 'registro', correo);
  const [registrationSend] = await redisClient.zRangeWithScores(registrationSendKey, -1, -1);
  await redisClient.zAdd(registrationSendKey, { value: registrationSend.value, score: registrationSend.score - 61_000 });
  await success('reenviarCodigoVerificacion', { ticketRegistro });
  const codigo = await mailCode(correo, 'Verifica tu correo');
  assert.notEqual(codigo, codigoOriginal);
  assert.equal(errorCode(await request('verificarCorreo', { correo, codigo: codigoOriginal, ticketRegistro })), 'INVALID_CODE');
  assert.equal(errorCode(await request('verificarCorreo', { correo, codigo, ticketRegistro: randomBytes(32).toString('base64url') })), 'INVALID_CODE');
  const verified = await Promise.all([
    request('verificarCorreo', { correo, codigo, ticketRegistro }),
    request('verificarCorreo', { correo, codigo, ticketRegistro })
  ]);
  assert.equal(verified.filter(result => result.data?.verificarCorreo.aceptado).length, 1);
  assert.equal(verified.filter(result => errorCode(result) === 'INVALID_CODE').length, 1);

  const login1 = await success('login', { correo, password });
  const login2 = await success('login', { correo, password });
  const id = login1.usuario.id;
  assert.equal(login1.usuario.correoVerificado, true);
  const roles = await neo.run('MATCH (:User {id:$id})-[:HAS_ROLE]->(r:Role) RETURN r.name AS nombre', { id });
  assert.deepEqual(roles.records.map(record => record.get('nombre')), ['TUTOR']);
  assert.equal((await success('actualizarPerfil', { input: { ciudad: 'Chihuahua' } }, login1.token)).ciudad, 'Chihuahua');
  assert.equal((await success('me', {}, login2.token)).ciudad, 'Chihuahua');
  assert.equal(errorCode(await request('solicitarCambioCorreo', { nuevoCorreo, passwordActual: 'equivocada' }, login1.token)), 'INVALID_CREDENTIALS');
  await success('solicitarCambioCorreo', { nuevoCorreo, passwordActual: password }, login1.token);
  assert.equal((await success('me', {}, login2.token)).correo, correo);
  const codeChange = await mailCode(nuevoCorreo, 'Confirma tu nuevo correo');
  await success('confirmarCambioCorreo', { nuevoCorreo, codigo: codeChange }, login1.token);
  await Promise.all([revoked(login1.token), revoked(login2.token)]);
  const changeSession = await success('login', { correo: nuevoCorreo, password });
  assert.equal(changeSession.usuario.id, id);
  assert.equal(changeSession.usuario.correoVerificado, true);

  const nextPassword = 'NuevaPrueba!42';
  assert.equal((await success('cambiarPassword', { passwordActual: password, nuevaPassword: nextPassword }, changeSession.token)).requiereNuevoLogin, true);
  await revoked(changeSession.token);
  const beforeReset = await success('login', { correo: nuevoCorreo, password: nextPassword });
  assert.deepEqual(await success('solicitarRecuperacionPassword', { correo: nuevoCorreo }),
    await success('solicitarRecuperacionPassword', { correo: 'ausente-' + correo }));
  const codeRecovery = await mailCode(nuevoCorreo, 'Recupera tu cuenta');
  const { autorizacion } = await success('verificarCodigoRecuperacion', { correo: nuevoCorreo, codigo: codeRecovery });
  const reset = await Promise.all([request('restablecerPassword', { autorizacion, nuevaPassword: password }),
    request('restablecerPassword', { autorizacion, nuevaPassword: password })]);
  assert.equal(reset.filter(result => result.data?.restablecerPassword.requiereNuevoLogin).length, 1);
  assert.equal(reset.filter(result => errorCode(result) === 'INVALID_CODE').length, 1);
  await revoked(beforeReset.token);
  assert.equal((await success('login', { correo: nuevoCorreo, password })).usuario.id, id);
  for (let i = 0; i < 70 && !inbox.some(mail => mail.to[0] === correo && /Cambió tu correo/.test(mail.subject)); i++) await delay(100);
  assert.ok(inbox.some(mail => mail.to[0] === correo && /Cambió tu correo/.test(mail.subject)));
});
