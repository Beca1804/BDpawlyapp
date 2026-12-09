
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

export const correoValido = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function passwordValida(password) {
  return typeof password === 'string' && password.length >= 8 &&
    Buffer.byteLength(password, 'utf8') <= 72 &&
    /[!@#$%^&*(),.?":{}|<>_\-+=]/.test(password);
}

export async function generarHashPassword(password) {
  if (!passwordValida(password)) {
    throw new Error('Usa al menos 8 caracteres, un carácter especial y un máximo de 72 bytes.');
  }
  return bcrypt.hash(password, 12);
}

const UsuarioSchema = new mongoose.Schema(
  {
    nombre: {
      type: String,
      required: [true, 'El nombre del usuario es obligatorio'],
      trim: true,
      minlength: [2, 'El nombre debe tener al menos 2 caracteres'],
      maxlength: [100, 'El nombre es demasiado largo']
    },

    correo: {
      type: String,
      required: [true, 'El correo electrónico es obligatorio'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [
        correoValido,
        'El correo electrónico no tiene un formato válido'
      ]
    },

    telefono: {
      type: String,
      trim: true,
      default: ''
    },

    // CONTRASEÑA PROTEGIDA
    password: {
      type: String,
      required: [true, 'La contraseña es obligatoria'],
      select: false
    },

    fotoPerfil: {
      type: String,
      trim: true,
      default: ''
    },

    ciudad: {
      type: String,
      trim: true,
      maxlength: [100, 'El nombre de la ciudad es demasiado largo'],
      default: ''
    },

    correoVerificadoEn: { type: Date, default: null },
    registroPendienteRbac: { type: Boolean, default: false },
    versionSesion: { type: Number, default: 0, select: false },
    avisosCuenta: {
      type: [{
        _id: String,
        destino: String,
        tipo: String,
        siguienteIntento: Date
      }],
      default: undefined,
      select: false
    },

    alertasExtraviosDesde: {
      type: Date,
      default: null
    },

    estado: {
      type: String,
      enum: {
        values: ['ACTIVO', 'INACTIVO', 'BLOQUEADO'],
        message: 'El estado del usuario no es válido'
      },
      default: 'ACTIVO'
    },

    rol: {
      type: String,
      enum: {
        values: ['USUARIO', 'ADMIN'],
        message: 'El rol del usuario no es válido'
      },
      default: 'USUARIO'
    }
  },
  {
    timestamps: true,
    versionKey: false
  }
);

UsuarioSchema.index({ 'avisosCuenta.siguienteIntento': 1 }, { sparse: true });

// ========================================
// GENERAR HASH ANTES DE GUARDAR
// ========================================

UsuarioSchema.pre('save', async function () {

  // Solo generar hash cuando la contraseña sea nueva o cambie
  if (!this.isModified('password')) return;

  this.password = await generarHashPassword(this.password);
});

// ========================================
// COMPARAR CONTRASEÑA DURANTE LOGIN
// ========================================

UsuarioSchema.methods.compararPassword = async function (password) {
  if (!this.password) return false;

  return bcrypt.compare(password, this.password);
};

// ========================================
// EXPORTAR MODELO
// ========================================

export const UsuarioModel = mongoose.model('Usuario', UsuarioSchema);
