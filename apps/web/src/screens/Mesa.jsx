import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { loadProfile, isAdmin } from '../profiles.js';
import { t } from '../i18n/index.js';
import { requestNotificationPermission, notificationPermission } from '../notify.js';

// Mesa de Atencion omnicanal: un INBOX puro estilo WhatsApp/Telegram. Dos paneles: la LISTA de
// conversaciones (izq) y el HILO de la conversacion abierta (der). NADA de config mezclada en la
// pantalla: todas las herramientas (Afiliados/historial, Simular entrante, Estado y politica,
// Activar avisos, Refrescar) viven detras del menu de 3 puntitos (kebab) y abren como overlay.
// Es un artefacto ad-hoc (NO un kawa por mensaje): el chat lo maneja la Mesa; un kawa (Venta/
// Postventa) se dispara SOLO ante intencion transaccional. El REP ve las conversaciones que le
// rutea su cartera (pool) + las sin asignar; el Coordinador ve toda y rutea/reasigna. Salida
// SIEMPRE por el canal de origen.

// Perfiles que SUPERVISAN toda la bandeja (ven todo y pueden reasignar). Espejo de domain/pools.js.
const SUPERVISOR_SLUGS = ['administrador', 'coordinador_atencion', 'coordinador_comercial', 'gerente_comercial'];

// Estado de una conversacion -> etiqueta (render via t(map[...]); valores en EXTRAS del extractor).
const STATUS_LABEL = {
  open: 'En curso (bot)', hitl: 'Sin atender', attended: 'Atendida', closed: 'Cerrada',
};
const INTENT_LABEL = {
  saludo: 'Saludo', info: 'Consulta informativa', cuenta: 'Consulta de cuenta',
  transaccion: 'Transaccion', handoff: 'Pide un humano',
  campania_encuestas: 'Campana: encuesta', campania_informacion: 'Campana: informacion',
  campania_promociones: 'Campana: promocion',
};
// Autor de cada mensaje del hilo (render via t(map[...]); valores en EXTRAS del extractor).
const AUTHOR_LABEL = { customer: 'Cliente', bot: 'Bot (IA)', agent: 'Agente' };
// Por que se derivo a esta cola (fail-closed): motivo legible para el agente.
const REASON_LABEL = {
  auto_response_off: 'Auto-respuesta apagada', handoff: 'El cliente pidio un humano',
  low_confidence: 'Baja confianza en la intencion', auto_info_off: 'Consultas informativas sin auto-respuesta',
  no_evidence: 'Sin evidencia en el conocimiento', account_needs_human: 'Consulta de cuenta requiere un humano',
  identity_unverified: 'Identidad del cliente no verificada', transaction_needs_human: 'Transaccion requiere un humano',
  kawa_dispatch_failed: 'No se pudo iniciar el circuito', transaction_in_progress: 'Transaccion en curso (circuito iniciado)',
  unhandled_intent: 'Intencion no resuelta', audio_not_transcribed: 'Audio sin transcribir',
  telephony_handoff: 'Pidio un asesor por telefono', telephony_no_speech: 'No se reconocio una respuesta por voz',
  telephony_auto_info_off: 'Auto-respuesta por voz apagada', telephony_low_confidence_or_not_info: 'Baja confianza o consulta compleja por telefono',
  telephony_no_evidence: 'Sin evidencia en el conocimiento para responder por telefono', telephony_max_turns: 'Limite de intercambios de voz alcanzado',
  telephony_no_gather_response: 'No respondio al menu telefonico', telephony_recording_ready: 'Grabacion de la llamada lista para revisar',
};
// Filtros de la bandeja (por estado).
const FILTERS = [
  { key: '', label: 'Todas' },
  { key: 'hitl', label: 'Sin atender' },
  { key: 'open', label: 'En curso' },
  { key: 'attended', label: 'Atendidas' },
  { key: 'closed', label: 'Cerradas' },
];

const hhmm = (iso) => (iso && typeof iso === 'string' ? iso.slice(11, 16) : '');
const ymd = (iso) => (iso && typeof iso === 'string' ? iso.slice(0, 10) : '');
function initials(s) {
  const str = String(s || '?').replace(/^\+/, '').trim();
  const parts = str.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return str.slice(0, 2).toUpperCase();
}

export default function Mesa() {
  const me = loadProfile();
  const admin = isAdmin(me);
  const supervisor = admin || SUPERVISOR_SLUGS.includes(me?.slug);
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [convs, setConvs] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [conv, setConv] = useState(null);       // detalle (con messages)
  const [reply, setReply] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  // Trazabilidad de origen "Campanas": por cada mensaje saliente de una campana en la conversacion
  // abierta, el documento enviado + la respuesta ya parseada (si es encuesta de puntos fijos).
  const [campaignRows, setCampaignRows] = useState([]);
  const [campaignDoc, setCampaignDoc] = useState(null); // documento en el modal "Ver documento"

  // Menu de 3 puntitos (dropdown) + overlay activo abierto desde el (afiliados|simular|politica).
  const [menuOpen, setMenuOpen] = useState(false);
  const [overlay, setOverlay] = useState(null);

  // Ruteo por cartera: REPs disponibles (para reasignar) -- solo lo carga un supervisor.
  const [reps, setReps] = useState([]);

  // Afiliados + historial (incluye lo respondido por la IA).
  const [contacts, setContacts] = useState(null);
  const [contactQ, setContactQ] = useState('');
  const [history, setHistory] = useState(null);  // { contact, conversations, messages, counts }

  // Simulacion de entrante (demo/test sin credenciales) + estado (multibrain + canales + politica).
  const [status, setStatus] = useState(null);
  const [inChannel, setInChannel] = useState('simulacion');
  const [inFrom, setInFrom] = useState('');
  const [inText, setInText] = useState('');

  // Cuentas por canal (multi-cuenta) + motor de reglas de derivacion (admin, via el menu kebab).
  const [accounts, setAccounts] = useState(null);
  const [accForm, setAccForm] = useState({ slug: '', channel: 'whatsapp_waba', name: '', identity: '' });
  const [rules, setRules] = useState(null);
  const [rulesOpt, setRulesOpt] = useState({ fields: [], ops: [], target_kinds: [], reps: [], pools: [] });

  async function loadList(f = filter) {
    setError(null);
    try {
      const d = await api.attentionConversations(f || undefined);
      setConvs(d.data || []);
    } catch (e) {
      setConvs([]);
      setError(e.offline ? t('El motor no responde. Reintenta en unos segundos.') : (e.body?.error?.why || e.message || t('No se pudo cargar la bandeja')));
    }
  }
  useEffect(() => { loadList(filter);   }, [filter]);

  // Estado del permiso de avisos de escritorio (para ofrecer el boton de activacion una sola vez).
  const [notifPerm, setNotifPerm] = useState(notificationPermission());

  // Poll EN VIVO de la bandeja: con la consola abierta, la lista y el hilo abierto se refrescan
  // solos (los badges de no leidos se actualizan). El aviso sonoro + parpadeo lo dispara App
  // (poll global del total); aca solo mantenemos la vista viva.
  useEffect(() => {
    const h = setInterval(() => {
      loadList(filter);
      if (openId != null) {
        api.attentionConversation(openId).then((c) => setConv(c)).catch(() => {});
        api.attentionConversationCampaign(openId).then((d) => setCampaignRows(d.data || [])).catch(() => {});
      }
    }, 12000);
    return () => clearInterval(h);
    /* eslint-disable-next-line */
  }, [filter, openId]);

  async function enableDesktopNotify() {
    const p = await requestNotificationPermission();
    setNotifPerm(p);
  }

  useEffect(() => {
    if (!supervisor) return;
    let alive = true;
    api.attentionPools().then((d) => { if (alive) setReps(d.meta?.reps || []); }).catch(() => {});
    return () => { alive = false; };
  }, [supervisor]);

  // Estado (multibrain + canales + politica). Solo admin; si falla, no rompe la bandeja.
  useEffect(() => {
    if (!admin) return;
    let alive = true;
    api.admin.attentionStatus().then((d) => { if (alive) setStatus(d); }).catch(() => {});
    return () => { alive = false; };
  }, [admin]);

  async function loadContacts(q = contactQ) {
    setError(null);
    try { const d = await api.attentionContacts(q || undefined); setContacts(d.data || []); }
    catch (e) { setContacts([]); setError(e.body?.error?.why || e.message || t('No se pudo cargar la lista de afiliados')); }
  }

  async function openConv(id) {
    if (openId === id) { setOpenId(null); setConv(null); setCampaignRows([]); return; }
    setOpenId(id); setConv(null); setCampaignRows([]); setError(null);
    try { setConv(await api.attentionConversation(id)); }
    catch (e) { setError(e.body?.error?.why || e.message || t('No se pudo abrir la conversacion')); }
    api.attentionConversationCampaign(id).then((d) => setCampaignRows(d.data || [])).catch(() => setCampaignRows([]));
  }

  async function sendReply() {
    if (!conv || !reply.trim()) return;
    setBusy(true); setError(null);
    try {
      const updated = await api.attentionReply(conv.id, reply.trim());
      setConv(updated); setReply('');
      await loadList();
    } catch (e) {
      setError(e.body?.error?.why || e.message || t('No se pudo enviar la respuesta'));
    } finally { setBusy(false); }
  }

  async function closeConv() {
    if (!conv) return;
    setBusy(true); setError(null);
    try {
      await api.attentionClose(conv.id);
      const id = conv.id;
      setConv(await api.attentionConversation(id));
      await loadList();
    } catch (e) {
      setError(e.body?.error?.why || e.message || t('No se pudo cerrar la conversacion'));
    } finally { setBusy(false); }
  }

  // Ruteo manual: reasignar la conversacion abierta a un REP (supervisor).
  async function assignTo(userId) {
    if (!conv || !userId) return;
    setBusy(true); setError(null);
    try {
      const updated = await api.attentionAssign(conv.id, Number(userId));
      setConv(updated);
      await loadList();
    } catch (e) {
      setError(e.body?.error?.why || e.message || t('No se pudo rutear la conversacion'));
    } finally { setBusy(false); }
  }

  async function openHistory(contactId) {
    setError(null); setHistory('loading');
    try { setHistory(await api.attentionContactHistory(contactId)); }
    catch (e) { setHistory(null); setError(e.body?.error?.why || e.message || t('No se pudo abrir el historial')); }
  }

  async function simulateInbound() {
    if (!inFrom.trim() || !inText.trim()) return;
    setBusy(true); setError(null);
    try {
      const res = await api.attentionInbound({ channel: inChannel, from: inFrom.trim(), text: inText.trim() });
      setInText('');
      await loadList();
      if (res?.conversation_id) { setOverlay(null); setOpenId(res.conversation_id); setConv(await api.attentionConversation(res.conversation_id)); }
    } catch (e) {
      setError(e.body?.error?.why || e.message || t('No se pudo simular el mensaje entrante'));
    } finally { setBusy(false); }
  }

  async function savePolicy(patch) {
    setBusy(true); setError(null);
    try {
      const cfg = await api.admin.setAttentionConfig(patch);
      setStatus((s) => (s ? { ...s, config: cfg } : s));
    } catch (e) {
      setError(e.body?.error?.why || e.message || t('No se pudo guardar la politica'));
    } finally { setBusy(false); }
  }

  // --- Cuentas por canal (multi-cuenta): ABM ---
  async function loadAccounts() {
    setError(null);
    try { const d = await api.admin.attentionAccounts(); setAccounts(d.data || []); }
    catch (e) { setAccounts([]); setError(e.body?.error?.why || e.message || t('No se pudieron cargar las cuentas')); }
  }
  async function saveAccount() {
    if (!accForm.slug.trim()) return;
    setBusy(true); setError(null);
    try { await api.admin.saveAttentionAccount({ ...accForm, slug: accForm.slug.trim() }); setAccForm({ slug: '', channel: accForm.channel, name: '', identity: '' }); await loadAccounts(); }
    catch (e) { setError(e.body?.error?.why || e.message || t('No se pudo guardar la cuenta')); }
    finally { setBusy(false); }
  }
  async function removeAccount(slug) {
    setBusy(true); setError(null);
    try { await api.admin.deleteAttentionAccount(slug); await loadAccounts(); }
    catch (e) { setError(e.body?.error?.why || e.message || t('No se pudo eliminar la cuenta')); }
    finally { setBusy(false); }
  }

  // --- Motor de reglas de derivacion: ABM (lista ordenada) ---
  async function loadRules() {
    setError(null);
    try { const d = await api.admin.attentionRules(); setRules(d.rules || []); setRulesOpt(d.options || rulesOpt); }
    catch (e) { setRules([]); setError(e.body?.error?.why || e.message || t('No se pudieron cargar las reglas')); }
  }
  function mutateRule(i, patch) { setRules((rs) => (rs || []).map((r, idx) => (idx === i ? { ...r, ...patch } : r))); }
  function mutateCond(ri, ci, patch) { setRules((rs) => (rs || []).map((r, idx) => (idx === ri ? { ...r, conditions: (r.conditions || []).map((c, cx) => (cx === ci ? { ...c, ...patch } : c)) } : r))); }
  function addRule() { setRules((rs) => [...(rs || []), { name: '', active: true, match: 'all', conditions: [], target: { kind: 'profile', value: '' } }]); }
  function removeRule(i) { setRules((rs) => (rs || []).filter((_, idx) => idx !== i)); }
  function addCond(ri) { setRules((rs) => (rs || []).map((r, idx) => (idx === ri ? { ...r, conditions: [...(r.conditions || []), { field: (rulesOpt.fields[0] || 'channel'), op: 'eq', value: '' }] } : r))); }
  function removeCond(ri, ci) { setRules((rs) => (rs || []).map((r, idx) => (idx === ri ? { ...r, conditions: (r.conditions || []).filter((_, cx) => cx !== ci) } : r))); }
  async function saveRules() {
    setBusy(true); setError(null);
    try { const d = await api.admin.setAttentionRules(rules || []); setRules(d.rules || []); }
    catch (e) { setError(e.body?.error?.why || e.message || t('No se pudieron guardar las reglas')); }
    finally { setBusy(false); }
  }

  const cfg = status?.config || null;
  const channelOptions = (status?.channels || []).map((c) => c.slug || c.name || c);

  // Abre un overlay desde el menu (y carga lo que necesite).
  function openOverlay(which) {
    setMenuOpen(false);
    if (which === 'afiliados' && contacts === null) loadContacts('');
    if (which === 'cuentas') loadAccounts();
    if (which === 'reglas') loadRules();
    setOverlay(which);
  }

  // Filtro cliente sobre la lista ya cargada (busqueda tipo WhatsApp: nombre / telefono / canal).
  const shownConvs = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = convs || [];
    if (!q) return rows;
    return rows.filter((c) => (
      String(c.contact_display || '').toLowerCase().includes(q) ||
      String(c.contact_external_id || '').toLowerCase().includes(q) ||
      String(c.channel || '').toLowerCase().includes(q)
    ));
  }, [convs, search]);

  // Renderiza una lista de mensajes como burbujas de chat (con separador por dia). campaignRows
  // (opcional) trae, por mensaje, el origen "Campanas" (documento enviado / respuesta parseada).
  function renderThread(messages, nacPrefix, rows = []) {
    let lastDay = null;
    return (
      <div className="chat-thread" {...nac(nacPrefix, 'region')}>
        {(messages || []).map((m) => {
          const out = m.direction === 'out';
          const isBot = m.author === 'bot';
          const day = ymd(m.created_at);
          const sep = day && day !== lastDay ? (lastDay = day) : null;
          const sendRow = rows.find((r) => r.send_message_id === m.id);
          const respRow = rows.find((r) => r.response_message_id === m.id);
          // refs es POLIMORFICO (array de fuentes RAG | objeto con campaign_id | objeto con
          // audio/tts_audio) -- se desarma segun forma, mismo criterio que domain/attention.js.
          const sources = Array.isArray(m.refs) ? m.refs : (m.refs && Array.isArray(m.refs.sources) ? m.refs.sources : null);
          const audioMeta = m.refs && !Array.isArray(m.refs) ? m.refs.audio : null;
          const ttsAudio = m.refs && !Array.isArray(m.refs) ? m.refs.tts_audio : null;
          const callMeta = m.refs && !Array.isArray(m.refs) ? m.refs.call : null;
          return (
            <React.Fragment key={m.id}>
              {sep && <div className="chat-day">{sep}</div>}
              <div className={'chat-row ' + (out ? 'out' : 'in')} {...nac(nacPrefix + '.msg.' + m.id, 'value')}>
                <div className={'bubble ' + (out ? (isBot ? 'out bot' : 'out') : 'in')}>
                  <div>{m.text}</div>
                  {sources && sources.length > 0 && (
                    <span className="src">{t('Fuentes:')} {sources.map((r) => r.title || r.ref).join(', ')}</span>
                  )}
                  {audioMeta && (
                    <span className="chat-audio-tag" {...nac(nacPrefix + '.msg.' + m.id + '.audio', 'value')}>
                      {t('Audio')}{audioMeta.transcribed === false ? ` (${t('sin transcribir')})` : ''}
                    </span>
                  )}
                  {ttsAudio && ttsAudio.base64 && (
                    <audio controls className="chat-audio-player" src={`data:${ttsAudio.mime_type || 'audio/mpeg'};base64,${ttsAudio.base64}`} {...nac(nacPrefix + '.msg.' + m.id + '.tts', 'value')} />
                  )}
                  {callMeta && (
                    <span className="chat-audio-tag" {...nac(nacPrefix + '.msg.' + m.id + '.call', 'value')}>
                      {'📞 '}{t('Origen: Llamada')}{callMeta.transcribed === false ? ` (${t('sin transcribir')})` : ''}
                    </span>
                  )}
                  {callMeta && callMeta.recording_base64 && (
                    <audio controls className="chat-audio-player" src={`data:${callMeta.recording_mime || 'audio/mpeg'};base64,${callMeta.recording_base64}`} {...nac(nacPrefix + '.msg.' + m.id + '.call_audio', 'value')} />
                  )}
                  {sendRow && (
                    <button
                      type="button" className="chat-campaign-tag"
                      onClick={() => setCampaignDoc(sendRow)}
                      {...nac(nacPrefix + '.msg.' + m.id + '.campaign', 'action', 'open', { target: 'mesa.campaign_doc' })}
                    >
                      {'📣 '}{t('Origen: Campanas')} - {sendRow.document_title || sendRow.campaign_name} <span className="link">{t('Ver documento')}</span>
                    </button>
                  )}
                  {respRow && Array.isArray(respRow.survey_points) && (
                    <div className="chat-survey-answer" {...nac(nacPrefix + '.msg.' + m.id + '.survey', 'region')}>
                      <div className="chat-survey-title">{t('Respuesta de la encuesta')}</div>
                      {respRow.survey_points.map((p) => (
                        <div key={p.key} className="chat-survey-point">
                          <span>{p.label}</span>
                          <span>{respRow.survey_answers && respRow.survey_answers[p.key] != null ? respRow.survey_answers[p.key] + '/5' : t('Sin interpretar')}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <span className="meta">
                    {isBot && <span className="tag">{t('IA')}</span>}
                    {t(AUTHOR_LABEL[m.author] || m.author)}
                    {m.intent ? ' - ' + t(INTENT_LABEL[m.intent] || m.intent) : ''} {hhmm(m.created_at)}
                  </span>
                </div>
              </div>
            </React.Fragment>
          );
        })}
        {(messages || []).length === 0 && <div className="muted">{t('Sin mensajes.')}</div>}
      </div>
    );
  }

  return (
    <div {...nac('view.mesa', 'region')} style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      {error && <div className="err-note" onClick={() => setError(null)} {...nac('mesa.error', 'region', 'dismiss', { state: 'error' })}>{error}</div>}

      <div className={'inbox' + (conv ? ' has-open' : '')}>
        {/* Panel izquierdo: lista de conversaciones (WhatsApp sidebar) */}
        <aside className="inbox-side" {...nac('mesa.list', 'region')}>
          <div className="inbox-side-head">
            <span className="title">{t('Mesa de Atencion')}</span>
            <div className="inbox-menu-anchor">
              <button className="inbox-kebab" onClick={() => setMenuOpen((v) => !v)} {...nac('mesa.menu', 'action', 'open', { state: menuOpen ? 'selected' : null })} title={t('Mas opciones')} aria-label={t('Mas opciones')}>&#8942;</button>
              {menuOpen && (
                <>
                  <div className="inbox-menu-backdrop" onClick={() => setMenuOpen(false)} />
                  <div className="inbox-menu" {...nac('mesa.menu.panel', 'region')}>
                    <button onClick={() => openOverlay('afiliados')} {...nac('mesa.menu.afiliados', 'action', 'open', { target: 'mesa.afiliados' })}>{t('Afiliados e historial')}</button>
                    <button onClick={() => openOverlay('simular')} {...nac('mesa.menu.simular', 'action', 'open', { target: 'mesa.simular' })}>{t('Simular mensaje entrante')}</button>
                    {admin && <button onClick={() => openOverlay('politica')} {...nac('mesa.menu.politica', 'action', 'open', { target: 'mesa.politica' })}>{t('Estado y politica')}</button>}
                    {admin && <button onClick={() => openOverlay('cuentas')} {...nac('mesa.menu.cuentas', 'action', 'open', { target: 'mesa.cuentas' })}>{t('Cuentas por canal')}</button>}
                    {admin && <button onClick={() => openOverlay('reglas')} {...nac('mesa.menu.reglas', 'action', 'open', { target: 'mesa.reglas' })}>{t('Reglas de derivacion')}</button>}
                    {notifPerm === 'default' && <button onClick={() => { setMenuOpen(false); enableDesktopNotify(); }} {...nac('mesa.menu.avisos', 'action', 'toggle')}>{t('Activar avisos')}</button>}
                    <button onClick={() => { setMenuOpen(false); loadList(); }} {...nac('mesa.refresh', 'action', 'search')}>{t('Refrescar')}</button>
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="inbox-search">
            <input
              className="input" type="search" placeholder={t('Buscar una conversacion')}
              value={search} onChange={(e) => setSearch(e.target.value)}
              {...nac('mesa.search', 'field')}
            />
          </div>

          <div className="inbox-filters" {...nac('mesa.filters', 'region')}>
            {FILTERS.map((f) => (
              <button
                key={f.key || 'all'}
                className={'wl-chip' + (filter === f.key ? ' sel' : '')}
                onClick={() => { setOpenId(null); setConv(null); setFilter(f.key); }}
                {...nac('mesa.filter.' + (f.key || 'all'), 'action', 'toggle', { state: filter === f.key ? 'selected' : null })}
              >{t(f.label)}</button>
            ))}
          </div>

          <div className="inbox-list">
            {convs === null && !error ? (
              <div className="muted" style={{ padding: 12 }}>{t('Cargando la bandeja...')}</div>
            ) : shownConvs.length === 0 ? (
              <div className="muted" style={{ padding: 12 }} {...nac('mesa.empty', 'region')}>
                {(convs || []).length === 0 ? t('No hay conversaciones en esta vista.') : t('Ninguna conversacion coincide con la busqueda.')}
              </div>
            ) : (
              shownConvs.map((c) => (
                <div
                  key={c.id}
                  className={'chat-item' + (openId === c.id ? ' sel' : '')}
                  onClick={() => openConv(c.id)}
                  {...nac('mesa.conv.' + c.id, 'action', 'open', { state: openId === c.id ? 'selected' : null, target: 'mesa.detail' })}
                >
                  <div className="row">
                    <div className="chat-avatar" style={{ width: 40, height: 40, fontSize: 'var(--fs-sm)' }}>{initials(c.contact_display || c.contact_external_id)}</div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="row">
                        <span className="who">{c.contact_display || c.contact_external_id}</span>
                        <span style={{ flex: 1 }} />
                        <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>{hhmm(c.updated_at)}</span>
                      </div>
                      <div className="row">
                        <span className={'chip' + (c.status === 'hitl' ? '' : ' muted-chip')}>{t(STATUS_LABEL[c.status] || c.status)}</span>
                        <span className="chip muted-chip">{c.channel}</span>
                        {c.account_name && <span className="chip muted-chip">{c.account_name}</span>}
                        {c.assigned_user_name && <span className="chip muted-chip">{c.assigned_user_name}</span>}
                        {c.has_open_management && <span className="chip chip-ok" title={t('El afiliado tiene una gestion en curso')} {...nac('mesa.conv.' + c.id + '.mgmt', 'value')}>{t('gestion en curso')}</span>}
                        {c.has_campaign && <span className="chip chip-campaign" title={t('Esta conversacion tiene mensajes de una campana')} {...nac('mesa.conv.' + c.id + '.campaign', 'value')}>{'📣 '}{t('Campana')}</span>}
                        {c.has_call && <span className="chip chip-campaign" title={t('Esta conversacion tiene una llamada telefonica')} {...nac('mesa.conv.' + c.id + '.call', 'value')}>{'📞 '}{t('Llamada')}</span>}
                        <span style={{ flex: 1 }} />
                        {c.unread > 0 && openId !== c.id && (
                          <span className="chat-unread" {...nac('mesa.conv.' + c.id + '.unread', 'value')}>{c.unread > 99 ? '99+' : c.unread}</span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>

        {/* Panel derecho: la conversacion abierta (o placeholder) */}
        <section className="inbox-main" {...nac('mesa.detail', 'region')}>
          {!conv ? (
            <div className="inbox-empty" {...nac('mesa.placeholder', 'region')}>
              <div>
                <div className="mark">&#26426;</div>
                <div>{t('Elegi una conversacion para verla y responder.')}</div>
              </div>
            </div>
          ) : (
            <>
              <div className="chat-head">
                <button className="inbox-kebab inbox-back" onClick={() => { setOpenId(null); setConv(null); }} {...nac('mesa.back', 'action', 'navigate')} title={t('Volver')} aria-label={t('Volver')}>&#8592;</button>
                <div className="chat-avatar">{initials(conv.contact_display || conv.contact_external_id)}</div>
                <div className="meta">
                  <div className="name">{conv.contact_display || conv.contact_external_id}</div>
                  <div className="sub">
                    {conv.channel} - {t(STATUS_LABEL[conv.status] || conv.status)}
                    {conv.customer_id ? ' - ' + t('cliente vinculado') : ' - ' + t('sin cliente vinculado')}
                    {conv.account_name ? ' - ' + t('cuenta') + ': ' + conv.account_name : ''}
                    {conv.pool_name ? ' - ' + t('cartera') + ': ' + conv.pool_name : ''}
                    {conv.assigned_user_name ? ' - ' + t('REP') + ': ' + conv.assigned_user_name : ''}
                    {conv.has_open_management ? ' - ' + t('gestion en curso') : ''}
                  </div>
                </div>
                {conv.contact_id != null && (
                  <button className="btn-ghost" onClick={() => openHistory(conv.contact_id)} {...nac('mesa.history_open', 'action', 'open', { target: 'mesa.history' })}>{t('Historial')}</button>
                )}
                <button className="btn-ghost" disabled={busy || conv.status === 'closed'} onClick={closeConv} {...nac('mesa.close', 'action', 'dismiss', { state: (busy || conv.status === 'closed') ? 'disabled' : null })}>{t('Cerrar')}</button>
              </div>

              {/* Ruteo manual a un REP (solo supervisor) */}
              {supervisor && reps.length > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 14px', borderBottom: '1px solid var(--hairline)', background: 'var(--bg-raised)' }} {...nac('mesa.routing', 'region')}>
                  <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>{t('Rutear a REP:')}</span>
                  <select className="input" style={{ maxWidth: 220 }} value={conv.assigned_user_id ?? ''} disabled={busy} onChange={(e) => assignTo(e.target.value)} {...nac('mesa.assign', 'field')}>
                    <option value="">{t('(sin asignar)')}</option>
                    {reps.map((r) => <option key={r.id} value={r.id}>{r.full_name}</option>)}
                  </select>
                </div>
              )}

              {conv.escalation_reason && (
                <div className="muted" style={{ fontSize: 'var(--fs-xs)', padding: '6px 14px' }} {...nac('mesa.escalation', 'value')}>
                  {t('Derivada:')} {t(REASON_LABEL[conv.escalation_reason] || conv.escalation_reason)}
                </div>
              )}

              {renderThread(conv.messages, 'mesa.thread', campaignRows)}

              {/* Composer (responder sale por el canal de origen) */}
              {conv.status !== 'closed' ? (
                <div className="chat-composer">
                  <textarea
                    className="input"
                    rows={1}
                    placeholder={t('Escribi tu respuesta...')}
                    value={reply}
                    onChange={(e) => setReply(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendReply(); } }}
                    {...nac('mesa.reply', 'field')}
                  />
                  <button className="btn-primary" disabled={busy || !reply.trim()} onClick={sendReply} {...nac('mesa.reply_send', 'action', 'submit', { state: (busy || !reply.trim()) ? 'disabled' : null })}>
                    {busy ? t('Enviando...') : t('Enviar')}
                  </button>
                </div>
              ) : (
                <div className="muted" style={{ padding: '10px 14px' }} {...nac('mesa.closed_note', 'value')}>{t('Conversacion cerrada.')}</div>
              )}
            </>
          )}
        </section>
      </div>

      {/* ---- Overlay: Afiliados e historial (abierto desde el menu) ---- */}
      {overlay === 'afiliados' && (
        <div className="modal-backdrop" onClick={() => setOverlay(null)} {...nac('mesa.afiliados', 'region')}>
          <div className="modal" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
              <b style={{ flex: 1 }}>{t('Afiliados e historial')}</b>
              <button className="btn-ghost" onClick={() => setOverlay(null)} {...nac('mesa.afiliados_close', 'action', 'dismiss')}>{t('Cerrar')}</button>
            </div>
            <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
              <input
                className="input" style={{ flex: 1, minWidth: 200 }} placeholder={t('Buscar afiliado por nombre, telefono o cliente...')}
                value={contactQ} onChange={(e) => setContactQ(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') loadContacts(); }}
                {...nac('mesa.contacts_q', 'field')}
              />
              <button className="btn-ghost" onClick={() => loadContacts()} {...nac('mesa.contacts_search', 'action', 'search')}>{t('Buscar')}</button>
            </div>
            {contacts === null ? (
              <div className="muted">{t('Cargando afiliados...')}</div>
            ) : contacts.length === 0 ? (
              <div className="muted">{t('No hay afiliados que coincidan.')}</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {contacts.map((c) => (
                  <div key={c.id} className="chat-item" onClick={() => { setOverlay(null); openHistory(c.id); }} {...nac('mesa.contact.' + c.id, 'action', 'open', { target: 'mesa.history' })}>
                    <div className="row">
                      <div className="chat-avatar" style={{ width: 28, height: 28, fontSize: 'var(--fs-xs)' }}>{initials(c.display_name)}</div>
                      <span className="who">{c.display_name}</span>
                      <span className="chip muted-chip">{c.channel}</span>
                    </div>
                    <div className="row">
                      {c.customer_name && <span className="chip muted-chip">{c.customer_name}</span>}
                      <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>{c.conversation_count} {t('conversacion(es)')}</span>
                      <span style={{ flex: 1 }} />
                      <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>{ymd(c.last_activity)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal de historial del afiliado (cross-conversacion, incluye IA) */}
      {history && (
        <div className="modal-backdrop" onClick={() => setHistory(null)} {...nac('mesa.history', 'region')}>
          <div className="modal" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
            {history === 'loading' ? (
              <div className="muted">{t('Cargando historial...')}</div>
            ) : (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                  <div className="chat-avatar">{initials(history.contact.display_name)}</div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600 }}>{history.contact.display_name}</div>
                    <div className="muted" style={{ fontSize: 'var(--fs-xs)' }}>
                      {history.contact.channel}{history.contact.customer_name ? ' - ' + history.contact.customer_name : ''}
                    </div>
                  </div>
                  <button className="btn-ghost" onClick={() => setHistory(null)} {...nac('mesa.history_close', 'action', 'dismiss')}>{t('Cerrar')}</button>
                </div>
                <div className="muted" style={{ fontSize: 'var(--fs-xs)', marginBottom: 8 }} {...nac('mesa.history_counts', 'value')}>
                  {history.counts.total} {t('mensajes')} - {history.counts.by_ai} {t('por IA')} - {history.counts.by_agent} {t('por agente')} - {history.counts.by_customer} {t('del cliente')}
                </div>
                {renderThread(history.messages, 'mesa.history_thread')}
              </>
            )}
          </div>
        </div>
      )}

      {/* Modal "Ver documento": el documento de campana enviado (encuesta / informacion / promocion) */}
      {campaignDoc && (
        <div className="modal-backdrop" onClick={() => setCampaignDoc(null)} {...nac('mesa.campaign_doc', 'region')}>
          <div className="modal" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
              <b style={{ flex: 1 }}>{campaignDoc.document_title || campaignDoc.campaign_name}</b>
              <button className="btn-ghost" onClick={() => setCampaignDoc(null)} {...nac('mesa.campaign_doc_close', 'action', 'dismiss')}>{t('Cerrar')}</button>
            </div>
            <div className="muted" style={{ fontSize: 'var(--fs-xs)', marginBottom: 10 }}>
              {t('Campana')}: {campaignDoc.campaign_name || '-'} - {t('Enviado')} {hhmm(campaignDoc.sent_at)} {ymd(campaignDoc.sent_at)}
            </div>
            {campaignDoc.document_subject && (
              <div style={{ marginBottom: 8 }}><b>{t('Asunto')}:</b> {campaignDoc.document_subject}</div>
            )}
            <div style={{ whiteSpace: 'pre-wrap', marginBottom: 12 }}>{campaignDoc.document_body}</div>
            {campaignDoc.document_attachments && campaignDoc.document_attachments.length > 0 && (
              <div style={{ marginBottom: 12 }}>
                <b>{t('Adjuntos')}:</b>
                <ul>
                  {campaignDoc.document_attachments.map((a, i) => (
                    <li key={i}>{typeof a === 'string' ? a : (a.filename || a.url || JSON.stringify(a))}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="muted" style={{ fontSize: 'var(--fs-xs)' }}>
              {campaignDoc.responded
                ? t('El afiliado ya respondio este envio.')
                : t('El afiliado todavia no respondio este envio.')}
            </div>
          </div>
        </div>
      )}

      {/* ---- Overlay: Simular mensaje entrante (demo/test sin credenciales reales) ---- */}
      {overlay === 'simular' && (
        <div className="modal-backdrop" onClick={() => setOverlay(null)} {...nac('mesa.simular', 'region')}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
              <b style={{ flex: 1 }}>{t('Simular mensaje entrante')}</b>
              <button className="btn-ghost" onClick={() => setOverlay(null)} {...nac('mesa.simular_close', 'action', 'dismiss')}>{t('Cerrar')}</button>
            </div>
            <div className="muted" style={{ fontSize: 'var(--fs-xs)', marginBottom: 10 }}>{t('Ingresa un mensaje por el canal de simulacion para ver la Mesa de punta a punta (clasifica, auto-responde o deriva). Los canales reales necesitan credenciales.')}</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <label style={{ fontSize: 'var(--fs-xs)' }}>{t('Canal')}<br />
                <select className="input" value={inChannel} onChange={(e) => setInChannel(e.target.value)} {...nac('mesa.inbound_channel', 'field')}>
                  {(channelOptions.length ? channelOptions : ['simulacion']).map((ch) => <option key={ch} value={ch}>{ch}</option>)}
                </select>
              </label>
              <label style={{ fontSize: 'var(--fs-xs)' }}>{t('De (telefono / email)')}<br />
                <input className="input" style={{ width: '100%' }} value={inFrom} onChange={(e) => setInFrom(e.target.value)} placeholder="+549..." {...nac('mesa.inbound_from', 'field')} />
              </label>
              <label style={{ fontSize: 'var(--fs-xs)' }}>{t('Mensaje')}<br />
                <input className="input" style={{ width: '100%' }} value={inText} onChange={(e) => setInText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') simulateInbound(); }} {...nac('mesa.inbound_text', 'field')} />
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button className="btn-primary" disabled={busy || !inFrom.trim() || !inText.trim()} onClick={simulateInbound} {...nac('mesa.inbound_send', 'action', 'submit', { state: (busy || !inFrom.trim() || !inText.trim()) ? 'disabled' : null })}>{t('Simular entrante')}</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ---- Overlay: Estado y politica (solo admin) ---- */}
      {overlay === 'politica' && admin && (
        <div className="modal-backdrop" onClick={() => setOverlay(null)} {...nac('mesa.politica', 'region')}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
              <b style={{ flex: 1 }}>{t('Estado y politica de la Mesa')}</b>
              <button className="btn-ghost" onClick={() => setOverlay(null)} {...nac('mesa.politica_close', 'action', 'dismiss')}>{t('Cerrar')}</button>
            </div>
            <div className="muted" style={{ fontSize: 'var(--fs-xs)', margin: '4px 0 10px' }}>{t('Que auto-responde el sistema y que deriva a una persona. Nace prudente; se abre cuando quieras. Ante la duda, deriva (nunca inventa).')}</div>

            {!cfg ? (
              <div className="muted">{t('Cargando estado...')}</div>
            ) : (
              <>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }} {...nac('mesa.brains', 'region')}>
                  <span className="chip chip-ok" title={t('cerebro por defecto (sin credenciales)')}>heuristico</span>
                  {((status.brains && status.brains.providers) || []).map((b) => (
                    <span key={b.slug} className={'chip' + (b.configured ? ' chip-ok' : ' muted-chip')} {...nac('mesa.brain.' + b.slug, 'value')}>
                      {b.slug}{b.configured ? '' : ' - ' + t('falta credencial')}
                    </span>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }} {...nac('mesa.channels', 'region')}>
                  {(status.channels || []).map((c) => (
                    <span key={c.slug} className={'chip' + (c.configured ? ' chip-ok' : ' muted-chip')} {...nac('mesa.channel.' + c.slug, 'value')}>
                      {c.slug}{c.configured ? '' : ' - ' + t('falta credencial')}
                    </span>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }} {...nac('mesa.speech', 'region')}>
                  {((status.speech && status.speech.providers) || []).map((s) => (
                    <span key={s.slug} className={'chip' + (s.configured ? ' chip-ok' : ' muted-chip')} {...nac('mesa.speech.' + s.slug, 'value')}>
                      {t('Voz')} ({s.slug}){s.configured ? '' : ' - ' + t('falta credencial')}
                    </span>
                  ))}
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {[
                    ['auto_response', 'Auto-respuesta activada (master)'],
                    ['auto_info', 'Auto-responder consultas informativas'],
                    ['auto_account', 'Auto-responder datos de cuenta (identidad verificada)'],
                    ['auto_transaction', 'Disparar el circuito ante una transaccion'],
                    ['auto_voice_reply', 'Responder por voz (TTS) cuando el afiliado escribio por audio'],
                    ['telephony_live_transfer', 'Conectar la llamada en vivo a un asesor con telefono cargado (Twilio)'],
                  ].map(([k, label]) => (
                    <label key={k} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--fs-sm)' }}>
                      <input type="checkbox" checked={!!cfg[k]} disabled={busy} onChange={(e) => savePolicy({ [k]: e.target.checked })} {...nac('mesa.policy.' + k, 'field', 'toggle', { state: cfg[k] ? 'selected' : null })} />
                      {t(label)}
                    </label>
                  ))}
                  <label style={{ fontSize: 'var(--fs-xs)', marginTop: 6 }}>{t('Umbral de confianza para derivar (0 a 1)')}<br />
                    <input
                      className="input" type="number" min="0" max="1" step="0.05" style={{ width: 120 }}
                      defaultValue={cfg.escalate_confidence}
                      onBlur={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= 0 && v <= 1 && v !== cfg.escalate_confidence) savePolicy({ escalate_confidence: v }); }}
                      {...nac('mesa.policy.escalate_confidence', 'field')}
                    />
                  </label>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ---- Overlay: Cuentas por canal (multi-cuenta, solo admin) ---- */}
      {overlay === 'cuentas' && admin && (
        <div className="modal-backdrop" onClick={() => setOverlay(null)} {...nac('mesa.cuentas', 'region')}>
          <div className="modal" style={{ maxWidth: 660 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
              <b style={{ flex: 1 }}>{t('Cuentas por canal')}</b>
              <button className="btn-ghost" onClick={() => setOverlay(null)} {...nac('mesa.cuentas_close', 'action', 'dismiss')}>{t('Cerrar')}</button>
            </div>
            <div className="muted" style={{ fontSize: 'var(--fs-xs)', marginBottom: 10 }}>{t('Cada cuenta es una linea o casilla de un canal (dos numeros WABA, dos casillas...). El entrante se rutea a la cuenta de destino y la respuesta sale por esa misma cuenta. Las credenciales se cargan aparte por despliegue.')}</div>
            {accounts === null ? <div className="muted">{t('Cargando cuentas...')}</div> : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
                {accounts.length === 0 && <div className="muted">{t('No hay cuentas configuradas.')}</div>}
                {accounts.map((a) => (
                  <div key={a.slug} className="row" style={{ gap: 8, alignItems: 'center', padding: '6px 0', borderBottom: '1px solid var(--hairline)' }} {...nac('mesa.account.' + a.slug, 'value')}>
                    <span className="who" style={{ minWidth: 130 }}>{a.name}</span>
                    <span className="chip muted-chip">{a.channel}</span>
                    {a.identity && <span className="chip muted-chip">{a.identity}</span>}
                    <span className={'chip' + (a.configured ? ' chip-ok' : ' muted-chip')}>{a.configured ? t('con credenciales') : t('falta credencial')}</span>
                    <span style={{ flex: 1 }} />
                    <button className="btn-ghost" disabled={busy} onClick={() => removeAccount(a.slug)} {...nac('mesa.account_del.' + a.slug, 'action', 'delete')}>{t('Eliminar')}</button>
                  </div>
                ))}
              </div>
            )}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <label style={{ fontSize: 'var(--fs-xs)' }}>{t('Identificador')}<br /><input className="input" value={accForm.slug} onChange={(e) => setAccForm((f) => ({ ...f, slug: e.target.value }))} {...nac('mesa.account_slug', 'field')} /></label>
              <label style={{ fontSize: 'var(--fs-xs)' }}>{t('Canal')}<br />
                <select className="input" value={accForm.channel} onChange={(e) => setAccForm((f) => ({ ...f, channel: e.target.value }))} {...nac('mesa.account_channel', 'field')}>
                  {['whatsapp_waba', 'instagram', 'messenger', 'email', 'simulacion'].map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <label style={{ fontSize: 'var(--fs-xs)' }}>{t('Nombre')}<br /><input className="input" value={accForm.name} onChange={(e) => setAccForm((f) => ({ ...f, name: e.target.value }))} {...nac('mesa.account_name', 'field')} /></label>
              <label style={{ fontSize: 'var(--fs-xs)' }}>{t('Identity (phone_number_id / casilla)')}<br /><input className="input" value={accForm.identity} onChange={(e) => setAccForm((f) => ({ ...f, identity: e.target.value }))} {...nac('mesa.account_identity', 'field')} /></label>
              <button className="btn-primary" disabled={busy || !accForm.slug.trim()} onClick={saveAccount} {...nac('mesa.account_save', 'action', 'submit', { state: (busy || !accForm.slug.trim()) ? 'disabled' : null })}>{t('Guardar cuenta')}</button>
            </div>
          </div>
        </div>
      )}

      {/* ---- Overlay: Reglas de derivacion (motor de reglas, solo admin) ---- */}
      {overlay === 'reglas' && admin && (
        <div className="modal-backdrop" onClick={() => setOverlay(null)} {...nac('mesa.reglas', 'region')}>
          <div className="modal" style={{ maxWidth: 780 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
              <b style={{ flex: 1 }}>{t('Reglas de derivacion a REP')}</b>
              <button className="btn-ghost" onClick={() => setOverlay(null)} {...nac('mesa.reglas_close', 'action', 'dismiss')}>{t('Cerrar')}</button>
            </div>
            <div className="muted" style={{ fontSize: 'var(--fs-xs)', marginBottom: 10 }}>{t('Lista ordenada: la primera regla activa que matchea define a quien se deriva. Si ninguna matchea, se rutea por la cartera del cliente.')}</div>
            {rules === null ? <div className="muted">{t('Cargando reglas...')}</div> : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {rules.map((r, ri) => (
                  <div key={ri} style={{ border: '1px solid var(--hairline)', borderRadius: 8, padding: 10 }} {...nac('mesa.rule.' + ri, 'region')}>
                    <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                      <input className="input" style={{ flex: 1 }} placeholder={t('Nombre de la regla')} value={r.name || ''} onChange={(e) => mutateRule(ri, { name: e.target.value })} {...nac('mesa.rule_name.' + ri, 'field')} />
                      <label style={{ fontSize: 'var(--fs-xs)', display: 'flex', gap: 4, alignItems: 'center' }}>
                        <input type="checkbox" checked={r.active !== false} onChange={(e) => mutateRule(ri, { active: e.target.checked })} {...nac('mesa.rule_active.' + ri, 'field', 'toggle')} />{t('activa')}
                      </label>
                      <select className="input" value={r.match || 'all'} onChange={(e) => mutateRule(ri, { match: e.target.value })} {...nac('mesa.rule_match.' + ri, 'field')}>
                        <option value="all">{t('todas')}</option>
                        <option value="any">{t('cualquiera')}</option>
                      </select>
                      <button className="btn-ghost" onClick={() => removeRule(ri)} {...nac('mesa.rule_del.' + ri, 'action', 'delete')}>{t('Quitar')}</button>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, margin: '6px 0' }}>
                      {(r.conditions || []).map((c, ci) => (
                        <div key={ci} className="row" style={{ gap: 6 }}>
                          <select className="input" value={c.field} onChange={(e) => mutateCond(ri, ci, { field: e.target.value })} {...nac('mesa.cond_field.' + ri + '.' + ci, 'field')}>
                            {(rulesOpt.fields || []).map((f) => <option key={f} value={f}>{f}</option>)}
                          </select>
                          <select className="input" value={c.op} onChange={(e) => mutateCond(ri, ci, { op: e.target.value })} {...nac('mesa.cond_op.' + ri + '.' + ci, 'field')}>
                            {(rulesOpt.ops || []).map((o) => <option key={o} value={o}>{o}</option>)}
                          </select>
                          <input className="input" style={{ flex: 1 }} value={c.value ?? ''} onChange={(e) => mutateCond(ri, ci, { value: e.target.value })} {...nac('mesa.cond_val.' + ri + '.' + ci, 'field')} />
                          <button className="btn-ghost" onClick={() => removeCond(ri, ci)} {...nac('mesa.cond_del.' + ri + '.' + ci, 'action', 'delete')}>x</button>
                        </div>
                      ))}
                      <button className="btn-ghost" onClick={() => addCond(ri)} {...nac('mesa.cond_add.' + ri, 'action', 'add')}>{t('+ condicion')}</button>
                    </div>
                    <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                      <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>{t('Derivar a:')}</span>
                      <select className="input" value={r.target?.kind || 'profile'} onChange={(e) => mutateRule(ri, { target: { ...(r.target || {}), kind: e.target.value, value: '' } })} {...nac('mesa.rule_tkind.' + ri, 'field')}>
                        {(rulesOpt.target_kinds || ['user', 'pool', 'profile']).map((k) => <option key={k} value={k}>{k}</option>)}
                      </select>
                      {r.target?.kind === 'user' ? (
                        <select className="input" value={r.target?.value || ''} onChange={(e) => mutateRule(ri, { target: { ...(r.target || {}), value: e.target.value } })} {...nac('mesa.rule_tval.' + ri, 'field')}>
                          <option value="">{t('(elegir REP)')}</option>
                          {(rulesOpt.reps || []).map((rp) => <option key={rp.id} value={rp.id}>{rp.full_name}</option>)}
                        </select>
                      ) : r.target?.kind === 'pool' ? (
                        <select className="input" value={r.target?.value || ''} onChange={(e) => mutateRule(ri, { target: { ...(r.target || {}), value: e.target.value } })} {...nac('mesa.rule_tval.' + ri, 'field')}>
                          <option value="">{t('(elegir cartera)')}</option>
                          {(rulesOpt.pools || []).map((p) => <option key={p.slug} value={p.slug}>{p.name}</option>)}
                        </select>
                      ) : (
                        <input className="input" style={{ flex: 1 }} placeholder={t('slug del perfil')} value={r.target?.value || ''} onChange={(e) => mutateRule(ri, { target: { ...(r.target || {}), value: e.target.value } })} {...nac('mesa.rule_tval.' + ri, 'field')} />
                      )}
                    </div>
                  </div>
                ))}
                <div className="row" style={{ gap: 8 }}>
                  <button className="btn-ghost" onClick={addRule} {...nac('mesa.rule_add', 'action', 'add')}>{t('+ Regla')}</button>
                  <span style={{ flex: 1 }} />
                  <button className="btn-primary" disabled={busy} onClick={saveRules} {...nac('mesa.rules_save', 'action', 'submit', { state: busy ? 'disabled' : null })}>{t('Guardar reglas')}</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
