import React from 'react';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';

// Renderer GENERICO de bloques estructurados (fields | table | note). Lo comparten el detalle
// de aprobacion (approval_view) y el de revision (review_view): el backend arma los bloques con
// un plugin de vista, el frontend tiene UN solo renderer -> ninguna vista escribe codigo de UI.
// `ns` da el namespace NAC-3 para diferenciar instancias (approvalctx / reviewctx).
const TAG_CLASS = { add: 'diff-add', remove: 'diff-remove', change: 'diff-change', same: '' };

export function Block({ block, idx, ns = 'approvalctx' }) {
  if (block.type === 'fields') {
    return (
      <div className="apctx-block" {...nac(ns + '.fields.' + idx, 'region')}>
        {block.label && <div className="apctx-label">{t(block.label)}</div>}
        <table className="apctx-fields">
          <tbody>
            {(block.rows || []).map((row, i) => (
              <tr key={i}>
                <th>{t(row.k)}</th>
                <td className={row.strong ? 'strong' : undefined}>{t(row.v)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (block.type === 'table') {
    const tags = block.row_tags || [];
    return (
      <div className="apctx-block" {...nac(ns + '.table.' + idx, 'region')}>
        {block.label && <div className="apctx-label">{t(block.label)}</div>}
        <table className="table apctx-table">
          <thead><tr>{(block.columns || []).map((c, i) => <th key={i}>{t(c)}</th>)}</tr></thead>
          <tbody>
            {(block.rows || []).map((row, i) => (
              <tr key={i} className={TAG_CLASS[tags[i]] || ''}>
                {row.map((cell, j) => <td key={j}>{t(cell)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (block.type === 'note') {
    return (
      <div className={'apctx-note' + (block.tone === 'warn' ? ' warn' : '')} {...nac(ns + '.note.' + idx, 'region')}>
        {block.label && <div className="apctx-label">{t(block.label)}</div>}
        <div>{t(block.text)}</div>
      </div>
    );
  }
  return null;
}

// Lista de bloques con summary opcional. `data` = { summary, blocks }.
export function BlocksView({ data, ns = 'approvalctx' }) {
  if (!data) return null;
  return (
    <>
      {data.summary && <div className="muted apctx-summary">{t(data.summary)}</div>}
      {(data.blocks || []).map((b, i) => <Block key={i} block={b} idx={i} ns={ns} />)}
    </>
  );
}
