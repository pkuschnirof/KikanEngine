// Vista de revision GENERICA (fallback). Muestra el contexto de la corrida como campos
// clave-valor de solo lectura, para que el que revisa vea lo que hay antes de confirmar.
// Una vista especifica (recipe_impact, purchase_suggestion) da una lectura mejor por dominio.
export const slug = 'default';
export const label = 'Revision generica (contexto de la corrida)';

export function build(task, { run } = {}) {
  const ctx = (run && run.context) || {};
  const rows = Object.entries(ctx)
    .filter(([, v]) => v == null || typeof v !== 'object') // solo escalares, sin volcar arreglos crudos
    .map(([k, v]) => ({ k, v: String(v) }));
  return {
    title: 'Revisar',
    summary: 'Revise la informacion y confirme para avanzar el flujo.',
    blocks: rows.length
      ? [{ type: 'fields', label: 'Datos de la corrida', rows }]
      : [{ type: 'note', text: 'No hay datos de contexto para mostrar. Confirme para avanzar.' }],
  };
}
