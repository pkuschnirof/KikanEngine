// Helpers de encadenamiento ETL (NO es un plugin: no termina en .plugin.js, el cargador lo
// ignora; se importa desde etl_extract/transform/load). El ETL granular pasa el LOTE de filas
// por el CONTEXTO de la corrida para encadenar extract -> transform -> load sin volcar todo el
// arreglo por cfg. Mismo patron que resolve_price (que deja su snapshot en el contexto): una
// accion automatica no auto-mergea su salida, asi que cada paso persiste su lote el mismo.
// La clave de encadenado es configurable (cfg.into / cfg.from); default 'etl_rows'. ASCII puro.

// Lee el lote de entrada de un paso: cfg.rows explicito, si no el lote dejado en el contexto
// bajo cfg.from (o defaultKey). Devuelve SIEMPRE un arreglo.
export function readChainRows(cfg = {}, x = {}, defaultKey = 'etl_rows') {
  if (Array.isArray(cfg.rows)) return cfg.rows;
  const ctxKey = cfg.from || defaultKey;
  let ctx = null;
  if (x?.run?.id != null && typeof x.store?.get === 'function') {
    ctx = x.store.get('pipeline_runs', x.run.id)?.context || null;
  } else if (x?.run?.context) {
    ctx = x.run.context;
  }
  const v = ctx ? ctx[ctxKey] : null;
  return Array.isArray(v) ? v : [];
}

// Deja el lote de salida en el contexto de la corrida bajo `ctxKey` (para el paso siguiente).
// Sin corrida (uso directo del plugin / test) no persiste: el llamador usa el return.
export function writeChainRows(x = {}, ctxKey = 'etl_rows', rows = []) {
  if (x?.run?.id != null && typeof x.store?.update === 'function') {
    const run = x.store.get('pipeline_runs', x.run.id) || x.run;
    x.store.update('pipeline_runs', x.run.id, { context: { ...(run.context || {}), [ctxKey]: rows } });
  }
}
