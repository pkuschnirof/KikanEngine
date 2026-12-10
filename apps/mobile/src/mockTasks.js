// Operaciones de EJEMPLO por perfil, para el "modo demo" cuando el celular no
// tiene conexion al motor. NO escriben nada real: solo pueblan la lista para
// mostrar el flujo. Con conexion, la cola real viene de /api/me/worklist?surface=mobile.
// El shape coincide con el de los items reales que arma App.buildItems.
import { t } from './i18n/index.js';

const COLOR = { scan: '#c8a24a', sign: '#c8a24a', approval: '#943020', form: '#5A66E8' };

const DEMO = {
  encargado_deposito: [
    { kind: 'scan', name: t('Escanear codigo'), pipeline: t('Entrada de insumos'), stage: t('Recepcion') },
    { kind: 'sign', name: t('Firmar'), pipeline: t('Entrada de insumos'), stage: t('Recepcion') },
    { kind: 'scan', name: t('Contar producto'), pipeline: t('Toma de inventario'), stage: t('En conteo') },
  ],
  encargado_fabrica: [
    { kind: 'scan', name: t('Ingresar producto terminado'), pipeline: t('Lote de fabricacion'), stage: t('Producto terminado') },
  ],
  encargado_reparto: [
    { kind: 'scan', name: t('Escanear codigo'), pipeline: t('Salida a reparto'), stage: t('Preparado') },
    { kind: 'sign', name: t('Firmar remito'), pipeline: t('Salida a reparto'), stage: t('Preparado') },
  ],
  gerente_planta: [
    { kind: 'approval', name: t('Aprobar: Lote de fabricacion'), pipeline: t('Lote de fabricacion'), stage: t('Aprobacion de mermas') },
  ],
};

export function mockItemsFor(profileSlug) {
  return (DEMO[profileSlug] || []).map((t, i) => ({
    ...t,
    id: 'demo:' + profileSlug + ':' + i,
    origin: t.kind === 'approval' ? 'approval' : 'task',
    nacKey: 'demo_' + profileSlug + '_' + i,
    source: 'demo', form: {}, color: COLOR[t.kind],
  }));
}
