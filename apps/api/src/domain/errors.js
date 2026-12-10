// Errores accionables: cada error lleva code + what + why + fix (no stack cryptico).
// El 'code' es estable y machine-readable: la app mobile/web lo mapea a texto
// localizado (NAC3 multilenguaje). El what/why/fix en espanol es el fallback.
export class DomainError extends Error {
  constructor(code, what, why, fix, httpStatus = 422) {
    super(what);
    this.code = code;
    this.what = what;
    this.why = why;
    this.fix = fix;
    this.httpStatus = httpStatus;
  }
  toJSON() {
    return { code: this.code, what: this.what, why: this.why, fix: this.fix };
  }
}

export const ERR = {
  // Movimientos / stock
  OPPOSITION_VIOLATION: 'E_OPPOSITION_VIOLATION',
  NO_LOT_FOR_ISSUE: 'E_NO_LOT_FOR_ISSUE',
  NEGATIVE_STOCK: 'E_NEGATIVE_STOCK',
  DUPLICATE_MOVEMENT: 'E_DUPLICATE_MOVEMENT',
  OVER_DELIVERY: 'E_OVER_DELIVERY',
  RECEIVE_NO_PRODUCT: 'E_RECEIVE_NO_PRODUCT',
  RECEIVE_BAD_QTY: 'E_RECEIVE_BAD_QTY',
  // Autenticacion / autorizacion
  UNAUTHORIZED: 'E_UNAUTHORIZED',
  TOKEN_INVALID: 'E_TOKEN_INVALID',
  TOKEN_EXPIRED: 'E_TOKEN_EXPIRED',
  PIPELINE_FORBIDDEN: 'E_PIPELINE_FORBIDDEN',
  // Receta / lote
  BOM_CYCLE: 'E_BOM_CYCLE',
  BOM_TOO_DEEP: 'E_BOM_TOO_DEEP',
  LOT_STATE: 'E_LOT_STATE',
  RECIPE_INVALID: 'E_RECIPE_INVALID',
  RECIPE_NO_CHANGE: 'E_RECIPE_NO_CHANGE',
  // Toma de inventario fisico (stocktake)
  INVENTORY_FROZEN: 'E_INVENTORY_FROZEN',
  COUNT_STATE: 'E_COUNT_STATE',
  COUNT_CAUSE_REQUIRED: 'E_COUNT_CAUSE_REQUIRED',
  COUNT_INCOMPLETE: 'E_COUNT_INCOMPLETE',
  // Generales
  VALIDATION: 'E_VALIDATION',
  NOT_FOUND: 'E_NOT_FOUND',
  CONFLICT: 'E_CONFLICT',
};
