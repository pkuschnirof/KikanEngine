import React from 'react';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';

// Confirmacion del resultado de una operacion. Cuando hubo conexion, la operacion
// YA fue registrada en el motor (App la envio antes de llegar aca); en modo demo
// solo se muestra lo capturado. El texto lo deja claro para no vender humo.
export default function Confirm({ result, onDone }) {
  const demo = !!result.demo;
  const title = result.type === 'approval'
    ? (result.decision === 'approve' ? t('Aprobacion registrada') : t('Rechazo registrado'))
    : t('Operacion registrada');

  return (
    <div {...nac('view.confirm', 'region')}>
      <h2>{demo ? t('Operacion (demo)') : title}</h2>
      <div className="sub">{result.task?.name}</div>
      <div className="accent-bar" />

      {!demo ? (
        <div className="banner" style={{ borderColor: 'var(--accent)' }} {...nac('confirm.status', 'value')}>
          {t('Registrado en el servidor.')}
        </div>
      ) : (
        <div className="banner" {...nac('confirm.status', 'value', null, { state: 'error' })}>{t('Modo demo: no se registro en el servidor.')}</div>
      )}

      {result.type === 'scan' ? (
        <div className="result">
          <div className="r-title">{t('Codigo escaneado')} ({result.source})</div>
          <div className="r-value">{result.code}</div>
          {result.resolved?.product ? (
            <>
              <div className="r-title" style={{ marginTop: 10 }}>{t('Producto')}</div>
              <div className="r-value">{result.resolved.product.name} ({result.resolved.product.code})</div>
              {result.resolved.presentation ? (
                <div className="sub">
                  {result.resolved.presentation.level_name} = {result.resolved.base_units_per_scan} {result.resolved.product.base_uom}
                </div>
              ) : null}
              {result.qty != null ? (
                <div className="sub" {...nac('confirm.qty', 'value')} style={{ marginTop: 6 }}>
                  {t('Ingresado:')} {result.units} x {result.resolved.base_units_per_scan} = {result.qty} {result.resolved.product.base_uom}
                </div>
              ) : null}
            </>
          ) : (
            <div className="banner" style={{ marginTop: 10 }}>
              {result.resolveError === 'sin_conexion'
                ? t('Sin conexion: no se pudo resolver el producto. El codigo quedo guardado.')
                : result.resolveError === 'codigo_desconocido'
                  ? t('Codigo no reconocido: cargalo en la presentacion (ABM) para que apunte a un producto.')
                  : t('No se pudo resolver el producto a partir del codigo.')}
            </div>
          )}
        </div>
      ) : null}

      {result.type === 'sign' ? (
        <div className="result">
          <div className="r-title">{t('Firma capturada')}</div>
          {result.dataUrl ? <img src={result.dataUrl} alt={t('firma')} /> : null}
        </div>
      ) : null}

      {result.type === 'approval' ? (
        <div className="result">
          <div className="r-title">{t('Decision')}</div>
          <div className="r-value">{result.decision === 'approve' ? t('Aprobado') : t('Rechazado')}</div>
        </div>
      ) : null}

      {result.type === 'form' ? (
        <div className="result">
          <div className="r-title">{t('Operacion')}</div>
          <div className="r-value">{result.task?.stage}</div>
        </div>
      ) : null}

      <div style={{ marginTop: 20 }}>
        <button className="btn" type="button" onClick={onDone} {...nac('confirm.done', 'action', 'navigate')}>
          {t('Volver a mis operaciones')}
        </button>
      </div>
    </div>
  );
}
