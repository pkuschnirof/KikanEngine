// Explosion de materiales multinivel (MRP).
// Funcion PURA: opera sobre mapas en memoria => testeable sin base de datos.
//
// Entradas:
//   rootProductId  producto a fabricar
//   targetQty      cantidad a producir (en base_uom del producto raiz)
//   bomsByProduct  Map<productId, { outputQty, components:[{componentProductId, qty, scrapPct}] }>
//   isManufacturable(productId) -> bool  (fabricable/semielaborado se explota;
//                                         insumo puro es hoja y se acumula)
// Salida:
//   Map<productId, qtyRequerida>  solo hojas (insumos a pedir al deposito).
//
// Semielaborados: si un componente es fabricable y tiene receta, se explota
// recursivamente en vez de acumularse. Ciclos y profundidad excesiva se
// rechazan con error accionable (una receta no puede contenerse a si misma).
import { DomainError, ERR } from './errors.js';

export function explodeRequirements(rootProductId, targetQty, bomsByProduct, isManufacturable, opts = {}) {
  const maxDepth = opts.maxDepth ?? 20;
  const leaves = new Map();

  function add(productId, qty) {
    leaves.set(productId, (leaves.get(productId) || 0) + qty);
  }

  function walk(productId, qty, depth, path) {
    if (depth > maxDepth) {
      throw new DomainError(
        ERR.BOM_TOO_DEEP,
        'La receta es demasiado profunda.',
        `Se supero la profundidad maxima de explosion (${maxDepth}) en el producto ${productId}.`,
        'Revise la receta: probablemente haya un anidamiento incorrecto de semielaborados.',
        409,
      );
    }
    if (path.has(productId)) {
      throw new DomainError(
        ERR.BOM_CYCLE,
        'La receta tiene un ciclo.',
        `El producto ${productId} se referencia a si mismo en la cadena de semielaborados.`,
        'Revise la receta: un semielaborado no puede contenerse a si mismo, ni directa ni indirectamente.',
        409,
      );
    }
    const bom = bomsByProduct.get(productId);
    // Hoja: no es fabricable o no tiene receta => es un insumo a pedir.
    if (!isManufacturable(productId) || !bom || !bom.components || bom.components.length === 0) {
      add(productId, qty);
      return;
    }
    const outputQty = Number(bom.outputQty) > 0 ? Number(bom.outputQty) : 1;
    const batches = qty / outputQty;
    const nextPath = new Set(path);
    nextPath.add(productId);
    for (const c of bom.components) {
      const scrap = Number(c.scrapPct) || 0; // fraccion (0.05 = 5%)
      const gross = Number(c.qty) * batches * (1 + scrap);
      walk(c.componentProductId, gross, depth + 1, nextPath);
    }
  }

  walk(rootProductId, Number(targetQty), 0, new Set());
  return leaves;
}
