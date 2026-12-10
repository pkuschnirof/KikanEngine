// RunContext: aplana el contexto de una corrida a dot-notation e interpola
// tokens {dotted.path} en las config de las acciones. Portado de RunContext.flatten
// + _interpolate de crm_desa, simplificado.

export function flatten(obj, prefix = '', out = {}) {
  if (obj === null || obj === undefined) return out;
  if (Array.isArray(obj)) {
    obj.forEach((v, i) => flatten(v, prefix ? `${prefix}.${i}` : String(i), out));
    return out;
  }
  if (typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      const key = prefix ? `${prefix}.${k}` : k;
      if (v !== null && typeof v === 'object') flatten(v, key, out);
      else out[key] = v;
    }
    return out;
  }
  out[prefix] = obj;
  return out;
}

export function resolvePath(ctx, path) {
  const segs = String(path).split(/[.[\]]+/).filter(Boolean);
  let cur = ctx;
  for (const s of segs) {
    if (cur === null || cur === undefined) return null;
    cur = cur[s];
  }
  return cur === undefined ? null : cur;
}

// Interpola strings. Regla de crm_desa: si el valor es EXACTAMENTE "{path}"
// se reemplaza por el valor resuelto (preservando tipo). Ademas soportamos
// {token} embebido dentro de un string mas largo (reemplazo textual).
export function interpolate(value, ctx) {
  if (typeof value === 'string') {
    const whole = value.match(/^\{([^{}]+)\}$/);
    if (whole) return resolvePath(ctx, whole[1].trim());
    const flat = flatten(ctx);
    return value.replace(/\{([^{}]+)\}/g, (_, p) => {
      const v = resolvePath(ctx, p.trim());
      return v === null || v === undefined ? (flat[p.trim()] ?? '') : String(v);
    });
  }
  if (Array.isArray(value)) return value.map((v) => interpolate(v, ctx));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = interpolate(v, ctx);
    return out;
  }
  return value;
}

// Evalua una condicion tipo "run.variance_pct > 5" o la forma {field,op,value}.
const CMP = {
  '>': (a, b) => Number(a) > Number(b),
  '>=': (a, b) => Number(a) >= Number(b),
  '<': (a, b) => Number(a) < Number(b),
  '<=': (a, b) => Number(a) <= Number(b),
  '==': (a, b) => String(a) == String(b),
  '!=': (a, b) => String(a) != String(b),
  eq: (a, b) => String(a) == String(b),
  neq: (a, b) => String(a) != String(b),
  ne: (a, b) => String(a) != String(b),
  gt: (a, b) => Number(a) > Number(b),
  gte: (a, b) => Number(a) >= Number(b),
  lt: (a, b) => Number(a) < Number(b),
  lte: (a, b) => Number(a) <= Number(b),
  contains: (a, b) => String(a).includes(String(b)),
  not_contains: (a, b) => !String(a).includes(String(b)),
  in: (a, b) => Array.isArray(b) && b.map(String).includes(String(a)),
};

export function evalCondition(cond, ctx) {
  if (!cond) return false;
  // forma estructurada {field, op, value}
  if (typeof cond === 'object' && cond.field) {
    const left = resolvePath(ctx, cond.field);
    const fn = CMP[cond.op] || CMP.eq;
    return !!fn(left, cond.value);
  }
  // forma string "left op right" (left siempre es ruta; right puede ser literal o ruta)
  const m = String(cond).match(/^\s*(.+?)\s*(>=|<=|==|!=|>|<)\s*(.+?)\s*$/);
  if (!m) return false;
  const left = resolvePath(ctx, m[1].trim());
  const right = resolveOperand(m[3].trim(), ctx);
  const fn = CMP[m[2]];
  return !!fn(left, right);
}

function resolveOperand(raw, ctx) {
  if (/^['"].*['"]$/.test(raw)) return raw.slice(1, -1); // literal entre comillas
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw); // literal numerico
  if (/^[a-zA-Z_][\w.[\]]*$/.test(raw)) {
    const v = resolvePath(ctx, raw); // parece una ruta
    return v === null || v === undefined ? raw : v;
  }
  return raw;
}
