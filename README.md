# Yujin Kikan (機関)

**Yujin Kikan** es el motor generico ERP/CRM: un framework agnostico y full-configurable
construido sobre el **modelo declarativo kawa / sazanami** portado del CRM `crm_desa`
(PHP/GoDaddy) a **Node + React** para desplegar en **Google Cloud**. Una **instancia por
cliente**, el mismo codigo, distinta configuracion (one tenant runs the ERP vertical;
another the CRM vertical). Este repo es la base generica, sin personalizacion de ningun cliente.

La tecnologia cambio (PHP -> Node, sin las limitaciones de hosting compartido); el **modelo**
se conserva: los flujos no se programan uno por uno, se **declaran como datos**.

## El modelo

- **Kawa** (rio) = un **proceso multi-etapa** (un lote de fabricacion, una toma de inventario).
  Cada flujo es una ficha JSON en `apps/api/definitions/pipelines/` con sus etapas, tareas
  (algunas de aprobacion) y acciones automaticas. Agregar un flujo es **cargar un JSON, no programar**.
- **Sazanami** (onda) = una **automatizacion corta disparada por un evento** (un escaneo, un
  horario). Se declara en `apps/api/definitions/sazanami/`: que la dispara, con que filtros,
  con que idempotencia y que cadena de acciones corre.
- **Workflow actions** = catalogo reutilizable de acciones (`apps/api/definitions/workflow_actions/`):
  escanear codigo, capturar firma, pedir aprobacion en el celular, mover stock, asentar merma, etc.

Las **reglas duras** del negocio viven como *guards* en el motor (no en la pantalla):
control por oposicion Deposito/Fabrica/Reparto, no-sale-insumo-sin-lote, stock nunca negativo,
anti doble-lectura del celular (idempotencia). El stock es un **ledger append-only** de asientos
firmados; la foto rapida la recalcula el batch nocturno.

## Estructura

```
apps/api        Motor Node (kawa + sazanami + acciones + guards) y servicio HTTP
  definitions/  Catalogo declarativo (pipelines, sazanami, workflow_actions) <- fuente de la verdad
  src/engine/   KawaEngine, SazanamiEngine, registry de acciones, guards
  src/domain/   Reglas de dominio (oposicion, ledger, BOM, planificacion) verificadas
  test/         Bateria del motor (node --test)
apps/web        Consola de escritorio (React) - tema carbon+oro Demo ERP
apps/mobile     App mobile web (React) - escaneo + firma
packages/branding  Tokens de marca (configurables por tenant)
db/migrations   Esquema MariaDB (3NF + ledger + snapshots + runtime kawa/sazanami)
                0001 nucleo, 0002 seed identidad, 0003 persistencia (engine_rows),
                0004 habilitacion del read-model relacional
```

## Pipelines instanciados (kawa)

- `entrada_insumos_deposito` - entrada de insumos a deposito (escaneo + firma + asiento).
- `lote_fabricacion` - ciclo del lote: planificacion, pedido/entrega de insumos (solo sale lo
  que el lote pide), inicio, asiento de desperdicios, **aprobacion de mermas fuera de tolerancia
  por el Gerente**, ingreso de producto terminado, finalizacion.
- `toma_inventario_fisico` - congela el deposito, conteo por escaneo, reconciliacion, causa por
  diferencia, aprobacion del Gerente, ajuste firmado, descongela.
- `salida_reparto` - salida de producto terminado a reparto (escaneo + firma).
- `cambio_receta` - version nueva sin pisar la vigente, deteccion de impacto en cadena, aprobacion.
- `planificacion_compras` - proyeccion estacional + tendencia, neto de stock, por urgencia.

Sazanamis: `recalculo_nocturno` (cron `0 2 * * *`) y `alerta_stock_bajo` (evento de stock).

## Correr

Requiere Node >= 20.

```bash
npm install                    # instala los workspaces
npm --workspace apps/api test  # bateria del motor (corre sin base de datos)
npm run dev:api                # levanta la API en :4000 (store en memoria si no hay DATABASE_URL)
npm run build:web              # build de la consola
npm run build:mobile           # build de la mobile
```

Sin `DATABASE_URL` la API corre con un **store en memoria** (demo y tests). Con MariaDB
(`DATABASE_URL`, que combina esquema, usuario, clave, host, puerto y base) persiste: cada cambio se escribe en
`engine_rows` (JSON por fila, **fuente de la verdad fiel al 100%**) y el backend rehidrata todo
al arrancar (apagar y prender conserva el estado).

### Read-model relacional 3NF (SQL externo + FULLTEXT)

Ademas de `engine_rows`, cada escritura se **proyecta** columna-por-columna a las tablas
relacionales de `db/migrations` (`apps/api/src/data/relationalProjector.js`). Esto habilita la
**API con acceso externo por SQL** y la **busqueda FULLTEXT** de MariaDB sin exponer el JSON crudo.
La proyeccion es **derivada y best-effort**: si una fila no encaja (FK huerfana, overflow) se
loguea y se sigue -- nunca pierde datos, porque `engine_rows` los conserva y el backfill al
arrancar reproyecta desde la fuente (SQ 0.3, cero dano silencioso). Reproyeccion a demanda:
`POST /api/admin/reproject` (solo administrador). Busqueda: `GET /api/admin/search/products?q=`.

### API externa por api_key (`/api/v1`)

Integraciones (compras, ventas, BI, tableros) consultan el ERP con una **api_key**, via una
superficie **read-only** separada de la consola (`apps/api/src/http/routes/external.js`):

- `GET /api/v1/health` - ping autenticado (confirma la clave).
- `GET /api/v1/products` / `GET /api/v1/products/:id` - catalogo (con `?q=`).
- `GET /api/v1/search?q=` - busqueda textual (FULLTEXT MariaDB; fallback en memoria).
- `GET /api/v1/stock` - stock consolidado por ubicacion (suma del ledger).
- `GET /api/v1/runs` - estado de las corridas de pipeline.

Autenticacion por header `x-api-key: <clave>` o `Authorization: Bearer <clave>`. Las claves se
generan y gestionan en la **consola de administrador** (pestana Claves API o `POST /api/admin/api-keys`,
`GET /api/admin/api-keys`, `POST /api/admin/api-keys/:id/revoke`). Se guardan **hasheadas** (SHA-256):
el texto plano se muestra **una unica vez** al crearla y no vuelve a existir en reposo (no se proyecta
al read-model relacional, para no exponer secretos por SQL). Persisten en `engine_rows` -> sobreviven
al reinicio. Cero hardcode: no hay claves en el codigo ni en variables de entorno.

## Google Cloud

Nodos de aplicacion **stateless** (escalan horizontal), MariaDB gestionada (Cloud SQL) con
pool de conexiones, batch nocturno como job. Dimensionado para 10 usuarios con arquitectura
escalable a 300 sin reingenieria (pool + snapshots + ledger).

## Estado

- Motor kawa + sazanami: **portado y verificado** (bateria en verde, `node --test`).
- Catalogo declarativo: 6 pipelines ERP + 2 sazanamis + catalogo de acciones (mobile / inventario /
  produccion / calidad) traido de `crm_desa`.
- Servicio HTTP: catalogo, corridas, tareas, aprobaciones, sazanami, branding.
- **API externa por api_key (`/api/v1`)**: read-only para integraciones, con gestion de claves
  hasheadas desde la consola admin. **Verificada** (bateria en verde: sin clave 401, clave valida
  lee productos/stock/busqueda, clave revocada 401).
- Persistencia: **write-through a MariaDB verificado** (`engine_rows` fiel + rehidratacion al
  arranque; probado apagando/prendiendo el proceso). **Read-model relacional 3NF proyectado y
  verificado** contra la base real (identidad consultable por JOIN + FULLTEXT sobre productos).
- i18n: las definiciones traen es/en; completar los 10 idiomas NAC-3 es carga de datos.

## License

Copyright 2026 Pablo Kuschniroff, published under the name Yujin (rpaforce.com).

Licensed under the Apache License, Version 2.0. You may obtain a copy of the
License in the [`LICENSE`](LICENSE) file in this distribution, or at
<http://www.apache.org/licenses/LICENSE-2.0>.

Attribution requirements are in [`NOTICE`](NOTICE); Section 4(d) of the License
requires a Derivative Work to reproduce them.

This distribution bundles no model-provider transport. The modules that called
external inference services were removed; their public contracts are unchanged
and degrade explicitly when no provider is configured.
