import React, { useState } from 'react';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';
import ApprovalContext from './ApprovalContext.jsx';

// Decision del Gerente sobre una aprobacion pendiente (merma fuera de tolerancia,
// cambio de receta, toma de inventario). Contrato del motor: approve | reject.
// El motivo es obligatorio al rechazar (queda asentado en la corrida).
export default function Approve({ task, busy, onDecide, onCancel }) {
  const [reason, setReason] = useState('');

  return (
    <div {...nac('view.approve', 'region')}>
      <h2>{t('Aprobacion')}</h2>
      <div className="sub">{task?.name}</div>
      <div className="accent-bar" />

      <div className="result">
        <div className="r-title">{t('Circuito')}</div>
        <div className="r-value" {...nac('approve.pipeline', 'value')}>{task?.pipeline || '-'}</div>
        <div className="r-title" style={{ marginTop: 8 }}>{t('Etapa')}</div>
        <div className="r-value" {...nac('approve.stage', 'value')}>{task?.stage || '-'}</div>
      </div>

      {/* Info de decision que arma el plugin approval_view: el Gerente ve lo necesario
          (ej receta: vigente vs propuesta + motivo) sin salir de la pantalla. */}
      {task?.origin === 'approval' && task?.id != null && <ApprovalContext approvalId={task.id} />}

      <div className="stack" style={{ marginTop: 16 }}>
        <label className="field-label" htmlFor="reason">{t('Motivo (obligatorio al rechazar)')}</label>
        <textarea id="reason" className="input" rows={3} value={reason}
          onChange={(e) => setReason(e.target.value)} placeholder={t('Motivo de la decision')}
          {...nac('approve.reason', 'field')} />
      </div>

      <div className="row2" style={{ marginTop: 16 }}>
        <button className="btn-ghost" type="button" disabled={busy || !reason.trim()}
          onClick={() => onDecide('reject', reason.trim())}
          {...nac('approve.reject', 'action', 'submit', { state: (busy || !reason.trim()) ? 'disabled' : null })}>
          {t('Rechazar')}
        </button>
        <button className="btn" type="button" disabled={busy}
          onClick={() => onDecide('approve', reason.trim() || null)}
          {...nac('approve.approve', 'action', 'submit', { state: busy ? 'disabled' : null })}>
          {busy ? t('Enviando...') : t('Aprobar')}
        </button>
      </div>

      <div style={{ marginTop: 12 }}>
        <button className="btn-ghost" type="button" onClick={onCancel} disabled={busy}
          {...nac('approve.cancel', 'action', 'dismiss', { state: busy ? 'disabled' : null })}>
          {t('Volver')}
        </button>
      </div>
    </div>
  );
}
