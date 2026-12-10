import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';

// Renderer del contexto de una aprobacion en el celular (misma fuente que la consola:
// /approvals/:id/context, que corre el plugin approval_view). Muestra los bloques necesarios
// para decidir. Si la API no responde (modo demo/offline) no estorba: no renderiza nada.
const TAG_STYLE = {
  add: { background: 'rgba(15,110,102,0.18)' },
  remove: { background: 'rgba(148,48,32,0.18)', textDecoration: 'line-through', opacity: 0.75 },
  change: { background: 'rgba(212,149,10,0.18)' },
};

function Block({ block }) {
  if (block.type === 'fields') {
    return (
      <div className="result" style={{ marginTop: 10 }}>
        {block.label && <div className="r-title">{t(block.label)}</div>}
        {(block.rows || []).map((row, i) => (
          <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '2px 0' }}>
            <span style={{ opacity: 0.7 }}>{t(row.k)}</span>
            <span style={{ fontWeight: row.strong ? 600 : 400, textAlign: 'right' }}>{row.v}</span>
          </div>
        ))}
      </div>
    );
  }
  if (block.type === 'table') {
    const tags = block.row_tags || [];
    return (
      <div className="result" style={{ marginTop: 10 }}>
        {block.label && <div className="r-title">{t(block.label)}</div>}
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead><tr>{(block.columns || []).map((c, i) => <th key={i} style={{ textAlign: 'left', opacity: 0.7, padding: '3px 6px' }}>{t(c)}</th>)}</tr></thead>
          <tbody>
            {(block.rows || []).map((row, i) => (
              <tr key={i} style={TAG_STYLE[tags[i]] || {}}>
                {row.map((cell, j) => <td key={j} style={{ padding: '3px 6px' }}>{cell}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (block.type === 'note') {
    return (
      <div className="result" style={{ marginTop: 10, borderLeft: '2px solid ' + (block.tone === 'warn' ? '#D4950A' : '#4a4640') }}>
        {block.label && <div className="r-title">{t(block.label)}</div>}
        <div className="r-value">{block.text}</div>
      </div>
    );
  }
  return null;
}

export default function ApprovalContext({ approvalId }) {
  const [data, setData] = useState(null);
  const [gone, setGone] = useState(false);

  useEffect(() => {
    let alive = true;
    setData(null); setGone(false);
    api.approvalContext(approvalId)
      .then((d) => { if (alive) setData(d); })
      .catch(() => { if (alive) setGone(true); });
    return () => { alive = false; };
  }, [approvalId]);

  if (gone) return null;
  if (!data) return <div className="sub" {...nac('approvalctx.loading', 'value')}>{t('Cargando el detalle...')}</div>;

  return (
    <div {...nac('approvalctx.' + approvalId, 'region')}>
      {data.summary && <div className="sub" style={{ marginTop: 8 }}>{data.summary}</div>}
      {(data.blocks || []).map((b, i) => <Block key={i} block={b} />)}
    </div>
  );
}
