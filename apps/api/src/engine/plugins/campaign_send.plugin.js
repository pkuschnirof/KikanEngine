// campaign_send: accion de campana. Toma la DOCUMENTACION a enviar desde el directorio de su
// FUNCION (encuestas / informacion / promociones), la resuelve por slug, y envia a una LISTA de
// afiliados por el CANAL elegido. Reutiliza el fan-out ROBUSTO de send_message (dedupe por
// external_id, cap con reporte de dropped, envio por destinatario con try/catch -> no finge,
// dry_run), de modo que hay UNA sola implementacion de envio (SQ 7: simetria, cero duplicacion).
// Cada envio abre/usa la conversacion del afiliado en la Mesa de Atencion -> la respuesta del
// afiliado entra al circuito de la Mesa con el contexto de que lo estamos contactando y cual fue
// el ultimo mensaje del canal. ASCII puro. Framework agnostico.
import { handler as sendMessage } from './send_message.plugin.js';
import { getCampaignDoc, isCampaignFunction } from '../../config/campaignDocs.js';
import { DomainError } from '../../domain/errors.js';

export const slug = 'campaign_send';
export const meta = { group: 'mensajeria', title: 'Enviar campana (documento por funcion)', guarded: false };

export async function handler(cfg = {}, x = {}) {
  const fn = cfg.function;
  if (!isCampaignFunction(fn)) {
    throw new DomainError('E_CAMPAIGN_FUNCTION', `Funcion de campana invalida: ${fn}`,
      'La accion de campana necesita una funcion valida (carpeta de documentos).',
      'Use function: encuestas | informacion | promociones.', 400);
  }
  const doc = getCampaignDoc(fn, cfg.document);
  if (!doc) {
    throw new DomainError('E_CAMPAIGN_DOC_NOT_FOUND', `Documento '${cfg.document}' inexistente en ${fn}`,
      'No hay un documento con ese slug en el directorio de la funcion.',
      `Cargue el documento en definitions/campaigns/${fn}/ o elija otro.`, 404);
  }

  // Arma la config de envio a partir del documento + los parametros de la campana. El subject
  // explicito de la campana pisa el del documento; la plantilla del documento habilita el envio
  // por WhatsApp fuera de la ventana de 24hs (contacto proactivo). refs.campaign_id (la agenda que
  // disparo el envio, via {trigger.schedule_id}) viaja en el saliente -> el modulo de analitica de
  // campanas (campaignResponses.js) lo usa para enlazar cada respuesta del afiliado con SU campana,
  // sin tabla nueva (SQ 7: la clave del contrato es refs.campaign_id, productor y consumidor).
  const sendCfg = {
    channel: cfg.channel,
    recipients: cfg.recipients,
    recipients_from: cfg.recipients_from,
    text: doc.body,
    subject: cfg.subject || doc.subject,
    max_recipients: cfg.max_recipients,
    dry_run: cfg.dry_run,
    intent: `campania_${fn}`,
    refs: { campaign_id: cfg.campaign_id != null ? Number(cfg.campaign_id) || cfg.campaign_id : null, function: fn, document: doc.slug },
  };
  if (Array.isArray(doc.attachments) && doc.attachments.length) sendCfg.attachments = doc.attachments;
  if (doc.template && doc.template.name) sendCfg.template = doc.template;

  const res = await sendMessage(sendCfg, x);
  return { function: fn, document: doc.slug, ...res };
}
