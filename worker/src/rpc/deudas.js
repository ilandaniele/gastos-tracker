// Módulo deudas: saldo con cada persona (mamá, amigos...), en las dos direcciones y por moneda.
// Contrato: ver src/rpc.js y src/rpc/compras.js (ejemplo completo).
//
// Un movimiento tiene signo (migrations/0011_deudas.sql): monto > 0 sube lo que yo debo, monto < 0 lo baja.
// El saldo de una persona es la suma por moneda: positivo = le debo, negativo = me debe.
// Los movimientos que nacen de un gasto (expense_id) los crea y los borra el gasto (ver gastos.js);
// acá solo se editan y borran los cargados a mano.
import { hoy, idDe, monedaLocal } from './util.js';

export const MODULO = 'deudas';

// Cargados a mano: el signo lo decide el tipo, no el cliente.
const TIPOS_MANUAL = { debo: 1, mepago: 1, pague: -1, preste: -1 };
// Desde un gasto: "Lo pagó X" (queda en deuda con X) / "Anula deuda con X" (el gasto se descuenta de la deuda).
const MODOS_GASTO = { pago: { tipo: 'gasto_debo', signo: 1 }, anula: { tipo: 'gasto_anula', signo: -1 } };

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const toNumber = (x) => { const n = parseFloat(String(x == null ? '' : x).replace(',', '.')); return Number.isFinite(n) ? n : null; };
const clave = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

function fechaISO(f) {
  const m = String(f).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) throw new Error('Fecha inválida');
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) throw new Error('Fecha inválida');
  return `${m[1]}-${m[2]}-${m[3]}`;
}

function limpiarPersona(p) {
  const s = String(p == null ? '' : p).replace(/\s+/g, ' ').trim();
  if (!s) throw new Error('Falta la persona');
  if (s.length > 40) throw new Error('El nombre de la persona es muy largo');
  return s;
}

// Si ya hay una persona con ese nombre (sin importar mayúsculas ni tildes) se reusa su grafía: "mama" y "Mamá" son la misma.
async function personaCanonica(env, T, persona) {
  const k = clave(persona);
  const r = await env.DB.prepare(`SELECT DISTINCT persona FROM deudas WHERE tenant_id = ?`).bind(T).all();
  const ya = r.results.find((x) => clave(x.persona) === k);
  return ya ? ya.persona : persona;
}

const monedaValida = (env, m) => (String(m || monedaLocal(env)).toUpperCase() === 'USD' ? 'USD' : monedaLocal(env));

// ---- Deuda que nace de un gasto -----------------------------------------------------------------------------
// `deuda` = { modo: 'pago' | 'anula' | '', persona, monto }. undefined = el cliente no habló de deuda (no tocar);
// null = sin deuda (borra la que hubiera); objeto = la deuda ya validada para guardarDeudaGasto.
export function parseDeuda(deuda, montoGasto) {
  if (deuda === undefined) return undefined;
  if (!deuda || !deuda.modo) return null;
  const m = MODOS_GASTO[deuda.modo];
  if (!m) throw new Error('Tipo de deuda inválido');
  const persona = limpiarPersona(deuda.persona);
  const crudo = deuda.monto == null || String(deuda.monto).trim() === '' ? null : toNumber(deuda.monto);
  const monto = crudo == null ? montoGasto : crudo;
  if (!(monto > 0)) throw new Error('Monto de la deuda inválido');
  if (monto > montoGasto + 0.005) throw new Error('La deuda no puede ser mayor que el gasto');
  return { tipo: m.tipo, signo: m.signo, persona, monto: r2(monto) };
}

// Crea, actualiza o borra el movimiento de deuda ligado a un gasto. `deuda` sale de parseDeuda.
export async function guardarDeudaGasto(env, T, expenseId, deuda, { fecha, moneda, concepto }) {
  if (deuda === undefined) return;
  if (!deuda) {
    await env.DB.prepare(`DELETE FROM deudas WHERE tenant_id = ? AND expense_id = ?`).bind(T, expenseId).run();
    return;
  }
  const persona = await personaCanonica(env, T, deuda.persona);
  const monto = deuda.signo * deuda.monto;
  const r = await env.DB.prepare(`UPDATE deudas SET persona = ?, fecha = ?, monto = ?, moneda = ?, tipo = ?, nota = ? WHERE tenant_id = ? AND expense_id = ?`)
    .bind(persona, fecha, monto, moneda, deuda.tipo, concepto || null, T, expenseId).run();
  if (!r.meta.changes) {
    await env.DB.prepare(`INSERT INTO deudas (tenant_id, persona, fecha, monto, moneda, tipo, expense_id, nota) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(T, persona, fecha, monto, moneda, deuda.tipo, expenseId, concepto || null).run();
  }
}

// Cuando se borra un gasto, su movimiento de deuda se va con él.
export function stmtBorrarDeudaGasto(env, T, expenseId) {
  return env.DB.prepare(`DELETE FROM deudas WHERE tenant_id = ? AND expense_id = ?`).bind(T, expenseId);
}

// Deuda de cada gasto de un mes, por id de gasto: el formulario de edición la muestra.
export async function deudasDeGastos(env, T, mes) {
  const r = await env.DB.prepare(`SELECT d.expense_id, d.tipo, d.persona, d.monto FROM deudas d
                                  JOIN expenses e ON e.tenant_id = d.tenant_id AND e.id = d.expense_id
                                  WHERE d.tenant_id = ? AND e.mes = ?`).bind(T, mes).all();
  const out = new Map();
  for (const x of r.results) {
    out.set(x.expense_id, { modo: x.tipo === 'gasto_anula' ? 'anula' : 'pago', persona: x.persona, monto: Math.abs(x.monto) });
  }
  return out;
}

// ---- Handlers -----------------------------------------------------------------------------------------------
export const HANDLERS = {
  getDeudas: { escribe: false, run: async (env, T) => {
    const r = await env.DB.prepare(`SELECT d.id, d.persona, d.fecha, d.monto, d.moneda, d.tipo, d.expense_id, d.nota, e.concepto AS gasto
                                    FROM deudas d LEFT JOIN expenses e ON e.tenant_id = d.tenant_id AND e.id = d.expense_id
                                    WHERE d.tenant_id = ? ORDER BY d.fecha DESC, d.id DESC`).bind(T).all();
    const L = monedaLocal(env);
    const porPersona = new Map();
    for (const x of r.results) {
      if (!porPersona.has(x.persona)) porPersona.set(x.persona, { persona: x.persona, saldos: {}, ultima: x.fecha });
      const p = porPersona.get(x.persona);
      p.saldos[x.moneda] = (p.saldos[x.moneda] || 0) + x.monto;
    }
    const personas = [...porPersona.values()].map((p) => {
      for (const k of Object.keys(p.saldos)) p.saldos[k] = r2(p.saldos[k]);
      return p;
    }).sort((a, b) => {
      const peso = (p) => Object.values(p.saldos).reduce((s, v) => s + Math.abs(v), 0);
      return peso(b) - peso(a) || a.persona.localeCompare(b.persona);
    });
    return {
      ok: true, moneda: L, personas,
      movimientos: r.results.map((x) => ({
        row: x.id, persona: x.persona, fecha: x.fecha, monto: x.monto, moneda: x.moneda, tipo: x.tipo,
        gasto: x.expense_id ? (x.gasto || '(gasto borrado)') : '', ligado: !!x.expense_id, nota: x.nota || ''
      }))
    };
  } },

  addDeudaSafe: { escribe: true, run: async (env, T, [d]) => {
    const p = d || {};
    const signo = TIPOS_MANUAL[p.tipo];
    if (!signo) throw new Error('Tipo de movimiento inválido');
    const persona = await personaCanonica(env, T, limpiarPersona(p.persona));
    const monto = toNumber(p.monto);
    if (!monto || monto <= 0) throw new Error('Monto inválido');
    const fecha = fechaISO(p.fecha || hoy(env));
    const nota = String(p.nota || '').trim();
    const r = await env.DB.prepare(`INSERT INTO deudas (tenant_id, persona, fecha, monto, moneda, tipo, nota) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind(T, persona, fecha, signo * r2(monto), monedaValida(env, p.moneda), p.tipo, nota || null).run();
    return { ok: true, row: r.meta.last_row_id };
  } },

  updateDeudaSafe: { escribe: true, run: async (env, T, [d]) => {
    const p = d || {};
    const id = idDe(p);
    const fila = await env.DB.prepare(`SELECT expense_id FROM deudas WHERE tenant_id = ? AND id = ?`).bind(T, id).first();
    if (!fila) throw new Error('No se encontró el movimiento');
    if (fila.expense_id) throw new Error('Este movimiento viene de un gasto: editalo desde el gasto');
    const signo = TIPOS_MANUAL[p.tipo];
    if (!signo) throw new Error('Tipo de movimiento inválido');
    const persona = await personaCanonica(env, T, limpiarPersona(p.persona));
    const monto = toNumber(p.monto);
    if (!monto || monto <= 0) throw new Error('Monto inválido');
    const fecha = fechaISO(p.fecha || hoy(env));
    const nota = String(p.nota || '').trim();
    await env.DB.prepare(`UPDATE deudas SET persona = ?, fecha = ?, monto = ?, moneda = ?, tipo = ?, nota = ? WHERE tenant_id = ? AND id = ?`)
      .bind(persona, fecha, signo * r2(monto), monedaValida(env, p.moneda), p.tipo, nota || null, T, id).run();
    return { ok: true };
  } },

  deleteDeudaSafe: { escribe: true, run: async (env, T, [d]) => {
    const id = idDe(d || {});
    const fila = await env.DB.prepare(`SELECT expense_id FROM deudas WHERE tenant_id = ? AND id = ?`).bind(T, id).first();
    if (fila && fila.expense_id) throw new Error('Este movimiento viene de un gasto: sacalo desde el gasto');
    await env.DB.prepare(`DELETE FROM deudas WHERE tenant_id = ? AND id = ?`).bind(T, id).run();
    return { ok: true };
  } }
};
