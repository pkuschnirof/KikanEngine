// Matcher de cron estilo Linux (5 campos: minuto hora dia-mes mes dia-semana).
// Soporta: '*', valor exacto (5), listas (1,2,3), rangos (1-5) y pasos (*/5, 0/15, 1-10/2).
// Regla dia-mes / dia-semana: si AMBOS estan restringidos, matchea con CUALQUIERA (OR),
// como el cron de Vixie/Linux; si alguno es '*', se combinan con AND.
// ASCII puro. Sin dependencias.

// [min, max] por campo. dia-semana: 0=domingo..6=sabado (7 se normaliza a 0).
const BOUNDS = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 6]];

function expandToken(token, min, max) {
  const t = token.trim();
  if (t === '*') {
    const s = new Set();
    for (let v = min; v <= max; v++) s.add(v);
    return s;
  }
  // paso: BASE/STEP  (BASE puede ser '*', 'a' o 'a-b')
  const stepM = t.match(/^(.+)\/(\d+)$/);
  if (stepM) {
    const step = Number(stepM[2]);
    if (!step) throw new Error(`cron: paso invalido en '${t}'`);
    const base = stepM[1];
    let lo;
    let hi;
    if (base === '*') { lo = min; hi = max; } else {
      const rm = base.match(/^(\d+)-(\d+)$/);
      if (rm) { lo = Number(rm[1]); hi = Number(rm[2]); } else { lo = Number(base); hi = max; }
    }
    const s = new Set();
    for (let v = lo; v <= hi; v++) if ((v - lo) % step === 0) s.add(v);
    return s;
  }
  // rango a-b
  const rm = t.match(/^(\d+)-(\d+)$/);
  if (rm) {
    const s = new Set();
    for (let v = Number(rm[1]); v <= Number(rm[2]); v++) s.add(v);
    return s;
  }
  // entero exacto
  if (/^\d+$/.test(t)) return new Set([Number(t)]);
  throw new Error(`cron: token invalido '${t}'`);
}

function expandField(field, idx) {
  const [min, max] = BOUNDS[idx];
  const set = new Set();
  for (const token of String(field).split(',')) {
    for (const v of expandToken(token, min, max)) {
      if (v < min || v > max) throw new Error(`cron: valor ${v} fuera de rango [${min}-${max}] en '${field}'`);
      set.add(idx === 4 && v === 7 ? 0 : v); // domingo = 0 (acepta 7)
    }
  }
  return set;
}

// Parsea una expresion cron a 5 sets de valores permitidos. Lanza si es invalida
// (lo usa el ABM de agendas para rechazar un cron mal formado con ForgeError).
export function parseCron(expr) {
  const f = String(expr || '').trim().split(/\s+/);
  if (f.length !== 5) throw new Error(`cron: se esperaban 5 campos y hay ${f.length} en '${expr}'`);
  return f.map((field, idx) => expandField(field, idx));
}

// true si el set cubre TODO el rango del campo (equivalente a '*').
function isFull(set, idx) {
  const [min, max] = BOUNDS[idx];
  return set.size >= max - min + 1;
}

// Devuelve true si la fecha cae en la expresion cron. Invalido -> false (no lanza).
export function cronMatches(expr, date = new Date()) {
  let sets;
  try {
    sets = parseCron(expr);
  } catch {
    return false;
  }
  const parts = [date.getMinutes(), date.getHours(), date.getDate(), date.getMonth() + 1, date.getDay()];
  if (!sets[0].has(parts[0])) return false; // minuto
  if (!sets[1].has(parts[1])) return false; // hora
  if (!sets[3].has(parts[3])) return false; // mes
  // dia-mes / dia-semana con regla OR cuando ambos estan restringidos.
  const domFull = isFull(sets[2], 2);
  const dowFull = isFull(sets[4], 4);
  const domOk = sets[2].has(parts[2]);
  const dowOk = sets[4].has(parts[4]);
  if (!domFull && !dowFull) return domOk || dowOk;
  return domOk && dowOk;
}

// Valida y normaliza; lanza Error legible si es invalida. Para el ABM de agendas.
export function assertValidCron(expr) {
  parseCron(expr);
  return String(expr).trim();
}
