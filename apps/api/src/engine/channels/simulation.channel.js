// Canal SIMULACION: canal totalmente funcional en memoria, sin credenciales. Es el canal de
// pruebas y de demo local -- deja el saliente en `att_outbox` para que la consola/los tests
// verifiquen que la Mesa respondio de verdad (no finge). El mismo camino que usaran los canales
// reales, sin depender de una plataforma externa ni de HTTPS. ASCII puro.

export const slug = 'simulacion';
export const meta = { title: 'Simulacion (local)', group: 'mensajeria', direction: 'both', requires_credentials: false };

export function send(conversation, text, ctx = {}) {
  const store = ctx.store;
  const row = store.insert('att_outbox', {
    conversation_id: conversation.id,
    channel: 'simulacion',
    to: conversation.contact_external_id || null,
    text: String(text || ''),
    sent_at: new Date().toISOString(),
  });
  return { ok: true, external_id: `sim-${row.id}` };
}
