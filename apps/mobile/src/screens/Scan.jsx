import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';

// Escaneo con BarcodeDetector si el navegador lo soporta; si no, input manual.
// Nunca bloquea: sin soporte o sin camara cae a la carga manual del codigo.
//
// Flujo (refinamiento mobile PND-043): capturar codigo -> RESOLVER a producto (barrido
// codigo->producto) -> el operario CONFIRMA cuantas unidades de esa presentacion entran.
// Recien ahi se cierra el step, fijando product_id + qty (unidades base) en el motor. Asi
// la entrada deja de capturar "texto suelto": queda el producto y la cantidad real. Si el
// codigo no resuelve (offline / desconocido), NO finge: avisa y permite reintentar o mandar
// solo el codigo (que el motor rechaza fail-closed para no asentar basura).
export default function Scan({ task, busy, onResult, onCancel }) {
  const supported = typeof window !== 'undefined' && 'BarcodeDetector' in window;
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const rafRef = useRef(0);
  const [manual, setManual] = useState('');
  const [error, setError] = useState('');
  const [scanning, setScanning] = useState(supported);
  const [resolving, setResolving] = useState(false);
  // Captura pendiente de confirmacion: { code, source, resolved, resolveError }.
  const [capture, setCapture] = useState(null);
  // Unidades de la presentacion escaneada que entran (ej: 3 cajas). Cantidad base = units * base_units_per_scan.
  const [units, setUnits] = useState('1');

  useEffect(() => {
    // Al pasar a la pantalla de confirmacion, apagar la camara: ya no escaneamos.
    if (!supported || capture) return undefined;
    let alive = true;
    let detector;
    try {
      detector = new window.BarcodeDetector();
    } catch {
      setScanning(false);
      return undefined;
    }

    async function start() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (!alive) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const v = videoRef.current;
        if (v) {
          v.srcObject = stream;
          await v.play().catch(() => {});
        }
        tick(detector);
      } catch {
        if (alive) {
          setScanning(false);
          setError(t('No se pudo abrir la camara. Ingresa el codigo a mano.'));
        }
      }
    }

    async function tick(det) {
      if (!alive || !videoRef.current) return;
      try {
        const codes = await det.detect(videoRef.current);
        if (codes && codes.length) {
          finish(codes[0].rawValue, 'camara');
          return;
        }
      } catch {
        // ignora frames sin deteccion
      }
      rafRef.current = requestAnimationFrame(() => tick(det));
    }

    start();
    return () => {
      alive = false;
      cancelAnimationFrame(rafRef.current);
      if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supported, capture]);

  function stopCamera() {
    cancelAnimationFrame(rafRef.current);
    if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
  }

  // Tras capturar el codigo lo resuelve a producto y pasa a la CONFIRMACION (no cierra aun).
  // Si el server esta caido o el codigo no existe, tambien pasa a la confirmacion pero con el
  // error a la vista, para que el operario decida (reintentar o mandar solo el codigo).
  async function finish(code, source) {
    stopCamera();
    setResolving(true);
    let resolved = null;
    let resolveError = null;
    try {
      resolved = await api.resolveBarcode(code);
    } catch (e) {
      resolveError = e.offline ? 'sin_conexion' : (e.status === 404 ? 'codigo_desconocido' : 'error');
    }
    setResolving(false);
    setUnits('1');
    setCapture({ code, source, resolved, resolveError });
  }

  function submitManual(e) {
    e.preventDefault();
    if (!manual.trim()) return;
    finish(manual.trim(), 'manual');
  }

  // Confirmar la entrada resuelta: fija product_id + qty (unidades base) y cierra el step.
  function confirmResolved() {
    const r = capture.resolved;
    const per = Number(r.base_units_per_scan || 1);
    const u = Math.max(1, Math.floor(Number(units) || 1));
    onResult({
      type: 'scan',
      code: capture.code,
      source: capture.source,
      resolved: r,
      resolveError: null,
      units: u,
      qty: u * per,
    });
  }

  // Mandar solo el codigo (sin producto): para steps de escaneo que no requieren resolucion.
  // En la entrada de insumos el motor lo rechaza fail-closed (no asienta producto desconocido).
  function submitCodeOnly() {
    onResult({
      type: 'scan',
      code: capture.code,
      source: capture.source,
      resolved: null,
      resolveError: capture.resolveError,
      units: null,
      qty: null,
    });
  }

  function rescan() {
    setCapture(null);
    setManual('');
    setError('');
    setScanning(supported);
  }

  // ---------- Pantalla de CONFIRMACION (post-resolucion) ----------
  if (capture) {
    const r = capture.resolved;
    const per = Number(r?.base_units_per_scan || 1);
    const u = Math.max(1, Math.floor(Number(units) || 1));
    return (
      <div {...nac('view.scan', 'region')}>
        <h2>{t('Confirmar entrada')}</h2>
        <div className="sub">{task?.name}</div>
        <div className="accent-bar" />

        <div className="result">
          <div className="r-title">{t('Codigo escaneado ({source})', { source: capture.source })}</div>
          <div className="r-value" {...nac('scan.capture.code', 'value')}>{capture.code}</div>
        </div>

        {r?.product ? (
          <>
            <div className="result" style={{ marginTop: 12 }}>
              <div className="r-title">{t('Producto')}</div>
              <div className="r-value" {...nac('scan.capture.product', 'value')}>{r.product.name} ({r.product.code})</div>
              {r.presentation ? (
                <div className="sub" {...nac('scan.capture.presentation', 'value')}>
                  {r.presentation.level_name} = {per} {r.product.base_uom}
                </div>
              ) : null}
            </div>

            <label className="field-label" style={{ display: 'block', marginTop: 12 }}>
              <span style={{ display: 'block', marginBottom: 4 }}>
                {t('Cantidad de {level} que entran *', { level: r.presentation ? r.presentation.level_name : t('unidades') })}
              </span>
              <input
                className="input"
                type="number"
                min="1"
                step="1"
                inputMode="numeric"
                value={units}
                onChange={(e) => setUnits(e.target.value)}
                {...nac('scan.units', 'field')}
              />
            </label>

            <div className="banner" style={{ borderColor: 'var(--accent)', marginTop: 10 }} {...nac('scan.total', 'value')}>
              {t('Total a ingresar: {qty} {uom}', { qty: u * per, uom: r.product.base_uom })}
            </div>

            <div className="row2" style={{ marginTop: 16 }}>
              <button className="btn-ghost" type="button" onClick={rescan} disabled={busy}
                {...nac('scan.rescan', 'action', 'dismiss', { state: busy ? 'disabled' : null })}>
                {t('Volver a escanear')}
              </button>
              <button className="btn" type="button" onClick={confirmResolved} disabled={busy || u < 1}
                {...nac('scan.confirm', 'action', 'submit', { state: (busy || u < 1) ? 'disabled' : null })}>
                {busy ? t('Guardando...') : t('Confirmar entrada')}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="banner" style={{ marginTop: 12 }} {...nac('scan.unresolved', 'value', null, { state: 'error' })}>
              {capture.resolveError === 'sin_conexion'
                ? t('Sin conexion: no se pudo resolver el producto. Podes reintentar cuando vuelva la red.')
                : capture.resolveError === 'codigo_desconocido'
                  ? t('Codigo no reconocido: cargalo en la presentacion (ABM) para que apunte a un producto.')
                  : t('No se pudo resolver el producto a partir del codigo.')}
            </div>
            <div className="row2" style={{ marginTop: 16 }}>
              <button className="btn" type="button" onClick={rescan} disabled={busy}
                {...nac('scan.rescan', 'action', 'dismiss', { state: busy ? 'disabled' : null })}>
                {t('Volver a escanear')}
              </button>
              <button className="btn-ghost" type="button" onClick={submitCodeOnly} disabled={busy}
                {...nac('scan.code_only', 'action', 'submit', { state: busy ? 'disabled' : null })}>
                {t('Mandar solo el codigo')}
              </button>
            </div>
          </>
        )}
      </div>
    );
  }

  // ---------- Pantalla de ESCANEO (captura) ----------
  return (
    <div {...nac('view.scan', 'region')}>
      <h2>{t('Escanear')}</h2>
      <div className="sub">{task?.name}</div>
      <div className="accent-bar" />

      {error ? <div className="banner" {...nac('scan.error', 'value', null, { state: 'error' })}>{error}</div> : null}
      {resolving ? <div className="banner" style={{ borderColor: 'var(--accent)' }} {...nac('scan.resolving', 'value', null, { state: 'loading' })}>{t('Resolviendo producto...')}</div> : null}

      {scanning ? (
        <div className="scan-view">
          <video ref={videoRef} muted playsInline />
        </div>
      ) : (
        <div className="scan-view">
          <div className="scan-hint">
            {supported
              ? t('Camara no disponible. Ingresa el codigo manualmente.')
              : t('Este dispositivo no soporta escaneo por camara. Ingresa el codigo manualmente.')}
          </div>
        </div>
      )}

      <form className="stack" onSubmit={submitManual} {...nac('scan.form', 'region', 'submit')}>
        <input
          className="input"
          placeholder={t('Codigo (manual)')}
          value={manual}
          onChange={(e) => setManual(e.target.value)}
          inputMode="text"
          autoComplete="off"
          {...nac('scan.manual', 'field')}
        />
        <button
          className="btn"
          type="submit"
          disabled={!manual.trim() || resolving}
          {...nac('scan.submit', 'action', 'submit', { state: (!manual.trim() || resolving) ? 'disabled' : null })}
        >
          {t('Confirmar codigo')}
        </button>
        <button
          className="btn-ghost"
          type="button"
          onClick={() => { stopCamera(); onCancel(); }}
          {...nac('scan.cancel', 'action', 'dismiss')}
        >
          {t('Cancelar')}
        </button>
      </form>
    </div>
  );
}
