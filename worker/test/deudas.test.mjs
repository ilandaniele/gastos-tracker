// Deudas (src/rpc/deudas.js + su enganche en src/rpc/gastos.js). Contra `wrangler dev --local` con las migraciones
// 0001-0011 y las variables de cuenta.test.mjs (VIEW_KEY, APP_KEY, ACCESS_AUD, DEV_MOSTRAR_LINK). Uso: node test/deudas.test.mjs URL
import assert from 'node:assert/strict';

const B = process.argv[2] || 'http://127.0.0.1:8878';
const out = [];
let fallas = 0;
const t = async (nombre, fn) => {
  try { await fn(); out.push('OK   ' + nombre); } catch (e) { fallas++; out.push('FAIL ' + nombre + ' -> ' + e.message); }
};
const f = (p, o = {}) => fetch(B + p, { redirect: 'manual', ...o });
const post = (p, body, h = {}) => f(p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body) });
const rpc = async (cookie, nombre, ...args) => (await post('/api/rpc/' + nombre, { args }, { Cookie: cookie })).json();

const j0 = await (await post('/login', { email: 'deudas@example.com' })).json();
const r0 = await f(new URL(j0.dev_link).pathname, { method: 'POST', headers: { Origin: B } });
const C = (r0.headers.getSetCookie().find((c) => c.startsWith('sid=')) || '').split(';')[0];
await post('/api/config', { pais: 'UY', moneda: 'UYU', tz: 'America/Montevideo', medios: ['Débito UYU'], categorias: ['Comida', 'Otros'] }, { Cookie: C, Origin: B });

const base = { currency: 'UYU', card: 'Débito UYU', category: 'Comida', cotizacion: 40 };
const alta = (extra) => rpc(C, 'addExpenseSafe', { ...base, ...extra });
const saldo = async (persona, moneda = 'UYU') => {
  const d = await rpc(C, 'getDeudas');
  assert.equal(d.ok, true, JSON.stringify(d));
  const p = d.personas.find((x) => x.persona === persona);
  return p ? (p.saldos[moneda] || 0) : 0;
};
const gasto = async (row) => ((await rpc(C, 'getDashboardData')).expenses || []).find((e) => e.row === row);

await t('le debo: suma al saldo', async () => {
  const j = await rpc(C, 'addDeudaSafe', { persona: 'Mamá', tipo: 'debo', monto: 1000, moneda: 'UYU' });
  assert.equal(j.ok, true, JSON.stringify(j));
  assert.equal(await saldo('Mamá'), 1000);
});

await t('le pagué: baja el saldo y reusa la grafía de la persona ("mama" = "Mamá")', async () => {
  const j = await rpc(C, 'addDeudaSafe', { persona: 'mama', tipo: 'pague', monto: 400, moneda: 'UYU' });
  assert.equal(j.ok, true, JSON.stringify(j));
  const d = await rpc(C, 'getDeudas');
  assert.equal(d.personas.length, 1);
  assert.equal(d.personas[0].persona, 'Mamá');
  assert.equal(await saldo('Mamá'), 600);
});

await t('dos sentidos: le presté a otra persona deja saldo negativo (me debe)', async () => {
  await rpc(C, 'addDeudaSafe', { persona: 'Juan', tipo: 'preste', monto: 300, moneda: 'UYU' });
  assert.equal(await saldo('Juan'), -300);
  await rpc(C, 'addDeudaSafe', { persona: 'Juan', tipo: 'mepago', monto: 300, moneda: 'UYU' });
  assert.equal(await saldo('Juan'), 0);
});

await t('las monedas no se mezclan', async () => {
  await rpc(C, 'addDeudaSafe', { persona: 'Mamá', tipo: 'debo', monto: 50, moneda: 'USD' });
  assert.equal(await saldo('Mamá', 'USD'), 50);
  assert.equal(await saldo('Mamá', 'UYU'), 600);
});

let rowPago;
await t('gasto "lo pagó X": cuenta en el mes y suma a la deuda (monto parcial)', async () => {
  const j = await alta({ item: 'Cena', amount: 200, deuda: { modo: 'pago', persona: 'Mamá', monto: 150 } });
  assert.equal(j.ok, true, JSON.stringify(j));
  rowPago = j.row;
  assert.equal(await saldo('Mamá'), 750);
  const g = await gasto(rowPago);
  assert.equal(g.amount, 200);
  assert.deepEqual(g.deuda, { modo: 'pago', persona: 'Mamá', monto: 150 });
});

let rowAnula;
await t('gasto "anula deuda": baja el saldo; sin monto = el gasto entero', async () => {
  const j = await alta({ item: 'Regalo', amount: 100, deuda: { modo: 'anula', persona: 'mama' } });
  assert.equal(j.ok, true, JSON.stringify(j));
  rowAnula = j.row;
  assert.equal(await saldo('Mamá'), 650);
  assert.deepEqual((await gasto(rowAnula)).deuda, { modo: 'anula', persona: 'Mamá', monto: 100 });
});

await t('deuda mayor que el gasto: error y no queda ni el gasto', async () => {
  const antes = ((await rpc(C, 'getDashboardData')).expenses || []).length;
  const j = await alta({ item: 'Mal', amount: 10, deuda: { modo: 'pago', persona: 'Mamá', monto: 11 } });
  assert.equal(j.ok, false);
  assert.equal(((await rpc(C, 'getDashboardData')).expenses || []).length, antes);
  assert.equal(await saldo('Mamá'), 650);
});

await t('deuda sin persona: error', async () => {
  const j = await alta({ item: 'Mal2', amount: 10, deuda: { modo: 'pago', persona: '' } });
  assert.equal(j.ok, false);
});

await t('editar el gasto sin hablar de deuda no la toca', async () => {
  const j = await rpc(C, 'updateExpenseSafe', { row: rowPago, expectedItem: 'Cena', item: 'Cena', amount: 200, card: 'Débito UYU', category: 'Comida' });
  assert.equal(j.ok, true, JSON.stringify(j));
  assert.equal(await saldo('Mamá'), 650);
});

await t('editar el gasto: cambiar el monto de la deuda', async () => {
  const j = await rpc(C, 'updateExpenseSafe', { row: rowPago, expectedItem: 'Cena', item: 'Cena', amount: 200, card: 'Débito UYU', category: 'Comida', deuda: { modo: 'pago', persona: 'Mamá', monto: 200 } });
  assert.equal(j.ok, true, JSON.stringify(j));
  assert.equal(await saldo('Mamá'), 700);
});

await t('editar el gasto: sacarle la deuda', async () => {
  const j = await rpc(C, 'updateExpenseSafe', { row: rowPago, expectedItem: 'Cena', item: 'Cena', amount: 200, card: 'Débito UYU', category: 'Comida', deuda: { modo: '' } });
  assert.equal(j.ok, true, JSON.stringify(j));
  assert.equal(await saldo('Mamá'), 500);
  assert.equal((await gasto(rowPago)).deuda, undefined);
});

await t('un movimiento ligado a un gasto no se edita ni se borra desde Deudas', async () => {
  const d = await rpc(C, 'getDeudas');
  const lig = d.movimientos.find((m) => m.ligado);
  assert.ok(lig);
  assert.equal(lig.gasto, 'Regalo');
  const a = await rpc(C, 'updateDeudaSafe', { row: lig.row, persona: 'Mamá', tipo: 'pague', monto: 1 });
  assert.equal(a.ok, false);
  const b = await rpc(C, 'deleteDeudaSafe', { row: lig.row });
  assert.equal(b.ok, false);
  assert.equal(await saldo('Mamá'), 500);
});

await t('borrar el gasto borra su movimiento de deuda', async () => {
  const j = await rpc(C, 'deleteExpenseSafe', { row: rowAnula, item: 'Regalo' });
  assert.equal(j.ok, true, JSON.stringify(j));
  assert.equal(await saldo('Mamá'), 600);
  assert.equal((await rpc(C, 'getDeudas')).movimientos.filter((m) => m.ligado).length, 0);
});

await t('editar y borrar un movimiento a mano', async () => {
  const d = await rpc(C, 'getDeudas');
  const m = d.movimientos.find((x) => x.persona === 'Mamá' && x.tipo === 'pague');
  const a = await rpc(C, 'updateDeudaSafe', { row: m.row, persona: 'Mamá', tipo: 'pague', monto: 500, moneda: 'UYU', fecha: m.fecha });
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(await saldo('Mamá'), 500);
  const b = await rpc(C, 'deleteDeudaSafe', { row: m.row });
  assert.equal(b.ok, true);
  assert.equal(await saldo('Mamá'), 1000);
});

await t('validaciones: tipo, monto y fecha', async () => {
  assert.equal((await rpc(C, 'addDeudaSafe', { persona: 'X', tipo: 'otro', monto: 1 })).ok, false);
  assert.equal((await rpc(C, 'addDeudaSafe', { persona: 'X', tipo: 'debo', monto: -5 })).ok, false);
  assert.equal((await rpc(C, 'addDeudaSafe', { persona: 'X', tipo: 'debo', monto: 5, fecha: '2026-13-45' })).ok, false);
});

console.log(out.join('\n'));
if (fallas) { console.log(`\n${fallas} fallas`); process.exit(1); }
console.log('\nTodo OK');
