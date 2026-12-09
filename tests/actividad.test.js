import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import mongoose from 'mongoose';

test('Un paseo se guarda una vez y solo la cuenta propietaria puede registrarlo y leerlo', {
  skip: process.env.PAWLY_TEST_ACTIVITY !== '1', timeout: 30000,
}, async t => {
  // Usa una base efímera de MongoDB y dos identidades descartables en Neo4j local.
  process.env.NEO4J_URI = 'bolt://127.0.0.1:7687';
  process.env.NEO4J_USER = 'neo4j';
  process.env.NEO4J_PASSWORD = process.env.PAWLY_TEST_NEO4J_PASSWORD || '';
  const { cerrarNeo4j, obtenerSesionNeo4j } = await import('../src/infrastructure/database/neo4j.js');
  const { asignarRolTutor } = await import('../src/services/rbac.service.js');
  const { PerroModel } = await import('../src/infrastructure/mongoose/PerroModel.js');
  const { RegistroActividadModel } = await import('../src/infrastructure/mongoose/RegistroActividadModel.js');
  const { resolvers } = await import('../src/graphql/resolvers.js');
  const ObjectId = mongoose.Types.ObjectId;
  const usuario = { _id: new ObjectId() };
  const ajeno = { _id: new ObjectId() };
  const perroId = new ObjectId();
  const ids = [usuario, ajeno].map(item => String(item._id));
  const neo = obtenerSesionNeo4j();
  t.after(async () => {
    try {
      await neo.run('MATCH (u:User) WHERE u.id IN $ids DETACH DELETE u', { ids });
      if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    } finally {
      await neo.close();
      await cerrarNeo4j();
      await mongoose.disconnect();
    }
  });
  await mongoose.connect('mongodb://127.0.0.1:27017/pawly_walk_test_' + randomUUID().replaceAll('-', ''), {
    serverSelectionTimeoutMS: 5000,
  });
  await Promise.all(ids.map(asignarRolTutor));
  await PerroModel.collection.insertOne({ _id: perroId, usuarioId: usuario._id, metaPasos: 100 });
  const input = { perroId: String(perroId), fecha: '2026-12-09', pasos: 120, distancia: 0.3,
    tiempoActividad: 4, registroOrigen: randomUUID() };
  const { registrarActividad } = resolvers.Mutation;
  const { listarActividadPorPerro } = resolvers.Query;
  const [primero, otro] = await Promise.all([
    registrarActividad(null, { input }, { usuario }),
    registrarActividad(null, { input }, { usuario }),
  ]);
  assert.equal(primero.id, otro.id);
  const repetido = await registrarActividad(null, { input: { ...input, pasos: 500 } }, { usuario });
  assert.equal(repetido.id, primero.id);
  assert.equal(repetido.pasos, 120);
  assert.equal(repetido.metaCumplida, true);
  assert.equal(await RegistroActividadModel.countDocuments(), 1);
  assert.equal((await listarActividadPorPerro(null, { perroId: input.perroId }, { usuario })).length, 1);
  const prohibido = error => error.extensions?.code === 'FORBIDDEN';
  await assert.rejects(registrarActividad(null, { input }, { usuario: ajeno }), prohibido);
  await assert.rejects(listarActividadPorPerro(null, { perroId: input.perroId }, { usuario: ajeno }), prohibido);
});
