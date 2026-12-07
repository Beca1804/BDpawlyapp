import { PerroModel } from '../infrastructure/mongoose/PerroModel.js';
import { UsuarioModel } from '../infrastructure/mongoose/UsuarioModel.js';
import { publicBaseUrl } from './dog-id.js';

export async function alertasExtravios(usuario) {
  const desde = usuario.alertasExtraviosDesde;
  if (!desde) return { habilitadas: false, alertas: [] };

  const mascotas = await PerroModel.collection.find({
    usuarioId: { $ne: usuario._id },
    'dogId.publicado': true,
    'dogId.extraviado': true,
    'dogId.alertaDesde': { $gte: desde }
  }, {
    projection: { nombre: 1, 'dogId.publicId': 1, 'dogId.alertaId': 1, 'dogId.alertaDesde': 1 }
  }).sort({ 'dogId.alertaDesde': -1, _id: -1 }).limit(50).toArray();

  const origin = publicBaseUrl();
  return {
    habilitadas: true,
    alertas: mascotas.map(({ nombre, dogId }) => ({
      id: dogId.alertaId,
      nombre,
      publicId: dogId.publicId,
      urlPublica: origin ? `${origin}/p/${dogId.publicId}` : null,
      fecha: dogId.alertaDesde.toISOString()
    }))
  };
}

export async function configurarAlertasExtravios(usuarioId, habilitadas) {
  await UsuarioModel.collection.updateOne({ _id: usuarioId, estado: 'ACTIVO' }, [{
    $set: {
      alertasExtraviosDesde: habilitadas
        ? { $ifNull: ['$alertasExtraviosDesde', '$$NOW'] } : null
    }
  }]);
  return habilitadas;
}
