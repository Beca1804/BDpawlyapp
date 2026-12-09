import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { RazaModel } from '../src/infrastructure/mongoose/RazaModel.js';
import { PerroModel } from '../src/infrastructure/mongoose/PerroModel.js';

const { MongoClient, ObjectId } = mongoose.mongo;
const nombreNormalizado = nombre => nombre.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();

export async function planCatalogo(db) {
  const catalogo = JSON.parse(await readFile(new URL('./catalogo-razas.json', import.meta.url), 'utf8'));
  const normalizados = new Set(catalogo.map(raza => nombreNormalizado(raza.nombre)));
  if (catalogo.length !== 50 || normalizados.size !== 50) throw new Error('El catálogo debe tener 50 nombres únicos.');

  const razas = db.collection(RazaModel.collection.name);
  const existentes = await razas.find({}, { projection: { _id: 1, nombre: 1 } }).toArray();
  const ids = new Set(existentes.map(raza => String(raza._id)));
  const nombres = new Set(existentes.map(raza => nombreNormalizado(raza.nombre)));
  const insertar = [];
  const idsPlaneados = new Set(ids);

  for (const { idAnterior, ...raza } of catalogo) {
    await new RazaModel(raza).validate();
    if (idAnterior && !/^[0-9a-f]{24}$/i.test(idAnterior)) throw new Error('Identificador histórico inválido.');
    if (nombres.has(nombreNormalizado(raza.nombre))) continue;
    if (idAnterior && idsPlaneados.has(idAnterior)) {
      throw new Error(`El ID histórico de ${raza.nombre} ya corresponde a otro registro. Revisar antes de cargar.`);
    }
    if (idAnterior) idsPlaneados.add(idAnterior);
    insertar.push(idAnterior ? { _id: new ObjectId(idAnterior), ...raza } : raza);
  }

  const referencias = await db.collection(PerroModel.collection.name).distinct('razaId');
  return {
    razas,
    existentes: existentes.length,
    insertar,
    referenciasSinRaza: referencias.filter(id => !idsPlaneados.has(String(id))).length,
  };
}

export async function aplicarCatalogo({ razas, insertar }) {
  if (!insertar.length) return 0;
  // Coincide con el índice único del modelo y protege los intentos concurrentes para el mismo catálogo.
  await razas.createIndex({ nombre: 1 }, { unique: true });
  const now = new Date();
  const result = await razas.bulkWrite(insertar.map(raza => ({ updateOne: {
    filter: { nombre: raza.nombre },
    update: { $setOnInsert: { ...raza, createdAt: now, updatedAt: now } },
    collation: { locale: 'es', strength: 1 },
    upsert: true,
  } })));
  return result.upsertedCount;
}

async function ejecutar(args) {
  if (args.length && (args.length !== 2 || args[0] !== '--apply' || !/^[a-f0-9]{64}$/.test(args[1]))) {
    throw new Error('Usa el comando sin argumentos para simular o --apply seguido de la huella de la simulación.');
  }
  const uri = process.env.MONGO_URI;
  const destino = URL.parse(uri || '');
  const nombreDb = destino && decodeURIComponent(destino.pathname.slice(1));
  if (destino?.protocol !== 'mongodb+srv:' || !destino.hostname.endsWith('.mongodb.net') ||
      destino.hostname !== process.env.PAWLY_CATALOG_EXPECTED_HOST?.trim().toLowerCase() ||
      !nombreDb || nombreDb !== process.env.PAWLY_CATALOG_EXPECTED_DB?.trim()) {
    throw new Error('Confirma el host Atlas y el nombre explícito de la base en MONGO_URI con PAWLY_CATALOG_EXPECTED_HOST y PAWLY_CATALOG_EXPECTED_DB.');
  }

  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
  try {
    await client.connect();
    const db = client.db();
    if (db.databaseName !== nombreDb) throw new Error('La base conectada no coincide con el destino confirmado.');
    await db.command({ ping: 1 });
    const plan = await planCatalogo(db);
    const huella = createHash('sha256').update(JSON.stringify({
      host: destino.hostname, nombreDb, existentes: plan.existentes, insertar: plan.insertar,
      referenciasSinRaza: plan.referenciasSinRaza,
    })).digest('hex');
    console.log(JSON.stringify({ base: nombreDb, existentes: plan.existentes, insertar: plan.insertar.map(raza => raza.nombre),
      referenciasSinRaza: plan.referenciasSinRaza, huella }, null, 2));
    if (!args.length) return;
    if (args[1] !== huella) throw new Error('El plan cambió. Ejecuta una simulación nueva antes de aplicar.');
    const insertadas = await aplicarCatalogo(plan);
    const despues = await planCatalogo(db);
    console.log(`Insertadas: ${insertadas}. Registros actuales: ${despues.existentes}. Pendientes del catálogo: ${despues.insertar.length}.`);
    if (despues.insertar.length) throw new Error('La carga no quedó completa. Haz otra simulación antes de reintentar.');
  } finally {
    await client.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  ejecutar(process.argv.slice(2)).catch(error => {
    const motivo = error instanceof mongoose.mongo.MongoError ? `${error.name} (${error.code ?? 'sin código'})` : error.message;
    console.error(`Carga de razas: ${motivo}`);
    process.exitCode = 1;
  });
}
