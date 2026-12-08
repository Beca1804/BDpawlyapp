import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import { PerroModel } from '../src/infrastructure/mongoose/PerroModel.js';
import { UsuarioModel } from '../src/infrastructure/mongoose/UsuarioModel.js';
import { alertasExtravios, configurarAlertasExtravios } from '../src/services/alertas-extravios.js';
import { saveOwnedDogId } from '../src/services/dog-id.js';

test('alerts require consent and query only active publications by other owners', async t => {
  const owner = new mongoose.Types.ObjectId();
  const since = new Date('2026-12-01T12:00:00Z');
  const read = t.mock.method(PerroModel.collection, 'find', (filter, options) => {
    assert.deepEqual(filter, {
      usuarioId: { $ne: owner },
      'dogId.publicado': true,
      'dogId.extraviado': true,
      'dogId.alertaDesde': { $gte: since }
    });
    assert.deepEqual(Object.keys(options.projection), ['nombre', 'dogId.publicId', 'dogId.alertaId', 'dogId.alertaDesde']);
    return {
      sort: () => ({ limit: () => ({ toArray: async () => [{
        nombre: 'Luna', dogId: { alertaId: 'event-id', publicId: 'public-id', alertaDesde: since }
      }] }) })
    };
  });
  assert.deepEqual(await alertasExtravios({ _id: owner }), { habilitadas: false, alertas: [] });
  assert.equal(read.mock.callCount(), 0);
  const result = await alertasExtravios({ _id: owner, alertasExtraviosDesde: since });
  assert.equal(result.habilitadas, true);
  assert.equal(result.alertas[0].id, 'event-id');
  assert.equal(result.alertas[0].fecha, since.toISOString());
});

test('repeat opt-in retains the original consent date and opt-out clears it', async t => {
  const owner = new mongoose.Types.ObjectId();
  const update = t.mock.method(UsuarioModel.collection, 'updateOne', async (filter) => {
    assert.deepEqual(filter, { _id: owner, estado: 'ACTIVO' });
  });
  await configurarAlertasExtravios(owner, true);
  await configurarAlertasExtravios(owner, false);
  assert.deepEqual(update.mock.calls.map(call => call.arguments[1][0].$set.alertasExtraviosDesde), [
    { $ifNull: ['$alertasExtraviosDesde', '$$NOW'] }, null
  ]);
});

test('publishing as lost preserves the event identifier until the alert is deactivated', async t => {
  const owner = new mongoose.Types.ObjectId();
  const petId = new mongoose.Types.ObjectId();
  const update = t.mock.method(PerroModel.collection, 'findOneAndUpdate', async filter => {
    assert.deepEqual(filter, { _id: petId, usuarioId: owner });
    return { _id: petId, nombre: 'Luna' };
  });
  const settings = { publicado: true, extraviado: true, telefono: '', mostrarFoto: false, permitirLlamada: false, permitirWhatsApp: false };
  await saveOwnedDogId(owner, petId.toString(), settings);
  await saveOwnedDogId(owner, petId.toString(), { ...settings, extraviado: false });
  await saveOwnedDogId(owner, petId.toString(), { ...settings, publicado: false });
  const alerts = update.mock.calls.map(call => call.arguments[1][0].$set.dogId.$mergeObjects[1]);
  assert.equal(alerts[0].alertaId.$ifNull[0], '$dogId.alertaId');
  assert.match(alerts[0].alertaId.$ifNull[1], /^[0-9a-f-]{36}$/);
  assert.deepEqual(alerts[0].alertaDesde, { $ifNull: ['$dogId.alertaDesde', '$$NOW'] });
  assert.deepEqual(alerts.slice(1).map(a => [a.alertaId, a.alertaDesde]), [[null, null], [null, null]]);
});
