// Backfill de contratos + binding al motor para las acciones que la fabrica Demo ERP
// usa de verdad. Escribe config_template_json.plugin (binding) y config_schema_json (contrato)
// en cada ficha del catalogo. Idempotente: correrlo dos veces deja el mismo resultado.
//
// Alcance HONESTO: solo las acciones cuyo plugin esta implementado en el motor y cuyo
// comportamiento es FIEL al del catalogo. Lo que no aparece aca queda como cascaron y la
// paleta lo marca "sin implementar" (nada de fingir cuerpo).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..', 'definitions', 'workflow_actions', 'inventario_produccion');

// Contrato de entrada compartido por convencion: product_id + qty/delta + ubicacion + lote.
const F = {
  product_id: { type: 'integer', title: 'Producto (id)' },
  location_kind: { type: 'string', title: 'Ubicacion', enum: ['deposito', 'fabrica', 'reparto'] },
  lot_id: { type: 'integer', title: 'Lote (id)' },
};

// slug de la accion -> { plugin (binding al motor), schema (contrato) }
const SPEC = {
  receive_goods: {
    plugin: 'receive_goods',
    schema: { type: 'object', required: ['product_id', 'qty'],
      properties: { product_id: F.product_id, qty: { type: 'integer', title: 'Cantidad' }, location_kind: F.location_kind, lot_id: F.lot_id } },
  },
  transfer_stock_w2w: {
    plugin: 'transfer_stock_w2w',
    schema: { type: 'object', required: ['product_id', 'qty'],
      properties: { product_id: F.product_id, from_kind: { type: 'string', title: 'Desde', enum: ['deposito', 'fabrica', 'reparto'] }, to_kind: { type: 'string', title: 'Hacia', enum: ['deposito', 'fabrica', 'reparto'] }, qty: { type: 'integer', title: 'Cantidad' }, lot_id: F.lot_id } },
  },
  adjust_stock_single: {
    plugin: 'adjust_stock',
    schema: { type: 'object', required: ['product_id', 'delta'],
      properties: { product_id: F.product_id, location_kind: F.location_kind, delta: { type: 'number', title: 'Ajuste (+/-)' }, lot_id: F.lot_id } },
  },
  adjust_stock_with_reason: {
    plugin: 'adjust_stock',
    schema: { type: 'object', required: ['product_id', 'delta', 'reason'],
      properties: { product_id: F.product_id, location_kind: F.location_kind, delta: { type: 'number', title: 'Ajuste (+/-)' }, reason: { type: 'string', title: 'Motivo' }, lot_id: F.lot_id } },
  },
  scrap_record_qty: {
    plugin: 'scrap_record',
    schema: { type: 'object', required: ['product_id', 'qty'],
      properties: { product_id: F.product_id, location_kind: F.location_kind, qty: { type: 'number', title: 'Cantidad de merma' }, lot_id: F.lot_id } },
  },
  scrap_record_reason: {
    plugin: 'scrap_record',
    schema: { type: 'object', required: ['product_id', 'qty', 'cause'],
      properties: { product_id: F.product_id, location_kind: F.location_kind, qty: { type: 'number', title: 'Cantidad de merma' }, cause: { type: 'string', title: 'Causa', enum: ['rotura', 'vencimiento', 'faltante', 'sobrante', 'error_carga', 'diferencia_peso', 'otro'] }, lot_id: F.lot_id } },
  },
  warehouse_freeze_inbound: {
    plugin: 'warehouse_freeze',
    schema: { type: 'object', required: ['location_kind'], properties: { location_kind: F.location_kind } },
  },
  warehouse_unfreeze: {
    plugin: 'warehouse_unfreeze',
    schema: { type: 'object', required: ['location_kind'], properties: { location_kind: F.location_kind } },
  },
  inventory_snapshot: {
    plugin: 'inventory_snapshot',
    schema: { type: 'object', properties: {} },
  },
  reorder_check: {
    plugin: 'reorder_check',
    schema: { type: 'object', required: ['product_id'], properties: { product_id: F.product_id } },
  },
  mrp_alert: {
    plugin: 'mrp_alert',
    schema: { type: 'object', required: ['product_id'], properties: { product_id: F.product_id } },
  },
};

let touched = 0;
for (const [slug, spec] of Object.entries(SPEC)) {
  const file = join(ROOT, `${slug}.json`);
  const def = JSON.parse(readFileSync(file, 'utf8'));
  def.config_template_json = { ...(def.config_template_json || {}), plugin: spec.plugin };
  def.config_schema_json = spec.schema;
  writeFileSync(file, JSON.stringify(def, null, 2) + '\n', 'utf8');
  touched += 1;
  console.log(`ok ${slug} -> plugin=${spec.plugin} (${(spec.schema.required || []).length} campos requeridos)`);
}
console.log(`\nBackfill listo: ${touched} acciones con cuerpo + contrato.`);
