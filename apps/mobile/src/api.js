// Cliente HTTP de la app movil contra el motor kawa/sazanami. Mismo contrato que
// la consola web. AUD-SEC-01: la identidad viaja como token de sesion firmado
// (Authorization: Bearer, emitido por POST /api/auth/login), ya no como header libre.
// Degrada con gracia: si la API esta caida las funciones lanzan un Error con .offline = true.
const BASE = '/api';

function currentProfile() {
  try {
    const raw = localStorage.getItem('yujin.profile');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function request(path, options = {}) {
  const profile = currentProfile();
  let res;
  try {
    res = await fetch(BASE + path, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(profile?.token ? { Authorization: `Bearer ${profile.token}` } : {}),
        ...(options.headers || {}),
      },
    });
  } catch (e) {
    const err = new Error('API no disponible');
    err.offline = true;
    err.cause = e;
    throw err;
  }
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const err = new Error(data?.error?.what || 'Error de la API');
    err.status = res.status;
    err.body = data;
    if (res.status === 401 && data?.error?.code !== 'E_LOGIN_FAILED') err.sessionExpired = true;
    throw err;
  }
  return data;
}

// Idempotencia por operacion: si el celular reintenta por mala senal, el server
// no duplica el movimiento (ver ledger append-only). Se usa un id por captura.
function idemKey() {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  } catch {
    // fallback abajo
  }
  return 'k-' + Date.now() + '-' + Math.round(Math.random() * 1e9);
}

export const api = {
  idemKey,
  // Capabilities + visibilidad de dominios del perfil actual: gatea que operaciones se
  // OFRECEN en la cola del celular (matriz mobile + dominios). Mismo contrato que la consola.
  myCapabilities: () => request('/me/capabilities'),
  // Cola de trabajo UNIFICADA del perfil, filtrada a la superficie del celular. Es la MISMA
  // cola que ve la consola de escritorio (aca con surface='mobile'): una sola verdad, sin dos
  // bandejas que se desincronicen. El motor la llena via enqueue_task; aca solo leemos.
  worklist: (surface = 'mobile') => request('/me/worklist?surface=' + encodeURIComponent(surface)),
  // Bandeja legacy (intents + approvals separados). Se conserva por compatibilidad; la app
  // opera sobre worklist(). NO usar para pintar la cola.
  inbox: () => request('/mobile/inbox'),
  // Resolver un codigo de barras -> producto + presentacion + unidades base por lectura.
  // Es el barrido codigo->producto: sin esto el escaneo solo captura texto suelto.
  resolveBarcode: (code) => request('/resolve?barcode=' + encodeURIComponent(code)),
  // Tomar (adjudicar) un item: el primero que la toma manda. 409 E_ALREADY_CLAIMED si la
  // tomo otro usuario del perfil. Se toma al ABRIR la operacion en el celular.
  claimWorkItem: (id) => request('/worklist/' + id + '/claim', { method: 'POST' }),
  // Liberar una tarea tomada (al cancelar la operacion vuelve al pool).
  releaseWorkItem: (id) => request('/worklist/' + id + '/release', { method: 'POST' }),
  // Usuarios de un perfil (selector "quien sos" del login): identidad individual sin secretos.
  identityUsers: (profileSlug) => request('/identity/users?profile=' + encodeURIComponent(profileSlug)),
  authUsers: () => request('/auth/users'),
  login: (username, password) => request('/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
  // Completar un item de la cola (step manual: escaneo/firma/form): el motor valida
  // (validate_task) y avanza la corrida. Idempotente por x-idempotency-key (mala senal).
  completeWorkItem: (id, result = {}, key = null) =>
    request('/worklist/' + id + '/complete', {
      method: 'POST',
      headers: key ? { 'x-idempotency-key': key } : {},
      body: JSON.stringify({ result }),
    }),
  // Contexto de decision de una aprobacion (bloques que arma el plugin approval_view):
  // la info necesaria para decidir dentro de la pantalla, sin ir a buscarla.
  approvalContext: (id) => request('/approvals/' + id + '/context'),
  // Decidir una aprobacion (Gerente). Contrato: decision = 'approve' | 'reject'.
  decideApproval: (id, decision, reason = null) =>
    request('/approvals/' + id + '/decide', {
      method: 'POST',
      body: JSON.stringify({ decision, reason }),
    }),

  // ---- Mesa de Atencion omnicanal (bandeja de chat en el celular) ----
  // Misma bandeja que la consola: el REP ve las conversaciones que le rutea su cartera; el
  // Coordinador ve toda. Responder sale por el canal de origen. El server filtra por perfil+user.
  attentionConversations: (status) => request('/attention/conversations' + (status ? '?status=' + encodeURIComponent(status) : '')),
  attentionUnread: () => request('/attention/unread'),
  attentionConversation: (id) => request('/attention/conversations/' + id),
  attentionConversationCampaign: (id) => request('/attention/conversations/' + id + '/campaign'),
  attentionReply: (id, text) => request('/attention/conversations/' + id + '/reply', { method: 'POST', body: JSON.stringify({ text }) }),
  attentionClose: (id) => request('/attention/conversations/' + id + '/close', { method: 'POST' }),
  // Ruteo manual a un REP (Coordinador) + historial completo del afiliado (incluye respuestas IA).
  attentionAssign: (id, userId) => request('/attention/conversations/' + id + '/assign', { method: 'POST', body: JSON.stringify({ user_id: userId }) }),
  attentionPools: () => request('/attention/pools'),
  attentionContactHistory: (id) => request('/attention/contacts/' + id + '/history'),
};
