-- Deudas con personas (mamá, amigos...). Una fila por movimiento, con signo:
--   monto > 0 = lo que yo debo sube (le debo / me prestó / me pagó lo que me debía)
--   monto < 0 = lo que yo debo baja (le pagué / le presté / un gasto que anula deuda)
-- El saldo de una persona es la suma de sus movimientos por moneda (positivo = le debo, negativo = me debe).
-- tipo: debo | pague | preste | mepago (cargados a mano) | gasto_debo | gasto_anula (nacen de un gasto: expense_id).
-- Un movimiento ligado a un gasto se edita y se borra desde el gasto.
CREATE TABLE IF NOT EXISTS deudas (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id  TEXT NOT NULL DEFAULT 'ilan',
  persona    TEXT NOT NULL,
  fecha      TEXT NOT NULL,
  monto      REAL NOT NULL,
  moneda     TEXT NOT NULL,
  tipo       TEXT NOT NULL,
  expense_id INTEGER,
  nota       TEXT,
  creado     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_deudas_persona ON deudas (tenant_id, persona);
CREATE INDEX IF NOT EXISTS idx_deudas_gasto ON deudas (tenant_id, expense_id);

-- El módulo nace en D1: sin esto las escrituras se rechazarían y el sync intentaría llamar a Apps Script.
INSERT INTO settings (tenant_id, clave, valor) VALUES ('ilan', 'fuente_deudas', 'd1')
  ON CONFLICT (tenant_id, clave) DO UPDATE SET valor = excluded.valor;
