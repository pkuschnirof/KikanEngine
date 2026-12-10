import React, { useState } from 'react';
import { nac } from '../nac.js';
import FnIcon from '../icons.jsx';
import { t } from '../i18n/index.js';

// Etiqueta de un modulo: usa module_view del catalogo (multilenguaje) con fallback al slug.
function moduleLabel(p) {
  return p.module_view?.name || p.module || null;
}

// Como se dispara una automatizacion (para la tarjeta): evento / cron / manual.
function triggerLabel(trg) {
  if (trg === 'schedule_cron') return t('Agendada (cron) + manual');
  if (trg === 'barcode_scan' || trg === 'scan') return t('Por escaneo + manual');
  if (trg === 'manual') return t('Manual');
  return (trg ? t('Por evento ({trg}) + manual', { trg }) : t('Manual'));
}

// Lista las pipelines del catalogo. Click en la tarjeta abre el tablero kanban;
// el boton "Iniciar" instancia una corrida nueva y salta a su tablero.
// Un filtro por burbujas de MODULO (Stock / Fabricacion / Sistema) acota la lista.
// Ademas lista las AUTOMATIZACIONES (sazanamis), que se pueden ejecutar a mano (al click),
// igual que un kawa -- tambien corren por evento o por agenda del orquestador.
export default function Dashboard({ pipelines, sazanamis = [], onOpen, onStart, onRunSazanami, busy }) {
  const [moduleFilter, setModuleFilter] = useState(null);
  const [sazState, setSazState] = useState({}); // slug -> { busy, result, error }

  async function runSaz(slug) {
    setSazState((s) => ({ ...s, [slug]: { busy: true } }));
    try {
      const res = await onRunSazanami(slug);
      setSazState((s) => ({ ...s, [slug]: { busy: false, result: res } }));
    } catch (e) {
      setSazState((s) => ({ ...s, [slug]: { busy: false, error: e?.body?.error?.why || e?.message || t('No se pudo ejecutar') } }));
    }
  }

  // Modulos presentes en el catalogo, en orden de primera aparicion (burbujas del filtro).
  const modules = [];
  const seen = new Set();
  for (const p of pipelines) {
    const slug = p.module || null;
    const key = slug || '_none';
    if (seen.has(key)) continue;
    seen.add(key);
    modules.push({ slug, label: moduleLabel(p) || t('Sin modulo') });
  }
  const shown = moduleFilter ? pipelines.filter((p) => (p.module || null) === moduleFilter) : pipelines;

  if (!pipelines.length) {
    return (
      <div {...nac('view.dashboard', 'region')}>
        <div className="page-head">
          <h2>{t('Operaciones')}</h2>
          <div className="sub">{t('No hay pipelines en el catalogo.')}</div>
        </div>
      </div>
    );
  }
  return (
    <div {...nac('view.dashboard', 'region')}>
      <div className="page-head">
        <h2>{t('Operaciones')}</h2>
        <div className="sub">{t('{shown} de {total} pipelines', { shown: shown.length, total: pipelines.length })}{moduleFilter ? t(' (filtrado)') : ''}</div>
      </div>

      {modules.length > 1 ? (
        <div className="filter-bubbles" {...nac('dashboard.module_filter', 'region')}>
          <button
            className={'bubble' + (moduleFilter === null ? ' active' : '')}
            onClick={() => setModuleFilter(null)}
            {...nac('dashboard.module.all', 'action', 'toggle', { state: moduleFilter === null ? 'selected' : null })}
          >
            {t('Todos')}
          </button>
          {modules.map((m) => (
            <button
              key={m.slug || '_none'}
              className={'bubble' + (moduleFilter === m.slug ? ' active' : '')}
              onClick={() => setModuleFilter(m.slug)}
              {...nac('dashboard.module.' + (m.slug || 'none'), 'action', 'toggle', { state: moduleFilter === m.slug ? 'selected' : null })}
            >
              {m.label}
            </button>
          ))}
        </div>
      ) : null}

      <div className="card-grid">
        {shown.map((p) => (
          <div key={p.slug} className="pcard" onClick={() => onOpen(p.slug)} {...nac('dashboard.card.' + p.slug, 'region', 'open')}>
            {p.kanji ? <div className="kanji">{p.kanji}</div> : null}
            {moduleLabel(p) ? <span className="module-chip" {...nac('dashboard.card_module.' + p.slug, 'value')}>{moduleLabel(p)}</span> : null}
            <h3>{p.name}</h3>
            <div className="desc">{p.description}</div>
            <div className="stages">
              {p.stages.map((s) => (
                <span key={s.slug} className="stage-chip">
                  <span className="dot" style={{ background: s.color }} />
                  {s.name}
                </span>
              ))}
            </div>
            <div className="pcard-actions">
              <button
                className="btn-primary"
                disabled={busy}
                onClick={(e) => { e.stopPropagation(); onStart(p.slug, { title: p.name }); }}
                {...nac('dashboard.start.' + p.slug, 'action', 'submit', { state: busy ? 'disabled' : null })}
              >
                {t('Iniciar')}
              </button>
              <button
                className="btn-ghost"
                onClick={(e) => { e.stopPropagation(); onOpen(p.slug); }}
                {...nac('dashboard.open.' + p.slug, 'action', 'open')}
              >
                {t('Abrir tablero')}
              </button>
            </div>
          </div>
        ))}
      </div>

      {sazanamis && sazanamis.length && onRunSazanami ? (
        <div style={{ marginTop: 28 }} {...nac('view.dashboard_automations', 'region')}>
          <div className="page-head">
            <h2>{t('Automatizaciones')}</h2>
            <div className="sub">{t('{n} disparables a mano', { n: sazanamis.length })}</div>
          </div>
          <div className="card-grid">
            {sazanamis.map((s) => {
              const st = sazState[s.slug] || {};
              return (
                <div key={s.slug} className="pcard" {...nac('dashboard.saz_card.' + s.slug, 'region')}>
                  <h3><FnIcon name="zap" /> {s.name}</h3>
                  <div className="desc">{triggerLabel(s.trigger)}</div>
                  {st.result ? (
                    <div className="stages">
                      <span className={'stage-chip'} {...nac('dashboard.saz_result.' + s.slug, 'value')}>
                        <span className="dot" style={{ background: st.result.status === 'succeeded' ? 'var(--ok, #4a9d5a)' : st.result.status === 'failed' ? '#e05a4a' : 'var(--gold, #c8a24a)' }} />
                        {t('Ejecutada:')} {st.result.status}{st.result.duration_ms != null ? ' (' + st.result.duration_ms + 'ms)' : ''}
                      </span>
                    </div>
                  ) : null}
                  {st.error ? <div className="err-note" style={{ marginTop: 8 }} {...nac('dashboard.saz_error.' + s.slug, 'value')}>{st.error}</div> : null}
                  <div className="pcard-actions">
                    <button
                      className="btn-primary"
                      disabled={st.busy || busy}
                      onClick={() => runSaz(s.slug)}
                      {...nac('dashboard.saz_run.' + s.slug, 'action', 'submit', { state: st.busy ? 'disabled' : null })}
                    >
                      {st.busy ? t('Ejecutando...') : t('Ejecutar ahora')}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
