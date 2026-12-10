// Conector CSV: fuente de filas a partir de texto CSV pegado/subido (planillas del cliente
// exportadas a CSV). No necesita credenciales ni servicio externo -- resuelve HOY el caso
// "cargar la planilla" mientras el conector google_sheets (API) espera credenciales. read()
// parsea cfg.text (o cfg.csv) con la primera fila como encabezados. ASCII puro.
import { csvToRows } from '../../domain/etl.js';

export const slug = 'csv';
export const meta = { title: 'CSV (texto pegado / planilla)', group: 'planillas', direction: 'in', requires_credentials: false };

export async function read(cfg) {
  const text = cfg.text != null ? cfg.text : cfg.csv;
  return csvToRows(text || '', { delimiter: cfg.delimiter || ',' });
}
