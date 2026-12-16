// Entrada de mails de Itaú y OCA por Resend (inbound). Flujo: banco -> filtro de Gmail que reenvía a la dirección secreta de Resend
// (<algo>@<id>.resend.app) -> webhook `email.received` de Resend -> POST /api/mail/resend en este Worker.
//
// El webhook trae solo metadatos (de, para, asunto, message_id): el cuerpo se pide a la API de Resend con RESEND_API_KEY.
// Seguridad, en este orden: (1) firma Svix con RESEND_WEBHOOK_SECRET (5 min de tolerancia) antes de leer nada;
// (2) el destinatario tiene que ser MAIL_DESTINO (la dirección secreta) y el remitente comunicaciones@itau.com.uy o un dominio de OCA.
// El remitente se puede falsificar: lo que de verdad protege es que la dirección destino es secreta y que la firma es de Resend.
// El resultado nunca toca `expenses`: crea una fila en gastos_pendientes y avisa por push (ver rpc/pendientes.js).
import { leerMailItau, leerMailOca, fechaLocal } from './itaumail.js';
import { cargarCfg } from './tenantcfg.js';
import { avisarCuenta } from './push.js';

const TENANT = 'ilan';
const REMITENTE = 'comunicaciones@itau.com.uy';
// OCA manda los avisos de compra desde su dominio; se acepta cualquier dirección de oca.com.uy / oca.uy (o un subdominio).
const DOMINIOS_OCA = ['oca.com.uy', 'oca.uy'];
const TOLERANCIA_S = 300;
export const MAX_CUERPO = 65536;
const enc = new TextEncoder();

const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const deB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

function iguales(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// Svix: HMAC-SHA256(clave = base64(secreto sin "whsec_"), "<svix-id>.<svix-timestamp>.<cuerpo>"), en base64, contra cada "v1,<firma>".
export async function verificarSvix(secreto, headers, cuerpo, ahoraMs = Date.now()) {
  const id = headers.get('svix-id'), ts = headers.get('svix-timestamp'), firmas = headers.get('svix-signature');
  if (!secreto || !id || !ts || !firmas) return false;
  const t = Number(ts);
  if (!Number.isFinite(t) || Math.abs(ahoraMs / 1000 - t) > TOLERANCIA_S) return false;
  let clave;
  try { clave = deB64(String(secreto).replace(/^whsec_/, '')); } catch { return false; }
  const k = await crypto.subtle.importKey('raw', clave, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const esperada = b64(await crypto.subtle.sign('HMAC', k, enc.encode(id + '.' + ts + '.' + cuerpo)));
  return String(firmas).split(' ').some((f) => { const [v, s] = f.split(','); return v === 'v1' && iguales(s || '', esperada); });
}

const minus = (s) => String(s || '').trim().toLowerCase();
// "Itaú <comunicaciones@itau.com.uy>" o solo la dirección.
const direccion = (s) => { const m = /<([^>]+)>/.exec(String(s || '')); return minus(m ? m[1] : s); };

// Los medios salen del tipo y la moneda del aviso, y solo si la cuenta tiene un medio con ese nombre.
// Quién manda: 'itau' (la dirección exacta, o MAIL_REMITENTE si está) | 'oca' (dominio de OCA) | null.
function bancoDe(env, de) {
  const dir = direccion(de);
  if (dir === (minus(env.MAIL_REMITENTE) || REMITENTE)) return 'itau';
  const dom = dir.split('@')[1] || '';
  if (DOMINIOS_OCA.some((d) => dom === d || dom.endsWith('.' + d))) return 'oca';
  return null;
}

function medioDe(tipo, moneda, medios, banco) {
  if (banco === 'oca') return Array.isArray(medios) && medios.includes('Crédito OCA') ? 'Crédito OCA' : null;
  const por = { debito: { UYU: 'Débito UYU', USD: 'Débito USD' }, credito: { UYU: 'Crédito Itaú UYU', USD: 'Crédito Itaú USD' },
    transferencia: { UYU: 'Débito UYU', USD: 'Débito USD' }, pago_tarjeta: { UYU: 'Débito UYU' } };
  const nombre = por[tipo] && por[tipo][moneda || 'UYU'];
  return nombre && Array.isArray(medios) && medios.includes(nombre) ? nombre : null;
}

// 1186.55 -> "$1.186,55"
export const plata = (n, mon) => {
  const [e, c] = Math.abs(Number(n) || 0).toFixed(2).split('.');
  return (mon === 'USD' ? 'US$' : '$') + e.replace(/\B(?=(\d{3})+$)/g, '.') + ',' + c;
};

export function textoAviso(p) {
  const banco = p.banco || 'Itaú';
  if (p.tipo === 'pago_tarjeta') return { titulo: '🏦 ' + banco + ': pago de tarjeta', cuerpo: plata(p.pesos, 'UYU') + ' + ' + plata(p.dolares, 'USD') + ' · tocá para completar' };
  const que = p.tipo === 'transferencia' ? 'Transferencia ' : '';
  return { titulo: '🏦 ' + banco + ': ' + plata(p.monto, p.moneda), cuerpo: que + (p.comercio || 'Consumo') + ' · tocá para completar' };
}

async function pedirCuerpo(env, emailId) {
  const base = (env.DEV_MOSTRAR_LINK && env.RESEND_API_BASE) || 'https://api.resend.com';
  const r = await fetch(base + '/emails/receiving/' + encodeURIComponent(emailId), { headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY } });
  if (!r.ok) throw new Error('Resend respondió ' + r.status);
  return r.json();
}

// Devuelve { status, body } para que index.js solo lo reenvíe. 2xx = "recibido" (Resend no reintenta); 5xx = que reintente.
export async function recibirMail(env, req, texto) {
  if (!env.RESEND_WEBHOOK_SECRET || !env.MAIL_DESTINO) return { status: 404, body: { ok: false, error: 'No encontrado' } };
  if (texto.length > MAX_CUERPO) return { status: 413, body: { ok: false, error: 'Pedido demasiado grande' } };
  if (!(await verificarSvix(env.RESEND_WEBHOOK_SECRET, req.headers, texto))) return { status: 401, body: { ok: false, error: 'Firma inválida' } };
  let ev;
  try { ev = JSON.parse(texto); } catch { return { status: 400, body: { ok: false, error: 'JSON inválido' } }; }
  const d = ev && ev.data;
  if (!ev || ev.type !== 'email.received' || !d || !d.email_id) return { status: 200, body: { ok: true, ignorado: 'evento' } };

  const para = (Array.isArray(d.to) ? d.to : []).concat(Array.isArray(d.received_for) ? d.received_for : []).map(direccion);
  if (!para.includes(minus(env.MAIL_DESTINO))) return { status: 200, body: { ok: true, ignorado: 'destino' } };
  const banco = bancoDe(env, d.from);
  if (!banco) return { status: 200, body: { ok: true, ignorado: 'remitente' } };
  if (!env.RESEND_API_KEY) return { status: 500, body: { ok: false, error: 'Falta RESEND_API_KEY' } };

  const mensaje = String(d.message_id || d.email_id).slice(0, 300);
  const ya = await env.DB.prepare('SELECT id FROM gastos_pendientes WHERE tenant_id = ? AND mensaje = ?').bind(TENANT, mensaje).first();
  if (ya) return { status: 200, body: { ok: true, duplicado: true } };

  let mail;
  try { mail = await pedirCuerpo(env, d.email_id); }
  catch (e) { console.error('mail itau: no se pudo leer el cuerpo:', String(e && e.message || e)); return { status: 502, body: { ok: false, error: 'No se pudo leer el mail' } }; }

  const cfg = await cargarCfg(env, TENANT);
  const leer = banco === 'oca' ? leerMailOca : leerMailItau;
  const p = leer({ asunto: d.subject || mail.subject, texto: mail.text || mail.html || '', fecha: (mail.headers && mail.headers.date) || mail.created_at || d.created_at || ev.created_at, tz: cfg.tz });
  const estado = p.tipo === 'sin_parsear' ? 'sin_parsear' : (p.descartable ? 'descartado' : 'pendiente');
  const medio = p.tipo === 'sin_parsear' ? null : medioDe(p.tipo, p.moneda, cfg.medios, banco);
  const fecha = p.fecha || fechaLocal(Date.now(), cfg.tz);

  const r = await env.DB.prepare(`INSERT OR IGNORE INTO gastos_pendientes
      (tenant_id, mensaje, estado, tipo, fecha, comercio, monto, moneda, medio, ultimos4, pesos, dolares, asunto, creado)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(TENANT, mensaje, estado, p.tipo === 'sin_parsear' ? 'otro' : p.tipo, fecha, p.comercio || null, p.monto == null ? null : p.monto, p.moneda || null, medio,
      p.ultimos4 || null, p.pesos == null ? null : p.pesos, p.dolares == null ? null : p.dolares, p.asunto || null, Date.now()).run();
  if (!(r.meta && r.meta.changes)) return { status: 200, body: { ok: true, duplicado: true } };

  let avisado = 0;
  if (estado === 'pendiente') {
    const id = r.meta.last_row_id;
    try { avisado = await avisarCuenta(env, TENANT, { ...textoAviso(p), url: '/app?pendiente=' + id, tag: banco }); }
    catch (e) { console.error('mail itau: push falló:', String(e && e.message || e)); }
  }
  return { status: 200, body: { ok: true, estado, tipo: p.tipo, avisado } };
}
