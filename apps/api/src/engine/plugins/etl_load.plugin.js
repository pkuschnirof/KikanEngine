// etl_load: la L del ETL granular. Toma el lote transformado (cfg.rows, o el dejado en el
// contexto bajo cfg.from) y lo escribe en un conector DESTINO (upsert por cfg.target.key en
// catalog_products, etc.). dry_run devuelve cuanto cargaria sin escribir. Cero dano silencioso:
// conector inexistente o sin escritura -> ForgeError accionable, sin carga parcial. ASCII puro.
import { getConnector } from '../connectors/registry.js';
import { readChainRows } from './etlChain.js';
import { DomainError } from '../../domain/errors.js';

export const slug = 'etl_load';
export const meta = { group: 'integracion', title: 'ETL: cargar en un destino', guarded: false };

export async function handler(cfg, x) {
  const tgt = cfg.target || {};
  const target = getConnector(tgt.connector);
  if (!target) throw new DomainError('E_CONNECTOR_NOT_FOUND', 'Conector destino inexistente', `No hay un conector registrado con slug "${tgt.connector}".`, 'Revise /admin/etl/connectors por los conectores disponibles.', 400);
  if (typeof target.write !== 'function') throw new DomainError('E_CONNECTOR_NO_WRITE', 'Conector sin escritura', `El conector ${tgt.connector} no puede escribir.`, 'Elija un destino con capacidad de escritura.', 400);
  const rows = readChainRows(cfg, x);
  if (cfg.dry_run) return { dry_run: true, to_load: rows.length, sample: rows.slice(0, 5) };
  const load = await target.write(tgt, x, rows);
  return { loaded: rows.length, load };
}
