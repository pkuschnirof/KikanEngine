// Semilla de identidad: perfiles (roles) + usuarios operativos + el administrador.
// Idempotente: se puede correr en cada arranque sin duplicar (busca por slug/username).
// Es el equivalente en memoria del seed SQL db/migrations/0002_identity_seed.sql
// (misma lista -> simetria productor/consumidor).
//
// AUD-SEC-01 (autenticacion real): cada usuario semilla nace con una clave DEMO = su propio
// username (hasheada con scrypt, nunca en texto plano en la tabla). Son credenciales de
// DEMOSTRACION, documentadas y conocidas a proposito (estan en docs/PND-013.md) -- antes de
// exponer el sistema fuera de la red local hay que cambiarlas desde Sistema > Usuarios.
import { hashPassword } from '../domain/auth.js';
import { mailbox } from './mailbox.js';

// Definicion unica de perfiles del sistema. location_scope alimenta el control por
// oposicion; permissions habilita superficies (config = consola /admin).
export const SEED_PROFILES = [
  { slug: 'encargado_deposito', name: 'Encargado de Deposito', location_scope: 'deposito', permissions: ['deposito.operar'] },
  { slug: 'encargado_fabrica', name: 'Encargado de Fabrica', location_scope: 'fabrica', permissions: ['fabrica.operar'] },
  { slug: 'encargado_reparto', name: 'Encargado de Reparto', location_scope: 'reparto', permissions: ['reparto.operar'] },
  { slug: 'gerente_planta', name: 'Gerente de Planta', location_scope: 'global', permissions: ['aprobaciones.decidir', 'compras.ver'] },
  // Rol administrador: acceso total a la configuracion del sistema.
  { slug: 'administrador', name: 'Administrador', location_scope: 'global', permissions: ['config.*', 'kawas.*', 'sazanamis.*', 'acciones.*', 'roles.*', 'usuarios.*', 'branding.*', 'abm.*'] },
  // Perfiles CRM (venta / postventa). location_scope 'global': el CRM no tiene control por
  // oposicion de deposito -- la separacion es por perfil resolutor de cada tarea.
  { slug: 'vendedor', name: 'Vendedor', location_scope: 'global', permissions: ['ventas.operar'] },
  { slug: 'coordinador_comercial', name: 'Coordinador Comercial', location_scope: 'global', permissions: ['ventas.coordinar', 'postventa.operar'] },
  { slug: 'gerente_comercial', name: 'Gerente Comercial', location_scope: 'global', permissions: ['aprobaciones.decidir', 'ventas.ver'] },
  // Perfiles de la Mesa de Atencion omnicanal. El REP atiende las conversaciones que le rutea
  // el pool de clientes; el Coordinador ve TODA la bandeja y rutea/reasigna a un REP. Ambos
  // 'global' (la separacion es por asignacion de conversacion, no por oposicion de deposito).
  { slug: 'rep_atencion', name: 'REP de Atencion', location_scope: 'global', permissions: ['atencion.operar'] },
  { slug: 'coordinador_atencion', name: 'Coordinador de Atencion', location_scope: 'global', permissions: ['atencion.operar', 'atencion.coordinar', 'atencion.rutear'] },
];

// Usuarios semilla. El administrador es el usuario `admin` (dueno del sistema); su
// direccion de contacto se compone con mailbox() (ver data/mailbox.js).
export const SEED_USERS = [
  { username: 'admin', full_name: 'Administrador del sistema', email: mailbox('admin', 'example.com'), profile_slug: 'administrador', active: 1 },
  { username: 'deposito', full_name: 'Encargado de Deposito', email: null, profile_slug: 'encargado_deposito', active: 1 },
  // Segundo operario de deposito: dos personas comparten el perfil resolutor -> la tarea se
  // ofrece a ambos y el primero que la toma manda (adjudicacion first-come-first-served).
  { username: 'deposito2', full_name: 'Segundo de Deposito', email: null, profile_slug: 'encargado_deposito', active: 1 },
  { username: 'fabrica', full_name: 'Encargado de Fabrica', email: null, profile_slug: 'encargado_fabrica', active: 1 },
  { username: 'reparto', full_name: 'Encargado de Reparto', email: null, profile_slug: 'encargado_reparto', active: 1 },
  { username: 'gerente', full_name: 'Gerente de Planta', email: null, profile_slug: 'gerente_planta', active: 1 },
  // Usuarios CRM (venta / postventa).
  { username: 'vendedor', full_name: 'Vendedor Comercial', email: null, profile_slug: 'vendedor', active: 1 },
  { username: 'coordinador', full_name: 'Coordinador Comercial', email: null, profile_slug: 'coordinador_comercial', active: 1 },
  { username: 'gcomercial', full_name: 'Gerente Comercial', email: null, profile_slug: 'gerente_comercial', active: 1 },
  // Usuarios de la Mesa de Atencion. DOS REPs comparten el perfil rep_atencion: cada uno atiende
  // su cartera (pool) de clientes -> el ruteo por pool manda la conversacion al REP dueno de ese
  // cliente. El Coordinador de Atencion supervisa la bandeja completa y reasigna.
  { username: 'rep1', full_name: 'REP de Atencion 1', email: null, profile_slug: 'rep_atencion', active: 1 },
  { username: 'rep2', full_name: 'REP de Atencion 2', email: null, profile_slug: 'rep_atencion', active: 1 },
  { username: 'coordatencion', full_name: 'Coordinador de Atencion', email: null, profile_slug: 'coordinador_atencion', active: 1 },
];

export function seedIdentity(store) {
  // Perfiles
  for (const p of SEED_PROFILES) {
    const exists = store.findOne('profiles', (r) => r.slug === p.slug);
    if (!exists) {
      store.insert('profiles', {
        slug: p.slug,
        name: p.name,
        location_scope: p.location_scope,
        permissions_json: p.permissions,
      });
    }
  }

  // Usuarios + vinculo user_profiles
  for (const u of SEED_USERS) {
    let user = store.findOne('users', (r) => r.username === u.username);
    if (!user) {
      user = store.insert('users', {
        username: u.username,
        full_name: u.full_name,
        email: u.email,
        active: u.active,
        // Clave demo = el propio username (ver nota AUD-SEC-01 arriba); en produccion se
        // resetea desde Sistema > Usuarios.
        password_hash: hashPassword(u.username),
        created_at: new Date().toISOString(),
      });
    }
    const profile = store.findOne('profiles', (r) => r.slug === u.profile_slug);
    if (profile) {
      const link = store.findOne('user_profiles', (r) => r.user_id === user.id && r.profile_id === profile.id);
      if (!link) store.insert('user_profiles', { user_id: user.id, profile_id: profile.id });
    }
  }

  return {
    profiles: store.all('profiles').length,
    users: store.all('users').length,
  };
}
