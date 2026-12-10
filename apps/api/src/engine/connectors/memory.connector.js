// Conector de MEMORIA: fuente/destino de filas en la propia config. Sirve para probar
// pipelines ETL sin credenciales ni IO externa (tests, demos, mapeos ad-hoc). read()
// devuelve cfg.rows; write() cuenta lo recibido (y lo devuelve si cfg.echo).
export const slug = 'memory';
export const meta = { title: 'Memoria (filas en config)', group: 'test', direction: 'both', requires_credentials: false };

export async function read(cfg) {
  return Array.isArray(cfg.rows) ? cfg.rows : [];
}

export async function write(cfg, x, rows) {
  return { written: rows.length, echo: cfg.echo ? rows : undefined };
}
