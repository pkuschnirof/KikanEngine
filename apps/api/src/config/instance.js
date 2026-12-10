// Perfil de instancia: parametriza EL MISMO codigo para un cliente concreto.
// Decision de arquitectura (Etapa 1, framework ERP/CRM): UNA INSTANCIA POR CLIENTE,
// mismo codigo, distinta configuracion. one tenant runs the ERP vertical; another the
// vertical CRM; ambos son despliegues del mismo binario, diferenciados por este perfil.
//
// El perfil NO trae secretos (esos van por env: DATABASE_URL, tokens/keys). Trae la
// identidad del cliente, el vertical (erp|crm|both), el entorno (uat|prd), los modulos
// habilitados y la marca. Se resuelve al arrancar y queda INMUTABLE (congelado).
//
// Fuente (en orden de precedencia):
//   1) opts.path / INSTANCE_PROFILE_PATH  -> archivo JSON (ruta abs o relativa al cwd)
//   2) opts.profile / INSTANCE_PROFILE    -> instances/<slug>.json del repo
//   3) default embebido (desarrollo/tests) -> vertical both, entorno uat
// Si se NOMBRA un perfil y no se puede leer, se FALLA al arranque (cero dano silencioso,
// SQ 0.3): un perfil mal configurado no debe caer en silencio al default.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, isAbsolute, resolve, dirname } from 'node:path';
import { DomainError } from '../domain/errors.js';
import { config } from './index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
// apps/api/src/config -> apps/api/instances
export const INSTANCES_DIR = resolve(HERE, '..', '..', 'instances');

const VERTICALS = new Set(['erp', 'crm', 'both']);
const ENVIRONMENTS = new Set(['uat', 'prd']);

// Modulos que cada vertical habilita cuando el perfil no los declara explicitamente.
const VERTICAL_MODULES = {
  erp: ['stock', 'fabricacion', 'sistema'],
  crm: ['mensajeria', 'sistema'],
  both: ['stock', 'fabricacion', 'mensajeria', 'sistema'],
};

// Endpoints REST v1 que expone cada modulo. Es el CONTRATO de descubrimiento que una
// integracion consulta en /api/v1/capabilities para saber que puede pedir en este cliente.
const MODULE_RESOURCES = {
  stock: ['/products', '/stock', '/search', '/price-lists', '/prices'],
  fabricacion: ['/runs'],
  mensajeria: [], // se completa cuando aterrice el track de mensajeria omnicanal
  sistema: ['/health', '/instance', '/capabilities'],
};

const DEFAULT_PROFILE = {
  client_slug: 'default',
  display_name: 'Yujin (desarrollo)',
  vertical: 'both',
  environment: 'uat',
  enabled_modules: null, // null => se deriva del vertical
  brand: { name: 'Yujin', primary: '#c6a15b', bg: '#141414' },
  channels: [],
  api: { version: 'v1' },
};

function readProfileFile(path) {
  const raw = readFileSync(path, 'utf8');
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new DomainError(
      'E_INSTANCE_PROFILE_INVALID',
      'El perfil de instancia no es JSON valido',
      `El archivo ${path} no pudo parsearse: ${e.message}.`,
      'Corrija el JSON del perfil de instancia y reinicie el servicio.',
      500,
    );
  }
}

// Resuelve, valida y congela el perfil de instancia activo.
export function loadInstanceProfile(opts = {}) {
  const path = opts.path || config.instanceProfilePath || null;
  const slug = opts.profile || config.instanceProfile || null;

  if (path) {
    const abs = isAbsolute(path) ? path : resolve(process.cwd(), path);
    if (!existsSync(abs)) {
      throw new DomainError(
        'E_INSTANCE_PROFILE_NOT_FOUND',
        'No se encontro el perfil de instancia indicado',
        `INSTANCE_PROFILE_PATH apunta a ${abs}, que no existe.`,
        'Corrija la ruta o cree el archivo; el servicio no arranca con un perfil nombrado inexistente.',
        500,
      );
    }
    return normalizeProfile(readProfileFile(abs), abs);
  }

  if (slug) {
    const abs = join(INSTANCES_DIR, `${slug}.json`);
    if (!existsSync(abs)) {
      throw new DomainError(
        'E_INSTANCE_PROFILE_NOT_FOUND',
        'No se encontro el perfil de instancia indicado',
        `INSTANCE_PROFILE="${slug}" pero no existe instances/${slug}.json.`,
        `Cree instances/${slug}.json o corrija INSTANCE_PROFILE; el servicio no arranca con un perfil nombrado inexistente.`,
        500,
      );
    }
    return normalizeProfile(readProfileFile(abs), abs);
  }

  return normalizeProfile(DEFAULT_PROFILE, 'default');
}

function normalizeProfile(raw, source = 'default') {
  const p = { ...DEFAULT_PROFILE, ...raw };
  const client_slug = String(p.client_slug || '').trim();
  if (!client_slug || !/^[a-z0-9_]+$/.test(client_slug)) {
    throw new DomainError(
      'E_INSTANCE_PROFILE_INVALID',
      'El perfil de instancia no tiene un client_slug valido',
      `client_slug="${p.client_slug}" no es un identificador valido (minusculas, numeros, guion bajo).`,
      'Defina "client_slug" en el perfil (ej. "demo_erp", "demo_crm").',
      500,
    );
  }
  const vertical = VERTICALS.has(p.vertical) ? p.vertical : 'both';
  const environment = ENVIRONMENTS.has(p.environment) ? p.environment : 'uat';
  const enabled_modules =
    Array.isArray(p.enabled_modules) && p.enabled_modules.length
      ? [...new Set(p.enabled_modules.map((m) => String(m)))]
      : [...VERTICAL_MODULES[vertical]];
  const brand = { ...DEFAULT_PROFILE.brand, ...(p.brand || {}) };
  const channels = Array.isArray(p.channels) ? p.channels.map((c) => String(c)) : [];
  const api = { version: (p.api && p.api.version) || 'v1' };
  return Object.freeze({
    client_slug,
    display_name: String(p.display_name || client_slug),
    vertical,
    environment,
    enabled_modules: Object.freeze(enabled_modules),
    brand: Object.freeze(brand),
    channels: Object.freeze(channels),
    api: Object.freeze(api),
    _source: source,
  });
}

// True si el modulo esta habilitado en esta instancia.
export function moduleEnabled(profile, m) {
  return !!profile && profile.enabled_modules.includes(m);
}

// Descriptor PUBLICO para la API de integracion (lo que expone /api/v1/instance).
// No incluye _source ni internals; es el contrato que ve una integracion externa.
export function instanceDescriptor(profile) {
  return {
    client: profile.client_slug,
    display_name: profile.display_name,
    vertical: profile.vertical,
    environment: profile.environment,
    modules: [...profile.enabled_modules],
    api: profile.api.version,
    brand: { name: profile.brand.name },
  };
}

// Contrato de capacidades: modulos habilitados + endpoints REST v1 que expone cada uno.
// Una integracion lo consulta para descubrir que recursos puede pedir en este cliente.
export function instanceCapabilities(profile) {
  const resources = [];
  for (const m of profile.enabled_modules) {
    for (const r of MODULE_RESOURCES[m] || []) if (!resources.includes(r)) resources.push(r);
  }
  return {
    client: profile.client_slug,
    vertical: profile.vertical,
    environment: profile.environment,
    modules: [...profile.enabled_modules],
    resources: resources.sort(),
  };
}
