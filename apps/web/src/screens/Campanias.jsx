import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';
import { KpiTile, BarChart, fmtInt } from '../components/Charts.jsx';

// Orquestador de CAMPANAS (CRM). El Administrador planifica cron-style el envio de encuestas /
// informacion / promociones a una lista de afiliados por un canal (email / WhatsApp / simulacion).
// Cada campana es una agenda del orquestador que dispara el sazanami de su (funcion, canal), toma
// el documento desde el directorio de la funcion y envia; las respuestas entran a la Mesa de
// Atencion. El candado de acceso vive en el server (solo administrador). ASCII puro.
const EMPTY = { name: '', function: 'informacion', channel: 'simulacion', document: '', cron_expr: '0 9 * * *', subject: '' };
const EMPTY_DOC = { slug: '', title: '', subject: '', body: '' };

function fnLabel(f) {
  const map = { encuestas: t('Encuestas'), informacion: t('Informacion'), promociones: t('Promociones') };
  return map[f] || f;
}
function channelLabel(c) {
  const map = { email: 'Email', whatsapp_waba: 'WhatsApp', simulacion: t('Simulacion') };
  return map[c] || c;
}

export default function Campanias() {
  const [rows, setRows] = useState([]);
  const [functions, setFunctions] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [affiliates, setAffiliates] = useState([]);
  const [selected, setSelected] = useState({}); // external_id -> name
  const [manual, setManual] = useState('');
  const [err, setErr] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  // Gestion de documentos por funcion (la documentacion a enviar).
  const [docForm, setDocForm] = useState({ ...EMPTY_DOC, function: 'informacion' });
  const [docBusy, setDocBusy] = useState(false);
  // Resultados de campanas: respuesta por campana + drill-down (desglose de encuesta + afiliados).
  const [results, setResults] = useState([]);
  const [detailId, setDetailId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailBusy, setDetailBusy] = useState(false);

  const currentFn = useMemo(() => functions.find((f) => f.key === form.function) || null, [functions, form.function]);
  const channels = currentFn ? currentFn.channels : [];
  const documents = currentFn ? currentFn.documents : [];

  async function load() {
    try {
      const [cs, cat] = await Promise.all([api.admin.campaigns(), api.admin.campaignFunctions()]);
      setRows(cs || []);
      setFunctions(cat?.functions || []);
    } catch (e) {
      setErr(e.body?.error?.why || e.message);
    }
    loadResults();
  }
  useEffect(() => { load(); }, []);

  async function loadResults() {
    try {
      const r = await api.admin.campaignResults();
      setResults(r?.data || []);
    } catch { /* la tabla de resultados es un agregado; un fallo aca no bloquea la pantalla principal */ }
  }

  async function openResult(id) {
    if (detailId === id) { setDetailId(null); setDetail(null); return; }
    setDetailId(id); setDetail(null); setDetailBusy(true);
    try {
      const d = await api.admin.campaignResult(id);
      setDetail(d);
    } catch (ex) {
      setErr(ex.body?.error?.why || ex.message);
    } finally { setDetailBusy(false); }
  }

  // Al cambiar funcion o canal, refresca los candidatos a afiliados (clave segun el canal).
  useEffect(() => {
    let alive = true;
    api.admin.campaignAffiliates({ channel: form.channel }).then((d) => { if (alive) setAffiliates(d?.affiliates || []); }).catch(() => { if (alive) setAffiliates([]); });
    return () => { alive = false; };
  }, [form.channel]);

  // Cuando llega el catalogo (o cambia la funcion), asegura canal/documento validos.
  useEffect(() => {
    if (!currentFn) return;
    setForm((f) => {
      const next = { ...f };
      if (!currentFn.channels.includes(next.channel)) next.channel = currentFn.channels[0] || 'email';
      if (!currentFn.documents.some((d) => d.slug === next.document)) next.document = currentFn.documents[0]?.slug || '';
      return next;
    });
  }, [currentFn]);

  function toggleAffiliate(a) {
    setSelected((s) => {
      const next = { ...s };
      if (next[a.external_id]) delete next[a.external_id];
      else next[a.external_id] = a.name || a.external_id;
      return next;
    });
  }

  function buildRecipients() {
    const out = [];
    const seen = new Set();
    for (const [external_id, name] of Object.entries(selected)) {
      if (seen.has(external_id)) continue;
      seen.add(external_id);
      out.push({ external_id, name });
    }
    for (const line of manual.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean)) {
      if (seen.has(line)) continue;
      seen.add(line);
      out.push({ external_id: line });
    }
    return out;
  }

  async function create(e) {
    e.preventDefault();
    setErr(null); setNotice(null); setBusy(true);
    try {
      const recipients = buildRecipients();
      const c = await api.admin.createCampaign({ ...form, recipients });
      setNotice(t('Campana creada:') + ' ' + c.name);
      setForm({ ...EMPTY, function: form.function, channel: form.channel });
      setSelected({}); setManual('');
      await load();
    } catch (ex) {
      setErr(ex.body?.error?.why || ex.body?.error?.what || ex.message);
    } finally { setBusy(false); }
  }

  async function runNow(row) {
    setErr(null); setNotice(null);
    try {
      const res = await api.admin.runCampaignNow(row.id);
      const fired = res?.fired?.run_ids?.length || 0;
      setNotice(t('Campana disparada.') + (fired ? ' ' + t('Corridas:') + ' ' + fired : ''));
      await load();
      // Si el detalle de ESTA campana esta abierto, refresca sus resultados con el envio nuevo.
      if (detailId === row.id) setDetail(await api.admin.campaignResult(row.id));
    } catch (ex) { setErr(ex.body?.error?.why || ex.message); }
  }
  async function toggle(row) {
    setErr(null);
    try { await api.admin.updateCampaign(row.id, { enabled: !row.enabled }); await load(); }
    catch (ex) { setErr(ex.body?.error?.why || ex.message); }
  }
  async function remove(row) {
    setErr(null);
    try { await api.admin.deleteCampaign(row.id); await load(); }
    catch (ex) { setErr(ex.body?.error?.why || ex.message); }
  }

  async function saveDoc(e) {
    e.preventDefault();
    setErr(null); setNotice(null); setDocBusy(true);
    try {
      await api.admin.saveCampaignDocument(docForm);
      setNotice(t('Documento guardado.'));
      setDocForm({ ...EMPTY_DOC, function: docForm.function });
      await load();
    } catch (ex) {
      setErr(ex.body?.error?.why || ex.body?.error?.what || ex.message);
    } finally { setDocBusy(false); }
  }

  const selectedCount = Object.keys(selected).length + manual.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean).length;

  return (
    <div className="campanias-page" {...nac('view.campanias', 'region')}>
      <div className="page-head">
        <h2>{t('Campanas')}</h2>
        <div className="sub">{t('Planifica cron-style el envio de encuestas, informacion y promociones a una lista de afiliados por el canal elegido. Las respuestas entran a la Mesa de Atencion.')}</div>
      </div>

      {err ? <div className="err-note" onClick={() => setErr(null)} {...nac('campanias.error', 'region', 'dismiss', { state: 'error' })}>{err}</div> : null}
      {notice ? <div className="ok-note" onClick={() => setNotice(null)} {...nac('campanias.notice', 'region', 'dismiss')}>{notice}</div> : null}

      <form className="card" onSubmit={create} style={{ marginBottom: 18 }} {...nac('campanias.form', 'region')}>
        <div className="form-row" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div className="field">
            <label className="field-label">{t('Nombre')}</label>
            <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={t('Novedades de agosto')} {...nac('campanias.field.name', 'field')} />
          </div>
          <div className="field">
            <label className="field-label">{t('Funcion')}</label>
            <select className="select" value={form.function} onChange={(e) => setForm({ ...form, function: e.target.value })} {...nac('campanias.field.function', 'field')}>
              {functions.map((f) => <option key={f.key} value={f.key}>{fnLabel(f.key)}</option>)}
            </select>
          </div>
          <div className="field">
            <label className="field-label">{t('Canal')}</label>
            <select className="select" value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })} {...nac('campanias.field.channel', 'field')}>
              {channels.map((c) => <option key={c} value={c}>{channelLabel(c)}</option>)}
            </select>
          </div>
          <div className="field">
            <label className="field-label">{t('Documento')}</label>
            <select className="select" value={form.document} onChange={(e) => setForm({ ...form, document: e.target.value })} {...nac('campanias.field.document', 'field')}>
              <option value="">{t('Elegir...')}</option>
              {documents.map((d) => <option key={d.slug} value={d.slug}>{d.title}</option>)}
            </select>
          </div>
          <div className="field">
            <label className="field-label">Cron</label>
            <input className="input" value={form.cron_expr} onChange={(e) => setForm({ ...form, cron_expr: e.target.value })} placeholder="0 9 * * *" {...nac('campanias.field.cron', 'field')} />
          </div>
        </div>

        <div className="muted" style={{ marginTop: 6, fontSize: 12 }}>
          {t('Cron: minuto hora dia-mes mes dia-semana. Ej:')} <code>0 9 * * *</code> {t('= 9am diario,')} <code>0 9 * * 1</code> {t('= lunes 9am,')} <code>0 9 1 * *</code> {t('= dia 1 9am.')}
        </div>

        <div style={{ marginTop: 14 }}>
          <div className="sub" style={{ marginBottom: 6 }}>{t('Afiliados destinatarios')} <span className="chip">{selectedCount}</span></div>
          <div className="affiliate-picker" style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 280px', maxHeight: 180, overflowY: 'auto', border: '1px solid var(--line, #ddd)', borderRadius: 8, padding: 8 }}>
              {affiliates.length === 0 ? <div className="muted">{t('No hay afiliados con este canal en el CRM. Cargalos manualmente abajo.')}</div> : null}
              {affiliates.map((a) => (
                <label key={a.external_id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '2px 0' }}>
                  <input type="checkbox" checked={!!selected[a.external_id]} onChange={() => toggleAffiliate(a)} {...nac('campanias.affiliate.' + a.external_id, 'field', 'toggle')} />
                  <span>{a.name} <span className="muted" style={{ fontSize: 12 }}>{a.external_id}</span></span>
                </label>
              ))}
            </div>
            <div className="field" style={{ flex: '1 1 240px' }}>
              <label className="field-label">{t('Manual (uno por linea)')}</label>
              <textarea className="input" value={manual} onChange={(e) => setManual(e.target.value)} rows={5} placeholder={t('afiliado@correo.com')} {...nac('campanias.field.manual', 'field')} />
            </div>
          </div>
        </div>

        <div style={{ marginTop: 12 }}>
          <button className="btn-primary" disabled={busy || !form.document || selectedCount === 0} {...nac('campanias.create', 'action', 'submit', { state: busy ? 'disabled' : null })}>{t('Programar campana')}</button>
        </div>
      </form>

      <table className="grid" {...nac('campanias.table', 'region')}>
        <thead>
          <tr><th>{t('Campana')}</th><th>{t('Funcion')}</th><th>{t('Canal')}</th><th>{t('Documento')}</th><th>{t('Afiliados')}</th><th>Cron</th><th>{t('Estado')}</th><th>{t('Ultimo')}</th><th></th></tr>
        </thead>
        <tbody>
          {rows.length === 0 ? <tr><td colSpan="9" className="muted">{t('No hay campanas todavia.')}</td></tr> : null}
          {rows.map((r) => (
            <tr key={r.id} {...nac('campanias.row.' + r.id, 'region')}>
              <td>{r.name}</td>
              <td>{fnLabel(r.function)}</td>
              <td>{channelLabel(r.channel)}</td>
              <td><b>{r.document}</b></td>
              <td>{r.recipients_count}</td>
              <td><code>{r.cron_expr}</code></td>
              <td><span className={r.enabled ? 'chip chip-ok' : 'chip'}>{r.enabled ? t('activa') : t('pausada')}</span></td>
              <td className="muted" style={{ fontSize: 12 }}>{r.last_error ? <span style={{ color: 'var(--danger, #c33)' }}>{t('err:')} {r.last_error}</span> : (r.last_run_at ? r.last_run_at.slice(0, 16).replace('T', ' ') : '-')}</td>
              <td style={{ whiteSpace: 'nowrap' }}>
                <button className="btn-ghost" onClick={() => runNow(r)} {...nac('campanias.runnow.' + r.id, 'action', 'submit')}>{t('Enviar ahora')}</button>
                <button className="btn-ghost" onClick={() => toggle(r)} {...nac('campanias.toggle.' + r.id, 'action', 'toggle')}>{r.enabled ? t('Pausar') : t('Activar')}</button>
                <button className="btn-ghost" onClick={() => remove(r)} {...nac('campanias.delete.' + r.id, 'action', 'dismiss')}>{t('Quitar')}</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="card" style={{ marginTop: 22 }} {...nac('campanias.results', 'region')}>
        <div className="sub" style={{ marginBottom: 8 }}>{t('Resultados de campanas')}</div>
        <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>{t('Cuantos afiliados respondieron cada campana y, en las encuestas, el promedio por punto. Toca una fila para ver el detalle y la lista de afiliados.')}</div>
        <table className="grid">
          <thead>
            <tr><th>{t('Campana')}</th><th>{t('Funcion')}</th><th>{t('Enviados')}</th><th>{t('Respondieron')}</th><th>{t('Tasa de respuesta')}</th><th></th></tr>
          </thead>
          <tbody>
            {results.length === 0 ? <tr><td colSpan="6" className="muted">{t('Todavia no hay envios de campana.')}</td></tr> : null}
            {results.map((r) => (
              <React.Fragment key={r.id}>
                <tr
                  style={{ cursor: 'pointer' }}
                  onClick={() => openResult(r.id)}
                  {...nac('campanias.results.row.' + r.id, 'region', 'toggle', { state: detailId === r.id ? 'expanded' : 'collapsed' })}
                >
                  <td>{r.name}{r.is_survey ? <span className="chip" style={{ marginLeft: 6 }}>{t('encuesta')}</span> : null}</td>
                  <td>{fnLabel(r.function)}</td>
                  <td>{r.sent}</td>
                  <td>{r.responded}</td>
                  <td><b>{r.response_rate}%</b></td>
                  <td className="muted">{detailId === r.id ? '▲' : '▼'}</td>
                </tr>
                {detailId === r.id ? (
                  <tr>
                    <td colSpan="6">
                      {detailBusy ? <div className="muted">{t('Cargando...')}</div> : null}
                      {!detailBusy && detail ? (
                        <div style={{ padding: '10px 4px' }} {...nac('campanias.results.detail.' + r.id, 'region')}>
                          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
                            <KpiTile label={t('Enviados')} value={fmtInt(detail.sent)} nacId="campanias.results.kpi.sent" />
                            <KpiTile label={t('Respondieron')} value={fmtInt(detail.responded)} tone="ok" nacId="campanias.results.kpi.responded" />
                            <KpiTile label={t('Tasa de respuesta')} value={detail.response_rate + '%'} nacId="campanias.results.kpi.rate" />
                            {detail.survey ? <KpiTile label={t('Encuesta completa')} value={fmtInt(detail.survey.completed)} sub={detail.survey.partial ? detail.survey.partial + ' ' + t('parciales') : null} nacId="campanias.results.kpi.survey" /> : null}
                          </div>
                          {detail.survey ? (
                            <div style={{ marginBottom: 14 }}>
                              <div className="sub" style={{ marginBottom: 6 }}>{t('Promedio por punto (1 a 5)')}</div>
                              <BarChart data={detail.survey.points} labelKey="label" valueKey="avg" format={(v) => (v == null ? '-' : v + ' / 5')} />
                            </div>
                          ) : null}
                          <div className="sub" style={{ marginBottom: 6 }}>{t('Afiliados')} <span className="chip">{detail.affiliates.length}</span></div>
                          <table className="grid" {...nac('campanias.results.affiliates', 'region')}>
                            <thead><tr><th>{t('Afiliado')}</th><th>{t('Enviado')}</th><th>{t('Respondio')}</th><th>{t('Respuesta')}</th></tr></thead>
                            <tbody>
                              {detail.affiliates.map((a, i) => (
                                <tr key={a.conversation_id + '-' + i}>
                                  <td>{a.name} <span className="muted" style={{ fontSize: 12 }}>{a.external_id}</span></td>
                                  <td className="muted" style={{ fontSize: 12 }}>{a.sent_at ? a.sent_at.slice(0, 16).replace('T', ' ') : '-'}</td>
                                  <td><span className={a.responded ? 'chip chip-ok' : 'chip'}>{a.responded ? t('si') : t('no')}</span></td>
                                  <td>{a.response_text || <span className="muted">-</span>}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ) : null}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card" style={{ marginTop: 22 }} {...nac('campanias.docs', 'region')}>
        <div className="sub" style={{ marginBottom: 8 }}>{t('Documentos por funcion')}</div>
        <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>{t('La documentacion a enviar vive en un directorio por funcion. Aca podes ver y sumar documentos.')}</div>
        <form onSubmit={saveDoc} className="form-row" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div className="field">
            <label className="field-label">{t('Funcion')}</label>
            <select className="select" value={docForm.function} onChange={(e) => setDocForm({ ...docForm, function: e.target.value })} {...nac('campanias.doc.function', 'field')}>
              {functions.map((f) => <option key={f.key} value={f.key}>{fnLabel(f.key)}</option>)}
            </select>
          </div>
          <div className="field">
            <label className="field-label">{t('Slug')}</label>
            <input className="input" value={docForm.slug} onChange={(e) => setDocForm({ ...docForm, slug: e.target.value })} placeholder="satisfaccion_general" {...nac('campanias.doc.slug', 'field')} />
          </div>
          <div className="field">
            <label className="field-label">{t('Titulo')}</label>
            <input className="input" value={docForm.title} onChange={(e) => setDocForm({ ...docForm, title: e.target.value })} {...nac('campanias.doc.title', 'field')} />
          </div>
          <div className="field">
            <label className="field-label">{t('Asunto (email)')}</label>
            <input className="input" value={docForm.subject} onChange={(e) => setDocForm({ ...docForm, subject: e.target.value })} {...nac('campanias.doc.subject', 'field')} />
          </div>
          <div className="field" style={{ flex: '1 1 100%' }}>
            <label className="field-label">{t('Cuerpo (usa {name} para personalizar)')}</label>
            <textarea className="input" value={docForm.body} onChange={(e) => setDocForm({ ...docForm, body: e.target.value })} rows={3} {...nac('campanias.doc.body', 'field')} />
          </div>
          <button className="btn-primary" disabled={docBusy || !docForm.slug || !docForm.body} {...nac('campanias.doc.save', 'action', 'submit', { state: docBusy ? 'disabled' : null })}>{t('Guardar documento')}</button>
        </form>
        <div style={{ marginTop: 12 }}>
          {functions.map((f) => (
            <div key={f.key} style={{ marginBottom: 6 }}>
              <b>{fnLabel(f.key)}:</b>{' '}
              {f.documents.length === 0 ? <span className="muted">{t('sin documentos')}</span> : f.documents.map((d) => <span key={d.slug} className="chip" style={{ marginRight: 6 }}>{d.title}</span>)}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
