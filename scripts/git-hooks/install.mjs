#!/usr/bin/env node
// Copia scripts/git-hooks/pre-commit a .git/hooks/pre-commit (git no versiona .git/hooks, asi
// que el hook fuente vive en el repo y se instala solo en cada `npm install` via el script
// "prepare"). No falla el install si no hay .git (por ejemplo, en un tarball desplegado).
import { copyFileSync, chmodSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..', '..');
const GIT_HOOKS_DIR = join(ROOT, '.git', 'hooks');
const SRC = join(__dirname, 'pre-commit');
const DEST = join(GIT_HOOKS_DIR, 'pre-commit');

if (!existsSync(GIT_HOOKS_DIR)) {
  console.log('[git-hooks] No hay .git/hooks (no es un checkout de git) -- nada que instalar.');
  process.exit(0);
}

copyFileSync(SRC, DEST);
try { chmodSync(DEST, 0o755); } catch { /* Windows: no-op, git usa el shebang via git-bash */ }
console.log('[git-hooks] pre-commit instalado.');
