import { createHmac, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { GraphQLError } from 'graphql';
import { redisClient } from '../infrastructure/database/redis.js';

const TTL = 300;
const namespace = 'pawly:{cuentas}:';

export function errorCuenta(code, message, extra = {}) {
  return new GraphQLError(message, { extensions: { code, ...extra } });
}

export function noDisponible() {
  return errorCuenta('SERVICE_UNAVAILABLE', 'El servicio de cuenta no está disponible temporalmente.');
}

export function codigoInvalido() {
  return errorCuenta('INVALID_CODE', 'El código es incorrecto, expiró o ya se utilizó.');
}

export function ticketSeguro() {
  return randomBytes(32).toString('base64url');
}

function mac(...values) {
  const secret = process.env.ACCOUNT_CODE_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32 || secret === process.env.JWT_SECRET) throw noDisponible();
  return createHmac('sha256', secret).update(JSON.stringify(values)).digest('hex');
}

function key(type, ...values) {
  return namespace + type + ':' + mac(type, ...values);
}

async function ejecutar(script, keys, args) {
  if (!redisClient.isReady) throw noDisponible();
  try {
    return await redisClient.eval(script, { keys, arguments: args.map(String) });
  } catch {
    throw noDisponible();
  }
}

const RATE = `
  for i, key in ipairs(KEYS) do
    if tonumber(redis.call('GET', key) or '0') >= tonumber(ARGV[i]) then
      return redis.call('TTL', key)
    end
  end
  for i, key in ipairs(KEYS) do
    if redis.call('INCR', key) == 1 then redis.call('EXPIRE', key, 3600) end
  end
  return -1
`;

function rateError(wait) {
  return errorCuenta('RATE_LIMITED', 'Espera antes de volver a intentarlo.', { retryAfter: Math.max(1, wait) });
}

export async function limitarCuenta(accion, { ip, usuario }, correo) {
  // El perfil y el cambio de contraseña autenticado también funcionan antes de configurar el correo.
  const secreto = process.env.JWT_SECRET;
  if (!secreto) throw noDisponible();
  const rateKey = (...values) => namespace + 'limite:' + createHmac('sha256', secreto)
    .update(JSON.stringify(['pawly:limite-cuenta', accion, ...values])).digest('hex');
  const keys = [rateKey('ip', ip || 'sin-ip')];
  const limits = [accion === 'intentos' ? 100 : 60];
  if (usuario) {
    keys.push(rateKey('usuario', String(usuario._id)));
    limits.push(accion === 'intentos' ? 30 : 20);
  }
  if (correo) {
    keys.push(rateKey('credencial', correo));
    limits.push(20);
  }
  const wait = await ejecutar(RATE, keys, limits);
  if (wait >= 0) throw rateError(wait);
}

const ISSUE = `
  if ARGV[5] == 'true' and redis.call('EXISTS', KEYS[3]) == 0 then return -1 end
  local t = redis.call('TIME')
  local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
  redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', now - 3600000)
  local recent = redis.call('ZREVRANGE', KEYS[2], 0, 0, 'WITHSCORES')
  if #recent > 0 and now - tonumber(recent[2]) < 60000 then
    return math.ceil((60000 - now + tonumber(recent[2])) / 1000)
  end
  if redis.call('ZCARD', KEYS[2]) >= 5 then
    local oldest = redis.call('ZRANGE', KEYS[2], 0, 0, 'WITHSCORES')
    return math.ceil((3600000 - now + tonumber(oldest[2])) / 1000)
  end
  if redis.call('ZSCORE', KEYS[2], ARGV[1]) then return -2 end
  redis.call('ZADD', KEYS[2], now, ARGV[1])
  redis.call('EXPIRE', KEYS[2], 3600)
  redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
  if ARGV[4] ~= '' then redis.call('SET', KEYS[3], ARGV[4], 'EX', 86400) end
  return 0
`;

const GET = "return redis.call('GET', KEYS[1])";
const TAKE = "return redis.call('GETDEL', KEYS[1])";
const CANCEL = `
  local value = redis.call('GET', KEYS[1])
  if value and cjson.decode(value).id == ARGV[1] then redis.call('DEL', KEYS[1]) end
  return 1
`;

const VERIFY = `
  local value = redis.call('GET', KEYS[1])
  if not value then return false end
  local entry = cjson.decode(value)
  if entry.owner ~= ARGV[1] then return false end
  local diff = 0
  for i = 1, #entry.digest do
    diff = bit.bor(diff, bit.bxor(string.byte(entry.digest, i), string.byte(ARGV[2], i)))
  end
  if diff ~= 0 then
    entry.remaining = entry.remaining - 1
    if entry.remaining > 0 then
      redis.call('SET', KEYS[1], cjson.encode(entry), 'KEEPTTL')
    else
      redis.call('DEL', KEYS[1])
    end
    return false
  end
  redis.call('DEL', KEYS[1])
  if ARGV[3] == 'grant' and entry.data ~= '' then
    redis.call('SET', KEYS[2], entry.data, 'EX', ARGV[4])
  end
  if ARGV[3] == 'register' then redis.call('DEL', KEYS[2]) end
  return entry.data
`;

export async function emitirCodigo(purpose, correo, owner, payload, { registro, reenvio = false } = {}) {
  const challenge = key('codigo', purpose, correo);
  const keys = [challenge, key('envios', purpose, correo), key('registro', owner)];
  for (let intento = 0; intento < 5; intento++) {
    const codigo = String(randomInt(1_000_000)).padStart(6, '0');
    const id = randomUUID();
    const digest = mac('otp', purpose, correo, codigo);
    const state = JSON.stringify({ id, owner, remaining: 5, digest, data: payload });
    const wait = await ejecutar(ISSUE, keys, [digest, state, TTL, registro || '', reenvio]);
    if (wait === -2) continue;
    if (wait === -1) throw errorCuenta('REGISTRATION_EXPIRED', 'Inicia el registro nuevamente.');
    if (wait) throw rateError(wait);
    return { codigo, cancelar: () => ejecutar(CANCEL, [challenge], [id]) };
  }
  throw noDisponible();
}

export function titularRegistro(ticket) {
  if (!/^[\w-]{43}$/.test(ticket)) throw codigoInvalido();
  return mac('titular-registro', ticket);
}

export async function leerRegistro(owner) {
  const data = await ejecutar(GET, [key('registro', owner)], []);
  if (!data) throw errorCuenta('REGISTRATION_EXPIRED', 'Inicia el registro nuevamente.');
  return JSON.parse(data);
}

export async function consumirCodigo(purpose, correo, owner, codigo) {
  if (!/^[0-9]{6}$/.test(codigo)) throw codigoInvalido();
  const grant = purpose === 'recuperacion' ? ticketSeguro() : null;
  const action = grant ? 'grant' : purpose === 'registro' ? 'register' : '';
  const data = await ejecutar(VERIFY, [
    key('codigo', purpose, correo), grant ? key('autorizacion', grant) : key('registro', owner)
  ], [owner, mac('otp', purpose, correo, codigo), action, TTL]);
  if (!data) throw codigoInvalido();
  return grant || JSON.parse(data);
}

export async function consumirAutorizacion(ticket) {
  if (!/^[\w-]{43}$/.test(ticket)) throw codigoInvalido();
  const data = await ejecutar(TAKE, [key('autorizacion', ticket)], []);
  if (!data) throw codigoInvalido();
  return JSON.parse(data);
}
