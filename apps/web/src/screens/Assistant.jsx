import React, { useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { isAdmin, loadProfile } from '../profiles.js';
import { t } from '../i18n/index.js';

// Asistente + busqueda textual sobre el estado del ERP.
//   Busqueda: /search (FULLTEXT sobre el read-model; fallback en memoria).
//   Asistente: /rag/query (recuperacion BM25-lite sobre el corpus: productos, recetas,
//   presentaciones, ubicaciones y circuitos) -> pasajes fundados con su fuente.
// Honesto: entrega los pasajes recuperados (no una respuesta generada). La generacion
// en lenguaje natural es una capa BYOK que se suma encima citando estas fuentes.
const KIND_LABEL = {
  product: 'Producto', recipe: 'Receta', location: 'Ubicacion',
  pipeline: 'Circuito', sazanami: 'Automatizacion',
};

export default function Assistant() {
  const admin = isAdmin(loadProfile());
  const [q, setQ] = useState('');
  const [rag, setRag] = useState(null);
  const [search, setSearch] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [reindexMsg, setReindexMsg] = useState('');

  async function ask(e) {
    e.preventDefault();
    if (!q.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const [r, s] = await Promise.all([api.ragQuery(q.trim(), 6), api.search(q.trim())]);
      setRag(r);
      setSearch(s);
    } catch (err) {
      setError(err.message || t('No se pudo consultar'));
    } finally {
      setBusy(false);
    }
  }

  async function reindex() {
    setReindexMsg(t('Reindexando...'));
    try {
      const out = await api.ragReindex();
      setReindexMsg(t('Corpus reindexado: {total} documentos.', { total: out.total }));
    } catch (err) {
      setReindexMsg(err.status === 403 ? t('Solo el administrador puede reindexar.') : t('No se pudo reindexar.'));
    }
  }

  return (
    <div {...nac('view.assistant', 'region')}>
      <div className="page-head">
        <h2>{t('Asistente y busqueda')}</h2>
        <div className="sub">{t('Consulta el estado del sistema en lenguaje natural. Devuelve pasajes fundados con su fuente (producto, receta, circuito).')}</div>
      </div>

      <form className="stack" onSubmit={ask} style={{ maxWidth: 560 }} {...nac('assistant.form', 'region', 'search')}>
        <input
          className="input"
          placeholder={t('Ej: donde hay frascos, que lleva la locion de lavanda, que circuitos hay...')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          {...nac('assistant.query', 'field', 'search')}
        />
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn" type="submit" disabled={!q.trim() || busy} {...nac('assistant.ask', 'action', 'submit', { state: !q.trim() || busy ? 'disabled' : null })}>{busy ? t('Consultando...') : t('Consultar')}</button>
          {admin ? <button className="btn-ghost" type="button" onClick={reindex} {...nac('assistant.reindex', 'action', 'submit')}>{t('Reindexar corpus')}</button> : null}
        </div>
      </form>
      {reindexMsg ? <div className="muted" style={{ marginTop: 8 }}>{reindexMsg}</div> : null}
      {error && <div className="err-note" style={{ marginTop: 12 }}>{error}</div>}

      {rag && (
        <div style={{ marginTop: 24 }}>
          <div className="section-title">{t('Respuestas del asistente')}</div>
          {rag.results.length === 0 ? (
            <div className="muted">{t('Sin pasajes relevantes para esa consulta.')}</div>
          ) : (
            rag.results.map((r) => (
              <div key={r.ref} className="result" style={{ marginBottom: 10 }}>
                <div className="r-title">
                  <span className="chip muted-chip">{t(KIND_LABEL[r.kind] || r.kind)}</span> {r.title}
                </div>
                <div className="sub">{r.snippet}</div>
                <div className="muted" style={{ fontSize: 12 }}>{t('fuente:')} {r.ref} · score {r.score}</div>
              </div>
            ))
          )}
        </div>
      )}

      {search && search.results?.length > 0 && (
        <div style={{ marginTop: 24 }}>
          <div className="section-title">{t('Coincidencias en el catalogo')} ({search.mode})</div>
          <table className="table">
            <thead><tr><th>{t('Codigo')}</th><th>{t('Nombre')}</th><th>{t('Unidad')}</th></tr></thead>
            <tbody>
              {search.results.map((p) => (
                <tr key={p.id}>
                  <td><span className="chip muted-chip">{p.code}</span></td>
                  <td>{p.name}</td>
                  <td className="muted">{p.base_uom}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
