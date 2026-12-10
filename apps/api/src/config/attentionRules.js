// Motor de REGLAS de derivacion de la Mesa de Atencion (ruteo a REP). Una lista ORDENADA de
// reglas "cuando [condiciones] -> derivar a [REP / cartera / perfil]". Se evalua al derivar una
// conversacion a un humano (escalateToHitl); la PRIMERA regla activa que matchea gana; si ninguna
// matchea, cae al ruteo por pool historico (fail-open al Coordinador). Persistida en
// definitions/attention_rules.json (mismo patron que attention_config.json). Nace VACIA (sin
// reglas -> comportamiento historico intacto). Reutiliza los operadores de engine/context.js.
// ASCII puro.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DEFS_ROOT } from '../catalog/loader.js';

const CONFIG_FILE = join(DEFS_ROOT, 'attention_rules.json');

// Campos que una condicion puede mirar (las FACTS que arma domain/attentionRouting). Restringido
// a proposito: el motor NO deja apuntar a cualquier cosa (evita reglas fragiles / injection).
export const RULE_FIELDS = ['account', 'channel', 'intent', 'confidence', 'customer_pool', 'has_open_management', 'text', 'customer_id'];
export const RULE_OPS = ['eq', 'neq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains', 'not_contains', 'in'];
export const TARGET_KINDS = ['user', 'pool', 'profile'];

let rules = [];
let meta = { updated_at: null, updated_by: null };

function normalizeCondition(c) {
  if (!c || typeof c !== 'object') return null;
  const field = String(c.field || '').trim();
  if (!RULE_FIELDS.includes(field)) return null;
  let op = String(c.op || 'eq').trim();
  if (!RULE_OPS.includes(op)) op = 'eq';
  let value = c.value;
  if (op === 'in' && !Array.isArray(value)) value = String(value ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return { field, op, value };
}

function normalizeRule(r, i) {
  if (!r || typeof r !== 'object') return null;
  const conditions = Array.isArray(r.conditions) ? r.conditions.map(normalizeCondition).filter(Boolean) : [];
  const target = r.target && typeof r.target === 'object' ? r.target : {};
  const kind = TARGET_KINDS.includes(target.kind) ? target.kind : null;
  if (!kind || target.value == null || String(target.value).trim() === '') return null; // una regla sin destino valido se descarta
  return {
    id: r.id != null ? String(r.id) : `rule_${i + 1}`,
    name: r.name ? String(r.name).trim() : `Regla ${i + 1}`,
    active: r.active !== false,
    match: r.match === 'any' ? 'any' : 'all',
    conditions,
    target: { kind, value: kind === 'user' ? Number(target.value) : String(target.value).trim() },
  };
}

function normalize(list) {
  if (!Array.isArray(list)) return [];
  return list.map(normalizeRule).filter(Boolean);
}

function load() {
  let parsed = {};
  if (existsSync(CONFIG_FILE)) {
    try { parsed = JSON.parse(readFileSync(CONFIG_FILE, 'utf8')); }
    catch { parsed = {}; } // corrupto: sin reglas (comportamiento historico) sin frenar el arranque
  }
  rules = normalize(parsed.rules);
  meta = { updated_at: parsed.updated_at || null, updated_by: parsed.updated_by || null };
}
load();

function persist() {
  try {
    writeFileSync(CONFIG_FILE, JSON.stringify({ rules, ...meta }, null, 2) + '\n', 'utf8');
  } catch { /* no poder escribir no tumba la operacion; queda en memoria */ }
}

export function attentionRules() {
  return { rules: rules.map((r) => ({ ...r })), updated_at: meta.updated_at, updated_by: meta.updated_by };
}

export function setAttentionRules(list, { who = null } = {}) {
  rules = normalize(list);
  meta = { updated_at: new Date().toISOString(), updated_by: who || null };
  persist();
  return attentionRules();
}

// Re-lee del disco (tests).
export function reloadAttentionRules() { load(); }
