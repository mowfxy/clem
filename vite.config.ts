import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import lightTheme from './scripts/light-theme.mjs';
import glassTheme from './scripts/glass-theme.mjs';

/** Serves Pyodide at /pyodide/ (dev) and copies it into the build, so chat code blocks run Python without a CDN. */
const PYODIDE = join('node_modules', 'pyodide'), PYODIDE_FILES = ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json'];
const TYPES: Record<string, string> = { mjs: 'text/javascript', wasm: 'application/wasm', zip: 'application/zip', json: 'application/json' };
function pyodide(): Plugin {
  return {
    name: 'clem-pyodide',
    configureServer(server) {
      server.middlewares.use('/pyodide/', (req, res, next) => {
        const name = (req.url || '').split('?')[0].replace(/^\//, '');
        if (!PYODIDE_FILES.includes(name)) return next();
        res.setHeader('Content-Type', TYPES[name.split('.').pop()!]);
        res.end(readFileSync(join(PYODIDE, name)));
      });
    },
    generateBundle() {
      for (const name of PYODIDE_FILES) this.emitFile({ type: 'asset', fileName: 'pyodide/' + name, source: readFileSync(join(PYODIDE, name)) });
    },
  };
}

// Not watched: other checkouts (.claude/worktrees alone can hold hundreds of thousands of files, which froze the dev
// server's start for half a minute) and build output. By full path, so a checkout that itself sits in .claude still is.
const here = process.cwd().replaceAll('\\', '/');
const ignored = ['.claude', '.work', '.deploy', '.runtime', 'Installer', 'artifacts', 'desktop-dist', 'desktop-package', 'dist', 'release', 'test-results', 'worker-dist'].map((d) => `${here}/${d}/**`);

// build.manifest: dist/.vite/manifest.json lists every chunk and what imports it, which the performance budget reads
// (scripts/check-performance-budget.mjs). The desktop package leaves it out (scripts/build-desktop.mjs).
export default defineConfig({ base:'./', plugins: [react(), pyodide()], css: { postcss: { plugins: [lightTheme(), glassTheme()] } }, worker: { format: 'es' }, server: { watch: { ignored }, proxy: { '/api': process.env.CLEM_API_ORIGIN || 'http://127.0.0.1:8787' } }, build: { manifest: true, rollupOptions: { output: { manualChunks: { three: ['three'] } } } } });
