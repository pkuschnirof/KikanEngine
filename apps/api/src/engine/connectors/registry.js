// Registro de CONECTORES de integracion (fuentes y destinos de datos para el ETL).
// Un conector expone read(cfg, x) y/o write(cfg, x, rows). El motor los carga drop-in
// (ver index.js). Es el mismo patron agnostico que los plugins de accion: agregar un
// conector = soltar un archivo. Los externos (Sheets/AFIP/MeLi/email/WABA) se registran
// como cascaron credencial-gated hasta tener credenciales -- honesto, no fingen. ASCII puro.
const CONNECTORS = new Map();

export function registerConnector(def) {
  if (!def || !def.slug) return false;
  CONNECTORS.set(def.slug, def);
  return true;
}

export function getConnector(slug) {
  return CONNECTORS.get(slug) || null;
}

export function clearConnectors() {
  CONNECTORS.clear();
}

// Vista para la UI / descubrimiento: que conectores hay y que pueden hacer.
export function listConnectors() {
  return [...CONNECTORS.values()].map((c) => ({
    slug: c.slug,
    title: (c.meta && c.meta.title) || c.slug,
    group: (c.meta && c.meta.group) || 'otros',
    direction: (c.meta && c.meta.direction) || 'both',
    requires_credentials: !!(c.meta && c.meta.requires_credentials),
    can_read: typeof c.read === 'function',
    can_write: typeof c.write === 'function',
    implemented: !(c.meta && c.meta.requires_credentials) && (typeof c.read === 'function' || typeof c.write === 'function'),
  }));
}
