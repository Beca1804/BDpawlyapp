import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { ApolloServer, HeaderMap } from '@apollo/server';
import { crearContexto } from '../src/auth/context.js';
import { resolvers } from '../src/graphql/resolvers.js';
import { DocumentoLegalModel } from '../src/infrastructure/mongoose/DocumentoLegalModel.js';
import { DOCUMENTOS_LEGALES_INICIALES, cargarDocumentosLegales } from '../src/services/documentos-legales.js';

const query = 'query($tipo:TipoDocumentoLegal!){documentoLegal(tipo:$tipo){tipo titulo contenido version fechaActualizacion}}';

test('documentoLegal responde sin sesión con la versión más reciente de cada tipo', async t => {
  const registros = [
    { tipo: 'AVISO_PRIVACIDAD', titulo: 'Aviso v1', contenido: 'Uno', version: 1, fechaActualizacion: new Date('2026-11-09T00:00:00Z') },
    { tipo: 'AVISO_PRIVACIDAD', titulo: 'Aviso v2', contenido: 'Párrafo 1\n\nPárrafo 2', version: 2, fechaActualizacion: new Date('2026-12-01T00:00:00Z') },
    { tipo: 'TERMINOS_CONDICIONES', titulo: 'Términos v1', contenido: 'Reglas', version: 1, fechaActualizacion: new Date('2026-11-09T00:00:00Z') }
  ];
  // Solo se aísla la lectura de MongoDB; el esquema, el resolver y el contexto son los reales.
  const find = t.mock.method(DocumentoLegalModel, 'findOne', filter => ({
    sort(orden) {
      assert.deepEqual(orden, { version: -1 });
      return { lean: async () => registros.filter(item => item.tipo === filter.tipo).sort((a, b) => b.version - a.version)[0] ?? null };
    }
  }));
  const typeDefs = await readFile(new URL('../src/graphql/schema.graphql', import.meta.url), 'utf8');
  const server = new ApolloServer({ typeDefs, resolvers });
  await server.start();
  t.after(() => server.stop());

  async function request(tipo) {
    const response = await server.executeHTTPGraphQLRequest({
      httpGraphQLRequest: { method: 'POST', headers: new HeaderMap([['content-type', 'application/json']]), search: '', body: { query, variables: { tipo } } },
      context: () => crearContexto({ req: { headers: {} } })
    });
    return JSON.parse(response.body.string);
  }

  assert.deepEqual(await request('AVISO_PRIVACIDAD'), { data: { documentoLegal: {
    tipo: 'AVISO_PRIVACIDAD', titulo: 'Aviso v2', contenido: 'Párrafo 1\n\nPárrafo 2', version: 2, fechaActualizacion: '2026-12-01T00:00:00.000Z'
  } } });
  assert.equal((await request('TERMINOS_CONDICIONES')).data.documentoLegal.titulo, 'Términos v1');

  // Un documento sin publicar es null, distinto de un error de conexión.
  registros.splice(0);
  assert.deepEqual(await request('AVISO_PRIVACIDAD'), { data: { documentoLegal: null } });
  assert.equal((await request('OTRO')).errors.length, 1);
  assert.equal(find.mock.callCount(), 3);
});

test('la carga inicial solo inserta tipo + versión inexistentes y no sobrescribe ediciones', async t => {
  t.mock.method(DocumentoLegalModel, 'init', async () => {});
  const llamadas = [];
  t.mock.method(DocumentoLegalModel.collection, 'bulkWrite', async (operaciones, opciones) => {
    llamadas.push({ operaciones, opciones });
    return { upsertedCount: llamadas.length === 1 ? 2 : 0 };
  });

  assert.equal(await cargarDocumentosLegales(), 2);
  assert.equal(await cargarDocumentosLegales(), 0);
  const [{ operaciones, opciones }] = llamadas;
  assert.equal(opciones.ordered, false);
  assert.deepEqual(operaciones.map(({ updateOne }) => updateOne.filter), [
    { tipo: 'TERMINOS_CONDICIONES', version: 1 }, { tipo: 'AVISO_PRIVACIDAD', version: 1 }
  ]);
  for (const { updateOne } of operaciones) {
    assert.equal(updateOne.upsert, true);
    assert.deepEqual(Object.keys(updateOne.update), ['$setOnInsert']);
    assert.ok(updateOne.update.$setOnInsert.contenido.includes('\n\n'));
    assert.ok(updateOne.update.$setOnInsert.fechaActualizacion instanceof Date);
  }
  assert.equal(new Set(DOCUMENTOS_LEGALES_INICIALES.map(({ tipo }) => tipo)).size, 2);
});

test('una carga simultánea con clave duplicada no detiene el arranque', async t => {
  t.mock.method(DocumentoLegalModel, 'init', async () => {});
  t.mock.method(DocumentoLegalModel.collection, 'bulkWrite', async () => {
    throw Object.assign(new Error('E11000'), { writeErrors: [{ code: 11000 }], result: { upsertedCount: 1 } });
  });
  assert.equal(await cargarDocumentosLegales(), 1);
});

test('el modelo exige versión entera y declara el índice único tipo + versión', async () => {
  await assert.rejects(new DocumentoLegalModel({ tipo: 'AVISO_PRIVACIDAD', titulo: 'x', contenido: 'x', version: 1.5, fechaActualizacion: new Date() }).validate());
  await assert.rejects(new DocumentoLegalModel({ tipo: 'OTRO', titulo: 'x', contenido: 'x', version: 1, fechaActualizacion: new Date() }).validate());
  assert.ok(DocumentoLegalModel.schema.indexes().some(([campos, opciones]) =>
    JSON.stringify(campos) === '{"tipo":1,"version":1}' && opciones.unique));
  assert.equal(DocumentoLegalModel.collection.collectionName, 'documentos_legales');
});
