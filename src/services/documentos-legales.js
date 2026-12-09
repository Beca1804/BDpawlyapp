import { readFileSync } from 'node:fs';
import { DocumentoLegalModel } from '../infrastructure/mongoose/DocumentoLegalModel.js';

const texto = archivo => readFileSync(new URL(`../data/documentos-legales/${archivo}`, import.meta.url), 'utf8')
  .replace(/\r\n/g, '\n')
  .trim();

// Carga inicial. Para publicar un cambio que ya fue cargado, agrega una entrada con la versión siguiente.
// Las entradas existentes no se vuelven a escribir, así que las ediciones hechas en MongoDB se conservan.
export const DOCUMENTOS_LEGALES_INICIALES = [
  {
    tipo: 'TERMINOS_CONDICIONES',
    titulo: 'Términos y condiciones de Pawly',
    version: 1,
    fechaActualizacion: new Date('2026-12-09T00:00:00Z'),
    contenido: texto('terminos-condiciones.v1.txt')
  },
  {
    tipo: 'AVISO_PRIVACIDAD',
    titulo: 'Aviso de privacidad de Pawly',
    version: 1,
    fechaActualizacion: new Date('2026-12-09T00:00:00Z'),
    contenido: texto('aviso-privacidad.v1.txt')
  }
];

// Idempotente: $setOnInsert solo escribe cuando el par tipo + versión todavía no existe.
export async function cargarDocumentosLegales(documentos = DOCUMENTOS_LEGALES_INICIALES) {
  await DocumentoLegalModel.init();
  for (const documento of documentos) await new DocumentoLegalModel(documento).validate();
  try {
    const resultado = await DocumentoLegalModel.collection.bulkWrite(documentos.map(documento => ({
      updateOne: {
        filter: { tipo: documento.tipo, version: documento.version },
        update: { $setOnInsert: documento },
        upsert: true
      }
    })), { ordered: false });
    return resultado.upsertedCount;
  } catch (error) {
    // Dos instancias que arrancan a la vez pueden competir por el mismo registro; el índice único decide.
    const errores = error.writeErrors ?? [];
    if (errores.length && errores.every(item => item.code === 11000)) return error.result?.upsertedCount ?? 0;
    throw error;
  }
}

export async function cargarDocumentosLegalesAlIniciar() {
  try {
    const nuevos = await cargarDocumentosLegales();
    console.log(`Documentos legales listos (${nuevos} insertados en esta carga).`);
  } catch (error) {
    // Un fallo aquí no detiene la API; la consulta responderá que el documento todavía no está publicado.
    console.error('No se pudo preparar la carga inicial de documentos legales:', error.message);
  }
}

// Consulta siempre MongoDB para que una edición se vea al abrir de nuevo el documento.
export async function obtenerDocumentoLegal(tipo) {
  const documento = await DocumentoLegalModel.findOne({ tipo }).sort({ version: -1 }).lean();
  if (!documento) return null;
  const fecha = new Date(documento.fechaActualizacion);
  return {
    tipo: documento.tipo,
    titulo: documento.titulo,
    contenido: documento.contenido,
    version: documento.version,
    fechaActualizacion: Number.isNaN(fecha.getTime()) ? null : fecha.toISOString()
  };
}
