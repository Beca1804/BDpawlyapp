// Verificación local de la carga de documentos legales. Se niega a correr contra Atlas u otro host remoto.
// Uso: MONGO_URI=mongodb://127.0.0.1:27017/pawly_dev node scripts/verificar-documentos-legales.js
import 'dotenv/config';
import mongoose from 'mongoose';
import { DocumentoLegalModel } from '../src/infrastructure/mongoose/DocumentoLegalModel.js';
import { cargarDocumentosLegales, obtenerDocumentoLegal } from '../src/services/documentos-legales.js';

const uri = process.env.MONGO_URI || '';
const destino = URL.parse(uri);
const locales = new Set(['localhost', '127.0.0.1', '[::1]', 'mongodb']);
if (destino?.protocol !== 'mongodb:' || !destino.hostname || !locales.has(destino.hostname)) {
  console.error('MONGO_URI debe apuntar a MongoDB local (mongodb://localhost, 127.0.0.1 o el servicio mongodb de Docker).');
  process.exit(1);
}

await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
try {
  console.log(`Base: ${mongoose.connection.host}/${mongoose.connection.name}`);
  for (let intento = 1; intento <= 2; intento++) {
    console.log(`Carga ${intento}: ${await cargarDocumentosLegales()} insertados`);
  }
  const conteo = await DocumentoLegalModel.aggregate([{ $group: { _id: { tipo: '$tipo', version: '$version' }, total: { $sum: 1 } } }]);
  console.table(conteo.map(({ _id, total }) => ({ ..._id, total })));
  for (const tipo of ['TERMINOS_CONDICIONES', 'AVISO_PRIVACIDAD']) {
    const doc = await obtenerDocumentoLegal(tipo);
    console.log(tipo, doc ? `v${doc.version} · ${doc.fechaActualizacion} · ${doc.contenido.slice(0, 80)}…` : 'NO PUBLICADO');
  }
} finally {
  await mongoose.disconnect();
}
