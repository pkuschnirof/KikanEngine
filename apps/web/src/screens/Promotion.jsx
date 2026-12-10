import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';

// Promocion UAT -> PRD (ventana de config). Modelo: se hace y prueba en UAT, luego se
// exporta a PRD EN VENTANA. Esta pantalla:
//   1) Exporta el BUNDLE de config declarativa (kawas + sazanamis + acciones + hash) del
//      entorno actual -- descargable / copiable.
//   2) Previsualiza la promocion: pega un bundle ENTRANTE (UAT) y muestra el DIFF por seccion
//      (added / changed / removed) contra la config ACTUAL, sin aplicar nada (la ventana).
//   3) Doctor: valida la integridad de la config (nodos sin resolver) antes de promover.
// El APPLY sobre PRD corre EN el entorno destino (paso posterior); aca es exportar + revisar.

function DiffSection({ name, d }) {
  const total = (d.added?.length || 0) + (d.changed?.length || 0) + (d.removed?.length || 0);
  return (
    <div style={{ marginBottom: 10 }} {...nac('promocion.diff.' + name, 'value')}>
      <div style={{ fontWeight: 600 }}>{name} <span className="muted">({total} {t('cambios')})</span></div>
      {total === 0 ? <div className="muted">{t('sin cambios')}</div> : (
        <ul style={{ margin: '4px 0 0 16px' }}>
          {(d.added || []).map((s) => <li key={'a' + s}><span className="chip">{t('nuevo')}</span> {s}</li>)}
          {(d.changed || []).map((s) => <li key={'c' + s}><span className="chip muted-chip">{t('cambia')}</span> {s}</li>)}
          {(d.removed || []).map((s) => <li key={'r' + s}><span className="chip muted-chip">{t('quita')}</span> {s}</li>)}
        </ul>
      )}
    </div>
  );
}

export default function Promotion() {
  const [bundle, setBundle] = useState(null);
  const [err, setErr] = useState(null);
  const [incoming, setIncoming] = useState('');
  const [preview, setPreview] = useState(null);
  const [previewErr, setPreviewErr] = useState(null);
  const [doctor, setDoctor] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    api.admin.configBundle().then((b) => alive && setBundle(b)).catch((e) => alive && setErr(e.message));
    return () => { alive = false; };
  }, []);

  function download() {
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'config-bundle-' + (bundle?.meta?.client || 'yujin') + '-' + (bundle?.meta?.environment || 'env') + '.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function runPreview() {
    setPreviewErr(null); setPreview(null); setBusy(true);
    try {
      const parsed = JSON.parse(incoming);
      const res = await api.admin.previewBundle(parsed);
      setPreview(res);
    } catch (e) {
      setPreviewErr(e.name === 'SyntaxError' ? t('El texto pegado no es JSON valido.') : (e.body?.error?.why || e.message));
    } finally { setBusy(false); }
  }

  async function runDoctor() {
    setDoctor(null);
    try { setDoctor(await api.admin.configDoctor()); }
    catch (e) { setDoctor({ error: e.body?.error?.why || e.message }); }
  }

  return (
    <div {...nac('view.promocion', 'region')}>
      <div className="notice">{t('Ciclo UAT -> PRD: se hace y prueba en UAT, luego se promueve a PRD EN VENTANA. Esta pantalla exporta el bundle de config declarativa (kawas + sazanamis + acciones) y previsualiza el diff antes de aplicar. No aplica nada -- el apply corre en el entorno destino.')}</div>

      <h4 style={{ marginTop: 14 }}>{t('1. Exportar bundle del entorno actual')}</h4>
      {err ? <div className="err-note">{t('No se pudo cargar el bundle:')} {err}</div> : !bundle ? <div className="muted">{t('Cargando...')}</div> : (
        <div className="card">
          <div>{t('Cliente:')} <b>{bundle.meta?.client || '-'}</b> &middot; {t('Entorno:')} <b>{bundle.meta?.environment || '-'}</b></div>
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
            {bundle.meta?.counts?.pipelines} {t('circuitos')} &middot; {bundle.meta?.counts?.sazanami} {t('automatizaciones')} &middot; {bundle.meta?.counts?.actions} {t('acciones')} &middot; hash {String(bundle.meta?.hash || '').slice(0, 12)}
          </div>
          <div style={{ marginTop: 10 }}>
            <button className="btn-primary" onClick={download} {...nac('promocion.export', 'action', 'submit')}>{t('Descargar bundle')}</button>
          </div>
        </div>
      )}

      <h4 style={{ marginTop: 18 }}>{t('2. Previsualizar promocion (ventana)')}</h4>
      <p className="muted" style={{ fontSize: 13 }}>{t('Pega el bundle exportado desde UAT para comparar contra la config actual (destino).')}</p>
      <textarea className="input" rows={6} value={incoming} onChange={(e) => setIncoming(e.target.value)}
        placeholder='{ "meta": { "kind": "yujin-config-bundle", ... }, "pipelines": [...], ... }'
        style={{ fontFamily: 'monospace', fontSize: 12, width: '100%' }} {...nac('promocion.incoming', 'field')} />
      <div style={{ marginTop: 8 }}>
        <button className="btn-primary" onClick={runPreview} disabled={busy || !incoming.trim()} {...nac('promocion.preview', 'action', 'submit')}>{busy ? t('Comparando...') : t('Previsualizar diff')}</button>
      </div>
      {previewErr && <div className="err-note" style={{ marginTop: 8 }}>{previewErr}</div>}
      {preview && (
        <div className="card" style={{ marginTop: 10 }} {...nac('promocion.preview_result', 'region')}>
          {preview.identical
            ? <div className="chip">{t('Identico: no hay cambios para promover')}</div>
            : <div style={{ marginBottom: 6 }}>{t('Cambios totales:')} <b>{preview.diff?.total}</b></div>}
          <DiffSection name="pipelines" d={preview.diff?.pipelines || {}} />
          <DiffSection name="sazanami" d={preview.diff?.sazanami || {}} />
          <DiffSection name="actions" d={preview.diff?.actions || {}} />
        </div>
      )}

      <h4 style={{ marginTop: 18 }}>{t('3. Doctor (integridad previa)')}</h4>
      <button className="btn-ghost" onClick={runDoctor} {...nac('promocion.doctor', 'action', 'submit')}>{t('Validar integridad')}</button>
      {doctor && (
        <div className="card" style={{ marginTop: 10 }} {...nac('promocion.doctor_result', 'region')}>
          {doctor.error ? <div className="err-note">{doctor.error}</div> : (
            <>
              <div>{doctor.ok ? <span className="chip">{t('Config sana')}</span> : <span className="chip muted-chip">{doctor.summary?.errors || 0} {t('errores')} &middot; {doctor.summary?.warnings || 0} {t('avisos')}</span>}</div>
              {(doctor.findings || []).length > 0 && (
                <ul style={{ margin: '8px 0 0 16px' }}>
                  {doctor.findings.map((f, i) => (
                    <li key={i}><span className={'chip ' + (f.level === 'error' ? '' : 'muted-chip')}>{f.level}</span> <span className="muted">{f.where}</span> {f.message}</li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
