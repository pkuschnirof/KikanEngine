// etl_extract: la E del ETL granular. Lee de un conector FUENTE y deja el lote crudo en el
// contexto de la corrida (cfg.into, default 'etl_rows') para que etl_transform lo tome. Es la
// version encadenable del monolitico etl_sync: extract/transform/load como acciones separadas
// del kawa/sazanami (mas control y un menu de mapeo por paso). Cero dano silencioso: conector
// inexistente o sin lectura -> ForgeError accionable. ASCII puro.
import { getConnector } from '../connectors/registry.js';
import { writeChainRows } from './etlChain.js';
import { DomainError } from '../../domain/errors.js';

export const slug = 'etl_extract';
export const meta = { group: 'integracion', title: 'ETL: extraer de una fuente', guarded: false };

export async function handler(cfg, x) {
  const src = cfg.source || {};
  const source = getConnector(src.connector);
  if (!source) throw new DomainError('E_CONNECTOR_NOT_FOUND', 'Conector fuente inexistente', `No hay un conector registrado con slug "${src.connector}".`, 'Revise /admin/etl/connectors por los conectores disponibles.', 400);
  if (typeof source.read !== 'function') throw new DomainError('E_CONNECTOR_NO_READ', 'Conector sin lectura', `El conector ${src.connector} no puede leer.`, 'Elija una fuente con capacidad de lectura.', 400);
  const raw = await source.read(src, x);
  const rows = Array.isArray(raw) ? raw : [];
  const into = cfg.into || 'etl_rows';
  writeChainRows(x, into, rows);
  return { extracted: rows.length, into, sample: rows.slice(0, 5) };
}
