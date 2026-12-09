const webOrigins = [
  'https://pawly-web-chi.vercel.app',
  'https://pawly-web.onrender.com',
  'https://studio.apollographql.com',
  'https://embeddable-sandbox.cdn.apollographql.com',
];

const localOrigins = ['localhost', '127.0.0.1'].flatMap(host =>
  [4173, 5173, 8080].map(port => `http://${host}:${port}`)
);

export function graphqlCorsOptions(additionalOrigins = process.env.PAWLY_CORS_ORIGINS ?? '') {
  const origins = new Set([...webOrigins, ...localOrigins]);
  for (const value of additionalOrigins.split(',').map(origin => origin.trim()).filter(Boolean)) {
    try {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
          url.pathname !== '/' || url.search || url.hash) throw new Error();
      origins.add(url.origin);
    } catch {
      throw new Error('PAWLY_CORS_ORIGINS debe contener orígenes HTTP(S) sin rutas ni credenciales.');
    }
  }
  return { origin: [...origins] };
}
