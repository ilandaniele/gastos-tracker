// Alimentos (src/rpc/alimentos.js). Contra `wrangler dev --local` con las migraciones 0001-0012 y las variables de
// cuenta.test.mjs (VIEW_KEY, APP_KEY, ACCESS_AUD, DEV_MOSTRAR_LINK). Uso: node test/alimentos.test.mjs URL
import assert from 'node:assert/strict';

const B = process.argv[2] || 'http://127.0.0.1:8879';
const out = [];
let fallas = 0;
const t = async (nombre, fn) => {
  try { await fn(); out.push('OK   ' + nombre); } catch (e) { fallas++; out.push('FAIL ' + nombre + ' -> ' + e.message); }
};
const f = (p, o = {}) => fetch(B + p, { redirect: 'manual', ...o });
const post = (p, body, h = {}) => f(p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body) });
const rpc = async (cookie, nombre, ...args) => (await post('/api/rpc/' + nombre, { args }, { Cookie: cookie })).json();

const sesion = async (email) => {
  const j0 = await (await post('/login', { email })).json();
  const r0 = await f(new URL(j0.dev_link).pathname, { method: 'POST', headers: { Origin: B } });
  const c = (r0.headers.getSetCookie().find((x) => x.startsWith('sid=')) || '').split(';')[0];
  await post('/api/config', { pais: 'UY', moneda: 'UYU', tz: 'America/Montevideo', medios: ['Débito UYU'], categorias: ['Comida', 'Otros'] }, { Cookie: c, Origin: B });
  return c;
};
const C = await sesion('alimentos@example.com');
const C2 = await sesion('alimentos2@example.com');

// JPEG mínimo válido en data URL (el servidor solo valida formato y tamaño).
const IMG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';
const THUMB = IMG;
const lista = async (c = C) => {
  const j = await rpc(c, 'getAlimentos');
  assert.equal(j.ok, true, JSON.stringify(j));
  return j;
};

let row;
await t('lista vacía en una cuenta nueva', async () => {
  const j = await lista();
  assert.deepEqual(j.alimentos, []);
  assert.deepEqual(j.notas, []);
});

await t('alta: guarda, normaliza espacios y devuelve row', async () => {
  const j = await rpc(C, 'addAlimentoSafe', { nombre: '  Pollo   a la plancha ', estado: 'si', categoria: 'carnes', nota: ' Sin piel ' });
  assert.equal(j.ok, true, JSON.stringify(j));
  row = j.row;
  const a = (await lista()).alimentos.find((x) => x.row === row);
  assert.equal(a.nombre, 'Pollo a la plancha');
  assert.equal(a.estado, 'si');
  assert.equal(a.categoria, 'carnes');
  assert.equal(a.nota, 'Sin piel');
  assert.equal(a.thumb, '');
});

await t('alta: categoría desconocida cae en "otros"', async () => {
  const j = await rpc(C, 'addAlimentoSafe', { nombre: 'Cosa rara', estado: 'probar', categoria: 'inexistente' });
  assert.equal(j.ok, true, JSON.stringify(j));
  const a = (await lista()).alimentos.find((x) => x.row === j.row);
  assert.equal(a.categoria, 'otros');
});

await t('alta: rechaza nombre vacío, estado inválido y nombre repetido (sin tildes ni mayúsculas)', async () => {
  const sin = await rpc(C, 'addAlimentoSafe', { nombre: '  ', estado: 'si', categoria: 'otros' });
  assert.equal(sin.ok, false);
  const mal = await rpc(C, 'addAlimentoSafe', { nombre: 'Algo', estado: 'quizas', categoria: 'otros' });
  assert.equal(mal.ok, false);
  const dup = await rpc(C, 'addAlimentoSafe', { nombre: 'POLLO a la plancha', estado: 'no', categoria: 'carnes' });
  assert.equal(dup.ok, false);
  assert.match(dup.error, /Ya ten/);
  const dup2 = await rpc(C, 'addAlimentoSafe', { nombre: 'Pollo á la plancha', estado: 'no', categoria: 'carnes' });
  assert.equal(dup2.ok, false);
});

await t('alta: nombre y nota con largo máximo', async () => {
  const j = await rpc(C, 'addAlimentoSafe', { nombre: 'x'.repeat(81), estado: 'si', categoria: 'otros' });
  assert.equal(j.ok, false);
  const k = await rpc(C, 'addAlimentoSafe', { nombre: 'Largo', estado: 'si', categoria: 'otros', nota: 'n'.repeat(601) });
  assert.equal(k.ok, false);
});

await t('foto: la miniatura va en la lista y la foto grande se pide aparte', async () => {
  const j = await rpc(C, 'updateAlimentoSafe', { row, nombre: 'Pollo a la plancha', estado: 'si', categoria: 'carnes', nota: 'Sin piel', foto: IMG, thumb: THUMB });
  assert.equal(j.ok, true, JSON.stringify(j));
  const a = (await lista()).alimentos.find((x) => x.row === row);
  assert.equal(a.thumb, THUMB);
  assert.equal('foto' in a, false);
  const g = await rpc(C, 'getAlimentoFoto', { row });
  assert.equal(g.ok, true);
  assert.equal(g.foto, IMG);
});

await t('foto: editar sin foto/thumb no la toca', async () => {
  const j = await rpc(C, 'updateAlimentoSafe', { row, nombre: 'Pollo a la plancha', estado: 'cuidado', categoria: 'carnes', nota: 'Con piel no' });
  assert.equal(j.ok, true, JSON.stringify(j));
  const a = (await lista()).alimentos.find((x) => x.row === row);
  assert.equal(a.estado, 'cuidado');
  assert.equal(a.thumb, THUMB);
  assert.equal((await rpc(C, 'getAlimentoFoto', { row })).foto, IMG);
});

await t('foto: rechaza formato inválido, script y tamaño excesivo', async () => {
  const base = { row, nombre: 'Pollo a la plancha', estado: 'cuidado', categoria: 'carnes' };
  assert.equal((await rpc(C, 'updateAlimentoSafe', { ...base, foto: 'http://x/y.jpg', thumb: THUMB })).ok, false);
  assert.equal((await rpc(C, 'updateAlimentoSafe', { ...base, foto: 'data:image/svg+xml;base64,AAAA', thumb: THUMB })).ok, false);
  assert.equal((await rpc(C, 'updateAlimentoSafe', { ...base, foto: 'data:image/jpeg;base64,' + 'A'.repeat(700001), thumb: THUMB })).ok, false);
  assert.equal((await rpc(C, 'updateAlimentoSafe', { ...base, foto: IMG, thumb: 'data:image/jpeg;base64,' + 'A'.repeat(40001) })).ok, false);
  assert.equal((await rpc(C, 'updateAlimentoSafe', { ...base, foto: IMG })).ok, false); // falta la miniatura
  assert.equal((await rpc(C, 'getAlimentoFoto', { row })).foto, IMG); // sigue la anterior
});

await t('foto: alta con foto y quitar con null', async () => {
  const j = await rpc(C, 'addAlimentoSafe', { nombre: 'Arroz blanco', estado: 'si', categoria: 'harinas', foto: IMG, thumb: THUMB });
  assert.equal(j.ok, true, JSON.stringify(j));
  assert.equal((await rpc(C, 'getAlimentoFoto', { row: j.row })).foto, IMG);
  const q = await rpc(C, 'updateAlimentoSafe', { row: j.row, nombre: 'Arroz blanco', estado: 'si', categoria: 'harinas', foto: null });
  assert.equal(q.ok, true, JSON.stringify(q));
  const a = (await lista()).alimentos.find((x) => x.row === j.row);
  assert.equal(a.thumb, '');
  assert.equal((await rpc(C, 'getAlimentoFoto', { row: j.row })).foto, '');
});

await t('editar: no permite chocar con el nombre de otro, sí con el propio', async () => {
  const mal = await rpc(C, 'updateAlimentoSafe', { row, nombre: 'arroz blanco', estado: 'si', categoria: 'carnes' });
  assert.equal(mal.ok, false);
  const bien = await rpc(C, 'updateAlimentoSafe', { row, nombre: 'POLLO A LA PLANCHA', estado: 'si', categoria: 'carnes' });
  assert.equal(bien.ok, true, JSON.stringify(bien));
});

await t('setAlimentoEstado: cambia solo el estado y valida', async () => {
  assert.equal((await rpc(C, 'setAlimentoEstado', { row, estado: 'no' })).ok, true);
  assert.equal((await lista()).alimentos.find((x) => x.row === row).estado, 'no');
  assert.equal((await rpc(C, 'setAlimentoEstado', { row, estado: 'nunca' })).ok, false);
  assert.equal((await rpc(C, 'setAlimentoEstado', { row: 999999, estado: 'si' })).ok, false);
});

await t('la lista sale ordenada por nombre sin tildes', async () => {
  await rpc(C, 'addAlimentoSafe', { nombre: 'Árbol de brócoli', estado: 'si', categoria: 'verduras' });
  const n = (await lista()).alimentos.map((x) => x.nombre);
  const orden = [...n].sort((a, b) => a.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().localeCompare(b.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()));
  assert.deepEqual(n, orden);
});

await t('aislamiento entre cuentas: la otra no ve, no lee fotos ni borra', async () => {
  assert.deepEqual((await lista(C2)).alimentos, []);
  assert.equal((await rpc(C2, 'getAlimentoFoto', { row })).foto, '');
  await rpc(C2, 'deleteAlimentoSafe', { row });
  assert.ok((await lista()).alimentos.some((x) => x.row === row));
  assert.equal((await rpc(C2, 'updateAlimentoSafe', { row, nombre: 'Hackeado', estado: 'si', categoria: 'otros' })).ok, false);
});

await t('borrar: se va el alimento y su foto', async () => {
  await rpc(C, 'updateAlimentoSafe', { row, nombre: 'Pollo a la plancha', estado: 'si', categoria: 'carnes', foto: IMG, thumb: THUMB });
  const j = await rpc(C, 'deleteAlimentoSafe', { row });
  assert.equal(j.ok, true, JSON.stringify(j));
  assert.equal((await lista()).alimentos.some((x) => x.row === row), false);
  assert.equal((await rpc(C, 'getAlimentoFoto', { row })).foto, '');
});

let nota;
await t('notas: alta por tipo, editar texto, marcar hecho, borrar', async () => {
  const a = await rpc(C, 'addNotaAlimento', { tipo: 'pendiente', texto: '  Llamar a la nutricionista ' });
  assert.equal(a.ok, true, JSON.stringify(a));
  nota = a.row;
  await rpc(C, 'addNotaAlimento', { tipo: 'regla', texto: 'Comer despacio' });
  let n = (await lista()).notas;
  const p = n.find((x) => x.row === nota);
  assert.equal(p.tipo, 'pendiente');
  assert.equal(p.texto, 'Llamar a la nutricionista');
  assert.equal(p.hecho, false);
  assert.equal((await rpc(C, 'updateNotaAlimento', { row: nota, hecho: true })).ok, true);
  assert.equal((await lista()).notas.find((x) => x.row === nota).hecho, true);
  assert.equal((await rpc(C, 'updateNotaAlimento', { row: nota, texto: 'Reservar turno' })).ok, true);
  const p2 = (await lista()).notas.find((x) => x.row === nota);
  assert.equal(p2.texto, 'Reservar turno');
  assert.equal(p2.hecho, true); // editar el texto no desmarca
  assert.equal((await rpc(C, 'deleteNotaAlimento', { row: nota })).ok, true);
  assert.equal((await lista()).notas.some((x) => x.row === nota), false);
});

await t('notas: valida tipo, texto vacío y largo', async () => {
  assert.equal((await rpc(C, 'addNotaAlimento', { tipo: 'otro', texto: 'x' })).ok, false);
  assert.equal((await rpc(C, 'addNotaAlimento', { tipo: 'dato', texto: '   ' })).ok, false);
  assert.equal((await rpc(C, 'addNotaAlimento', { tipo: 'dato', texto: 'x'.repeat(601) })).ok, false);
  assert.equal((await rpc(C, 'updateNotaAlimento', { row: 999999, texto: 'x' })).ok, false);
});

await t('notas: otra cuenta no puede tocarlas', async () => {
  const a = await rpc(C, 'addNotaAlimento', { tipo: 'dato', texto: 'Dato mío' });
  assert.equal((await rpc(C2, 'updateNotaAlimento', { row: a.row, texto: 'Ajeno' })).ok, false);
  await rpc(C2, 'deleteNotaAlimento', { row: a.row });
  assert.ok((await lista()).notas.some((x) => x.row === a.row));
});

console.log(out.join('\n'));
console.log(fallas ? `\n${fallas} FALLAS` : '\nTODO OK');
process.exit(fallas ? 1 : 0);
