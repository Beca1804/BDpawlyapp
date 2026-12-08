
import { createClient } from 'redis';

function crearClienteRedis() {
  const url = process.env.REDIS_URL?.trim();
  if (url) {
    try {
      return createClient({ url });
    } catch {
      throw new Error('REDIS_URL inválida. Revisa la URL de conexión de Redis.');
    }
  }

  return createClient({
    socket: {
      host: process.env.REDIS_HOST || '127.0.0.1',
      port: Number(process.env.REDIS_PORT) || 6379,
      noDelay: true
    },
    password: process.env.REDIS_PASSWORD
  });
}

export const redisClient = crearClienteRedis();

redisClient.on('error', (error) => {
  console.error('Error de Redis:', error.message);
});

export async function conectarRedis() {
  if (!redisClient.isOpen) {
    await redisClient.connect();
  }

  console.log('Redis conectado correctamente');
}
