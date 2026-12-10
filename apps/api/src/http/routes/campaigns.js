// Rutas del ORQUESTADOR DE CAMPANAS (CRM). Planifican el envio CRON de encuestas / informacion /
// promociones a una lista de afiliados por un canal. Una campana se materializa como una AGENDA
// del orquestador que apunta al sazanami de su (funcion, canal). Acceso: administrador O perfiles
// COMERCIALES (vendedor / coordinador_comercial / gerente_comercial) -- el candado vive en el
// server, no en la pantalla. Es un instrumento comercial, por eso lo operan los perfiles del CRM.
//   /admin/campaigns                 -> ABM de campanas (list/create/get/update/delete)
//   /admin/campaigns/:id/run-now     -> dispara una campana ahora (sin esperar el cron)
//   /admin/campaigns/preview         -> previsualiza sin enviar ni persistir
//   /admin/campaigns/functions       -> catalogo de funciones + documentos (para los selectores)
//   /admin/campaigns/affiliates      -> candidatos a afiliados desde los clientes CRM
//   /admin/campaigns/documents       -> ABM de documentos por funcion (la "documentacion a enviar")
import { Router } from 'express';
import { requireProfiles, COMMERCIAL_PROFILES } from '../middleware/auth.js';
import { auditConfig } from '../../observability/audit.js';
import {
  listCampaigns, getCampaign, createCampaign, updateCampaign, deleteCampaign,
  runCampaignNow, previewCampaign, affiliatesForChannel,
} from '../../domain/campaigns.js';
import { campaignDocCatalog, upsertCampaignDoc, removeCampaignDoc, listCampaignDocs } from '../../config/campaignDocs.js';
import { listCampaignResults, computeCampaignResult } from '../../domain/campaignResponses.js';

export function buildCampaignsRouter(system) {
  const r = Router();
  // Guard ACOTADO a /campaigns (no blanket): admin O perfiles comerciales. Se acota al subpath
  // para no interferir con las rutas hermanas montadas en /admin (config, orquestacion, Mesa)
  // cuando este router se registra ANTES que ellas (ver el orden en routes/index.js).
  r.use('/campaigns', requireProfiles(COMMERCIAL_PROFILES, { label: 'campanas' }));

  const audit = (req, meta) => auditConfig(system, req, { reindex: false, ...meta });
  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      const status = e.httpStatus || 500;
      res.status(status).json({ error: e.toJSON ? e.toJSON() : { code: 'E_INTERNAL', what: e.message } });
    }
  };

  // ---- Catalogo de funciones + documentos (para poblar los selectores de la pantalla) ----
  r.get('/campaigns/functions', (_req, res) => {
    res.json({ functions: campaignDocCatalog() });
  });

  // ---- Candidatos a afiliados desde los clientes CRM (segun el canal) ----
  r.get('/campaigns/affiliates', (req, res) => {
    const rows = affiliatesForChannel(system, {
      channel: req.query.channel || 'email',
      pool: req.query.pool || null,
      q: req.query.q || null,
      limit: Math.min(1000, Math.max(1, Number(req.query.limit || 500))),
    });
    res.json({ count: rows.length, affiliates: rows });
  });

  // ---- Documentos por funcion (la documentacion a enviar) ----
  r.get('/campaigns/documents', (req, res) => {
    const fn = String(req.query.function || '').trim();
    res.json({ function: fn || null, documents: fn ? listCampaignDocs(fn) : [] });
  });

  r.post('/campaigns/documents', wrap((req, res) => {
    const fn = String(req.body?.function || '').trim();
    const out = upsertCampaignDoc(fn, req.body || {});
    audit(req, { entity: 'campaign_doc', entity_slug: `${fn}:${out.document.slug}`, action: out.created ? 'create' : 'update', summary: `Documento de campana ${out.created ? 'creado' : 'editado'}: ${fn}/${out.document.slug}` });
    res.status(out.created ? 201 : 200).json(out);
  }));

  r.delete('/campaigns/documents/:function/:slug', wrap((req, res) => {
    const out = removeCampaignDoc(req.params.function, req.params.slug);
    audit(req, { entity: 'campaign_doc', entity_slug: `${req.params.function}:${req.params.slug}`, action: 'delete', summary: `Documento de campana eliminado: ${req.params.function}/${req.params.slug}` });
    res.json(out);
  }));

  // ---- Previsualizacion (sin enviar ni persistir) ----
  r.post('/campaigns/preview', wrap((req, res) => {
    res.json(previewCampaign(system, req.body || {}));
  }));

  // ---- Analitica de campanas: respuesta por campana + desglose de encuesta + drill-down ----
  // Montada ANTES de /campaigns/:id (si no, Express matcheria 'results' como un :id).
  r.get('/campaigns/results', (_req, res) => {
    res.json({ data: listCampaignResults(system) });
  });

  r.get('/campaigns/:id/results', wrap((req, res) => {
    const out = computeCampaignResult(system, req.params.id);
    if (!out) return res.status(404).json({ error: { code: 'E_CAMPAIGN_NOT_FOUND', what: 'Campana inexistente', why: `No hay una campana ${req.params.id}.`, fix: 'Revise la lista de campanas.' } });
    res.json(out);
  }));

  // ---- ABM de campanas ----
  r.get('/campaigns', (_req, res) => {
    res.json(listCampaigns(system));
  });

  r.post('/campaigns', wrap((req, res) => {
    const c = createCampaign(system, req.body || {});
    audit(req, { entity: 'campaign', entity_slug: String(c.id), action: 'create', summary: `Campana creada: ${c.name} (${c.function}/${c.channel}, ${c.cron_expr})` });
    res.status(201).json(c);
  }));

  r.get('/campaigns/:id', wrap((req, res) => {
    const c = getCampaign(system, req.params.id);
    if (!c) return res.status(404).json({ error: { code: 'E_CAMPAIGN_NOT_FOUND', what: 'Campana inexistente', why: `No hay una campana ${req.params.id}.`, fix: 'Revise la lista de campanas.' } });
    res.json(c);
  }));

  r.put('/campaigns/:id', wrap((req, res) => {
    const c = updateCampaign(system, req.params.id, req.body || {});
    audit(req, { entity: 'campaign', entity_slug: String(c.id), action: 'update', summary: `Campana editada: ${c.name}` });
    res.json(c);
  }));

  r.delete('/campaigns/:id', wrap((req, res) => {
    const out = deleteCampaign(system, req.params.id);
    audit(req, { entity: 'campaign', entity_slug: String(req.params.id), action: 'delete', summary: `Campana eliminada: ${req.params.id}` });
    res.json(out);
  }));

  r.post('/campaigns/:id/run-now', wrap(async (req, res) => {
    const out = await runCampaignNow(system, req.params.id);
    res.json({ ok: true, fired: out });
  }));

  return r;
}
