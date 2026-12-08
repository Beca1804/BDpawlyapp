import amqp from 'amqplib';

export const COLA_AUDITORIA = 'auditoria.eventos';

export function declararColaAuditoria(canal) {
  return canal.assertQueue(COLA_AUDITORIA, { durable: true });
}

export async function abrirConexionRabbitMQ(value = process.env.RABBITMQ_URL) {
  const url = value?.trim();
  const destino = URL.parse(url || '');
  if (!destino?.hostname || !['amqp:', 'amqps:'].includes(destino.protocol)) {
    throw Object.assign(new Error('Configura RABBITMQ_URL con una URL amqp:// o amqps:// válida.'), {
      code: 'RABBITMQ_URL_INVALIDA'
    });
  }

  const opciones = { timeout: 5000 };
  if (destino.protocol === 'amqps:') {
    opciones.rejectUnauthorized = true;
  }
  return amqp.connect(url, opciones);
}
