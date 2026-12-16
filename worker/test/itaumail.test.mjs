// Lector de mails de Itaú (src/itaumail.js): función pura, no necesita servidor. Uso: node test/itaumail.test.mjs
// Los mails de ejemplo son los formatos reales, con los datos personales cambiados.
import assert from 'node:assert/strict';
import { leerMailItau, leerMailOca, limpiarComercio, numero, numeroUY, aTexto } from '../src/itaumail.js';

let fallas = 0;
const t = (nombre, fn) => { try { fn(); console.log('ok  ', nombre); } catch (e) { fallas++; console.log('FAIL', nombre, '\n    ', e.message); } };
// Las 23:30 de Montevideo del 14/7 ya son el 15/7 en UTC: la fecha tiene que salir en hora local.
const FECHA = 'Tue, 14 Jul 2026 23:30:00 -0300';

t('débito: comercio con asterisco y sufijo de red', () => {
  const r = leerMailItau({ asunto: 'Aviso de consumo aprobado con tarjeta de débito', fecha: FECHA, tz: 'America/Montevideo',
    texto: 'Se aprobo un consumo de su tarjeta Visa terminada en 4709 . Realizado en MERPAGO*RODO VIS3 Monto: 70.00 Pesos. Si no fuiste tú comunícate al 1784.' });
  assert.deepEqual([r.tipo, r.comercio, r.monto, r.moneda, r.ultimos4, r.fecha], ['debito', 'MERPAGO*RODO', 70, 'UYU', '4709', '2026-07-14']);
});

t('débito: números de terminal y (CVIS3', () => {
  const r = leerMailItau({ asunto: 'Aviso de consumo aprobado con tarjeta de débito', fecha: FECHA,
    texto: '<p>Se aprobo un consumo de su tarjeta Visa terminada en 4709 . Realizado en 1316/1387/720 MOVIL(CVIS3 Monto: 272.46 Pesos.</p>' });
  assert.deepEqual([r.tipo, r.comercio, r.monto, r.moneda], ['debito', 'MOVIL', 272.46, 'UYU']);
});

t('crédito: importe 0 es una verificación, descartable', () => {
  const r = leerMailItau({ asunto: 'Aviso de consumo aprobado con tarjeta de crédito', fecha: FECHA,
    texto: 'Su tarjeta VISA nro. ***5013 Importe: 0.0 USD Comercio: AUDIBLE 888-2 Si no fuiste tú comunícate' });
  assert.deepEqual([r.tipo, r.comercio, r.monto, r.moneda, r.ultimos4, r.descartable], ['credito', 'AUDIBLE 888-2', 0, 'USD', '5013', true]);
});

t('crédito: importe real no es descartable', () => {
  const r = leerMailItau({ asunto: 'Aviso de consumo aprobado con tarjeta de crédito', fecha: FECHA,
    texto: 'VISA nro. ***5013 Importe: 1,250.50 USD Comercio: AMAZON' });
  assert.deepEqual([r.monto, r.moneda, r.descartable], [1250.5, 'USD', false]);
});

t('transferencia en pesos (URGP = UYU)', () => {
  const r = leerMailItau({ asunto: 'Aviso transferencia realizada', fecha: FECHA,
    texto: 'Desde su cuenta ****6970 Importe: 534.00 URGP Cuenta destino: 0621355 Banco/Institución destino: Banco Itaú de Uruguay' });
  assert.deepEqual([r.tipo, r.monto, r.moneda, r.ultimos4, r.comercio], ['transferencia', 534, 'UYU', '6970', 'Banco Itaú de Uruguay']);
});

t('transferencia en dólares a PREX', () => {
  const r = leerMailItau({ asunto: 'Aviso transferencia realizada', fecha: FECHA,
    texto: 'Desde su cuenta ****9112 Importe: 100.00 USD Cuenta destino: 123456 Banco/Institución destino: PREX' });
  assert.deepEqual([r.tipo, r.monto, r.moneda, r.ultimos4, r.comercio], ['transferencia', 100, 'USD', '9112', 'PREX']);
});

t('transferencia con negritas de Markdown (texto que arma Gmail al reenviar)', () => {
  const r = leerMailItau({ asunto: 'Fwd: Aviso transferencia realizada', fecha: FECHA,
    texto: '[image: Itaú comunica]\n*Aviso de transferencia realizada* Transferencia realizada.\n\nDetalles:\n\nTransferencia realizada desde la cuenta *****9112*\nImporte: *100.00* *USD*\nCuenta destino: *123456*\nBanco/Institución destino: *PREX*\n\nAdemás ingresando con tu documento y contraseña, a www.itau.com.uy podés ver el detalle.' });
  assert.deepEqual([r.tipo, r.monto, r.moneda, r.ultimos4, r.comercio], ['transferencia', 100, 'USD', '9112', 'PREX']);
});

t('el asterisco de un comercio entre letras se conserva', () => {
  const r = leerMailItau({ asunto: 'Aviso de consumo aprobado con tarjeta de débito', fecha: FECHA,
    texto: 'Visa terminada en *4709* . Realizado en *MERPAGO*RODO VIS3* Monto: *70.00* *Pesos*.' });
  assert.deepEqual([r.tipo, r.monto, r.moneda, r.comercio], ['debito', 70, 'UYU', 'MERPAGO*RODO']);
});

t('pago de tarjeta trae pesos y dólares', () => {
  const r = leerMailItau({ asunto: 'Aviso de pago de tarjeta de credito', fecha: FECHA,
    texto: 'Se realizó un pago por internet de una tarjeta Visa terminada en 5013. Pago en pesos: 1,186.55 pesos Pago en dólares: 246.92 dólares' });
  assert.deepEqual([r.tipo, r.pesos, r.dolares, r.ultimos4], ['pago_tarjeta', 1186.55, 246.92, '5013']);
});

t('mail desconocido: sin_parsear, conserva el asunto', () => {
  const r = leerMailItau({ asunto: 'Promoción para vos', texto: 'Aprovechá', fecha: FECHA });
  assert.equal(r.tipo, 'sin_parsear'); assert.equal(r.asunto, 'Promoción para vos');
});

t('consumo con cuerpo roto: sin_parsear y no tira', () => {
  const r = leerMailItau({ asunto: 'Aviso de consumo aprobado con tarjeta de débito', texto: 'Realizado en ALGO sin monto', fecha: FECHA });
  assert.equal(r.tipo, 'sin_parsear');
});

t('numeroUY: coma decimal, punto de miles', () => {
  assert.equal(numeroUY('52,00'), 52); assert.equal(numeroUY('1.234,56'), 1234.56); assert.equal(numeroUY('52.00'), 52);
  assert.equal(numeroUY('1.234'), 1234); assert.equal(numeroUY('abc'), null); assert.equal(numeroUY(''), null);
});

// El formato del aviso de OCA es SUPUESTO (todavía no llegó ninguno): solo se prueba que lea lo etiquetado y que no invente nada.
t('OCA: importe y comercio etiquetados', () => {
  const r = leerMailOca({ asunto: 'Aviso de compra', fecha: FECHA, tz: 'America/Montevideo', texto: 'Compra con tu tarjeta terminada en 2550. Comercio: STM Importe: $ 52,00 Fecha: 14/07/2026' });
  assert.deepEqual([r.tipo, r.banco, r.comercio, r.monto, r.moneda, r.ultimos4, r.fecha], ['credito', 'OCA', 'STM', 52, 'UYU', '2550', '2026-07-14']);
});

t('OCA: dólares por la sigla', () => {
  const r = leerMailOca({ asunto: 'Aviso de compra', fecha: FECHA, texto: 'Establecimiento: AUDIBLE Monto: US$ 14,95' });
  assert.deepEqual([r.tipo, r.comercio, r.monto, r.moneda], ['credito', 'AUDIBLE', 14.95, 'USD']);
});

t('OCA: sin monto o sin comercio no se inventa nada', () => {
  assert.equal(leerMailOca({ asunto: 'Promo', texto: 'Hola, mirá nuestras ofertas' }).tipo, 'sin_parsear');
  assert.equal(leerMailOca({ asunto: 'x', texto: 'Importe: $ 52,00' }).tipo, 'sin_parsear');
  assert.equal(leerMailOca({}).tipo, 'sin_parsear');
});

t('entradas vacías no tiran', () => {
  assert.equal(leerMailItau({}).tipo, 'sin_parsear');
  assert.equal(leerMailItau({ asunto: null, texto: null, fecha: 'no es fecha' }).fecha, null);
});

t('auxiliares', () => {
  assert.equal(numero('1,186.55'), 1186.55); assert.equal(numero('0.0'), 0); assert.equal(numero('abc'), null);
  assert.equal(limpiarComercio('MERPAGO*RODO VIS3'), 'MERPAGO*RODO');
  assert.equal(aTexto('<b>a</b>&nbsp;<br>b'), 'a b');
});

if (fallas) { console.log(fallas + ' fallaron'); process.exit(1); }
console.log('todo ok');
