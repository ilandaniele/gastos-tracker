// Webhook de mails de Itaú (src/mailin.js) y módulo pendientes (src/rpc/pendientes.js).
// Contra `wrangler dev --local` con las migraciones 0001-0013 y estas variables:
//   --var VIEW_KEY:y --var APP_KEY:x --var ACCESS_AUD:x --var DEV_MOSTRAR_LINK:1
//   --var RESEND_WEBHOOK_SECRET:whsec_c2VjcmV0by1kZS1wcnVlYmE= --var MAIL_DESTINO:itau-test@zz.resend.app
//   --var RESEND_API_KEY:re_mentira --var RESEND_API_BASE:http://127.0.0.1:8890
// El test levanta su propio "Resend" falso en el puerto de RESEND_API_BASE (8890 por defecto).
// Uso: node test/mailin.test.mjs URL [PUERTO_RESEND_FALSO]
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';

const B = process.argv[2] || 'http://127.0.0.1:8879';
const PUERTO = Number(process.argv[3] || 8890);
const SECRETO = 'whsec_c2VjcmV0by1kZS1wcnVlYmE=';
const DESTINO = 'itau-test@zz.resend.app';
const ILAN = 'vk=y';
const out = [];
let fallas = 0;
const t = async (nombre, fn) => {
  try { await fn(); out.push('OK   ' + nombre); } catch (e) { fallas++; out.push('FAIL ' + nombre + ' -> ' + e.message); }
};

// Resend falso: GET /emails/receiving/<id> devuelve el mail guardado en MAILS[id].
const MAILS = {};
const srv = http.createServer((req, res) => {
  const id = decodeURIComponent(req.url.split('/').pop());
  if (req.headers.authorization !== 'Bearer re_mentira') { res.statusCode = 401; return res.end('{}'); }
  const m = MAILS[id];
  if (!m) { res.statusCode = 404; return res.end('{}'); }
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(m));
});
await new Promise((ok) => srv.listen(PUERTO, '127.0.0.1', ok));

const firmar = (cuerpo, { id = 'msg_' + Math.random().toString(36).slice(2), ts = Math.floor(Date.now() / 1000), secreto = SECRETO } = {}) => {
  const clave = Buffer.from(secreto.replace(/^whsec_/, ''), 'base64');
  const firma = crypto.createHmac('sha256', clave).update(id + '.' + ts + '.' + cuerpo).digest('base64');
  return { 'svix-id': id, 'svix-timestamp': String(ts), 'svix-signature': 'v1,' + firma };
};
const enviar = (evento, opc = {}) => {
  const cuerpo = typeof evento === 'string' ? evento : JSON.stringify(evento);
  return fetch(B + '/api/mail/resend', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(opc.sinFirma ? {} : firmar(cuerpo, opc)) }, body: cuerpo });
};
let n = 0;
const evento = ({ asunto, texto, from = 'comunicaciones@itau.com.uy', to = [DESTINO], messageId } = {}) => {
  const id = 'em_' + (++n) + '_' + Date.now();
  MAILS[id] = { id, subject: asunto, text: texto, html: null, headers: { date: 'Tue, 14 Jul 2026 23:30:00 -0300' }, created_at: '2026-07-15 02:30:00+00' };
  return { type: 'email.received', created_at: '2026-07-15T02:30:05Z', data: { email_id: id, from, to, subject: asunto, message_id: messageId || '<' + id + '@itau>' } };
};
const rpc = async (nombre, ...args) => (await fetch(B + '/api/rpc/' + nombre, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ILAN }, body: JSON.stringify({ args }) })).json();
const DEBITO = { asunto: 'Aviso de consumo aprobado con tarjeta de débito', texto: 'Se aprobo un consumo de su tarjeta Visa terminada en 4709 . Realizado en 1316/1387/720 MOVIL(CVIS3 Monto: 272.46 Pesos. Si no fuiste tú comunícate al 1784.' };

try {
  await t('sin firma: 401', async () => { assert.equal((await enviar(evento(DEBITO), { sinFirma: true })).status, 401); });
  await t('firma con otro secreto: 401', async () => { assert.equal((await enviar(evento(DEBITO), { secreto: 'whsec_b3Ryby1zZWNyZXRv' })).status, 401); });
  await t('timestamp viejo (10 min): 401', async () => { assert.equal((await enviar(evento(DEBITO), { ts: Math.floor(Date.now() / 1000) - 600 })).status, 401); });
  await t('GET no está permitido', async () => { assert.equal((await fetch(B + '/api/mail/resend')).status, 405); });
  // La base local persiste entre corridas: todo se mide contra lo que ya había.
  let base = 0;
  await t('contar anda', async () => { const j = await rpc('pendientesContar'); assert.equal(j.ok, true); base = j.n; });

  let id1;
  await t('débito válido crea un pendiente con medio y fecha local', async () => {
    const r = await enviar(evento(DEBITO));
    const j = await r.json();
    assert.equal(r.status, 200, JSON.stringify(j));
    assert.equal(j.estado, 'pendiente');
    const l = (await rpc('pendientesListar')).pendientes;
    assert.equal(l.length, base + 1);
    const p = l[0]; id1 = p.id;
    assert.deepEqual([p.tipo, p.comercio, p.monto, p.moneda, p.medio, p.fecha, p.ultimos4], ['debito', 'Taxi', 272.46, 'UYU', 'Débito UYU', '2026-07-14', '4709']);
  });

  // Mail de crédito real (19/12/2026): el comercio tiene que quedar en "Cloudflare" y el medio en Crédito Itaú USD.
  await t('crédito real: concepto limpio, medio y moneda correctos', async () => {
    const texto = '| ### *Aviso de consumo aprobado con tarjeta de crédito* Se aprobó un consumo con su tarjeta de crédito ' +
      'Detalles: *VISA* nro. ****5013* Importe: *5.0* *USD* Comercio: *CLOUDFLARE +1888* Además ingresando con tu documento ' +
      'y contraseña, a www.itau.com.uy podés ver el detalle de todos tus movimientos. |';
    const r = await enviar(evento({ asunto: 'Aviso de consumo aprobado con tarjeta de crédito', texto }));
    const j = await r.json();
    assert.equal(j.estado, 'pendiente', JSON.stringify(j));
    const p = (await rpc('pendientesListar')).pendientes[0];
    assert.deepEqual([p.tipo, p.comercio, p.monto, p.moneda, p.medio, p.ultimos4],
      ['credito', 'Cloudflare', 5, 'USD', 'Crédito Itaú USD', '5013']);
    await rpc('pendienteDescartar', { id: p.id });
  });

  await t('crédito real en pesos: medio Crédito Itaú UYU', async () => {
    const texto = 'Detalles: VISA nro. ***5013 Importe: 343.0 UYU Comercio: SAN ROQUE BENITO BLANC MONTE Además ingresando con tu documento.';
    await enviar(evento({ asunto: 'Aviso de consumo aprobado con tarjeta de crédito', texto }));
    const p = (await rpc('pendientesListar')).pendientes[0];
    assert.deepEqual([p.comercio, p.moneda, p.medio], ['San Roque', 'UYU', 'Crédito Itaú UYU']);
    await rpc('pendienteDescartar', { id: p.id });
  });

  await t('el mismo Message-ID no duplica', async () => {
    const fijo = '<fijo-' + Date.now() + '@itau>';
    const ev = evento({ ...DEBITO, messageId: fijo });
    const a = await (await enviar(ev)).json();
    const ev2 = evento({ ...DEBITO, messageId: fijo });
    const b = await (await enviar(ev2)).json();
    assert.equal(!!a.ok && !a.duplicado, true, JSON.stringify(a)); assert.equal(b.duplicado, true, JSON.stringify(b));
    assert.equal((await rpc('pendientesContar')).n, base + 2);
  });

  await t('otro remitente se ignora (200, sin fila)', async () => {
    const j = await (await enviar(evento({ ...DEBITO, from: 'spam@malo.com' }))).json();
    assert.equal(j.ignorado, 'remitente');
  });
  await t('aviso de OCA (dominio oca.com.uy): pendiente con medio Crédito OCA', async () => {
    const j = await (await enviar(evento({ asunto: 'Aviso de compra', texto: 'Comercio: STM Importe: $ 52,00', from: 'OCA <avisos@oca.com.uy>' }))).json();
    assert.equal(j.estado, 'pendiente', JSON.stringify(j));
    const p = (await rpc('pendientesListar')).pendientes[0];
    assert.deepEqual([p.tipo, p.comercio, p.monto, p.moneda, p.medio], ['credito', 'STM', 52, 'UYU', 'Crédito OCA']);
  });
  await t('un dominio que solo termina parecido a OCA se ignora', async () => {
    const j = await (await enviar(evento({ asunto: 'Aviso de compra', texto: 'Comercio: STM Importe: $ 52,00', from: 'x@falsooca.com.uy' }))).json();
    assert.equal(j.ignorado, 'remitente');
  });
  await t('otro destinatario se ignora', async () => {
    const j = await (await enviar(evento({ ...DEBITO, to: ['otro@zz.resend.app'] }))).json();
    assert.equal(j.ignorado, 'destino');
  });
  await t('"Nombre <dirección>" en from también vale', async () => {
    const j = await (await enviar(evento({ ...DEBITO, from: 'Itaú <comunicaciones@itau.com.uy>' }))).json();
    assert.equal(j.estado, 'pendiente');
  });
  await t('crédito con importe 0 queda descartado y no cuenta', async () => {
    const antes = (await rpc('pendientesContar')).n;
    const j = await (await enviar(evento({ asunto: 'Aviso de consumo aprobado con tarjeta de crédito', texto: 'VISA nro. ***5013 Importe: 0.0 USD Comercio: AUDIBLE 888-2' }))).json();
    assert.equal(j.estado, 'descartado');
    assert.equal((await rpc('pendientesContar')).n, antes);
  });
  await t('mail desconocido queda sin_parsear y no cuenta', async () => {
    const antes = (await rpc('pendientesContar')).n;
    const j = await (await enviar(evento({ asunto: 'Promo', texto: 'hola' }))).json();
    assert.equal(j.estado, 'sin_parsear');
    assert.equal((await rpc('pendientesContar')).n, antes);
  });
  await t('pago de tarjeta guarda pesos y dólares', async () => {
    await enviar(evento({ asunto: 'Aviso de pago de tarjeta de credito', texto: 'tarjeta Visa terminada en 5013. Pago en pesos: 1,186.55 pesos Pago en dólares: 246.92 dólares' }));
    const p = (await rpc('pendientesListar')).pendientes.find((x) => x.tipo === 'pago_tarjeta');
    assert.deepEqual([p.pesos, p.dolares], [1186.55, 246.92]);
  });
  await t('Resend caído: 502 para que reintente, sin fila', async () => {
    const ev = evento(DEBITO); delete MAILS[ev.data.email_id];
    const antes = (await rpc('pendientesContar')).n;
    assert.equal((await enviar(ev)).status, 502);
    assert.equal((await rpc('pendientesContar')).n, antes);
  });
  await t('descartar y confirmar son idempotentes y no se pisan', async () => {
    const a = await rpc('pendienteDescartar', { id: id1 });
    assert.deepEqual([a.ok, a.estado], [true, 'descartado']);
    const b = await rpc('pendienteConfirmar', { id: id1 });
    assert.deepEqual([b.ok, b.estado, b.yaEstaba], [true, 'descartado', true]);
    assert.equal((await rpc('pendienteConfirmar', { id: 999999 })).ok, false);
  });
  await t('el pendiente confirmado sale de la lista', async () => {
    const p = (await rpc('pendientesListar')).pendientes[0];
    assert.equal((await rpc('pendienteConfirmar', { id: p.id })).estado, 'confirmado');
    assert.equal((await rpc('pendientesListar')).pendientes.some((x) => x.id === p.id), false);
  });
} finally { srv.close(); }

console.log(out.join('\n'));
if (fallas) { console.log(fallas + ' fallaron'); process.exit(1); }
console.log('todo ok');
