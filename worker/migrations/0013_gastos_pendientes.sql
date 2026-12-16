-- Gastos pendientes: avisos del banco (mails de Itaú reenviados) que esperan que el usuario los complete.
-- Un mail crea una fila acá y NO toca `expenses`: el gasto recién entra al mes cuando el usuario lo guarda desde el formulario.
-- No se guarda el cuerpo del mail, solo lo que se pudo leer de él.
--   mensaje: Message-ID del mail (único por cuenta: un reintento del webhook no duplica).
--   estado:  pendiente | confirmado | descartado | sin_parsear
--   tipo:    debito | credito | transferencia | pago_tarjeta | otro
--   fecha:   YYYY-MM-DD del encabezado Date del mail (el cuerpo no trae fecha), en la zona de la cuenta.
--   pesos / dolares: solo en pago_tarjeta (el mail trae las dos mitades del pago).
CREATE TABLE IF NOT EXISTS gastos_pendientes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id   TEXT NOT NULL,
  mensaje     TEXT NOT NULL,
  estado      TEXT NOT NULL DEFAULT 'pendiente',
  tipo        TEXT NOT NULL DEFAULT 'otro',
  fecha       TEXT,
  comercio    TEXT,
  monto       REAL,
  moneda      TEXT,
  medio       TEXT,
  ultimos4    TEXT,
  pesos       REAL,
  dolares     REAL,
  asunto      TEXT,
  creado      INTEGER NOT NULL,
  recordado   INTEGER,
  UNIQUE (tenant_id, mensaje)
);
CREATE INDEX IF NOT EXISTS idx_gastos_pendientes_estado ON gastos_pendientes (tenant_id, estado, creado);
