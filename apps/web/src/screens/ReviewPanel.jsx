import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { BlocksView } from './Blocks.jsx';
import { t } from '../i18n/index.js';

// ReviewPanel: la pantalla de ejecucion de un step exec_view 'review'. Pide
// /worklist/:id/review (que corre el plugin review_view que la tarea declara) y muestra los
// BLOQUES de SOLO LECTURA para que la persona revise (impacto de receta, sugerencia de compra,
// ...). No edita datos: al dar "Confirmar revision" completa el step con un ack ({ reviewed:true })
// y el motor avanza el flujo. Reemplaza el modal generico "no requiere datos, marca hecho".
export default function ReviewPanel({ item, busy = false, onSubmit, onRelease }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    setData(null); setError(null);
    api.reviewContext(item.id)
      .then((d) => { if (alive) setData(d); })
      .catch((e) => { if (alive) setError(e.body?.error?.why || e.message || t('No se pudo cargar la revision')); });
    return () => { alive = false; };
  }, [item.id]);

  return (
    <div {...nac('worklist.review.' + item.id, 'region')}>
      {error ? (
        <div className="err-note" {...nac('worklist.review.err.' + item.id, 'region')}>{error}</div>
      ) : !data ? (
        <div className="muted" {...nac('worklist.review.loading.' + item.id, 'region')}>{t('Cargando la revision...')}</div>
      ) : (
        <div className="apctx" style={{ marginBottom: 10 }}>
          <BlocksView data={data} ns={'reviewctx.' + item.id} />
        </div>
      )}
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn-primary" disabled={busy || !!error} onClick={() => onSubmit({ reviewed: true })} {...nac('worklist.review.confirm.' + item.id, 'action', 'submit', { state: (busy || error) ? 'disabled' : null })}>
          {busy ? t('Confirmando...') : t('Confirmar revision')}
        </button>
        {onRelease && (
          <button className="btn-ghost" disabled={busy} onClick={onRelease} {...nac('worklist.release.' + item.id, 'action', 'dismiss', { state: busy ? 'disabled' : null })}>
            {t('Liberar')}
          </button>
        )}
      </div>
    </div>
  );
}
