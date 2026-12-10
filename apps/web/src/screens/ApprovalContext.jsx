import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { Block } from './Blocks.jsx';
import { t } from '../i18n/index.js';

// Renderer del contexto de una aprobacion. Pide /approvals/:id/context (que corre el plugin de
// vista approval_view declarado por la tarea) y dibuja los BLOQUES estructurados que devuelve
// (fields / table / note) con el renderer generico compartido (Blocks.jsx). Es agnostico:
// agregar una vista nueva es soltar un plugin en el backend, cero codigo aca.

export default function ApprovalContext({ approvalId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    setData(null); setError(null);
    api.approvalContext(approvalId)
      .then((d) => { if (alive) setData(d); })
      .catch((e) => { if (alive) setError(e.body?.error?.why || e.message || t('No se pudo cargar el detalle')); });
    return () => { alive = false; };
  }, [approvalId]);

  if (error) return <div className="err-note" {...nac('approvalctx.err', 'region')}>{error}</div>;
  if (!data) return <div className="muted" {...nac('approvalctx.loading', 'region')}>{t('Cargando el detalle de la solicitud...')}</div>;

  return (
    <div className="apctx" {...nac('approvalctx.' + approvalId, 'region')}>
      {data.summary && <div className="muted apctx-summary">{t(data.summary)}</div>}
      {(data.blocks || []).map((b, i) => <Block key={i} block={b} idx={i} />)}
    </div>
  );
}
