import test from 'node:test';
import assert from 'node:assert/strict';
import { publicBaseUrl, publicDogId } from '../src/services/dog-id.js';
import { renderDogIdPage } from '../src/services/dog-id-page.js';

test('public page projects only the published details and authorized methods', () => {
  const pet = {
    _id: 'private-id', usuarioId: 'private-owner', nombre: 'Luna & Sol',
    fotoPerfil: 'https://img.example/luna.jpg', cartilla: { vacunas: [] },
    dogId: {
      publicado: true, extraviado: true, mostrarFoto: false,
      telefono: '+525512345678', permitirLlamada: false, permitirWhatsApp: true
    }
  };
  assert.deepEqual(publicDogId(pet), {
    nombre: 'Luna & Sol', extraviado: true, foto: null, llamada: null,
    whatsapp: 'https://wa.me/525512345678'
  });
  const html = renderDogIdPage(publicDogId(pet));
  assert.match(html, /Mascota extraviada/);
  assert.match(html, /Luna &amp; Sol/);
  assert.doesNotMatch(html, /private-|cartilla|<img|tel:/);
  assert.equal(publicDogId({ ...pet, dogId: { ...pet.dogId, publicado: false } }), null);
});

test('rendering escapes names and ignores insecure image links', () => {
  const dog = publicDogId({
    nombre: '<script>no</script>', fotoPerfil: 'javascript:alert(1)',
    dogId: { publicado: true, mostrarFoto: true }
  });
  assert.equal(dog.foto, null);
  assert.doesNotMatch(renderDogIdPage(dog), /<script>|javascript:/);
  assert.equal(publicBaseUrl('https://pawly.example/'), 'https://pawly.example');
  assert.throws(() => publicBaseUrl('http://localhost:4000'));
});
