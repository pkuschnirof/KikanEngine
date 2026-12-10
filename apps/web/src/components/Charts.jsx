import React from 'react';
import { t } from '../i18n/index.js';

// Primitivas de visualizacion sumi-e, SIN dependencias (SVG puro). Usan los tokens de marca
// (var(--accent), petalos sumi-e) y SIEMPRE muestran el valor junto a la marca -> legibles sin
// depender solo del color (accesible). Son decorativas: el candado y los datos viven en el server.

// Paleta categorica: dorado de marca + petalos del logo Yujin. Se cicla si hay mas series.
export const SERIES_COLORS = [
  'var(--accent)', 'var(--sumi-indigo)', 'var(--sumi-teal)', 'var(--sumi-amber)',
  'var(--sumi-coral)', 'var(--sumi-plum)',
];
export const colorAt = (i) => SERIES_COLORS[i % SERIES_COLORS.length];

// --- formateadores de tiempo/numero ---
export function formatMs(ms) {
  if (ms == null || !Number.isFinite(ms)) return '-';
  const s = Math.round(ms / 1000);
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60);
  if (m < 60) return m + 'm' + (s % 60 ? ' ' + (s % 60) + 's' : '');
  const h = Math.floor(m / 60);
  if (h < 24) return h + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '');
  const d = Math.floor(h / 24);
  return d + 'd' + (h % 24 ? ' ' + (h % 24) + 'h' : '');
}
export const fmtInt = (n) => (n == null ? '-' : new Intl.NumberFormat().format(n));
export const fmtPct = (n) => (n == null ? '-' : n + '%');

// --- Tarjeta de KPI (stat tile) ---
export function KpiTile({ label, value, sub, tone, nacId }) {
  const toneVar = tone === 'danger' ? 'var(--danger)' : tone === 'warn' ? 'var(--warn)'
    : tone === 'ok' ? 'var(--ok)' : 'var(--accent-bright)';
  return (
    <div className="mm-kpi" data-nac-id={nacId} data-nac-role="value">
      <div className="mm-kpi-label">{label}</div>
      <div className="mm-kpi-value" style={{ color: toneVar }}>{value}</div>
      {sub != null && <div className="mm-kpi-sub">{sub}</div>}
    </div>
  );
}

// --- Funnel horizontal: cada paso como una barra proporcional al total, con conteo + % ---
export function Funnel({ steps, labels }) {
  const max = steps.length ? steps[0].count : 0;
  return (
    <div className="mm-funnel" role="img" aria-label={t('Funnel de atencion')}>
      {steps.map((s, i) => {
        const w = max > 0 ? Math.max(2, (s.count / max) * 100) : 2;
        return (
          <div className="mm-funnel-row" key={s.key}>
            <div className="mm-funnel-name">{labels[s.key] || s.key}</div>
            <div className="mm-funnel-track">
              <div className="mm-funnel-bar" style={{ width: w + '%', background: colorAt(i) }} />
            </div>
            <div className="mm-funnel-val">
              <b>{fmtInt(s.count)}</b>
              <span className="mm-dim">{s.of_total}% {s.of_prev != null ? '· ' + s.of_prev + '% ' + t('del paso previo') : ''}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// --- Barras horizontales (rankings / breakdowns) ---
export function BarChart({ data, labelKey = 'key', valueKey = 'total', format = fmtInt, colorIndex = 0, labelMap = null }) {
  const max = data.reduce((mx, d) => Math.max(mx, Number(d[valueKey]) || 0), 0);
  if (!data.length) return <div className="muted mm-empty">{t('Sin datos para el periodo.')}</div>;
  return (
    <div className="mm-bars">
      {data.map((d, i) => {
        const v = Number(d[valueKey]) || 0;
        const w = max > 0 ? Math.max(2, (v / max) * 100) : 0;
        const label = labelMap ? (labelMap[d[labelKey]] || d[labelKey]) : d[labelKey];
        return (
          <div className="mm-bar-row" key={String(d[labelKey]) + i}>
            <div className="mm-bar-name" title={String(label)}>{label}</div>
            <div className="mm-bar-track">
              <div className="mm-bar-fill" style={{ width: w + '%', background: colorAt(colorIndex) }} />
            </div>
            <div className="mm-bar-val">{format(v)}</div>
          </div>
        );
      })}
    </div>
  );
}

// --- Donut de composicion (por estado / intencion) con leyenda ---
export function Donut({ data, labelMap = null, size = 132 }) {
  const total = data.reduce((s, d) => s + (Number(d.count) || 0), 0);
  const r = size / 2 - 12;
  const c = 2 * Math.PI * r;
  let offset = 0;
  const cx = size / 2, cy = size / 2;
  if (!total) return <div className="muted mm-empty">{t('Sin datos para el periodo.')}</div>;
  return (
    <div className="mm-donut-wrap">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={t('Distribucion')}>
        <circle cx={cx} cy={cy} r={r} fill="none" stroke="var(--bg-sunken)" strokeWidth="14" />
        {data.map((d, i) => {
          const frac = (Number(d.count) || 0) / total;
          const dash = frac * c;
          const el = (
            <circle
              key={String(d.key) + i} cx={cx} cy={cy} r={r} fill="none"
              stroke={colorAt(i)} strokeWidth="14"
              strokeDasharray={`${dash} ${c - dash}`} strokeDashoffset={-offset}
              transform={`rotate(-90 ${cx} ${cy})`}
            />
          );
          offset += dash;
          return el;
        })}
        <text x={cx} y={cy - 2} textAnchor="middle" fontSize="22" fill="var(--text-primary)" fontWeight="600">{fmtInt(total)}</text>
        <text x={cx} y={cy + 16} textAnchor="middle" fontSize="10" fill="var(--text-secondary)">{t('total')}</text>
      </svg>
      <div className="mm-legend">
        {data.map((d, i) => (
          <div className="mm-legend-item" key={String(d.key) + i}>
            <span className="mm-dot" style={{ background: colorAt(i) }} />
            <span className="mm-legend-name">{labelMap ? (labelMap[d.key] || d.key) : d.key}</span>
            <span className="mm-legend-val">{fmtInt(d.count)} <span className="mm-dim">({total > 0 ? Math.round((d.count / total) * 100) : 0}%)</span></span>
          </div>
        ))}
      </div>
    </div>
  );
}

// --- Tendencia temporal (area apilada ligera de varias series) ---
export function TrendChart({ series, keys, height = 160 }) {
  if (!series.length) return <div className="muted mm-empty">{t('Sin actividad en el periodo.')}</div>;
  const w = Math.max(series.length * 26, 260);
  const pad = { l: 4, r: 4, t: 10, b: 20 };
  const innerH = height - pad.t - pad.b;
  const max = series.reduce((mx, row) => Math.max(mx, ...keys.map((k) => Number(row[k.key]) || 0)), 1);
  const x = (i) => pad.l + (series.length === 1 ? w / 2 : (i / (series.length - 1)) * (w - pad.l - pad.r));
  const y = (v) => pad.t + innerH - (v / max) * innerH;
  const linePath = (k) => series.map((row, i) => `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${y(Number(row[k]) || 0).toFixed(1)}`).join(' ');
  return (
    <div className="mm-trend">
      <svg width="100%" height={height} viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" role="img" aria-label={t('Tendencia')}>
        <line x1={pad.l} y1={pad.t + innerH} x2={w - pad.r} y2={pad.t + innerH} stroke="var(--hairline)" strokeWidth="1" />
        {keys.map((k, ki) => (
          <path key={k.key} d={linePath(k.key)} fill="none" stroke={colorAt(ki)} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {keys.map((k, ki) => series.map((row, i) => (
          <circle key={k.key + i} cx={x(i)} cy={y(Number(row[k.key]) || 0)} r="2.4" fill={colorAt(ki)} />
        )))}
      </svg>
      <div className="mm-trend-x">
        {series.map((row, i) => (
          (series.length <= 8 || i % Math.ceil(series.length / 8) === 0)
            ? <span key={row.date} className="mm-dim">{String(row.date).slice(5)}</span> : null
        ))}
      </div>
      <div className="mm-legend mm-legend-row">
        {keys.map((k, ki) => (
          <div className="mm-legend-item" key={k.key}>
            <span className="mm-dot" style={{ background: colorAt(ki) }} />
            <span className="mm-legend-name">{k.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
