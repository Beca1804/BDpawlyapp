import { findPublicDogId } from './dog-id.js';

const htmlEntities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = value => String(value).replace(/[&<>"']/g, character => htmlEntities[character]);

export function renderDogIdPage(dog) {
  const title = dog ? escapeHtml(dog.nombre) : 'Ficha no disponible';
  const content = dog ? `
    ${dog.extraviado ? '<p class="lost" role="status">Mascota extraviada</p>' : ''}
    ${dog.foto ? `<img src="${escapeHtml(dog.foto)}" alt="Fotografía de ${title}" referrerpolicy="no-referrer">` : ''}
    <h1>${title}</h1>
    ${dog.llamada || dog.whatsapp ? `<nav aria-label="Contactar al tutor">
      ${dog.llamada ? `<a href="${escapeHtml(dog.llamada)}">Llamar</a>` : ''}
      ${dog.whatsapp ? `<a href="${escapeHtml(dog.whatsapp)}">WhatsApp</a>` : ''}
    </nav>` : ''}` : `<h1>${title}</h1><p>La ficha de Pawly no está disponible.</p>`;

  return `<!doctype html>
<html lang="es"><head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>${title} · Pawly</title>
  <style>
    *{box-sizing:border-box}
    body{margin:0;background:#f8faf9;color:#283838;font-family:system-ui,sans-serif;padding:24px 16px}
    main{max-width:480px;margin:clamp(0px,6vh,64px) auto;background:#fff;border-radius:24px;padding:24px;text-align:center;box-shadow:0 10px 35px #28383817}
    .brand{color:#633659;font-weight:750;text-align:left;margin:0 0 24px}
    img{display:block;width:100%;aspect-ratio:1.4;object-fit:cover;border-radius:16px}
    h1{margin:20px 0 12px;font-size:clamp(2rem,8vw,3rem);overflow-wrap:anywhere}
    .lost{background:#f6efd2;border-radius:12px;padding:12px;font-weight:750}
    nav{display:flex;flex-wrap:wrap;justify-content:center;gap:12px;margin-top:24px}
    a{display:inline-block;border-radius:14px;padding:12px 20px;min-height:44px;background:#633659;color:white;font-weight:650;text-decoration:none}
    a:focus-visible{outline:3px solid #27b8b3;outline-offset:3px}
  </style>
</head><body><main><p class="brand">Pawly</p>${content}</main></body></html>`;
}

export async function dogIdPage(req, res) {
  res.set({
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow',
    'Content-Security-Policy': "default-src 'none'; img-src https:; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"
  });
  try {
    const dog = await findPublicDogId(req.params.public_id);
    res.status(dog ? 200 : 404).type('html').send(renderDogIdPage(dog));
  } catch {
    res.status(503).type('text').send('La ficha no está disponible temporalmente.');
  }
}
