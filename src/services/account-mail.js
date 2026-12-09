import { noDisponible } from './account-codes.js';

const copy = {
  registro: ['Verifica tu correo', 'Usa este código para completar tu registro en PawlyApp.'],
  recuperacion: ['Recupera tu cuenta', 'Usa este código para restablecer tu contraseña de PawlyApp.'],
  cambioCorreo: ['Confirma tu nuevo correo', 'Usa este código para confirmar el cambio de correo en PawlyApp.'],
  correoCambiado: ['Cambió tu correo de PawlyApp', 'Se cambió el correo de tu Cuenta Pawly y se cerraron todas las sesiones.'],
  passwordCambiada: ['Cambió tu contraseña de PawlyApp', 'Se cambió la contraseña de tu Cuenta Pawly y se cerraron todas las sesiones.']
};

export function configurarCorreoCuenta() {
  const provider = process.env.ACCOUNT_MAIL_PROVIDER;
  if (provider === 'mock' && !process.env.RENDER && ['test', 'development'].includes(process.env.NODE_ENV)) {
    return { provider };
  }
  const apiKey = process.env.ACCOUNT_MAIL_API_KEY?.trim();
  const from = process.env.ACCOUNT_MAIL_FROM?.trim();
  const rawBase = process.env.ACCOUNT_MAIL_ASSET_ORIGIN?.trim() || process.env.RENDER_EXTERNAL_URL?.trim() || process.env.PAWLY_PUBLIC_URL?.trim();
  let logo;
  try {
    const url = new URL(rawBase);
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error();
    logo = new URL('/pawly-mail-logo.png', url.origin).href;
  } catch {
    throw noDisponible();
  }
  if (!['resend', 'brevo'].includes(provider) || !apiKey || !/^[\w.!#$%&'*+/=?^`{|}~-]+@[a-z\d.-]+\.[a-z]{2,}$/i.test(from || '')) {
    throw noDisponible();
  }
  return { provider, apiKey, from, logo };
}

export async function enviarCorreoCuenta({ tipo, destino, codigo, id }, config = configurarCorreoCuenta()) {
  const [subject, intro] = copy[tipo];
  const detail = codigo ? 'El código vence en 5 minutos. No lo compartas con nadie.' : '';
  const warning = codigo
    ? 'Si no solicitaste esta acción, ignora este correo.'
    : 'Si no hiciste este cambio, contacta al equipo de PawlyApp.';
  const text = [intro, codigo, detail, warning, 'Cada huellita cuenta'].filter(Boolean).join('\n\n');
  if (config.provider === 'mock') return;
  const html = `<div style="font-family:Arial,sans-serif;color:#291f27;max-width:520px;margin:auto">
    <div style="background:#633659;color:#fff;padding:20px;text-align:center">
      <img src="${config.logo}" alt="PawlyApp" width="72" style="vertical-align:middle;margin-right:12px">
      <strong>Cada huellita cuenta</strong>
    </div>
    <div style="padding:24px"><h1 style="color:#633659">${subject}</h1><p>${intro}</p>
      ${codigo ? `<p style="font-size:32px;color:#633659;letter-spacing:.2em"><strong>${codigo}</strong></p><p>${detail}</p>` : ''}
      <p>${warning}</p></div>
  </div>`;

  const resend = config.provider === 'resend';
  const uri = resend ? 'https://api.resend.com/emails' : 'https://api.brevo.com/v3/smtp/email';
  const headers = resend
    ? { Authorization: `Bearer ${config.apiKey}`, ...(id && { 'Idempotency-Key': id }) }
    : { 'api-key': config.apiKey };
  const body = resend
    ? { from: `PawlyApp <${config.from}>`, to: [destino], subject, html, text }
    : { sender: { name: 'PawlyApp', email: config.from }, to: [{ email: destino }], subject,
      htmlContent: html, textContent: text, ...(id && { headers: { IdempotencyKey: id } }) };
  try {
    const response = await fetch(uri, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body), signal: AbortSignal.timeout(7000), redirect: 'error'
    });
    if (!response.ok) {
      const duplicate = !resend && id && response.status === 400 &&
        (await response.json()).code === 'duplicate_parameter';
      if (!duplicate) throw new Error(String(response.status));
    }
  } catch {
    console.warn('[CUENTAS] El proveedor de correo no confirmó el envío.');
    throw noDisponible();
  }
}
