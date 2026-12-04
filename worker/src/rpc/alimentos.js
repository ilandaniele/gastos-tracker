// Módulo alimentos: qué me cae bien y qué no (permitidos / con cuidado / no permitidos / por probar), con foto,
// más las reglas, datos, registro y pendientes de la dieta. Nunca estuvo en el Sheet: vive solo en D1 (migrations/0012_alimentos.sql).
// Contrato: ver src/rpc.js y src/rpc/compras.js (ejemplo completo).
//
// Fotos: el cliente las achica antes de mandarlas (foto ~800 px y miniatura ~160 px, JPEG en data URL).
// La miniatura va en la fila de foods (sale en la lista); la foto grande vive en food_photos y se pide de a una.
import { idDe } from './util.js';

export const MODULO = 'alimentos';

export const ESTADOS = ['si', 'cuidado', 'no', 'probar'];
export const CATEGORIAS = ['carnes', 'pescados', 'lacteos', 'harinas', 'platos', 'snacks', 'verduras', 'frutas', 'bebidas', 'dulces', 'condimentos', 'suplementos', 'otros'];
export const TIPOS_NOTA = ['regla', 'dato', 'registro', 'pendiente'];

const MAX_NOMBRE = 80;
const MAX_NOTA = 600;
const MAX_TEXTO = 600;
// Data URL de JPEG/PNG/WebP en base64. Los topes protegen la fila de D1 (límite 2 MB) y la cuota.
const MAX_FOTO = 700000;
const MAX_THUMB = 40000;
const RE_IMG = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

const limpiar = (s, max, que) => {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  if (t.length > max) throw new Error(`${que} es muy largo (máximo ${max} caracteres)`);
  return t;
};

function validarImg(s, max, que) {
  if (typeof s !== 'string' || !RE_IMG.test(s)) throw new Error(`${que} inválida`);
  if (s.length > max) throw new Error(`${que} demasiado pesada`);
  return s;
}

function datosAlimento(p) {
  const nombre = limpiar(p.nombre, MAX_NOMBRE, 'El nombre');
  if (!nombre) throw new Error('Falta el nombre del alimento');
  if (!ESTADOS.includes(p.estado)) throw new Error('Estado inválido');
  const categoria = CATEGORIAS.includes(p.categoria) ? p.categoria : 'otros';
  const nota = limpiar(p.nota, MAX_NOTA, 'La nota');
  return { nombre, estado: p.estado, categoria, nota: nota || null };
}

const clave = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

// Foto: undefined = no tocar; null o '' = quitar; { foto, thumb } = reemplazar.
async function guardarFoto(env, T, id, p) {
  if (p.foto === undefined && p.thumb === undefined) return;
  if (p.foto === null || p.foto === '') {
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM food_photos WHERE tenant_id = ? AND food_id = ?`).bind(T, id),
      env.DB.prepare(`UPDATE foods SET thumb = NULL WHERE tenant_id = ? AND id = ?`).bind(T, id)
    ]);
    return;
  }
  const foto = validarImg(p.foto, MAX_FOTO, 'La foto');
  const thumb = validarImg(p.thumb, MAX_THUMB, 'La miniatura');
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO food_photos (tenant_id, food_id, foto) VALUES (?, ?, ?)
                    ON CONFLICT (tenant_id, food_id) DO UPDATE SET foto = excluded.foto`).bind(T, id, foto),
    env.DB.prepare(`UPDATE foods SET thumb = ? WHERE tenant_id = ? AND id = ?`).bind(thumb, T, id)
  ]);
}

async function existe(env, T, id) {
  const f = await env.DB.prepare(`SELECT id FROM foods WHERE tenant_id = ? AND id = ?`).bind(T, id).first();
  if (!f) throw new Error('No se encontró el alimento');
}

export const HANDLERS = {
  getAlimentos: { escribe: false, run: async (env, T) => {
    const [a, n] = await env.DB.batch([
      env.DB.prepare(`SELECT id, nombre, estado, categoria, nota, thumb FROM foods WHERE tenant_id = ?`).bind(T),
      env.DB.prepare(`SELECT id, tipo, texto, hecho FROM food_notes WHERE tenant_id = ? ORDER BY id`).bind(T)
    ]);
    const alimentos = a.results
      .map((x) => ({ row: x.id, nombre: x.nombre, estado: x.estado, categoria: x.categoria, nota: x.nota || '', thumb: x.thumb || '' }))
      .sort((p, q) => clave(p.nombre).localeCompare(clave(q.nombre)));
    const notas = n.results.map((x) => ({ row: x.id, tipo: x.tipo, texto: x.texto, hecho: !!x.hecho }));
    return { ok: true, alimentos, notas };
  } },

  getAlimentoFoto: { escribe: false, run: async (env, T, [d]) => {
    const id = idDe(d || {});
    const f = await env.DB.prepare(`SELECT foto FROM food_photos WHERE tenant_id = ? AND food_id = ?`).bind(T, id).first();
    return { ok: true, foto: f ? f.foto : '' };
  } },

  addAlimentoSafe: { escribe: true, run: async (env, T, [d]) => {
    const p = d || {};
    const v = datosAlimento(p);
    if (p.foto) { validarImg(p.foto, MAX_FOTO, 'La foto'); validarImg(p.thumb, MAX_THUMB, 'La miniatura'); }
    const ya = await env.DB.prepare(`SELECT id, nombre FROM foods WHERE tenant_id = ?`).bind(T).all();
    if (ya.results.some((x) => clave(x.nombre) === clave(v.nombre))) throw new Error('Ya tenés "' + v.nombre + '" en la lista: editalo en vez de agregarlo');
    const r = await env.DB.prepare(`INSERT INTO foods (tenant_id, nombre, estado, categoria, nota) VALUES (?, ?, ?, ?, ?)`)
      .bind(T, v.nombre, v.estado, v.categoria, v.nota).run();
    const id = r.meta.last_row_id;
    if (p.foto) await guardarFoto(env, T, id, p);
    return { ok: true, row: id };
  } },

  updateAlimentoSafe: { escribe: true, run: async (env, T, [d]) => {
    const p = d || {};
    const id = idDe(p);
    await existe(env, T, id);
    const v = datosAlimento(p);
    const otros = await env.DB.prepare(`SELECT id, nombre FROM foods WHERE tenant_id = ? AND id <> ?`).bind(T, id).all();
    if (otros.results.some((x) => clave(x.nombre) === clave(v.nombre))) throw new Error('Ya tenés "' + v.nombre + '" en la lista');
    await env.DB.prepare(`UPDATE foods SET nombre = ?, estado = ?, categoria = ?, nota = ?, actualizado = datetime('now') WHERE tenant_id = ? AND id = ?`)
      .bind(v.nombre, v.estado, v.categoria, v.nota, T, id).run();
    await guardarFoto(env, T, id, p);
    return { ok: true };
  } },

  // Cambio rápido de estado (los botones ✅ ⚠️ ❌ 🧪 de la ficha).
  setAlimentoEstado: { escribe: true, run: async (env, T, [d]) => {
    const p = d || {};
    const id = idDe(p);
    if (!ESTADOS.includes(p.estado)) throw new Error('Estado inválido');
    await existe(env, T, id);
    await env.DB.prepare(`UPDATE foods SET estado = ?, actualizado = datetime('now') WHERE tenant_id = ? AND id = ?`).bind(p.estado, T, id).run();
    return { ok: true };
  } },

  deleteAlimentoSafe: { escribe: true, run: async (env, T, [d]) => {
    const id = idDe(d || {});
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM food_photos WHERE tenant_id = ? AND food_id = ?`).bind(T, id),
      env.DB.prepare(`DELETE FROM foods WHERE tenant_id = ? AND id = ?`).bind(T, id)
    ]);
    return { ok: true };
  } },

  // ---- Reglas, datos, registro y pendientes ----
  addNotaAlimento: { escribe: true, run: async (env, T, [d]) => {
    const p = d || {};
    if (!TIPOS_NOTA.includes(p.tipo)) throw new Error('Tipo de nota inválido');
    const texto = limpiar(p.texto, MAX_TEXTO, 'El texto');
    if (!texto) throw new Error('Escribí algo');
    const r = await env.DB.prepare(`INSERT INTO food_notes (tenant_id, tipo, texto, hecho) VALUES (?, ?, ?, 0)`).bind(T, p.tipo, texto).run();
    return { ok: true, row: r.meta.last_row_id };
  } },

  // Texto y/o hecho: lo que no viene (undefined) no se toca.
  updateNotaAlimento: { escribe: true, run: async (env, T, [d]) => {
    const p = d || {};
    const id = idDe(p);
    const fila = await env.DB.prepare(`SELECT id FROM food_notes WHERE tenant_id = ? AND id = ?`).bind(T, id).first();
    if (!fila) throw new Error('No se encontró la nota');
    if (p.texto !== undefined) {
      const texto = limpiar(p.texto, MAX_TEXTO, 'El texto');
      if (!texto) throw new Error('Escribí algo');
      await env.DB.prepare(`UPDATE food_notes SET texto = ? WHERE tenant_id = ? AND id = ?`).bind(texto, T, id).run();
    }
    if (p.hecho !== undefined) {
      await env.DB.prepare(`UPDATE food_notes SET hecho = ? WHERE tenant_id = ? AND id = ?`).bind(p.hecho ? 1 : 0, T, id).run();
    }
    return { ok: true };
  } },

  deleteNotaAlimento: { escribe: true, run: async (env, T, [d]) => {
    const id = idDe(d || {});
    await env.DB.prepare(`DELETE FROM food_notes WHERE tenant_id = ? AND id = ?`).bind(T, id).run();
    return { ok: true };
  } }
};
