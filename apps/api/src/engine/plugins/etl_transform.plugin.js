// etl_transform: la T del ETL granular. Toma el lote de la fuente (cfg.rows, o el dejado en el
// contexto bajo cfg.from) y lo mapea con un MAPPING declarativo (domain/etl: from/to/type/const/
// default; columnas no mapeadas -> _extras candidatas a atributo). Deja el lote transformado en
// el contexto (cfg.into, default 'etl_rows') para que etl_load lo cargue. Mapping invalido ->
// ForgeError accionable, no transforma a medias. ASCII puro.
import { runTransform, validateMapping } from '../../domain/etl.js';
import { readChainRows, writeChainRows } from './etlChain.js';
import { DomainError } from '../../domain/errors.js';

export const slug = 'etl_transform';
export const meta = { group: 'integracion', title: 'ETL: transformar (mapeo de campos)', guarded: false };

export async function handler(cfg, x) {
  const mapping = cfg.mapping || { fields: [{ from: '*', to: '*' }] };
  const mv = validateMapping(mapping);
  if (!mv.ok) throw new DomainError(mv.code, mv.what, mv.why, mv.fix, 400);
  const input = readChainRows(cfg, x);
  const { rows, stats } = runTransform(input, mapping);
  const into = cfg.into || 'etl_rows';
  writeChainRows(x, into, rows);
  return { transformed: stats.out, extracted: stats.in, into, sample: rows.slice(0, 5) };
}
