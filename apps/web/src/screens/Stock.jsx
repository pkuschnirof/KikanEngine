import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';

// Stock consolidado por producto y ubicacion (deposito / fabrica / reparto).
// El saldo es la SUMA del ledger append-only (fuente de la verdad), no un numero
// que se pisa. Click en un producto -> el libro de asientos firmados de ese producto.
function fmt(n) {
  const v = Number(n || 0);
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}

// Columnas por defecto (por si un backend viejo devuelve el array plano sin columns[]).
const DEFAULT_COLUMNS = [
  { key: 'deposito', label: t('Deposito') },
  { key: 'fabrica', label: t('Fabrica') },
  { key: 'reparto', label: t('Reparto') },
];

// Valor de una celda: usa cells[kind] (forma nueva) con fallback al campo plano (forma vieja).
function cellValue(row, key) {
  if (row.cells && row.cells[key] !== undefined) return row.cells[key];
  return row[key] || 0;
}

// Mapea el envelope de la vista "inventario" a la forma { columns, rows } que consume la grilla.
// Columnas de ubicacion = las columnas PIVOT (pivot_value); total = 'mov.total'; below_reorder se
// deriva del total vs el punto de reposicion (misma condicion que el endpoint /stock).
function fromView(res) {
  const cols = Array.isArray(res?.columns) ? res.columns : [];
  const pivotCols = cols.filter((c) => c.pivot_value);
  const columns = pivotCols.length
    ? pivotCols.map((c) => ({ key: c.pivot_value, label: t((c.label_i18n && c.label_i18n.es) || c.pivot_value) }))
    : DEFAULT_COLUMNS;
  const rows = (Array.isArray(res?.data) ? res.data : []).map((r) => {
    const cells = {};
    for (const c of pivotCols) cells[c.pivot_value] = Number(r[c.key] || 0);
    const total = Number(r['mov.total'] || 0);
    const reorder = Number(r.reorder_point || 0);
    return {
      product_id: r.id, code: r.code, name: r.name, base_uom: r.base_uom,
      cells, total, reorder_point: reorder, below_reorder: total < reorder,
    };
  });
  return { columns, rows };
}

export default function Stock() {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState(null);
  const [columns, setColumns] = useState(DEFAULT_COLUMNS);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(null);
  const [ledger, setLedger] = useState(null);

  useEffect(() => {
    let alive = true;
    setError(null);
    // El stock consolidado se sirve desde el MOTOR DE VISTAS (vista declarativa 'inventario':
    // base products + join stock_movements pivoteado por location_kind con agg SUM). Mismos datos
    // que /stock -- funcionalidad orquestable del subdominio (Forge/humano redefine columnas y
    // filtros sin tocar React). El drill-down (libro de movimientos, abajo) se conserva 1:1.
    api
      .viewData('inventario', { q, limit: 500 })
      .then((res) => {
        if (!alive) return;
        const { columns: cols, rows: rws } = fromView(res);
        setRows(rws);
        setColumns(cols);
      })
      .catch((e) => alive && setError(e.message || t('No se pudo cargar el stock')));
    return () => { alive = false; };
  }, [q]);

  useEffect(() => {
    if (!selected) { setLedger(null); return; }
    let alive = true;
    api
      .stockMovements(selected.product_id)
      .then((data) => alive && setLedger(data))
      .catch(() => alive && setLedger({ movements: [] }));
    return () => { alive = false; };
  }, [selected]);

  return (
    <div {...nac('view.stock', 'region')}>
      <div className="page-head">
        <h2>{t('Stock consolidado')}</h2>
        <div className="sub">{t('Saldo por ubicacion. Cada numero es la suma de los asientos firmados del libro de movimientos.')}</div>
      </div>

      <input
        className="input"
        style={{ maxWidth: 320, marginBottom: 16 }}
        placeholder={t('Buscar por nombre o codigo...')}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        {...nac('stock.search', 'field', 'search')}
      />

      {error && <div className="err-note">{error}</div>}
      {rows === null && !error ? (
        <div className="muted">{t('Cargando stock...')}</div>
      ) : rows && rows.length === 0 ? (
        <div className="muted">{t('No hay productos que coincidan.')}</div>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>{t('Producto')}</th>
              {columns.map((c) => (
                <th key={c.key} style={{ textAlign: 'right' }} {...nac('stock.col.' + c.key, 'value')}>{c.label}</th>
              ))}
              <th style={{ textAlign: 'right' }}>{t('Total')}</th>
              <th>{t('Estado')}</th>
            </tr>
          </thead>
          <tbody>
            {(rows || []).map((r) => (
              <tr key={r.product_id} style={{ cursor: 'pointer' }} onClick={() => setSelected(r)} {...nac('stock.row.' + r.code, 'action', 'open')}>
                <td>
                  <div style={{ fontWeight: 500 }}>{r.name}</div>
                  <div className="muted"><span className="chip muted-chip">{r.code}</span> {r.base_uom}</div>
                </td>
                {columns.map((c) => (
                  <td key={c.key} style={{ textAlign: 'right' }}>{fmt(cellValue(r, c.key))}</td>
                ))}
                <td style={{ textAlign: 'right', fontWeight: 500 }}>{fmt(r.total)}</td>
                <td>
                  {r.below_reorder ? (
                    <span className="pill off">{t('bajo minimo')}</span>
                  ) : (
                    <span className="pill on">ok</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {selected && (
        <div style={{ marginTop: 24 }}>
          <div className="kanban-head">
            <div className="section-title" style={{ margin: 0 }}>
              {t('Movimientos de')} {selected.name} <span className="muted">({selected.code})</span>
            </div>
            <button className="logout" onClick={() => setSelected(null)}>{t('Cerrar')}</button>
          </div>
          {ledger === null ? (
            <div className="muted">{t('Cargando libro de movimientos...')}</div>
          ) : ledger.movements.length === 0 ? (
            <div className="muted">{t('Sin asientos para este producto.')}</div>
          ) : (
            <table className="table">
              <thead>
                <tr><th>{t('Fecha')}</th><th>{t('Ubicacion')}</th><th style={{ textAlign: 'right' }}>{t('Cantidad')}</th><th>{t('Motivo')}</th><th>{t('Lote')}</th></tr>
              </thead>
              <tbody>
                {ledger.movements.map((m) => (
                  <tr key={m.id}>
                    <td className="muted">{String(m.signed_at || '').slice(0, 19).replace('T', ' ')}</td>
                    <td><span className="chip muted-chip">{m.location_kind}</span></td>
                    <td style={{ textAlign: 'right', color: Number(m.qty) < 0 ? 'var(--danger)' : 'var(--ok)' }}>{fmt(m.qty)}</td>
                    <td>{m.reason}</td>
                    <td className="muted">{m.lot_id || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
