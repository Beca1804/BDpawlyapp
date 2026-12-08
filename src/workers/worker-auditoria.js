import 'dotenv/config';
import cassandra from 'cassandra-driver';
import { setTimeout as delay } from 'node:timers/promises';
import { crearClienteScylla, errorScylla } from '../infrastructure/database/scylla.js';
import { validarEventoAuditoria } from '../infrastructure/messaging/evento-auditoria.js';
import { abrirConexionRabbitMQ, COLA_AUDITORIA, declararColaAuditoria } from '../infrastructure/messaging/rabbitmq-connection.js';

const INSERTAR_EVENTO = `INSERT INTO logs_eventos
  (fecha_dia, tipo_evento, timestamp, evento_id, usuario_id, jti, resultado)
  VALUES (?, ?, ?, ?, ?, ?, ?)`;
const enCurso = new Set();
let scylla, conexion, canal, consumerTag, inicio;
let cerrando = false;

async function iniciarWorker() {
  scylla = await crearClienteScylla();
  if (cerrando) return;
  await scylla.connect();
  if (cerrando) return;
  conexion = await abrirConexionRabbitMQ();
  conexion.on('error', () => console.error('[WORKER] Conexión AMQP interrumpida'));
  conexion.on('close', () => void cerrar(1));
  if (cerrando) return;
  canal = await conexion.createChannel();
  canal.on('error', () => console.error('[WORKER] Error del canal AMQP'));
  canal.on('close', () => void cerrar(1));
  if (cerrando) return;
  await declararColaAuditoria(canal);
  await canal.prefetch(50);
  if (cerrando) return;
  ({ consumerTag } = await canal.consume(COLA_AUDITORIA, mensaje => {
    if (cerrando) return;
    if (!mensaje) {
      void cerrar(1);
      return;
    }
    const trabajo = procesarMensaje(mensaje);
    enCurso.add(trabajo);
    void trabajo.catch(() => {
      if (!cerrando) console.error('[WORKER] No se pudo confirmar la entrega AMQP');
      void cerrar(1);
    }).finally(() => enCurso.delete(trabajo));
  }, { noAck: false }));
  console.log(`[WORKER] Consumiendo ${COLA_AUDITORIA} con prefetch 50`);
}

async function procesarMensaje(mensaje) {
  let evento;
  try {
    evento = JSON.parse(mensaje.content.toString());
    validarEventoAuditoria(evento);
  } catch {
    console.error('[WORKER] Evento inválido rechazado');
    canal.nack(mensaje, false, false);
    return;
  }
  try {
    const fecha = new Date(evento.fecha);
    await scylla.execute(INSERTAR_EVENTO, [
      cassandra.types.LocalDate.fromString(fecha.toISOString().slice(0, 10)),
      evento.tipo_evento, fecha, cassandra.types.TimeUuid.fromString(evento.evento_id),
      evento.usuario_id, evento.jti, evento.resultado
    ], { prepare: true, consistency: cassandra.types.consistencies.localQuorum, isIdempotent: true });
  } catch (error) {
    console.error('[WORKER] Escritura no confirmada:', errorScylla(error));
    await delay(3000);
    if (!cerrando) canal.nack(mensaje, false, true);
    return;
  }
  canal.ack(mensaje);
  console.log('[WORKER] Evento persistido', evento.evento_id);
}

async function cerrar(codigo) {
  if (cerrando) return;
  cerrando = true;
  const limite = setTimeout(() => process.exit(codigo), 25000);
  try {
    await inicio?.catch(() => {});
    if (consumerTag) await canal.cancel(consumerTag).catch(() => {});
    await Promise.allSettled(enCurso);
    await canal?.close().catch(() => {});
    await conexion?.close().catch(() => {});
    await scylla?.shutdown().catch(() => {});
  } finally {
    clearTimeout(limite);
    process.exit(codigo);
  }
}

process.on('SIGTERM', () => void cerrar(0));
process.on('SIGINT', () => void cerrar(0));
inicio = iniciarWorker();
void inicio.catch(error => {
  if (!cerrando) console.error('[WORKER] No se pudo iniciar:', errorScylla(error));
  void cerrar(1);
});
