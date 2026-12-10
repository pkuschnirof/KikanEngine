// Capacidades del catalogo de acciones: fuente de verdad sobre que accion "hace algo"
// de verdad y cual es todavia un cascaron (nombre en la paleta sin cuerpo en el motor).
//
// Una accion del catalogo esta IMPLEMENTADA si su binding al motor esta registrado:
//   - action_type "plugin": el binding es config_template_json.plugin (o engine_binding);
//     esta implementada si ese plugin esta registrado (getPlugin).
//   - resto de action_type (verbos mobile / notify / condition / aprobacion / ...):
//     el binding es el propio action_type; esta implementado si hasAction lo conoce.
//
// El diseñador usa esto para marcar honestamente las acciones "sin implementar" en la
// paleta y para evitar que un nodo agregado nazca muerto (sin plugin resuelto).
import { hasAction, getPlugin } from './registry.js';

// Resuelve el binding de una accion del catalogo al motor. Devuelve null si no hay binding
// (accion de tipo plugin sin plugin declarado = cascaron).
export function resolveBinding(a) {
  if (!a) return null;
  if (a.action_type === 'plugin') {
    return a.engine_binding || (a.config_template_json && a.config_template_json.plugin) || null;
  }
  return a.action_type;
}

// true si el motor puede EJECUTAR esta accion hoy.
export function isImplemented(a) {
  const binding = resolveBinding(a);
  if (!binding) return false;
  if (a.action_type === 'plugin') return !!getPlugin(binding);
  return hasAction(binding);
}

// Semilla de config_json para un nodo recien agregado desde el diseñador: arrastra el
// binding (plugin) para que el nodo NO nazca muerto, y precarga las claves del contrato
// como vacias para que el inspector las muestre. No inventa valores.
export function seedConfig(a) {
  const seed = {};
  if (a.action_type === 'plugin') {
    const binding = resolveBinding(a);
    if (binding) seed.plugin = binding;
  }
  const schema = a && a.config_schema_json;
  if (schema && !Array.isArray(schema) && schema.properties) {
    // No pre-rellenamos con defaults ficticios; dejamos que el inspector pida los valores.
    // (Las claves quedan implicitas en el schema; el JSON del nodo arranca con el binding.)
  }
  return seed;
}
