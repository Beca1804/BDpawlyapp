import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { ApolloServer, HeaderMap } from '@apollo/server';
import { crearContexto } from '../src/auth/context.js';
import { resolvers } from '../src/graphql/resolvers.js';
import { PerroModel } from '../src/infrastructure/mongoose/PerroModel.js';

test('GraphQL ofrece la proyección pública de Dog ID sin sesión y sin caché', async t => {
  const publicId = 'f5bd3920-a1c3-4567-9980-6f292e15823d';
  const pet = {
    nombre: 'Mascota de prueba', usuarioId: 'privado', cartilla: { vacunas: [] },
    fotoPerfil: 'https://images.example/foto.jpg',
    dogId: { publicado: true, mostrarFoto: false, extraviado: true, permitirLlamada: true, telefono: '+525500000000' }
  };

  // Solo se aísla la lectura de MongoDB. El resolver y la proyección son los reales.
  const read = t.mock.method(PerroModel.collection, 'findOne', async filter => {
    assert.deepEqual(filter, { 'dogId.publicId': publicId, 'dogId.publicado': true });
    return pet.dogId.publicado ? pet : null;
  });
  const typeDefs = await readFile(new URL('../src/graphql/schema.graphql', import.meta.url), 'utf8');
  const server = new ApolloServer({ typeDefs, resolvers });
  await server.start();
  t.after(() => server.stop());

  // Una petición HTTP GraphQL reproduce el contrato que consume Pawly Web.
  async function request(query, id = publicId) {
    const headers = new HeaderMap([['content-type', 'application/json']]);
    const response = await server.executeHTTPGraphQLRequest({
      httpGraphQLRequest: { method: 'POST', headers, search: '', body: { query, variables: { id } } },
      context: () => crearContexto({ req: { headers: {} } })
    });
    assert.equal(response.body.kind, 'complete');
    return { body: JSON.parse(response.body.string), headers: response.headers };
  }

  const query = 'query($id:ID!){publicDogId(publicId:$id){nombre foto llamada whatsapp extraviado}}';
  const published = await request(query, publicId.toUpperCase());
  assert.deepEqual(published.body, { data: { publicDogId: {
    nombre: pet.nombre, foto: null, llamada: 'tel:+525500000000', whatsapp: null, extraviado: true
  } } });
  assert.match(published.headers.get('cache-control') ?? '', /no-store/);

  pet.dogId.publicado = false;
  assert.deepEqual((await request(query)).body, { data: { publicDogId: null } });
  assert.deepEqual((await request(query, 'invalido')).body, { data: { publicDogId: null } });
  assert.equal(read.mock.callCount(), 2);

  const privateFields = 'query($id:ID!){publicDogId(publicId:$id){usuarioId correo telefono cartilla}}';
  assert.equal((await request(privateFields)).body.errors.length, 4);
});
