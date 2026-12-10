// Canales EXTERNOS de la Mesa de Atencion, registrados como cascaron CREDENCIAL-GATED. Existen
// en el catalogo (para configurar la Mesa ya) pero su `send` falla con un error accionable hasta
// cargar credenciales/implementacion real -- NO fingen envio (SQ 0.3, cero dano silencioso).
// WhatsApp/Instagram/Messenger son plataforma Meta: comparten webhook y envio, asi que una vez
// aterrizado WABA, sumar IG/Messenger es barato. Email entra como un canal mas. Cuando aterrice
// cada canal, se reemplaza su send/normalize por la implementacion real (misma interfaz).
// The first real channel is a tenant WABA account (Phase 3). ASCII puro.
import { DomainError } from '../../domain/errors.js';
import { normalizeMetaMessagingEvent } from './metaMessaging.js';

function gatedSend(slug) {
  return () => {
    throw new DomainError(
      'E_CHANNEL_NOT_CONFIGURED',
      `Canal ${slug} sin credenciales`,
      `El canal ${slug} esta declarado pero todavia no tiene credenciales/implementacion real.`,
      'Cargue las credenciales del canal (por env/vault) y habilite su implementacion antes de usarlo en produccion.',
      501,
    );
  };
}

// email y whatsapp_waba tienen canal REAL propio (email.channel.js / whatsapp_waba.channel.js),
// credencial-gated por config/channels. Aca quedan solo los que todavia son cascaron: IG/Messenger
// comparten transporte Meta con WABA (se aterrizan reusando su canal cuando haya credenciales).
const EXTERNAL = [
  { slug: 'instagram', title: 'Instagram Direct', group: 'meta' },
  { slug: 'messenger', title: 'Facebook Messenger', group: 'meta' },
];

export const channels = EXTERNAL.map((c) => ({
  slug: c.slug,
  meta: { title: c.title, group: c.group, direction: 'both', requires_credentials: true, configured: false },
  // El INBOUND (recibir un DM) no necesita credenciales de envio -- ya se puede normalizar el
  // webhook real de Meta (comparten formato Messenger/Instagram, ver metaMessaging.js). El
  // OUTBOUND (send) sigue gated hasta cargar el Page Access Token real.
  normalize: normalizeMetaMessagingEvent,
  send: gatedSend(c.slug),
}));
