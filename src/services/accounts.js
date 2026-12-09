import { randomUUID } from 'node:crypto';
import { GraphQLError } from 'graphql';
import { UsuarioModel, correoValido, generarHashPassword, passwordValida } from '../infrastructure/mongoose/UsuarioModel.js';
import { publicarEventoAuditoria } from '../infrastructure/messaging/rabbitmq.js';
import { asignarRolTutor } from './rbac.service.js';
import { configurarCorreoCuenta, enviarCorreoCuenta } from './account-mail.js';
import {
  codigoInvalido, consumirAutorizacion, consumirCodigo, emitirCodigo, errorCuenta,
  leerRegistro, limitarCuenta, noDisponible, ticketSeguro, titularRegistro
} from './account-codes.js';

const aceptado = { aceptado: true };
const envio = { ...aceptado, expiraEnSegundos: 300, reenvioEnSegundos: 60 };
const reautenticar = { requiereNuevoLogin: true };

function invalid(message) {
  return errorCuenta('BAD_USER_INPUT', message);
}

function correoNormalizado(value) {
  const correo = value.trim().toLowerCase();
  if (correo.length > 254 || !correoValido.test(correo)) throw invalid('Escribe un correo electrónico válido.');
  return correo;
}

function nombreValido(value) {
  const nombre = value?.trim();
  if (!nombre || nombre.length < 2 || nombre.length > 100) throw invalid('El nombre debe tener de 2 a 100 caracteres.');
  return nombre;
}

function validarPassword(password) {
  if (!passwordValida(password)) throw invalid('Usa al menos 8 caracteres, un carácter especial y un máximo de 72 bytes.');
}

function correoOcupado() {
  return errorCuenta('EMAIL_UNAVAILABLE', 'Ese correo no está disponible.');
}

function exigirUsuario({ usuario }) {
  if (!usuario) throw errorCuenta('UNAUTHENTICATED', 'Inicia sesión para continuar.', { http: { status: 401 } });
  return usuario;
}

function version(usuario) {
  return usuario.versionSesion ?? 0;
}

function usuarioActual(id, ver) {
  return {
    _id: id, estado: 'ACTIVO', registroPendienteRbac: { $ne: true },
    ...(ver === 0 ? { $or: [{ versionSesion: 0 }, { versionSesion: { $exists: false } }] } : { versionSesion: ver })
  };
}

async function correoDisponible(correo) {
  if (await UsuarioModel.exists({ correo })) throw correoOcupado();
}

async function entregar(proposito, correo, challenge, config) {
  try {
    await enviarCorreoCuenta({ tipo: proposito, destino: correo, codigo: challenge.codigo }, config);
  } catch (error) {
    await challenge.cancelar().catch(() => {});
    throw error;
  }
}

function auditar(tipo_evento, usuario_id) {
  return publicarEventoAuditoria({ tipo_evento, usuario_id: String(usuario_id), resultado: 'EXITO' });
}

export async function activarRegistroConRbac(usuario) {
  if (!usuario.registroPendienteRbac || !usuario.correoVerificadoEn || usuario.estado !== 'INACTIVO') return;
  try {
    await asignarRolTutor(usuario.id);
    const result = await UsuarioModel.updateOne(
      { _id: usuario._id, estado: 'INACTIVO', registroPendienteRbac: true },
      { $set: { estado: 'ACTIVO', registroPendienteRbac: false } }
    );
    if (result.modifiedCount) await auditar('REGISTRO_VERIFICADO', usuario._id);
  } catch {
    throw noDisponible();
  }
}

function aviso(tipo, destino) {
  return { _id: randomUUID(), tipo, destino, siguienteIntento: new Date() };
}

async function actualizarCredencial(filtro, fields, notice) {
  try {
    return await UsuarioModel.findOneAndUpdate(filtro, {
      $set: fields, $inc: { versionSesion: 1 }, $push: { avisosCuenta: notice }
    }, { returnDocument: 'after', runValidators: true });
  } catch (error) {
    if (error.code === 11000) throw correoOcupado();
    throw error;
  }
}

async function comprobarPassword(usuario, passwordActual) {
  const actual = await UsuarioModel.findOne(usuarioActual(usuario._id, version(usuario))).select('+password +versionSesion');
  if (!actual) throw errorCuenta('STALE_AUTHORIZATION', 'La cuenta cambió. Vuelve a iniciar sesión.');
  if (Buffer.byteLength(passwordActual, 'utf8') > 1024 || !await actual.compararPassword(passwordActual)) {
    throw errorCuenta('INVALID_CREDENTIALS', 'La contraseña actual no es correcta.');
  }
  return actual;
}

const operaciones = {
  async iniciarRegistro(_, { input }, ctx) {
    const correo = correoNormalizado(input.correo);
    const nombre = nombreValido(input.nombre);
    validarPassword(input.password);
    await limitarCuenta('envios', ctx, correo);
    const config = configurarCorreoCuenta();
    await correoDisponible(correo);
    const ticketRegistro = ticketSeguro();
    const owner = titularRegistro(ticketRegistro);
    const datos = JSON.stringify({ correo, nombre, password: await generarHashPassword(input.password) });
    const challenge = await emitirCodigo('registro', correo, owner, datos, { registro: datos });
    await entregar('registro', correo, challenge, config);
    return { ...envio, ticketRegistro };
  },

  async reenviarCodigoVerificacion(_, { ticketRegistro }, ctx) {
    await limitarCuenta('envios', ctx);
    const owner = titularRegistro(ticketRegistro);
    const registro = await leerRegistro(owner);
    const config = configurarCorreoCuenta();
    await correoDisponible(registro.correo);
    const data = JSON.stringify(registro);
    const challenge = await emitirCodigo('registro', registro.correo, owner, data, { registro: data, reenvio: true });
    await entregar('registro', registro.correo, challenge, config);
    return envio;
  },

  async verificarCorreo(_, { correo: value, ticketRegistro, codigo }, ctx) {
    const correo = correoNormalizado(value);
    await limitarCuenta('intentos', ctx);
    const data = await consumirCodigo('registro', correo, titularRegistro(ticketRegistro), codigo);
    let usuario;
    try {
      // insertMany valida el documento y conserva el hash generado por UsuarioModel.
      [usuario] = await UsuarioModel.insertMany([{
        correo, nombre: data.nombre, password: data.password, estado: 'INACTIVO',
        correoVerificadoEn: new Date(), registroPendienteRbac: true
      }]);
    } catch (error) {
      if (error.code === 11000) throw correoOcupado();
      throw noDisponible();
    }
    await activarRegistroConRbac(usuario);
    return aceptado;
  },

  async solicitarRecuperacionPassword(_, { correo: value }, ctx) {
    const correo = correoNormalizado(value);
    await limitarCuenta('envios', ctx);
    const config = configurarCorreoCuenta();
    const usuario = await UsuarioModel.findOne({
      correo, estado: 'ACTIVO', registroPendienteRbac: { $ne: true }
    }).select('+versionSesion');
    const data = usuario ? JSON.stringify({ id: usuario.id, ver: version(usuario), correo }) : '';
    let challenge;
    try {
      challenge = await emitirCodigo('recuperacion', correo, '', data);
    } catch (error) {
      if (error.extensions?.code === 'RATE_LIMITED') return envio;
      throw error;
    }
    // Evita que la latencia o el resultado del proveedor revele si existe el correo.
    if (usuario) setImmediate(() => { void entregar('recuperacion', correo, challenge, config).catch(() => {}); });
    return envio;
  },

  async verificarCodigoRecuperacion(_, { correo: value, codigo }, ctx) {
    const correo = correoNormalizado(value);
    await limitarCuenta('recuperacion', ctx, correo);
    const autorizacion = await consumirCodigo('recuperacion', correo, '', codigo);
    return { autorizacion, expiraEnSegundos: 300 };
  },

  async restablecerPassword(_, { autorizacion, nuevaPassword }, ctx) {
    validarPassword(nuevaPassword);
    await limitarCuenta('intentos', ctx);
    const { id, ver, correo } = await consumirAutorizacion(autorizacion);
    const hash = await generarHashPassword(nuevaPassword);
    const usuario = await actualizarCredencial({ ...usuarioActual(id, ver), correo },
      { password: hash }, aviso('passwordCambiada', correo));
    if (!usuario) throw codigoInvalido();
    await auditar('PASSWORD_RESTABLECIDA', id);
    return reautenticar;
  },

  async actualizarPerfil(_, { input }, ctx) {
    const usuario = exigirUsuario(ctx);
    await limitarCuenta('perfil', ctx);
    const fields = {};
    if (Object.hasOwn(input, 'nombre')) fields.nombre = nombreValido(input.nombre);
    if (Object.hasOwn(input, 'ciudad')) {
      fields.ciudad = input.ciudad?.trim() || '';
      if (fields.ciudad.length > 100) throw invalid('La ciudad admite hasta 100 caracteres.');
    }
    if (Object.hasOwn(input, 'telefono')) {
      fields.telefono = input.telefono?.trim() || '';
      if (fields.telefono && (!/^\+?[0-9 ().-]{7,30}$/.test(fields.telefono) ||
          fields.telefono.replace(/\D/g, '').length < 7)) throw invalid('Escribe un teléfono válido.');
    }
    if (!Object.keys(fields).length) throw invalid('Indica al menos un campo del perfil.');
    const actualizado = await UsuarioModel.findOneAndUpdate(usuarioActual(usuario._id, version(usuario)),
      { $set: fields }, { returnDocument: 'after', runValidators: true });
    if (!actualizado) throw errorCuenta('UNAUTHENTICATED', 'Vuelve a iniciar sesión.');
    await auditar('PERFIL_ACTUALIZADO', usuario._id);
    return actualizado;
  },

  async cambiarPassword(_, { passwordActual, nuevaPassword }, ctx) {
    const usuario = exigirUsuario(ctx);
    validarPassword(nuevaPassword);
    await limitarCuenta('intentos', ctx);
    const actual = await comprobarPassword(usuario, passwordActual);
    if (await actual.compararPassword(nuevaPassword)) throw invalid('Elige una contraseña distinta de la actual.');
    const hash = await generarHashPassword(nuevaPassword);
    const actualizado = await actualizarCredencial(usuarioActual(usuario._id, version(actual)),
      { password: hash }, aviso('passwordCambiada', actual.correo));
    if (!actualizado) throw errorCuenta('STALE_AUTHORIZATION', 'La cuenta cambió. Vuelve a iniciar sesión.');
    await auditar('PASSWORD_CAMBIADA', usuario._id);
    return reautenticar;
  },

  async solicitarCambioCorreo(_, { nuevoCorreo, passwordActual }, ctx) {
    const usuario = exigirUsuario(ctx);
    const correo = correoNormalizado(nuevoCorreo);
    await limitarCuenta('envios', ctx);
    const actual = await comprobarPassword(usuario, passwordActual);
    const config = configurarCorreoCuenta();
    await correoDisponible(correo);
    const data = JSON.stringify({ ver: version(actual), anterior: actual.correo });
    const challenge = await emitirCodigo('cambioCorreo', correo, usuario.id, data);
    await entregar('cambioCorreo', correo, challenge, config);
    return envio;
  },

  async confirmarCambioCorreo(_, { nuevoCorreo, codigo }, ctx) {
    const usuario = exigirUsuario(ctx);
    const correo = correoNormalizado(nuevoCorreo);
    await limitarCuenta('intentos', ctx);
    const { ver, anterior } = await consumirCodigo('cambioCorreo', correo, usuario.id, codigo);
    if (ver !== version(usuario)) throw codigoInvalido();
    const actual = await actualizarCredencial({ ...usuarioActual(usuario._id, ver), correo: anterior },
      { correo, correoVerificadoEn: new Date() }, aviso('correoCambiado', anterior));
    if (!actual) throw codigoInvalido();
    await auditar('CORREO_CAMBIADO', actual._id);
    return reautenticar;
  }
};

export const cuentaMutations = Object.fromEntries(Object.entries(operaciones).map(([name, resolve]) => [
  name, async (...args) => {
    try {
      return await resolve(...args);
    } catch (error) {
      if (error instanceof GraphQLError) throw error;
      console.warn('[CUENTAS] Falló la operación:', name);
      throw noDisponible();
    }
  }
]));

export function iniciarAvisosCuenta() {
  let enCurso = false;
  const timer = setInterval(async () => {
    if (enCurso) return;
    enCurso = true;
    try {
      const config = configurarCorreoCuenta();
      for (let i = 0; i < 10; i++) {
        const ahora = new Date();
        const usuario = await UsuarioModel.findOneAndUpdate(
          { avisosCuenta: { $elemMatch: { siguienteIntento: { $lte: ahora } } } },
          { $set: { 'avisosCuenta.$.siguienteIntento': new Date(Date.now() + 300_000) } },
          { returnDocument: 'before', timestamps: false }
        ).select('+avisosCuenta');
        if (!usuario) break;
        const notice = usuario.avisosCuenta.find(item => item.siguienteIntento <= ahora);
        try {
          await enviarCorreoCuenta({ ...notice.toObject(), id: notice._id }, config);
          await UsuarioModel.updateOne({ _id: usuario._id }, {
            $pull: { avisosCuenta: { _id: notice._id } }
          }, { timestamps: false });
        } catch {
          // El aviso queda disponible para reintento cuando vence el plazo de la reserva.
        }
      }
    } catch (error) {
      if (error.extensions?.code !== 'SERVICE_UNAVAILABLE') console.warn('[CUENTAS] No se pudieron procesar avisos pendientes.');
    } finally {
      enCurso = false;
    }
  }, 5000);
  timer.unref();
  return () => clearInterval(timer);
}
