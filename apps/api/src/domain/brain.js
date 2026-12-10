// Clasificador de intencion de la Mesa de Atencion: desambigua la consulta del cliente en
// una INTENCION accionable. El contrato es agnostico del motor de razonamiento que lo resuelva.
//
// Esta build resuelve siempre con el modo 'heuristico': un clasificador lexico DETERMINISTICO
// que mapea la consulta a una intencion + confianza por senales lexicas. No requiere credencial
// ninguna, es util por si mismo, y hace la Mesa corrible y testeable sin depender de nada
// externo. La capa que delegaba en un servicio externo fue extraida de esta entrega.
//
// Intenciones: 'saludo' | 'info' (catalogo/precios/politicas -> RAG) | 'cuenta' (datos propios
// del cliente -> BD, scope por contacto) | 'transaccion' (comprar/reclamar/devolver -> dispara
// kawa) | 'handoff' (hablar con una persona / no entendido -> HITL). ASCII puro.
import { DomainError } from './errors.js';

// Esta build no incluye proveedores de modelo: la mitad que los llamaba fue extraida
// (ver yujin-kikan-ai-extraido/). El contrato publico no cambia -- lo que cambia es que
// la lista de proveedores esta vacia, de modo que todo cae al clasificador deterministico.
export const BRAINS = [];
export const INTENTS = ['saludo', 'info', 'cuenta', 'transaccion', 'handoff'];

// Estado de los cerebros. El heuristico no necesita credenciales y siempre esta listo.
export function brainStatus() {
  return {
    default: 'heuristico',
    heuristico: { configured: true, requires_credentials: false },
    providers: BRAINS.map((b) => ({ slug: b, configured: false, requires_credentials: true })),
  };
}

// Senales lexicas por intencion (ES, sin acentos -- se normaliza la consulta antes de matchear).
const SIGNALS = {
  handoff: ['persona', 'humano', 'agente', 'operador', 'representante', 'hablar con alguien', 'asesor', 'reclamo grave', 'urgente', 'queja'],
  transaccion: ['comprar', 'compra', 'pedido', 'pedir', 'quiero', 'cotizar', 'cotizacion', 'presupuesto', 'orden', 'devolver', 'devolucion', 'garantia', 'cambiar producto', 'reclamo'],
  cuenta: ['mi pedido', 'mi orden', 'mi cuenta', 'mi saldo', 'estado de mi', 'donde esta mi', 'seguimiento', 'mi factura', 'mi entrega'],
  info: ['precio', 'precios', 'cuesta', 'catalogo', 'producto', 'productos', 'stock', 'disponible', 'horario', 'horarios', 'donde', 'que es', 'que lleva', 'como', 'ingredientes', 'presentacion', 'lista de precios'],
  saludo: ['hola', 'buenas', 'buen dia', 'buenos dias', 'buenas tardes', 'buenas noches', 'gracias', 'chau', 'adios'],
};

function norm(t) {
  return String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

// Clasificador heuristico: cuenta senales por intencion y elige la de mayor puntaje. Orden de
// desempate por especificidad (handoff/transaccion/cuenta mandan sobre info/saludo). La confianza
// es proporcional a las senales encontradas y se satura -- fail-closed: poca senal -> baja
// confianza -> la politica deriva a un humano.
export function heuristicClassify(text) {
  const t = norm(text);
  const scores = {};
  for (const intent of INTENTS) {
    scores[intent] = (SIGNALS[intent] || []).reduce((n, kw) => n + (t.includes(kw) ? 1 : 0), 0);
  }
  const priority = ['handoff', 'transaccion', 'cuenta', 'info', 'saludo'];
  let best = null;
  let bestScore = 0;
  for (const intent of priority) {
    if (scores[intent] > bestScore) { best = intent; bestScore = scores[intent]; }
  }
  if (!best) return { intent: 'handoff', confidence: 0, entities: {}, brain: 'heuristico', reason: 'sin senal reconocida' };
  const confidence = Math.min(0.5 + 0.25 * bestScore, 0.95);
  return { intent: best, confidence: Number(confidence.toFixed(2)), entities: {}, brain: 'heuristico', reason: `senales:${bestScore}` };
}

// Contrato de clasificacion: el MISMO que devuelve el heuristico (intent de
// INTENTS + confidence 0..1 + entities), en JSON puro, para no acoplar el parser a prosa libre.
// classifyIntent: en esta build siempre resuelve con el clasificador deterministico.
// Si llega el nombre de un proveedor, no se rompe: degrada y lo dice en `reason`.
export async function classifyIntent({ text, brain = 'heuristico' } = {}) {
  if (!brain || brain === 'heuristico') return heuristicClassify(text);
  return { ...heuristicClassify(text), brain, degraded: true, reason: 'provider_not_bundled' };
}

// draftAnswer: la redaccion en lenguaje natural la hacia un proveedor. Sin el, devuelve null,
// que es exactamente el camino que los llamadores ya tienen previsto: caen al texto enlatado.
export async function draftAnswer() {
  return null;
}
