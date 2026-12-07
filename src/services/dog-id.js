import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { GraphQLError } from 'graphql';
import { PerroModel } from '../infrastructure/mongoose/PerroModel.js';

const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const phonePattern = /^\+[1-9][0-9]{6,14}$/;

function httpsPhoto(value) {
  if (!value || value.length > 2048) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function publicBaseUrl(value = process.env.PAWLY_PUBLIC_URL) {
  if (!value) return null;
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('PAWLY_PUBLIC_URL debe ser un origen HTTPS sin ruta ni credenciales.');
  }
  return url.origin;
}

const emptyConfig = {
  publicado: false, mostrarFoto: false, permitirLlamada: false,
  permitirWhatsApp: false, extraviado: false, telefono: ''
};

function ownerView(pet) {
  const { publicId = null, ...options } = pet.dogId ?? {};
  const config = { ...emptyConfig, ...options };
  const origin = publicBaseUrl();
  return {
    id: pet._id.toString(),
    nombre: pet.nombre,
    fotoPerfil: httpsPhoto(pet.fotoPerfil),
    publicId,
    urlPublica: publicId && config.publicado && origin ? `${origin}/p/${publicId}` : null,
    ...config
  };
}

export async function listOwnedDogIds(owner) {
  const pets = await PerroModel.collection.find(
    { usuarioId: owner }, { projection: { nombre: 1, fotoPerfil: 1, dogId: 1 } }
  ).sort({ nombre: 1 }).toArray();
  return pets.map(ownerView);
}

function badInput(message) {
  return new GraphQLError(message, { extensions: { code: 'BAD_USER_INPUT' } });
}

export async function saveOwnedDogId(owner, petId, input) {
  if (!mongoose.isObjectIdOrHexString(petId)) throw badInput('Identificador de mascota inválido.');
  const { publicado, mostrarFoto, permitirLlamada, permitirWhatsApp, extraviado } = input;
  const telefono = input.telefono.trim().replace(/[ ()-]/g, '');
  if ((telefono || permitirLlamada || permitirWhatsApp) && !phonePattern.test(telefono)) {
    throw badInput('Escribe un número internacional con + y el código de país.');
  }
  const photo = input.fotoPerfil?.trim();
  const validatedPhoto = httpsPhoto(photo);
  if (photo && !validatedPhoto) throw badInput('La foto debe tener un enlace HTTPS válido.');

  const changes = { publicado, mostrarFoto, permitirLlamada, permitirWhatsApp, extraviado, telefono };
  const fields = {
    dogId: { $mergeObjects: [
      { $literal: changes },
      {
        publicId: { $ifNull: ['$dogId.publicId', randomUUID()] },
        alertaId: publicado && extraviado
          ? { $ifNull: ['$dogId.alertaId', randomUUID()] } : null,
        alertaDesde: publicado && extraviado
          ? { $ifNull: ['$dogId.alertaDesde', '$$NOW'] } : null
      }
    ] },
    updatedAt: '$$NOW'
  };
  if (photo != null) fields.fotoPerfil = { $literal: validatedPhoto ?? '' };
  const pet = await PerroModel.collection.findOneAndUpdate(
    { _id: new mongoose.Types.ObjectId(petId), usuarioId: owner },
    [{ $set: fields }],
    { returnDocument: 'after', projection: { nombre: 1, fotoPerfil: 1, dogId: 1 } }
  );
  if (!pet) {
    throw new GraphQLError('No se encontró la mascota en tu cuenta.', { extensions: { code: 'NOT_FOUND' } });
  }
  return ownerView(pet);
}

export function publicDogId(pet) {
  if (!pet?.dogId?.publicado) return null;
  const { mostrarFoto, permitirLlamada, permitirWhatsApp, extraviado, telefono } = pet.dogId;
  const contact = phonePattern.test(telefono) ? telefono : null;
  return {
    nombre: pet.nombre,
    foto: mostrarFoto ? httpsPhoto(pet.fotoPerfil) : null,
    llamada: permitirLlamada && contact ? `tel:${contact}` : null,
    whatsapp: permitirWhatsApp && contact ? `https://wa.me/${contact.slice(1)}` : null,
    extraviado: Boolean(extraviado)
  };
}

export async function findPublicDogId(publicId) {
  if (!uuidV4.test(publicId)) return null;
  const pet = await PerroModel.collection.findOne({
    'dogId.publicId': publicId.toLowerCase(),
    'dogId.publicado': true
  }, { projection: { nombre: 1, fotoPerfil: 1, dogId: 1 } });
  return publicDogId(pet);
}
