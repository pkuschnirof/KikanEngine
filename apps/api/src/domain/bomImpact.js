// Analisis de impacto de un cambio de receta (BOM).
// Funciones PURAS: operan sobre la lista de aristas producto->componente en
// memoria => testeables sin base de datos.
//
// Preguntas que responde:
//   whereUsed(target)  -> que productos consumen 'target' directa o indirectamente
//                         (aguas arriba: los terminados/semis afectados si cambia
//                          o encarece 'target'). Cycle-safe.
//   hasCycle(root)     -> la receta propuesta se contiene a si misma? (una receta
//                         no puede depender de si misma, ni directa ni indirecta).
//   diffComponents     -> que se agrego / quito / cambio entre dos versiones.

// edges: [{ productId, componentProductId }]  (productId USA componentProductId)
// Devuelve el Set de ancestros de target: todo producto cuya explosion llega a target.
export function whereUsed(targetProductId, edges) {
  // Mapa hijo -> padres (quien lo usa).
  const parentsOf = new Map();
  for (const e of edges) {
    if (!parentsOf.has(e.componentProductId)) parentsOf.set(e.componentProductId, new Set());
    parentsOf.get(e.componentProductId).add(e.productId);
  }
  const affected = new Set();
  const queue = [targetProductId];
  while (queue.length) {
    const cur = queue.shift();
    const parents = parentsOf.get(cur);
    if (!parents) continue;
    for (const p of parents) {
      if (affected.has(p)) continue; // cycle-safe
      affected.add(p);
      queue.push(p);
    }
  }
  affected.delete(targetProductId);
  return affected;
}

// edges: [{ productId, componentProductId }] (grafo prospectivo, ya con la receta nueva).
// Devuelve true si 'root' se alcanza a si mismo siguiendo componentes hacia abajo.
export function hasCycle(rootProductId, edges) {
  const childrenOf = new Map();
  for (const e of edges) {
    if (!childrenOf.has(e.productId)) childrenOf.set(e.productId, new Set());
    childrenOf.get(e.productId).add(e.componentProductId);
  }
  const visiting = new Set();
  const done = new Set();

  function dfs(node) {
    if (visiting.has(node)) return true; // arista de retorno => ciclo
    if (done.has(node)) return false;
    visiting.add(node);
    const kids = childrenOf.get(node);
    if (kids) {
      for (const k of kids) {
        if (dfs(k)) return true;
      }
    }
    visiting.delete(node);
    done.add(node);
    return false;
  }
  return dfs(rootProductId);
}

// Diferencia entre la receta vigente y la propuesta.
// oldArr / newArr: [{ componentProductId, qty, scrapPct }]
// Devuelve { added:[...], removed:[...], changed:[{componentProductId, from, to}] }.
export function diffComponents(oldArr, newArr) {
  const oldMap = new Map(oldArr.map((c) => [c.componentProductId, c]));
  const newMap = new Map(newArr.map((c) => [c.componentProductId, c]));
  const added = [];
  const removed = [];
  const changed = [];

  for (const [id, nc] of newMap.entries()) {
    const oc = oldMap.get(id);
    if (!oc) {
      added.push({ componentProductId: id, qty: Number(nc.qty), scrapPct: Number(nc.scrapPct) || 0 });
    } else if (Number(oc.qty) !== Number(nc.qty) || (Number(oc.scrapPct) || 0) !== (Number(nc.scrapPct) || 0)) {
      changed.push({
        componentProductId: id,
        from: { qty: Number(oc.qty), scrapPct: Number(oc.scrapPct) || 0 },
        to: { qty: Number(nc.qty), scrapPct: Number(nc.scrapPct) || 0 },
      });
    }
  }
  for (const [id, oc] of oldMap.entries()) {
    if (!newMap.has(id)) {
      removed.push({ componentProductId: id, qty: Number(oc.qty), scrapPct: Number(oc.scrapPct) || 0 });
    }
  }
  return { added, removed, changed };
}
