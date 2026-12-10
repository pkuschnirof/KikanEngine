// Extractor de claves i18n. Recorre apps/web/src y apps/mobile/src y junta TODAS las
// cadenas usadas como clave en t('...') / t("..."). La clave ES el texto en espanol
// (modelo Spanish-como-key). Salida: master string set (union web + mobile) ordenada,
// mas un puñado de EXTRAS que se muestran via variable y no aparecen como t('literal').
//
// Uso:  node scripts/i18n/extract-strings.mjs           -> imprime JSON array por stdout
//       node scripts/i18n/extract-strings.mjs --count   -> imprime solo el total
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIRS = [join(ROOT, 'apps', 'web', 'src'), join(ROOT, 'apps', 'mobile', 'src')];

// Strings que se renderizan via variable (no como t('literal')) y por eso el regex no captura.
// Hay que incluirlas si o si en los catalogos. Mobile: NAME_BY_ACTION + fallback.
const EXTRAS = [
  // mobile App NAME_BY_ACTION + fallback
  'Escanear codigo', 'Escanear QR', 'Contar producto', 'Firmar', 'Aprobar',
  'Completar', 'Responder', 'Operacion',
  // Purchases MONTHS (render t(m))
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto',
  'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
  // Inventory STATUS_LABEL (render t(STATUS_LABEL[...]))
  'en curso', 'cerrada', 'en espera', 'cancelada',
  // Catalog role chips (render t(chip))
  'insumo', 'semielaborado', 'terminado',
  // ConfigAudit ENTITY_LABELS + ACTION_LABELS (render t(map[...]))
  'Kawa', 'Kawa (estructura)', 'Automatizacion', 'Accion', 'Rol', 'Usuario',
  'Branding', 'Candado', 'Clave API', 'Agenda', 'Nivel de traza',
  'Retencion de traza', 'Depuracion',
  'creo', 'edito', 'elimino', 'activo/desactivo', 'deshabilito', 'repuso', 'revoco',
  // Integration STATUS_LABEL (render t(STATUS_LABEL[...]))
  'listo', 'falta credencial', 'planeado',
  // Worklist KIND_LABEL / SURFACE_LABEL / FIELD_LABEL (render t(map[...]))
  'Escaneo', 'Firma', 'Aprobacion', 'Formulario',
  'Escritorio', 'Celular', 'Cualquiera',
  'Codigo leido', 'Codigo de barras', 'Cantidad',
  'Nombre de quien firma', 'Motivo', 'Observacion',
  // Mesa STATUS_LABEL / INTENT_LABEL / AUTHOR_LABEL / REASON_LABEL / FILTERS / policy (render via variable)
  'En curso (bot)', 'Sin atender', 'Atendida', 'Cerrada',
  'Saludo', 'Consulta informativa', 'Consulta de cuenta', 'Transaccion', 'Pide un humano',
  'Cliente', 'Bot', 'Agente',
  'Auto-respuesta apagada', 'El cliente pidio un humano', 'Baja confianza en la intencion',
  'Consultas informativas sin auto-respuesta', 'Sin evidencia en el conocimiento',
  'Consulta de cuenta requiere un humano', 'Identidad del cliente no verificada',
  'Transaccion requiere un humano', 'No se pudo iniciar el circuito',
  'Transaccion en curso (circuito iniciado)', 'Intencion no resuelta',
  // Mesa REASON_LABEL: telefonia IP (Twilio Voice)
  'Pidio un asesor por telefono', 'No se reconocio una respuesta por voz',
  'Auto-respuesta por voz apagada', 'Baja confianza o consulta compleja por telefono',
  'Sin evidencia en el conocimiento para responder por telefono', 'Limite de intercambios de voz alcanzado',
  'No respondio al menu telefonico', 'Grabacion de la llamada lista para revisar',
  'Todas', 'En curso', 'Atendidas', 'Cerradas',
  'Auto-respuesta activada (master)', 'Auto-responder consultas informativas',
  'Auto-responder datos de cuenta (identidad verificada)', 'Disparar el circuito ante una transaccion',
  'Responder por voz (TTS) cuando el afiliado escribio por audio', 'Audio sin transcribir',
  'Conectar la llamada en vivo a un asesor con telefono cargado (Twilio)',
  // MesaMetrics: STEP_LABEL / ANOMALY_LABEL / TABS / rangos (render via variable)
  'Recibidas', 'Clasificadas', 'Derivadas a humano', 'Asignadas a REP', 'Atendidas',
  'SLA de respuesta humana superado', 'Derivada sin respuesta humana', 'Backlog sin asignar',
  'Conversacion estancada', 'Resolucion anomala (outlier)',
  'Resumen', 'Pasos del ciclo', 'Canales e intenciones', 'Rankings', 'Anormalidades',
  '7 dias', '30 dias', '90 dias', 'Todo',
];

function walk(dir, out) {
  let entries;
  try { entries = readdirSync(dir); } catch { return; }
  for (const e of entries) {
    const p = join(dir, e);
    let st;
    try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) { walk(p, out); continue; }
    const ext = extname(p);
    if (ext !== '.js' && ext !== '.jsx') continue;
    if (p.includes(join('i18n', 'index.js'))) continue; // el runtime define t(), no lo captura
    out.push(p);
  }
}

// Captura el 1er argumento string de t('...')/t("...") y del alias tr(...) (algunos
// archivos aliasan por colision con un parametro llamado t). \b(?:t|tr)\( evita count(/at(.
const RE_SINGLE = /\b(?:t|tr)\(\s*'((?:\\.|[^'\\])*)'/g;
const RE_DOUBLE = /\b(?:t|tr)\(\s*"((?:\\.|[^"\\])*)"/g;

function unescape(s, quote) {
  // Revierte el escape del literal fuente ( \' \" \\ ) al texto real.
  return s.replace(/\\(['"\\])/g, '$1');
}

const files = [];
for (const d of DIRS) walk(d, files);

const set = new Set(EXTRAS);
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  let m;
  RE_SINGLE.lastIndex = 0;
  while ((m = RE_SINGLE.exec(src))) set.add(unescape(m[1], "'"));
  RE_DOUBLE.lastIndex = 0;
  while ((m = RE_DOUBLE.exec(src))) set.add(unescape(m[1], '"'));
}

const list = Array.from(set).filter((s) => s && s.trim().length).sort((a, b) => a.localeCompare(b));

if (process.argv.includes('--count')) {
  process.stdout.write(String(list.length) + '\n');
} else {
  process.stdout.write(JSON.stringify(list, null, 2) + '\n');
}
