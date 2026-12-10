import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';
import { loadProfile, isAttention } from '../profiles.js';
import { notifyNewMessages } from '../notify.js';

// Mesa de Atencion en el celular: la MISMA bandeja de chat omnicanal que la consola, con look
// WhatsApp/Telegram natural para el REP. Un INBOX: lista de conversaciones (con buscador) -> chat.
// Las opciones (Refrescar) viven en el menu kebab (3 puntitos), no sueltas en la pantalla.
// El REP ve las conversaciones que le rutea su cartera (el server filtra por perfil + usuario);
// el Coordinador ve toda y puede rutear a un REP. Responder sale por el canal de origen.

const STATUS_LABEL = { open: 'En curso', hitl: 'Sin atender', attended: 'Atendida', closed: 'Cerrada' };
const AUTHOR_LABEL = { customer: 'Cliente', bot: 'Bot (IA)', agent: 'Agente' };
const hhmm = (iso) => (iso && typeof iso === 'string' ? iso.slice(11, 16) : '');
function initials(s) {
  const str = String(s || '?').replace(/^\+/, '').trim();
  const parts = str.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return str.slice(0, 2).toUpperCase();
}

export default function Mesa() {
  const me = loadProfile();
  const supervisor = !!(me && (me.admin || me.slug === 'coordinador_atencion'));
  const [convs, setConvs] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [conv, setConv] = useState(null);
  const [reply, setReply] = useState('');
  const [campaignRows, setCampaignRows] = useState([]);
  const [campaignDoc, setCampaignDoc] = useState(null);
  const [reps, setReps] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);

  const totalUnread = useRef(0);   // baseline del total de no leidos (para avisar solo en aumento)
  const seeded = useRef(false);
  const openIdRef = useRef(null);
  openIdRef.current = openId;

  const loadList = useCallback((notify = false) => {
    setError('');
    return api.attentionConversations()
      .then((d) => {
        const rows = d.data || [];
        setConvs(rows);
        // Aviso tipo WhatsApp: tono + vibracion cuando SUBE el total de no leidos (mensaje nuevo)
        // y el REP no esta dentro de esa conversacion. La primera lectura solo siembra el baseline.
        const total = rows.reduce((n, c) => n + (c.status === 'closed' ? 0 : (c.unread || 0)), 0);
        if (notify && seeded.current && total > totalUnread.current && openIdRef.current == null) notifyNewMessages();
        totalUnread.current = total;
        seeded.current = true;
      })
      .catch((e) => { setConvs([]); setError(e.offline ? t('Sin conexion con la Mesa.') : (e.body?.error?.why || e.message)); });
  }, []);
  useEffect(() => { loadList(); }, [loadList]);

  // Poll EN VIVO de la bandeja (con la app abierta): refresca la lista y avisa de mensajes nuevos.
  useEffect(() => {
    const h = setInterval(() => { loadList(true); }, 12000);
    return () => clearInterval(h);
  }, [loadList]);

  useEffect(() => {
    if (!supervisor) return;
    let alive = true;
    api.attentionPools().then((d) => { if (alive) setReps(d.meta?.reps || []); }).catch(() => {});
    return () => { alive = false; };
  }, [supervisor]);

  async function open(id) {
    setOpenId(id); setConv(null); setCampaignRows([]); setError('');
    try { setConv(await api.attentionConversation(id)); }
    catch (e) { setError(e.body?.error?.why || e.message); }
    api.attentionConversationCampaign(id).then((d) => setCampaignRows(d.data || [])).catch(() => setCampaignRows([]));
  }

  async function send() {
    if (!conv || !reply.trim()) return;
    setBusy(true); setError('');
    try { const u = await api.attentionReply(conv.id, reply.trim()); setConv(u); setReply(''); loadList(); }
    catch (e) { setError(e.offline ? t('Sin conexion: no se envio.') : (e.body?.error?.why || e.message)); }
    finally { setBusy(false); }
  }

  async function closeConv() {
    if (!conv) return;
    setBusy(true); setError('');
    try { setConv(await api.attentionClose(conv.id).then(() => api.attentionConversation(conv.id))); loadList(); }
    catch (e) { setError(e.body?.error?.why || e.message); }
    finally { setBusy(false); }
  }

  async function assignTo(userId) {
    if (!conv || !userId) return;
    setBusy(true); setError('');
    try { setConv(await api.attentionAssign(conv.id, Number(userId))); loadList(); }
    catch (e) { setError(e.body?.error?.why || e.message); }
    finally { setBusy(false); }
  }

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

  // --- Vista de una conversacion (chat) ---
  if (openId != null) {
    return (
      <div className="mesa" {...nac('view.mesa_chat', 'region')}>
        <div className="mesa-chat-head">
          <button className="link-btn" onClick={() => { setOpenId(null); setConv(null); }} {...nac('mesa.back', 'action', 'navigate')}>{t('Volver')}</button>
          {conv && <div className="mesa-avatar">{initials(conv.contact_display || conv.contact_external_id)}</div>}
          <div className="mesa-head-meta">
            <div className="name">{conv ? (conv.contact_display || conv.contact_external_id) : ''}</div>
            <div className="sub">{conv ? (conv.channel + ' - ' + t(STATUS_LABEL[conv.status] || conv.status)) : ''}</div>
          </div>
        </div>

        {error ? <div className="banner" {...nac('mesa.error', 'value', null, { state: 'error' })}>{error}</div> : null}

        {supervisor && reps.length > 0 && conv && (
          <div className="mesa-route" {...nac('mesa.routing', 'region')}>
            <span className="sub">{t('Rutear a REP:')}</span>
            <select className="select" value={conv.assigned_user_id ?? ''} disabled={busy} onChange={(e) => assignTo(e.target.value)} {...nac('mesa.assign', 'field')}>
              <option value="">{t('(sin asignar)')}</option>
              {reps.map((r) => <option key={r.id} value={r.id}>{r.full_name}</option>)}
            </select>
          </div>
        )}

        <div className="mesa-thread" {...nac('mesa.thread', 'region')}>
          {!conv ? (
            <div className="muted">{t('Cargando...')}</div>
          ) : (conv.messages || []).length === 0 ? (
            <div className="muted">{t('Sin mensajes.')}</div>
          ) : (
            (conv.messages || []).map((m) => {
              const out = m.direction === 'out';
              const isBot = m.author === 'bot';
              const sendRow = campaignRows.find((r) => r.send_message_id === m.id);
              const respRow = campaignRows.find((r) => r.response_message_id === m.id);
              // refs es POLIMORFICO (array de fuentes RAG | objeto con campaign_id | objeto con
              // audio/tts_audio) -- mismo criterio que la consola web.
              const audioMeta = m.refs && !Array.isArray(m.refs) ? m.refs.audio : null;
              const ttsAudio = m.refs && !Array.isArray(m.refs) ? m.refs.tts_audio : null;
              const callMeta = m.refs && !Array.isArray(m.refs) ? m.refs.call : null;
              return (
                <div key={m.id} className={'mesa-row ' + (out ? 'out' : 'in')} {...nac('mesa.msg.' + m.id, 'value')}>
                  <div className={'mesa-bubble ' + (out ? (isBot ? 'out bot' : 'out') : 'in')}>
                    <div>{m.text}</div>
                    {audioMeta && (
                      <span className="mesa-audio-tag" {...nac('mesa.msg.' + m.id + '.audio', 'value')}>
                        {t('Audio')}{audioMeta.transcribed === false ? ` (${t('sin transcribir')})` : ''}
                      </span>
                    )}
                    {ttsAudio && ttsAudio.base64 && (
                      <audio controls className="mesa-audio-player" src={`data:${ttsAudio.mime_type || 'audio/mpeg'};base64,${ttsAudio.base64}`} {...nac('mesa.msg.' + m.id + '.tts', 'value')} />
                    )}
                    {callMeta && (
                      <span className="mesa-audio-tag" {...nac('mesa.msg.' + m.id + '.call', 'value')}>
                        {'📞 '}{t('Origen: Llamada')}{callMeta.transcribed === false ? ` (${t('sin transcribir')})` : ''}
                      </span>
                    )}
                    {callMeta && callMeta.recording_base64 && (
                      <audio controls className="mesa-audio-player" src={`data:${callMeta.recording_mime || 'audio/mpeg'};base64,${callMeta.recording_base64}`} {...nac('mesa.msg.' + m.id + '.call_audio', 'value')} />
                    )}
                    {sendRow && (
                      <>
                        <button
                          type="button" className="mesa-campaign-tag"
                          onClick={() => setCampaignDoc((d) => (d && d.send_message_id === m.id ? null : sendRow))}
                          {...nac('mesa.msg.' + m.id + '.campaign', 'action', 'open', { state: campaignDoc && campaignDoc.send_message_id === m.id ? 'selected' : null })}
                        >
                          {'📣 '}{t('Origen: Campanas')} - {sendRow.document_title || sendRow.campaign_name}
                        </button>
                        {campaignDoc && campaignDoc.send_message_id === m.id && (
                          <div className="mesa-campaign-body" {...nac('mesa.msg.' + m.id + '.campaign_doc', 'region')}>
                            {campaignDoc.document_subject && <div><b>{t('Asunto')}:</b> {campaignDoc.document_subject}</div>}
                            <div style={{ whiteSpace: 'pre-wrap' }}>{campaignDoc.document_body}</div>
                          </div>
                        )}
                      </>
                    )}
                    {respRow && Array.isArray(respRow.survey_points) && (
                      <div className="mesa-survey-answer">
                        {respRow.survey_points.map((p) => (
                          <div key={p.key} className="mesa-survey-point">
                            <span>{p.label}</span>
                            <span>{respRow.survey_answers && respRow.survey_answers[p.key] != null ? respRow.survey_answers[p.key] + '/5' : t('Sin interpretar')}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    <span className="meta">{isBot ? t('IA') + ' - ' : ''}{t(AUTHOR_LABEL[m.author] || m.author)} {hhmm(m.created_at)}</span>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {conv && conv.status !== 'closed' ? (
          <div className="mesa-composer">
            <textarea className="input" rows={1} placeholder={t('Escribi tu respuesta...')} value={reply} onChange={(e) => setReply(e.target.value)} {...nac('mesa.reply', 'field')} />
            <button className="btn" disabled={busy || !reply.trim()} onClick={send} {...nac('mesa.reply_send', 'action', 'submit', { state: (busy || !reply.trim()) ? 'disabled' : null })}>{busy ? t('...') : t('Enviar')}</button>
            <button className="link-btn" disabled={busy} onClick={closeConv} {...nac('mesa.close', 'action', 'dismiss')}>{t('Cerrar')}</button>
          </div>
        ) : conv ? (
          <div className="muted" style={{ padding: 12 }} {...nac('mesa.closed_note', 'value')}>{t('Conversacion cerrada.')}</div>
        ) : null}
      </div>
    );
  }

  // --- Lista de conversaciones (inbox) ---
  return (
    <div className="mesa" {...nac('view.mesa', 'region')}>
      <div className="mesa-list-head">
        <b>{t('Mesa de Atencion')}</b>
        <div className="mesa-menu-anchor">
          <button className="mesa-kebab" onClick={() => setMenuOpen((v) => !v)} {...nac('mesa.menu', 'action', 'open', { state: menuOpen ? 'selected' : null })} aria-label={t('Mas opciones')}>&#8942;</button>
          {menuOpen && (
            <>
              <div className="mesa-menu-backdrop" onClick={() => setMenuOpen(false)} />
              <div className="mesa-menu">
                <button onClick={() => { setMenuOpen(false); loadList(); }} {...nac('mesa.refresh', 'action', 'search')}>{t('Refrescar')}</button>
              </div>
            </>
          )}
        </div>
      </div>
      <div className="mesa-search">
        <input className="input" type="search" placeholder={t('Buscar una conversacion')} value={search} onChange={(e) => setSearch(e.target.value)} {...nac('mesa.search', 'field')} />
      </div>
      {error ? <div className="banner" {...nac('mesa.error', 'value', null, { state: 'error' })}>{error}</div> : null}
      {convs === null ? (
        <div className="muted">{t('Cargando la bandeja...')}</div>
      ) : shownConvs.length === 0 ? (
        <div className="muted" {...nac('mesa.empty', 'region')}>{(convs || []).length === 0 ? t('No hay conversaciones.') : t('Ninguna conversacion coincide con la busqueda.')}</div>
      ) : (
        <div className="mesa-list">
          {shownConvs.map((c) => (
            <button key={c.id} className="mesa-item" onClick={() => open(c.id)} {...nac('mesa.conv.' + c.id, 'action', 'open')}>
              <div className="mesa-avatar">{initials(c.contact_display || c.contact_external_id)}</div>
              <div className="mesa-item-meta">
                <div className="row"><span className="who">{c.contact_display || c.contact_external_id}</span>{c.unread > 0 && <span className="mesa-unread" {...nac('mesa.conv.' + c.id + '.unread', 'value')}>{c.unread > 99 ? '99+' : c.unread}</span>}<span className="time">{hhmm(c.updated_at)}</span></div>
                <div className="row"><span className={'pill' + (c.status === 'hitl' ? ' hot' : '')}>{t(STATUS_LABEL[c.status] || c.status)}</span><span className="chan">{c.channel}</span>{c.has_campaign && <span className="pill campaign" {...nac('mesa.conv.' + c.id + '.campaign', 'value')}>{'📣 '}{t('Campana')}</span>}{c.has_call && <span className="pill campaign" {...nac('mesa.conv.' + c.id + '.call', 'value')}>{'📞 '}{t('Llamada')}</span>}</div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
