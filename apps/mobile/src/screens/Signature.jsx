import React, { useEffect, useRef, useState } from 'react';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';

// Captura de firma en <canvas> con pointer events. Botones limpiar/guardar;
// guardar devuelve un dataURL PNG.
export default function Signature({ task, onResult, onCancel }) {
  const canvasRef = useRef(null);
  const ctxRef = useRef(null);
  const drawing = useRef(false);
  const [hasInk, setHasInk] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // Escala al DPR para trazo nitido.
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return; // entorno sin canvas 2D (p.ej. tests headless): no dibuja, no rompe.
    ctx.scale(dpr, dpr);
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // Color de trazo tomado del token de acento.
    const accent = getComputedStyle(document.documentElement)
      .getPropertyValue('--accent')
      .trim();
    ctx.strokeStyle = accent || '#c8a24a';
    ctxRef.current = ctx;
  }, []);

  function pos(e) {
    const rect = canvasRef.current.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function down(e) {
    if (!ctxRef.current) return;
    e.preventDefault();
    drawing.current = true;
    const { x, y } = pos(e);
    const ctx = ctxRef.current;
    ctx.beginPath();
    ctx.moveTo(x, y);
    canvasRef.current.setPointerCapture?.(e.pointerId);
  }

  function move(e) {
    if (!drawing.current || !ctxRef.current) return;
    const { x, y } = pos(e);
    const ctx = ctxRef.current;
    ctx.lineTo(x, y);
    ctx.stroke();
    if (!hasInk) setHasInk(true);
  }

  function up() {
    drawing.current = false;
  }

  function clear() {
    const canvas = canvasRef.current;
    const ctx = ctxRef.current;
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasInk(false);
  }

  function save() {
    const dataUrl = canvasRef.current.toDataURL('image/png');
    onResult({ type: 'sign', task, dataUrl });
  }

  return (
    <div {...nac('view.sign', 'region')}>
      <h2>{t('Firmar')}</h2>
      <div className="sub">{task?.name}</div>
      <div className="accent-bar" />

      <canvas
        ref={canvasRef}
        className="sig-pad"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerLeave={up}
        onPointerCancel={up}
        {...nac('sign.pad', 'field')}
      />

      <div className="row2">
        <button className="btn-ghost" type="button" onClick={clear} {...nac('sign.clear', 'action', 'dismiss')}>
          {t('Limpiar')}
        </button>
        <button
          className="btn"
          type="button"
          onClick={save}
          disabled={!hasInk}
          {...nac('sign.save', 'action', 'submit', { state: !hasInk ? 'disabled' : null })}
        >
          {t('Guardar firma')}
        </button>
      </div>
      <div style={{ marginTop: 12 }}>
        <button className="btn-ghost" type="button" onClick={onCancel} {...nac('sign.cancel', 'action', 'dismiss')}>
          {t('Cancelar')}
        </button>
      </div>
    </div>
  );
}
