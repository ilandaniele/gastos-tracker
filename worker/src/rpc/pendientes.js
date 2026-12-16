// Módulo pendientes: avisos del banco (mails de Itaú) que esperan que el usuario los complete (migrations/0013_gastos_pendientes.sql).
// Los crea el webhook de mail (src/mailin.js); acá se listan, se descartan y se marcan como confirmados.
// Nunca estuvo en el Sheet, así que sus handlers no llevan `escribe: true` (esa marca exige fuente 'd1', que para 'ilan' no existe
// en este módulo). Todo va acotado por tenant.
// Un pendiente NO es un gasto: el gasto recién existe cuando el usuario lo guarda con el formulario normal (addExpenseSafe);
// después el cliente llama a pendienteConfirmar para que deje de figurar como pendiente.
import { idDe } from './util.js';

export const MODULO = 'pendientes';

const COLS = 'id, estado, tipo, fecha, comercio, monto, moneda, medio, ultimos4, pesos, dolares, asunto, creado';
const MAX_LISTA = 100;

async function listar(env, T) {
  const r = await env.DB.prepare(`SELECT ${COLS} FROM gastos_pendientes WHERE tenant_id = ? AND estado = 'pendiente' ORDER BY creado DESC, id DESC LIMIT ?`)
    .bind(T, MAX_LISTA).all();
  return { ok: true, pendientes: r.results };
}

async function contar(env, T) {
  const r = await env.DB.prepare(`SELECT COUNT(*) AS n FROM gastos_pendientes WHERE tenant_id = ? AND estado = 'pendiente'`).bind(T).first();
  return { ok: true, n: r ? r.n : 0 };
}

// Cambia el estado de un pendiente. Idempotente: marcar dos veces lo mismo no falla; uno que ya no está pendiente no se pisa.
async function marcar(env, T, [d], estado) {
  const id = idDe(d);
  const r = await env.DB.prepare(`UPDATE gastos_pendientes SET estado = ? WHERE tenant_id = ? AND id = ? AND estado = 'pendiente'`).bind(estado, T, id).run();
  if (r.meta && r.meta.changes) return { ok: true, id, estado };
  const ya = await env.DB.prepare(`SELECT estado FROM gastos_pendientes WHERE tenant_id = ? AND id = ?`).bind(T, id).first();
  if (!ya) return { ok: false, error: 'Pendiente inexistente' };
  return { ok: true, id, estado: ya.estado, yaEstaba: true };
}

async function uno(env, T, [d]) {
  const id = idDe(d);
  const p = await env.DB.prepare(`SELECT ${COLS} FROM gastos_pendientes WHERE tenant_id = ? AND id = ?`).bind(T, id).first();
  return p ? { ok: true, pendiente: p } : { ok: false, error: 'Pendiente inexistente' };
}

export const HANDLERS = {
  pendientesListar: { run: listar },
  pendientesContar: { run: contar },
  pendienteObtener: { run: uno },
  pendienteDescartar: { run: (env, T, a) => marcar(env, T, a, 'descartado') },
  pendienteConfirmar: { run: (env, T, a) => marcar(env, T, a, 'confirmado') }
};
