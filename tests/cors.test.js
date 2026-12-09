import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import cors from 'cors';
import express from 'express';
import { graphqlCorsOptions } from '../src/http/cors.js';

test('CORS permite Pawly Web, los orígenes anteriores y Authorization sin comodines', async t => {
  const app = express();
  app.use(cors(graphqlCorsOptions(' https://preview.example/ ')));
  app.post('/', (_req, res) => res.json({ ok: true }));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/`;
  const origins = ['https://pawly-web-chi.vercel.app', 'https://pawly-web.onrender.com',
    'http://localhost:5173', 'https://studio.apollographql.com', 'https://preview.example'];

  for (const origin of [...origins, 'https://pawly-web-chi.vercel.app.example', 'null']) {
    const expected = origins.includes(origin) ? origin : null;
    const preflight = await fetch(url, { method: 'OPTIONS', headers: {
      Origin: origin, 'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'authorization,content-type',
    } });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), expected);
    assert.match(preflight.headers.get('vary'), /\borigin\b/i);
    if (expected) assert.equal(preflight.headers.get('access-control-allow-headers'), 'authorization,content-type');
    const response = await fetch(url, { method: 'POST', headers: { Origin: origin } });
    assert.equal(response.headers.get('access-control-allow-origin'), expected);
    assert.deepEqual(await response.json(), { ok: true });
  }

  const native = await fetch(url, { method: 'POST' });
  assert.deepEqual(await native.json(), { ok: true });
  assert.equal(native.headers.get('access-control-allow-origin'), null);
});

test('La configuración adicional rechaza comodines, rutas y credenciales', () => {
  for (const origin of ['*', 'https://example.com/path', 'https://user:pass@example.com']) {
    assert.throws(() => graphqlCorsOptions(origin), /PAWLY_CORS_ORIGINS/);
  }
});
