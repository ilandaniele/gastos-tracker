// Lector de los mails de aviso de Itaú Uruguay (remitente comunicaciones@itau.com.uy). Función pura: recibe el asunto, el
// texto del mail y su fecha, y devuelve lo que se pudo leer o { tipo: 'sin_parsear' }. No toca D1 ni la red.
//
// Formatos conocidos (los números vienen con coma de miles y punto decimal: "1,186.55"):
//   débito       "Aviso de consumo aprobado con tarjeta de débito": "...Visa terminada en 4709 . Realizado en MERPAGO*RODO VIS3 Monto: 70.00 Pesos."
//   crédito      "Aviso de consumo aprobado con tarjeta de crédito": "...VISA nro. ***5013 Importe: 0.0 USD Comercio: AUDIBLE 888-2"
//   transferencia "Aviso transferencia realizada": "...cuenta ****6970 Importe: 534.00 URGP Cuenta destino: 0621355 Banco/Institución destino: ..."
//   pago tarjeta "Aviso de pago de tarjeta de credito": "...Visa terminada en 5013. Pago en pesos: 1,186.55 pesos Pago en dólares: 246.92 dólares"
// El cuerpo no trae fecha: se usa la del encabezado Date del mail.
//
// Dos cosas que hace el lector además de sacar los números:
//   1. sinCola() corta el pie del mail antes de leer nada. El aviso de crédito no dice "Si no fuiste tú" y seguía
//      de largo: el comercio terminaba siendo "CLOUDFLARE +1888 Además ingresando con tu documento y contraseña...".
//   2. concepto() convierte el descriptor de la tarjeta en el nombre corto que va al formulario:
//      "DLO*Cabify2650TPc5kVqVIS3" -> "Cabify", "AIRBNB * HMJXBNN5TB 416-2" -> "Airbnb", "1374/190 MOVIL CPATU VIS3" -> "Taxi".
//      Primero mira la tabla COMERCIOS (nombres tomados del historial de gastos, para que las reglas de categoría
//      los clasifiquen solas) y, si no está, limpia pasarela, referencias, teléfonos y ciudad, y capitaliza.

const MONEDAS = { pesos: 'UYU', peso: 'UYU', urgp: 'UYU', uyu: 'UYU', usd: 'USD', dolares: 'USD', dolar: 'USD', 'dólares': 'USD', 'dólar': 'USD', usdb: 'USD' };

const sinTildes = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export function aTexto(s) {
  return String(s == null ? '' : s)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ').trim()
    // Gmail convierte el HTML en texto con *negritas* de Markdown ("Importe: *10000.00* *USD*"). Se quitan solo los asteriscos
    // pegados a un borde de palabra; el de un comercio como "MERPAGO*RODO" queda entre letras y se conserva.
    .replace(/(^|\s)\*+(?=\S)/g, '$1').replace(/(\S)\*+(?=\s|$)/g, '$1');
}

// "1,186.55" -> 1186.55. Sin separador o con solo punto también.
export function numero(s) {
  const t = String(s == null ? '' : s).replace(/,/g, '').trim();
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

const moneda = (s) => MONEDAS[sinTildes(String(s || '').toLowerCase())] || MONEDAS[String(s || '').toLowerCase()] || null;

// Quita el ruido que la red agrega al final del comercio: "1316/1387/720 MOVIL(CVIS3" -> "MOVIL", "MERPAGO*RODO VIS3" -> "MERPAGO*RODO".
export function limpiarComercio(s) {
  let c = String(s || '').replace(/\s+/g, ' ').trim();
  c = c.replace(/\s*\(?C?VIS\d\b.*$/i, '').replace(/\(C?$/i, '');
  c = c.replace(/^\d+(\/\d+)*\s+/, '');
  return c.replace(/[\s.,;:]+$/, '').trim().slice(0, 80);
}

// Pie de página del mail: todo lo que viene después no es parte del aviso. El de crédito NO trae "Si no fuiste tú"
// y seguía de largo hasta el final ("Comercio: CLOUDFLARE +1888 Además ingresando con tu documento y..."), así que el
// comercio se llevaba medio mail puesto. Se corta el texto acá antes de leer nada.
const COLA = /\b(?:adem[aá]s\s+ingresando|si\s+no\s+(?:fuiste|lo\s+solicitaste|reconoc)|la\s+informaci[oó]n\s+contenida|the\s+information\s+contained|pod[eé]s\s+ver\s+el\s+detalle)/i;
export function sinCola(t) {
  const s = String(t == null ? '' : t);
  const i = s.search(COLA);
  return (i >= 0 ? s.slice(0, i) : s).replace(/[\s|#*]+$/, '').trim();
}

// Pasarelas que anteponen su marca al comercio real: "MERPAGO*RODO" -> "RODO", "DLO*UBER*RIDES" -> "UBER*RIDES".
const PASARELA = /^(?:merpago|mercadopago|mercado\s*pago|dlocal|dlo|paypal|pp|sq|square|ebanx|astropay|rapyd|paganza|fac|pagoutil|sumup|mp)\s*\*+\s*/i;
// Palabras que no aportan nada al concepto: ciudad del comercio, forma jurídica y la etiqueta de la pasarela.
const RELLENO = /\b(?:monte|mvd|montevideo|ury|dubli|dublin|irl|usa|llc|inc|corp|s\.?a\.?s?|ltda|srl|dlo|com|www)\b\.?/gi;

// Comercios conocidos: lo que aparece en el descriptor de la tarjeta -> el nombre tal como lo escribís vos en el
// formulario (sale de tu propio historial de gastos, así las reglas de categoría lo clasifican solo).
// Se evalúa en orden: la primera que coincide gana.
const COMERCIOS = [
  [/\bUBER\s*EATS\b/, 'Uber Eats'], [/\bUBER\b/, 'Uber'], [/\bCABIFY\b/, 'Cabify'],
  [/\bCPATU\b|\bMOVIL\b|\bRADIO\s*TAXI\b/, 'Taxi'],
  [/\bAIRBNB\b/, 'Airbnb'], [/\bBOOKING\b/, 'Booking'], [/\bCOLONIA\s*EX/, 'Colonia express'], [/\bBUQUEBUS\b/, 'Buquebus'],
  [/\bCLOUDFLARE\b/, 'Cloudflare'], [/\bGITHUB\b/, 'Github'], [/\bOPENAI\b|\bCHATGPT\b/, 'OpenAI'],
  [/\bANTHROPIC\b|\bCLAUDE\b/, 'Claude'], [/\bNETFLIX\b/, 'Netflix'], [/\bSPOTIFY\b/, 'Spotify'],
  [/\bAUDIBLE\b/, 'Audible'], [/\bAMZN\b|\bAMAZON\b/, 'Amazon'], [/\bFACEBK\b|\bFACEBOOK\b|\bMETA\s*PLATFORMS\b/, 'Facebook'],
  [/\bGOOGLE\b/, 'Google'], [/\bAPPLE\b|\bITUNES\b/, 'Apple'],
  [/\bMC\s*DONALD|\bMCDONALD/, 'McDonalds'], [/\bBURGER\s*KING\b/, 'Burger King'], [/\bPEDIDOS\s*YA\b|\bPEDIDOSYA\b/, 'Pedidosya'],
  [/\bDISCO\b/, 'Disco'], [/\bDEVOTO\b/, 'Devoto'], [/\bTIENDA\s*INGLESA\b/, 'Tienda inglesa'], [/\bTATA\b/, 'Tata'],
  [/\bFARMASHOP\b/, 'Farmashop'], [/\bSAN\s*ROQUE\b/, 'San Roque'],
  [/\bREDTICKETS?\b/, 'Redtickets'], [/\bRODO\b/, 'Bar Rodo'], [/\bMANANTIALES\b/, 'Manantiales point'], [/\bFARRA\b/, 'Farra'],
  [/\bANTEL\b/, 'Antel'], [/\bANCAP\b/, 'Ancap'], [/\bABITAB\b/, 'Abitab'], [/\bREDPAGOS\b/, 'Redpagos']
];

// "HMJXBNN5TB" / "2PXN2GNA74": referencia de la operación, letras y números mezclados. No es el nombre del comercio.
const esReferencia = (p) => p.length >= 6 && /\d/.test(p) && /[A-Za-z]/.test(p);
// "ZOUT" -> "Zout", pero una sigla corta ("STM", "BCU") se deja como está. Lo que ya viene en minúsculas no se toca.
const capitalizar = (p) => (p.length > 3 && p === p.toUpperCase() && /[A-ZÁÉÍÓÚÑ]/.test(p) ? p.charAt(0) + p.slice(1).toLowerCase() : p);

// Descriptor crudo de la tarjeta -> concepto corto para el campo de arriba del formulario.
// "AIRBNB * HMJXBNN5TB 416-2" -> "Airbnb"; "ZOUT TECH LLC 54911" -> "Zout Tech"; "1374/190 MOVIL CPATU VIS3" -> "Taxi".
export function concepto(s) {
  const limpio = limpiarComercio(s).replace(PASARELA, '');
  const clave = sinTildes(limpio).toUpperCase();
  for (const [re, nombre] of COMERCIOS) if (re.test(clave)) return nombre;
  const partes = limpio
    .replace(/\*+/g, ' ')              // lo que quede de la pasarela
    .replace(RELLENO, ' ')
    .replace(/\+?\d[\d.\-/]{2,}/g, ' ') // teléfonos y códigos: "+1888", "416-2", "778/3288"
    .split(/\s+/)
    .filter((p) => p && !esReferencia(p) && !/^[\d.\-/]+$/.test(p));
  const texto = partes.map(capitalizar).join(' ').replace(/[\s.,;:\-]+$/, '').trim();
  return (texto || limpio).slice(0, 40);
}

// Fecha local YYYY-MM-DD de un encabezado Date (RFC 2822 o ISO) en la zona dada.
export function fechaLocal(fecha, tz) {
  const d = new Date(fecha);
  if (isNaN(d.getTime())) return null;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'America/Montevideo', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return p.year + '-' + p.month + '-' + p.day;
}

const ultimos4 = (s) => { const m = /(?:terminada en|nro\.?|cuenta)\s*\**\s*(\d{4})\b/i.exec(s); return m ? m[1] : null; };

// Número en formato uruguayo: "1.234,56" -> 1234.56, "52,00" -> 52. Un solo punto con 2 decimales ("52.00") también vale.
export function numeroUY(s) {
  const t = String(s == null ? '' : s).replace(/\s/g, '');
  if (!t) return null;
  let n;
  if (t.includes(',')) n = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) n = t.replace(/\./g, '');
  else n = t;
  if (!/^\d+(\.\d+)?$/.test(n)) return null;
  const v = Number(n);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
}

// Aviso de compra de OCA (tarjeta de crédito OCA). SIN VERIFICAR CONTRA UN MAIL REAL: se activó el aviso en el panel de OCA y
// todavía no llegó ninguno. Solo acepta un monto y un comercio con etiqueta explícita ("Importe/Monto", "Comercio/Establecimiento");
// si no los encuentra devuelve sin_parsear en vez de adivinar. Ajustar con el primer mail real.
export function leerMailOca({ asunto, texto, fecha, tz }) {
  const t = sinCola(aTexto(texto));
  const base = { asunto: String(asunto || '').slice(0, 120), fecha: fechaLocal(fecha, tz), banco: 'OCA' };
  const nada = { ...base, tipo: 'sin_parsear' };
  const m = /(?:importe|monto)\s*(?:de la compra)?:?\s*(u\$s|us\$|usd|uyu|\$)?\s*([\d][\d.,]*)\s*(u\$s|us\$|usd|uyu|pesos|d[oó]lares|\$)?/i.exec(t);
  const monto = m ? numeroUY(m[2]) : null;
  if (monto == null) return nada;
  const sig = sinTildes(String((m[1] || m[3] || '')).toLowerCase());
  const mon = /^(u\$s|us\$|usd|dolares)$/.test(sig) ? 'USD' : 'UYU';
  const c = /(?:comercio|establecimiento):?\s*(.+?)(?:\s+(?:importe|monto|fecha|hora|tarjeta|si no)\b|$)/i.exec(t);
  if (!c) return nada;
  return { ...base, tipo: 'credito', comercio: concepto(c[1]), monto, moneda: mon, ultimos4: ultimos4(t), descartable: monto === 0 };
}

export function leerMailItau({ asunto, texto, fecha, tz }) {
  const subj = sinTildes(String(asunto || '')).toLowerCase();
  const t = sinCola(aTexto(texto));
  const base = { asunto: String(asunto || '').slice(0, 120), fecha: fechaLocal(fecha, tz) };
  const nada = { ...base, tipo: 'sin_parsear' };

  if (/pago de tarjeta/.test(subj)) {
    const p = /pago en pesos:?\s*([\d.,]+)/i.exec(t), d = /pago en d[oó]lares:?\s*([\d.,]+)/i.exec(t);
    const pesos = p ? numero(p[1]) : null, dolares = d ? numero(d[1]) : null;
    if (pesos == null && dolares == null) return nada;
    return { ...base, tipo: 'pago_tarjeta', comercio: 'Pago de tarjeta', pesos: pesos || 0, dolares: dolares || 0, ultimos4: ultimos4(t) };
  }
  if (/transferencia/.test(subj)) {
    const m = /importe:?\s*([\d.,]+)\s*([A-Za-z]{3,4})/i.exec(t);
    const monto = m ? numero(m[1]) : null, mon = m ? moneda(m[2]) : null;
    if (monto == null || !mon) return nada;
    const dest = /banco\s*\/\s*instituci[oó]n destino:?\s*(.+?)(?:\s+(?:si no|adem[aá]s|importe|cuenta|fecha|$)|$)/i.exec(t);
    const cta = /cuenta destino:?\s*(\S+)/i.exec(t);
    const comercio = dest ? dest[1].trim() : (cta ? 'Cuenta ' + cta[1] : 'Transferencia');
    return { ...base, tipo: 'transferencia', comercio: comercio.slice(0, 80), monto, moneda: mon, ultimos4: ultimos4(t) };
  }
  if (/consumo aprobado/.test(subj)) {
    const credito = /credito/.test(subj);
    if (credito) {
      const m = /importe:?\s*([\d.,]+)\s*([A-Za-z]{3,4})\s*comercio:?\s*(.+?)(?:\s+(?:si no|adem[aá]s|fecha|hora|tarjeta|importe)\b|$)/i.exec(t);
      const monto = m ? numero(m[1]) : null, mon = m ? moneda(m[2]) : null;
      if (monto == null || !mon) return nada;
      // Importe 0: la tarjeta verificó el comercio (suscripciones, alta de un servicio). No es un gasto.
      return { ...base, tipo: 'credito', comercio: concepto(m[3]), monto, moneda: mon, ultimos4: ultimos4(t), descartable: monto === 0 };
    }
    const m = /realizado en\s+(.+?)\s+monto:?\s*([\d.,]+)\s*([A-Za-z]+)/i.exec(t);
    const monto = m ? numero(m[2]) : null, mon = m ? moneda(m[3]) : null;
    if (monto == null || !mon) return nada;
    return { ...base, tipo: 'debito', comercio: concepto(m[1]), monto, moneda: mon, ultimos4: ultimos4(t), descartable: monto === 0 };
  }
  return nada;
}
