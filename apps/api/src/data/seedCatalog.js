// Semilla de datos maestros DEMO: ubicaciones, catalogo de productos (con roles),
// arbol de presentaciones (Caja -> Paquete -> Frasco), recetas/BOM multinivel (con
// semielaborado), historial de consumo para la proyeccion de compras y algunos
// asientos de stock para que las pantallas muestren saldos reales.
//
// IMPORTANTE: son datos de DEMO, se reemplazan por las planillas reales del cliente.
// Idempotente (busca por code / kind+name): correr en cada arranque no duplica. Usa
// EXACTAMENTE los nombres de columna del esquema 0001 -> la proyeccion relacional 3NF
// (relationalProjector) los mapea sin perdida (simetria productor/consumidor, SQ 7).

// Ubicaciones fisicas del control por oposicion.
import { mailbox } from './mailbox.js';

export const SEED_LOCATIONS = [
  { kind: 'deposito', name: 'Deposito Central' },
  { kind: 'fabrica', name: 'Fabrica' },
  { kind: 'reparto', name: 'Reparto' },
];

// Catalogo unico con roles. is_material = puede ser insumo; is_finished = resultado de
// fabricacion; is_semifinished = ambos (semielaborado).
export const SEED_PRODUCTS = [
  // --- Insumos (materias primas) ---
  { code: 'AGUA-DEST', name: 'Agua destilada', base_uom: 'L', is_material: 1, reorder_point: 300 },
  { code: 'ALCOHOL-96', name: 'Alcohol etilico 96', base_uom: 'L', is_material: 1, reorder_point: 150 },
  { code: 'ESENCIA-LAV', name: 'Esencia de lavanda', base_uom: 'ml', is_material: 1, reorder_point: 4000 },
  { code: 'FRASCO-500', name: 'Frasco vidrio 500ml', base_uom: 'u', is_material: 1, reorder_point: 1000 },
  { code: 'ETIQ-500', name: 'Etiqueta frasco 500ml', base_uom: 'u', is_material: 1, reorder_point: 1000 },
  { code: 'TAPA-ROSCA', name: 'Tapa rosca', base_uom: 'u', is_material: 1, reorder_point: 1000 },
  // --- Semielaborado (se fabrica y luego es insumo de otra receta) ---
  { code: 'BASE-LAV', name: 'Base locion lavanda', base_uom: 'L', is_material: 1, is_finished: 1, is_semifinished: 1, reorder_point: 40 },
  // --- Producto terminado ---
  { code: 'LOCION-LAV-500', name: 'Locion lavanda 500ml', base_uom: 'u', is_finished: 1, reorder_point: 200, photo_url: '/branding/yujin-mark.svg' },
];

// Recetas por CODIGO de producto de salida; los componentes se referencian por code.
// yield_qty = cuanto rinde la receta en base_uom del producto de salida.
export const SEED_RECIPES = [
  {
    output_code: 'BASE-LAV', name: 'Base locion lavanda (lote 100 L)', yield_qty: 100,
    items: [
      { code: 'AGUA-DEST', qty: 60, uom: 'L' },
      { code: 'ALCOHOL-96', qty: 35, uom: 'L' },
      { code: 'ESENCIA-LAV', qty: 5000, uom: 'ml' },
    ],
  },
  {
    output_code: 'LOCION-LAV-500', name: 'Locion lavanda 500ml (lote 100 u)', yield_qty: 100,
    items: [
      { code: 'BASE-LAV', qty: 50, uom: 'L' }, // 0.5 L por frasco * 100 frascos
      { code: 'FRASCO-500', qty: 100, uom: 'u' },
      { code: 'ETIQ-500', qty: 100, uom: 'u' },
      { code: 'TAPA-ROSCA', qty: 100, uom: 'u' },
    ],
  },
];

// Arbol de presentaciones del terminado: Caja x100 -> Paquete x10 -> Frasco.
// qty_per_parent = cuantas unidades de ESTE nivel entran en su contenedor.
export const SEED_PRESENTATIONS = {
  'LOCION-LAV-500': [
    { key: 'caja', level_name: 'Caja x100', parent: null, qty_per_parent: 1, barcode: 'TEST-10019' },
    { key: 'paquete', level_name: 'Paquete x10', parent: 'caja', qty_per_parent: 10, barcode: 'TEST-10026' },
    { key: 'frasco', level_name: 'Frasco 500ml', parent: 'paquete', qty_per_parent: 10, barcode: 'TEST-10002' },
  ],
};

// Historial de consumo (para la planificacion estacional de compras). DEMO: dos anios.
export const SEED_CONSUMPTION = [
  { code: 'FRASCO-500', points: [[2024, 6, 900], [2024, 7, 1100], [2024, 8, 1250], [2025, 6, 1000], [2025, 7, 1200], [2025, 8, 1400]] },
  { code: 'AGUA-DEST', points: [[2024, 6, 420], [2024, 7, 500], [2024, 8, 560], [2025, 6, 460], [2025, 7, 540], [2025, 8, 610]] },
  { code: 'ESENCIA-LAV', points: [[2024, 7, 5200], [2024, 8, 5900], [2025, 7, 5600], [2025, 8, 6400]] },
];

// Asientos de stock iniciales (ledger append-only). idem_key estable -> idempotente.
export const SEED_MOVEMENTS = [
  { code: 'FRASCO-500', location_kind: 'deposito', qty: 5000, reason: 'entrada_inicial' },
  { code: 'ETIQ-500', location_kind: 'deposito', qty: 5000, reason: 'entrada_inicial' },
  { code: 'TAPA-ROSCA', location_kind: 'deposito', qty: 5000, reason: 'entrada_inicial' },
  { code: 'AGUA-DEST', location_kind: 'deposito', qty: 2000, reason: 'entrada_inicial' },
  { code: 'ALCOHOL-96', location_kind: 'deposito', qty: 1200, reason: 'entrada_inicial' },
  { code: 'ESENCIA-LAV', location_kind: 'deposito', qty: 30000, reason: 'entrada_inicial' },
  { code: 'BASE-LAV', location_kind: 'fabrica', qty: 120, reason: 'produccion_semielaborado' },
  { code: 'LOCION-LAV-500', location_kind: 'reparto', qty: 240, reason: 'terminado_a_reparto' },
];

// Clientes DEMO del CRM (para los kawas Venta / Postventa). credit_limit alimenta la regla de
// aprobacion de credito: MAYORISTA tiene limite bajo a proposito (una venta grande cae en la
// aprobacion del Gerente Comercial). Se reemplazan por la cartera real del cliente.
// pool = cartera de clientes de la Mesa de Atencion. Cada cliente pertenece a un pool y cada
// pool tiene un REP asignado -> el ruteo entrante manda la conversacion al REP dueno de ese
// cliente (ver domain/pools.js). Es un DATO de la cartera, editable (no config del binario).
export const SEED_CUSTOMERS = [
  { code: 'CLI-001', name: 'Farmacia del Sol', tax_id: '30-11111111-1', email: mailbox('compras', 'farmaciadelsol.example'), phone: '555-0011', credit_limit: 500000, channel: 'minorista', pool: 'cartera_norte' },
  { code: 'CLI-002', name: 'Distribuidora Mayorista Norte', tax_id: '30-22222222-2', email: mailbox('pedidos', 'mayoristanorte.example'), phone: '555-0014', credit_limit: 50000, channel: 'mayorista', pool: 'cartera_sur' },
  { code: 'CLI-DEMO-DORADO', name: 'Cliente Demo Dorado', tax_id: '30-33333333-3', email: mailbox('demo', 'clientedorado.example'), phone: '555-0010', credit_limit: 100000, channel: 'whatsapp', pool: 'cartera_norte' },
];

// Pools (carteras) demo de la Mesa de Atencion. rep_username referencia un usuario del perfil
// rep_atencion (sembrado en seedIdentity, que corre ANTES): se resuelve a rep_user_id al sembrar.
export const SEED_POOLS = [
  { slug: 'cartera_norte', name: 'Cartera Norte', rep_username: 'rep1' },
  { slug: 'cartera_sur', name: 'Cartera Sur', rep_username: 'rep2' },
];

// Cuentas de atencion (multi-cuenta por canal). DEMO: a demo WABA line y una casilla de
// email. La simulacion NO se siembra (queda sin cuenta -> retrocompatible con la Mesa actual).
// identity = clave de ruteo entrante (phone_number_id de WABA / casilla de email); null hasta
// que se conozca (se carga desde la consola). Las credenciales viven aparte (channels_config).
export const SEED_ACCOUNTS = [
  { slug: 'waba_demo', channel: 'whatsapp_waba', name: 'WhatsApp Demo', identity: null },
  { slug: 'email_soporte', channel: 'email', name: 'Email soporte', identity: null },
];

export function seedCatalog(store) {
  const byCode = (code) => store.findOne('products', (p) => p.code === code);

  // Ubicaciones
  for (const l of SEED_LOCATIONS) {
    if (!store.findOne('locations', (x) => x.kind === l.kind && x.name === l.name)) {
      store.insert('locations', { kind: l.kind, name: l.name });
    }
  }

  // Productos
  for (const p of SEED_PRODUCTS) {
    if (!byCode(p.code)) {
      store.insert('products', {
        code: p.code, name: p.name, base_uom: p.base_uom || 'u',
        is_material: p.is_material ? 1 : 0, is_finished: p.is_finished ? 1 : 0,
        is_semifinished: p.is_semifinished ? 1 : 0,
        reorder_point: p.reorder_point || 0, photo_url: p.photo_url || null,
        attributes_json: p.attributes || {}, active: 1, created_at: new Date().toISOString(),
      });
    }
  }

  // Recetas + items (por code -> id)
  for (const rc of SEED_RECIPES) {
    const out = byCode(rc.output_code);
    if (!out) continue;
    let recipe = store.findOne('recipes', (x) => x.output_product_id === out.id);
    if (!recipe) {
      recipe = store.insert('recipes', {
        output_product_id: out.id, version: 1, active_version: 1, name: rc.name,
        yield_qty: rc.yield_qty || 1, status: 'active', created_at: new Date().toISOString(),
      });
      for (const it of rc.items) {
        const comp = byCode(it.code);
        if (comp) store.insert('recipe_items', { recipe_id: recipe.id, component_product_id: comp.id, qty: it.qty, uom: it.uom || 'u' });
      }
    }
  }

  // Presentaciones (resolviendo parent por key -> id ya insertado)
  for (const [code, nodes] of Object.entries(SEED_PRESENTATIONS)) {
    const prod = byCode(code);
    if (!prod) continue;
    const has = store.findOne('product_presentations', (x) => x.product_id === prod.id);
    if (has) continue;
    const idByKey = {};
    for (const n of nodes) {
      const row = store.insert('product_presentations', {
        product_id: prod.id,
        parent_id: n.parent ? idByKey[n.parent] || null : null,
        level_name: n.level_name, barcode: n.barcode || null,
        qty_per_parent: n.qty_per_parent || 1, created_at: new Date().toISOString(),
      });
      idByKey[n.key] = row.id;
    }
  }

  // Historial de consumo
  for (const ch of SEED_CONSUMPTION) {
    const prod = byCode(ch.code);
    if (!prod) continue;
    for (const [year, month, qty] of ch.points) {
      if (!store.findOne('consumption_history', (x) => x.product_id === prod.id && x.year === year && x.month === month)) {
        store.insert('consumption_history', { product_id: prod.id, year, month, qty });
      }
    }
  }

  // Asientos de stock iniciales (idempotentes via idem_key estable)
  for (const m of SEED_MOVEMENTS) {
    const prod = byCode(m.code);
    if (!prod) continue;
    const idem = `seed:${m.code}:${m.location_kind}:${m.reason}`;
    store.appendMovement({
      product_id: prod.id, location_kind: m.location_kind, qty: m.qty,
      lot_id: null, reason: m.reason, actor_id: null, idem_key: idem,
    });
  }

  // Pools (carteras) de la Mesa de Atencion (idempotente por slug). Resuelve el REP asignado por
  // username -> rep_user_id (el usuario ya existe: seedIdentity corre antes que seedCatalog).
  for (const pool of SEED_POOLS) {
    if (!store.findOne('att_pools', (x) => x.slug === pool.slug)) {
      const rep = pool.rep_username ? store.findOne('users', (u) => u.username === pool.rep_username) : null;
      store.insert('att_pools', {
        slug: pool.slug, name: pool.name,
        rep_user_id: rep ? rep.id : null,
        rep_profile: 'rep_atencion',
        active: 1, created_at: new Date().toISOString(),
      });
    }
  }

  // Cuentas de atencion demo (idempotente por slug). Multi-cuenta por canal.
  for (const a of SEED_ACCOUNTS) {
    if (!store.findOne('att_accounts', (x) => x.slug === a.slug)) {
      store.insert('att_accounts', {
        slug: a.slug, channel: a.channel, name: a.name,
        identity: a.identity || null, active: 1, created_at: new Date().toISOString(),
      });
    }
  }

  // Clientes CRM demo (idempotente por code).
  for (const c of SEED_CUSTOMERS) {
    if (!store.findOne('crm_customers', (x) => x.code === c.code)) {
      store.insert('crm_customers', {
        code: c.code, name: c.name, tax_id: c.tax_id || null, email: c.email || null,
        phone: c.phone || null, credit_limit: c.credit_limit || 0, channel: c.channel || null,
        pool: c.pool || null,
        active: 1, attributes_json: {}, created_at: new Date().toISOString(),
      });
    }
  }

  return {
    products: store.all('products').length,
    locations: store.all('locations').length,
    recipes: store.all('recipes').length,
    presentations: store.all('product_presentations').length,
    customers: store.all('crm_customers').length,
    pools: store.all('att_pools').length,
    accounts: store.all('att_accounts').length,
  };
}
