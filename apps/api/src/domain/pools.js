// Ruteo por POOL (cartera) de la Mesa de Atencion. Un cliente pertenece a un pool; cada pool
// tiene un REP asignado. Cuando una conversacion se deriva a un humano (escalateToHitl), se
// rutea al REP dueno del cliente -> "cada cliente tiene su representante". Si el cliente no
// tiene pool (o el pool no tiene REP), cae sin asignar al Coordinador de Atencion, que la
// reasigna a mano. La resolucion es PURA (solo lee el store) -> testeable sin motor ni red.
// ASCII puro.

// Perfiles que SUPERVISAN la bandeja completa (ven todas las conversaciones y pueden reasignar).
// El REP solo ve las suyas + las sin asignar (para tomar de lo que el Coordinador aun no ruteo).
export const SUPERVISOR_PROFILES = new Set([
  'administrador', 'coordinador_atencion', 'coordinador_comercial', 'gerente_comercial',
]);

export function isSupervisor(profile) {
  return !!profile && SUPERVISOR_PROFILES.has(profile);
}

export function listPools(store) {
  return store.all('att_pools').filter((p) => p.active !== 0)
    .sort((a, b) => String(a.name || a.slug).localeCompare(String(b.name || b.slug)));
}

// Pool + REP asignado a un cliente. null si el cliente no existe, no tiene pool, o el pool no
// tiene REP -> la conversacion queda sin asignar (fail-open al Coordinador, nunca a nadie).
export function resolveRepForCustomer(store, customerId) {
  if (customerId == null) return null;
  const cust = store.get('crm_customers', Number(customerId));
  if (!cust || !cust.pool) return null;
  const pool = store.findOne('att_pools', (p) => p.slug === cust.pool && p.active !== 0);
  if (!pool || pool.rep_user_id == null) return null;
  return { pool_slug: pool.slug, pool_name: pool.name, user_id: pool.rep_user_id, profile: pool.rep_profile || 'rep_atencion' };
}

// Pools enriquecidos para la consola: REP (nombre) + cantidad de clientes de la cartera.
export function poolsOverview(store) {
  const customers = store.all('crm_customers');
  return listPools(store).map((p) => {
    const rep = p.rep_user_id != null ? store.get('users', p.rep_user_id) : null;
    return {
      slug: p.slug, name: p.name,
      rep_user_id: p.rep_user_id ?? null,
      rep_name: rep ? (rep.full_name || rep.username) : null,
      rep_profile: p.rep_profile || 'rep_atencion',
      customer_count: customers.filter((c) => c.pool === p.slug).length,
      active: p.active !== 0,
    };
  });
}

// REPs de atencion disponibles (para que el Coordinador elija a quien rutear una conversacion).
export function attentionReps(store) {
  const prof = store.findOne('profiles', (p) => p.slug === 'rep_atencion');
  if (!prof) return [];
  return store.find('user_profiles', (up) => up.profile_id === prof.id)
    .map((up) => store.get('users', up.user_id))
    .filter((u) => u && u.active !== 0)
    .map((u) => ({ id: u.id, username: u.username, full_name: u.full_name || u.username }));
}
