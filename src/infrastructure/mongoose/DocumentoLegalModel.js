import mongoose from 'mongoose';

export const TIPOS_DOCUMENTO_LEGAL = ['TERMINOS_CONDICIONES', 'AVISO_PRIVACIDAD'];

// Cada edición publicada es un registro nuevo; los clientes leen la versión más alta de cada tipo.
const DocumentoLegalSchema = new mongoose.Schema(
  {
    tipo: {
      type: String,
      enum: { values: TIPOS_DOCUMENTO_LEGAL, message: 'El tipo de documento legal no es válido' },
      required: [true, 'El tipo de documento legal es obligatorio']
    },
    titulo: {
      type: String,
      trim: true,
      required: [true, 'El título del documento legal es obligatorio'],
      maxlength: [200, 'El título del documento legal es demasiado largo']
    },
    // Sin trim: los saltos de línea separan los párrafos que muestran Android y la web.
    contenido: {
      type: String,
      required: [true, 'El contenido del documento legal es obligatorio']
    },
    version: {
      type: Number,
      required: [true, 'La versión del documento legal es obligatoria'],
      min: [1, 'La versión debe ser mayor que 0'],
      validate: { validator: Number.isInteger, message: 'La versión debe ser un número entero' }
    },
    fechaActualizacion: {
      type: Date,
      required: [true, 'La fecha de actualización es obligatoria']
    }
  },
  {
    collection: 'documentos_legales',
    versionKey: false
  }
);

// También atiende la búsqueda de la versión más reciente por tipo.
DocumentoLegalSchema.index({ tipo: 1, version: 1 }, { unique: true });

export const DocumentoLegalModel = mongoose.model('DocumentoLegal', DocumentoLegalSchema);
