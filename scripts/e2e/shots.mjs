// Capturas de pantalla REALES de la consola de escritorio (http://127.0.0.1:5173)
// para documentar el estado post-E2E: login, Operaciones (burbujas de modulo), el
// Tablero de cada uno de los 6 kawas con sus corridas ya ejecutadas, Stock (saldos
// que cambiaron), Recetas (v2), Traza, Sistema y Mi cola con una tarea pendiente.
// Usa el Chrome instalado (puppeteer-core, sin descargar navegador). Autentica
// seteando localStorage['yujin.profile'] (mismo mecanismo que el Login).
import puppeteer from 'puppeteer-core';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const BASE = 'http://127.0.0.1:5173';
const API = 'http://127.0.0.1:4000/api';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'e2e', 'shots');

const PROFILES = {
  admin: { slug: 'administrador', name: 'Administrador', scope: 'global', admin: true, userId: 1 },
  deposito: { slug: 'encargado_deposito', name: 'Encargado de Deposito', scope: 'deposito', userId: 2 },
  gerente: { slug: 'gerente_planta', name: 'Gerente de Planta', scope: 'global', userId: 5 },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // Corrida pendiente demostrativa: deja una tarea manual en la cola para capturarla.
  const demo = await fetch(API + '/runs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-profile': 'encargado_deposito', 'x-user-id': '2' },
    body: JSON.stringify({ pipeline_slug: 'entrada_insumos_deposito', context: { product_id: 1, qty: 10 } }),
  }).then((r) => r.json()).catch(() => null);
  const demoRunId = demo?.id || null;

  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--window-size=1440,900'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });

  const manifest = [];
  async function auth(profile) {
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.evaluate((p) => { if (p) localStorage.setItem('yujin.profile', JSON.stringify(p)); else localStorage.removeItem('yujin.profile'); }, profile);
    await page.goto(BASE, { waitUntil: 'networkidle2' });
    await sleep(700);
  }
  async function shot(name, note) { const file = join(OUT, name + '.png'); await page.screenshot({ path: file, fullPage: false }); manifest.push({ name, note }); process.stdout.write(`  shot ${name}\n`); }
  async function clickNac(id) { const sel = `[data-nac-id="${id}"]`; try { await page.waitForSelector(sel, { timeout: 4000 }); await page.click(sel); await sleep(900); return true; } catch { return false; } }

  try {
    // 01 Login (sin perfil)
    await auth(null);
    await shot('01-login', 'Pantalla de ingreso por perfil (look sumi-e, marca Demo ERP).');

    // Admin
    await auth(PROFILES.admin);
    await clickNac('nav.dashboard');
    await shot('02-operaciones', 'Operaciones: burbujas de modulo (Stock / Fabricacion) y tarjetas de los 6 kawas.');

    const kawas = [
      ['entrada_insumos_deposito', '03-kanban-entrada', 'Tablero Entrada de insumos: corrida en Registrado (completada).'],
      ['lote_fabricacion', '04-kanban-lote', 'Tablero Lote de fabricacion: corrida recorrio las 7 etapas hasta Finalizado.'],
      ['salida_reparto', '05-kanban-salida', 'Tablero Salida a reparto: corrida en Despachado.'],
      ['toma_inventario_fisico', '06-kanban-inventario', 'Tablero Toma de inventario: corrida en Cerrado (freeze->conteo->ajuste->descongela).'],
      ['cambio_receta', '07-kanban-cambio_receta', 'Tablero Cambio de receta: corrida en Vigente (version 2 activada).'],
      ['planificacion_compras', '08-kanban-compras', 'Tablero Planificacion de compras: corrida en Emitido.'],
    ];
    for (const [slug, name, note] of kawas) {
      await clickNac('nav.dashboard');
      const ok = await clickNac('dashboard.open.' + slug);
      await sleep(600);
      await shot(name, note + (ok ? '' : ' [no abrio via nac; captura de la vista actual]'));
    }

    await clickNac('nav.stock');
    await shot('09-stock', 'Stock consolidado por ubicacion (saldos reflejan los movimientos del E2E).');
    await clickNac('nav.recetas');
    await shot('10-recetas', 'Recetas: la Base lavanda quedo en version 2 tras el cambio aprobado.');
    await clickNac('nav.traza');
    await shot('11-traza', 'Trazabilidad de ejecucion: corridas con su nivel de logging configurable.');
    await clickNac('nav.sistema');
    await shot('12-sistema', 'Sistema: componentes (API, orquestador, MariaDB, catalogo) y logs.');

    // Mi cola con la tarea pendiente demostrativa (deposito)
    await auth(PROFILES.deposito);
    await clickNac('nav.cola');
    await sleep(600);
    await shot('13-cola-deposito', 'Mi cola de trabajo (Encargado de Deposito): tarea manual encolada, lista para tomar y ejecutar.');
  } catch (e) {
    process.stdout.write('ERROR captura: ' + e.message + '\n');
  } finally {
    await browser.close();
  }

  writeFileSync(join(OUT, '_manifest.json'), JSON.stringify({ generated_at: new Date().toISOString(), demo_run_id: demoRunId, shots: manifest }, null, 2));
  process.stdout.write(`\n${manifest.length} capturas. demo_run_id=${demoRunId}\n`);
}
main().catch((e) => { console.error(e); process.exit(1); });
