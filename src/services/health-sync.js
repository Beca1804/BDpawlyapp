import { createHash } from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import mongoose from 'mongoose';
import { crearContexto } from '../auth/context.js';
import { PerroModel } from '../infrastructure/mongoose/PerroModel.js';

const maxBytes = 100 * 1024 * 1024;
const zipType = 'application/zip';
const revisionPattern = /^"[0-9a-f]{64}"$/;

export function matchHealthRevision(headers, current) {
  if (headers['if-none-match'] === '*' && headers['if-match'] === undefined) return !current;
  const version = headers['if-match'];
  return revisionPattern.test(version ?? '') && version === current && headers['if-none-match'] === undefined;
}

async function authorize(req, res) {
  res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  const session = await crearContexto({ req }).catch(error => {
    if (error.extensions?.code === 'UNAUTHENTICATED') return null;
    throw error;
  });
  if (!session?.usuario) {
    res.sendStatus(401);
    return null;
  }
  if (!mongoose.isObjectIdOrHexString(req.params.perroId)) {
    res.sendStatus(404);
    return null;
  }
  const perro = await PerroModel.findOne({ _id: req.params.perroId, usuarioId: session.usuario._id })
    .select('usuarioId +saludMovil').lean();
  if (!perro) res.sendStatus(404);
  return perro;
}

const getBucket = () => new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'saludMovil' });

export async function readHealth(req, res) {
  const perro = await authorize(req, res);
  if (!perro) return;
  const copy = perro.saludMovil;
  if (!copy?.archivo) return res.sendStatus(204);
  res.set('ETag', copy.revision);
  if (req.method === 'HEAD') return res.status(200).end();
  res.set({ 'Content-Type': zipType, 'Content-Length': String(copy.bytes) });
  await pipeline(getBucket().openDownloadStream(copy.archivo), res);
}

export async function writeHealth(req, res) {
  const perro = await authorize(req, res);
  if (!perro) return;
  const count = Number(req.get('Content-Length'));
  if (req.get('Content-Type') !== zipType || req.get('Content-Encoding') !== undefined) return res.sendStatus(415);
  if (!Number.isSafeInteger(count) || count < 22) return res.sendStatus(400);
  if (count > maxBytes) return res.sendStatus(413);
  const current = perro.saludMovil?.revision;
  if (!matchHealthRevision(req.headers, current)) return res.sendStatus(412);

  const bucket = getBucket();
  const hash = createHash('sha256');
  const upload = bucket.openUploadStream('expediente.zip', { metadata: { perro: perro._id } });
  let bytes = 0;
  let prefix = Buffer.alloc(0);
  let mayBeReferenced = false;
  try {
    const inspect = new Transform({
      transform(chunk, encoding, callback) {
        bytes += chunk.length;
        if (bytes > count) return callback(new Error('Longitud inesperada'));
        if (prefix.length < 4) prefix = Buffer.concat([prefix, chunk.subarray(0, 4 - prefix.length)]);
        hash.update(chunk);
        callback(null, chunk);
      }
    });
    await pipeline(req, inspect, upload);
    if (bytes !== count || prefix.length < 4 || prefix.readUInt32LE() !== 0x04034b50) return res.sendStatus(400);
    const revision = '"' + hash.digest('hex') + '"';
    if (revision === current) return res.set('ETag', revision).status(200).end();
    // Si la conexión falla durante la escritura, MongoDB pudo haber aceptado el cambio.
    mayBeReferenced = true;
    const result = await PerroModel.updateOne(
      { _id: perro._id, usuarioId: perro.usuarioId, 'saludMovil.revision': current ?? { $exists: false } },
      { $set: { saludMovil: { revision, bytes, archivo: upload.id } } },
      { timestamps: false }
    );
    if (!result.matchedCount) {
      mayBeReferenced = false;
      return res.sendStatus(412);
    }
    res.set('ETag', revision).status(200).end();
  } finally {
    // Descarta únicamente la carga temporal de esta petición si no llegó a publicarse.
    if (!mayBeReferenced) {
      await upload.abort().catch(() => {});
      await bucket.delete(upload.id).catch(() => {});
    }
  }
}
