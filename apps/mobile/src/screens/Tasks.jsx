import React from 'react';
import { nac } from '../nac.js';
import { t as tr } from '../i18n/index.js';

// "Mis operaciones": la cola de trabajo UNIFICADA del perfil (misma que la consola de
// escritorio, filtrada a la superficie del celular). Cada item abre su form EXACTO:
// escanear, firmar, aprobar o completar campos.
const KIND_LABEL = { scan: tr('Escanear'), sign: tr('Firmar'), approval: tr('Aprobar'), form: tr('Completar') };

// Id NAC-3 estable por item. buildItems arma nacKey = origin_id (sin colision entre tablas).
const itemNac = (t) => 'tasks.item.' + (t.nacKey || String(t.id).replace(/[^a-z0-9_.]+/gi, '_'));

export default function Tasks({ profile, items, loading, myKey, onOpenTask, onReload }) {
  // Estado de claim de un item frente a mi identidad: 'free' | 'mine' | 'other'.
  const claimOf = (t) => (t.claimed_by == null ? 'free' : (String(t.claimed_by) === String(myKey) ? 'mine' : 'other'));
  return (
    <div {...nac('view.tasks', 'region')}>
      <div className="row2" style={{ alignItems: 'center' }}>
        <div>
          <h2>{tr('Mis operaciones')}</h2>
          <div className="sub">{profile.name}</div>
        </div>
        <button
          className="link-btn"
          onClick={onReload}
          disabled={loading}
          {...nac('tasks.reload', 'action', 'search', { state: loading ? 'loading' : null })}
        >
          {loading ? tr('Cargando...') : tr('Actualizar')}
        </button>
      </div>
      <div className="accent-bar" />

      {items.length === 0 ? (
        <div className="muted" {...nac('tasks.empty', 'value')}>
          {loading ? tr('Cargando operaciones...') : tr('No hay operaciones pendientes para tu perfil.')}
        </div>
      ) : (
        <div className="tlist">
          {items.map((t) => {
            const cs = claimOf(t);
            return (
            <button
              key={t.id}
              className="trow"
              style={{ borderLeftColor: t.color, textAlign: 'left', opacity: cs === 'other' ? 0.55 : 1 }}
              onClick={() => onOpenTask(t)}
              {...nac(itemNac(t), 'action', 'open', { state: cs === 'other' ? 'disabled' : null })}
            >
              <div className="t-name">{tr(t.name)}</div>
              <div className="t-meta">
                <span className="badge">
                  <span className="dot" style={{ background: t.color }} />
                  {t.stage}
                </span>
                <span>{t.pipeline}</span>
                {cs === 'mine' && <span style={{ color: 'var(--accent)' }}>{tr('Tomada por vos')}</span>}
                {cs === 'other' && <span className="muted">{tr('Tomada:')} {t.claimed_by_label || tr('otro')}</span>}
                <span style={{ marginLeft: 'auto', color: 'var(--accent)' }}>
                  {KIND_LABEL[t.kind]}
                </span>
              </div>
            </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
