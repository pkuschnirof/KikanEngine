// Conectores EXTERNOS prioritarios, registrados como cascaron CREDENCIAL-GATED. Existen en
// la paleta (para armar pipelines ETL ya), pero read/write fallan con un error accionable
// hasta cargar credenciales -- NO fingen exito (SQ 0.3, cero dano silencioso). Cuando aterrice
// cada integracion, se reemplaza su read/write por la implementacion real (misma interfaz).
// Se registran en bulk via `connectors[]`. ASCII puro.
import { DomainError } from '../../domain/errors.js';

function gated(slug) {
  return async () => {
    throw new DomainError(
      'E_CONNECTOR_NOT_CONFIGURED',
      `Conector ${slug} sin credenciales`,
      `El conector ${slug} esta declarado pero todavia no tiene credenciales/implementacion real.`,
      'Cargue las credenciales del conector (por env/vault) y habilite su implementacion antes de usarlo en un pipeline productivo.',
      501,
    );
  };
}

// Tenant priority: Google Sheets (planillas), AFIP (facturacion), Mercado Libre
// (marketplace), y los canales de mensajeria (email / WABA) del track omnicanal.
const EXTERNAL = [
  { slug: 'google_sheets', title: 'Google Sheets / CSV', group: 'planillas', direction: 'both' },
  { slug: 'afip', title: 'AFIP / ARCA', group: 'fiscal', direction: 'both' },
  { slug: 'mercadolibre', title: 'Mercado Libre', group: 'marketplace', direction: 'both' },
  { slug: 'email', title: 'Email (SMTP/IMAP)', group: 'mensajeria', direction: 'both' },
  { slug: 'whatsapp_waba', title: 'WhatsApp Business (WABA)', group: 'mensajeria', direction: 'both' },
];

export const connectors = EXTERNAL.map((c) => ({
  slug: c.slug,
  meta: { title: c.title, group: c.group, direction: c.direction, requires_credentials: true },
  read: gated(c.slug),
  write: gated(c.slug),
}));
