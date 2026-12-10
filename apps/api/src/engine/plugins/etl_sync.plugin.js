// etl_sync: una accion ETL completa (Extract -> Transform -> Load) encadenable en un kawa o
// sazanami. Lee de un conector FUENTE, mapea con un mapping declarativo (domain/etl) y escribe
// en un conector DESTINO. Agnostico: fuente, mapping y destino vienen en la config de la tarea
// (el "menu de configuracion agil"). Es el mismo modelo drop-in que el resto de los plugins.
//
// config: {
//   source: { connector: 'memory'|'catalog_products'|..., rows?, ...opts },
//   mapping: { fields:[{from,to,type?,const?,default?}], attributes_from_unmapped? },
//   target: { connector: 'catalog_products'|'memory'|..., key?, ...opts },
//   dry_run?: true   // corre extract+transform y devuelve preview SIN escribir
// }
// Cero dano silencioso: conector/mapping invalidos -> ForgeError accionable, no escritura parcial.
import { getConnector } from '../connectors/registry.js';
import { runTransform, validateMapping } from '../../domain/etl.js';
import { DomainError } from '../../domain/errors.js';

export const slug = 'etl_sync';
export const meta = { group: 'integracion', title: 'ETL: extraer, transformar y cargar', guarded: false };

export async function handler(cfg, x) {
  const src = cfg.source || {};
  const tgt = cfg.target || {};
  const source = getConnector(src.connector);
  if (!source) throw notFound('fuente', src.connector);
  if (typeof source.read !== 'function') throw new DomainError('E_CONNECTOR_NO_READ', 'Conector sin lectura', `El conector ${src.connector} no puede leer.`, 'Elija una fuente con capacidad de lectura.', 400);

  const mapping = cfg.mapping || { fields: [{ from: '*', to: '*' }] };
  const mv = validateMapping(mapping);
  if (!mv.ok) throw new DomainError(mv.code, mv.what, mv.why, mv.fix, 400);

  // Extract
  const raw = await source.read(src, x);
  // Transform
  const { rows, stats } = runTransform(Array.isArray(raw) ? raw : [], mapping);

  if (cfg.dry_run) {
    return { dry_run: true, extracted: stats.in, transformed: stats.out, sample: rows.slice(0, 5) };
  }

  // Load
  const target = getConnector(tgt.connector);
  if (!target) throw notFound('destino', tgt.connector);
  if (typeof target.write !== 'function') throw new DomainError('E_CONNECTOR_NO_WRITE', 'Conector sin escritura', `El conector ${tgt.connector} no puede escribir.`, 'Elija un destino con capacidad de escritura.', 400);
  const load = await target.write(tgt, x, rows);
  return { extracted: stats.in, transformed: stats.out, load };
}

function notFound(role, slugName) {
  return new DomainError('E_CONNECTOR_NOT_FOUND', `Conector ${role} inexistente`, `No hay un conector registrado con slug "${slugName}".`, 'Revise /admin/etl/connectors por los conectores disponibles.', 400);
}
