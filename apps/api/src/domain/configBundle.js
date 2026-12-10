// Bundle de configuracion para el ciclo UAT -> PRD ("se hace y prueba en UAT, luego se
// exporta a PRD en ventana"). Empaqueta la config DECLARATIVA (kawas + sazanamis + acciones)
// con un hash de contenido para verificar integridad y previsualizar el cambio antes de
// promoverlo. Es el PRODUCTOR de la promocion: exporta desde el entorno origen y compara
// (diff) contra el destino, sin tocar disco. El APPLY sobre la instancia PRD es un paso
// posterior deliberado (corre en el entorno destino; se cablea al levantar el segundo
// entorno). No incluye DATOS (stock, transacciones, precios) -- solo config. ASCII puro.
import { createHash } from 'node:crypto';

// Serializa un def sin campos internos (__*), con claves de primer nivel ordenadas para
// un hash reproducible. Los defs son la fuente declarativa; su __file no viaja al bundle.
function cleanDef(def) {
  const out = {};
  for (const k of Object.keys(def).sort()) {
    if (k.startsWith('__')) continue;
    out[k] = def[k];
  }
  return out;
}

function mapToSorted(map) {
  return [...map.values()].map(cleanDef).sort((a, b) => String(a.slug).localeCompare(String(b.slug)));
}

// Hash estable del contenido (secciones ya ordenadas). Fingerprint para integridad + diff.
export function bundleHash(sections) {
  return createHash('sha256').update(JSON.stringify(sections)).digest('hex').slice(0, 16);
}

// Empaqueta la config declarativa del sistema. `now` inyectable para tests deterministas.
export function buildBundle(system, opts = {}) {
  const { catalog, instance } = system;
  const sections = {
    pipelines: mapToSorted(catalog.pipelines),
    sazanami: mapToSorted(catalog.sazanami),
    actions: mapToSorted(catalog.actions),
  };
  return {
    meta: {
      kind: 'yujin-config-bundle',
      format: 1,
      client: instance?.client_slug || null,
      environment: instance?.environment || null,
      created_at: opts.now || new Date().toISOString(),
      hash: bundleHash(sections),
      counts: {
        pipelines: sections.pipelines.length,
        sazanami: sections.sazanami.length,
        actions: sections.actions.length,
      },
    },
    ...sections,
  };
}

// Diff por seccion entre el bundle ACTUAL (destino) y el ENTRANTE (origen). Compara por
// slug + JSON canonico: added (nuevo en origen), removed (existe en destino, no en origen),
// changed (mismo slug, contenido distinto). Es lo que la ventana de promocion muestra antes
// de aplicar: nada se aplica aca.
export function diffBundles(current, incoming) {
  const out = {};
  for (const section of ['pipelines', 'sazanami', 'actions']) {
    const cur = new Map((current[section] || []).map((d) => [d.slug, JSON.stringify(d)]));
    const inc = new Map((incoming[section] || []).map((d) => [d.slug, JSON.stringify(d)]));
    const added = [], removed = [], changed = [];
    for (const [slug, js] of inc) {
      if (!cur.has(slug)) added.push(slug);
      else if (cur.get(slug) !== js) changed.push(slug);
    }
    for (const slug of cur.keys()) if (!inc.has(slug)) removed.push(slug);
    out[section] = { added: added.sort(), changed: changed.sort(), removed: removed.sort() };
  }
  out.total = ['pipelines', 'sazanami', 'actions'].reduce(
    (n, s) => n + out[s].added.length + out[s].changed.length + out[s].removed.length,
    0,
  );
  return out;
}

// Valida la FORMA de un bundle entrante (no se confia en el input). ForgeError-ready.
export function validateBundle(b) {
  if (!b || typeof b !== 'object') {
    return { ok: false, code: 'E_BUNDLE_INVALID', what: 'Bundle vacio', why: 'No se recibio un objeto de bundle.', fix: 'Envie el JSON exportado por GET /admin/config/bundle.' };
  }
  if (!b.meta || b.meta.kind !== 'yujin-config-bundle') {
    return { ok: false, code: 'E_BUNDLE_INVALID', what: 'No es un bundle de config Yujin', why: 'Falta meta.kind = "yujin-config-bundle".', fix: 'Use un bundle generado por este sistema.' };
  }
  for (const s of ['pipelines', 'sazanami', 'actions']) {
    if (b[s] !== undefined && !Array.isArray(b[s])) {
      return { ok: false, code: 'E_BUNDLE_INVALID', what: `Seccion ${s} invalida`, why: `La seccion ${s} debe ser un arreglo.`, fix: 'No edite el bundle a mano; reexporte.' };
    }
  }
  return { ok: true };
}
