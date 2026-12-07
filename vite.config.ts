import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

// GitHub Pages serves the app under https://<user>.github.io/primadonna/
const BASE = process.env.BASE ?? '/primadonna/';

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? listFiles(p) : [p];
  });
}

/**
 * Writes dist/sw.js after the build: the template from src/sw.js plus the list of
 * every built file (relative to the worker, so it works under any base path) and a
 * version hash of their contents. Any change to the app changes sw.js, which is how
 * the browser notices a new version.
 */
function serviceWorker(): Plugin {
  let outDir = 'dist';
  let root = process.cwd();
  return {
    name: 'primadonna-sw',
    apply: 'build',
    configResolved(c) {
      root = c.root;
      outDir = resolve(c.root, c.build.outDir);
    },
    closeBundle() {
      const files = listFiles(outDir)
        .map((p) => relative(outDir, p).split('\\').join('/'))
        .filter((f) => f !== 'sw.js' && !f.endsWith('.map'))
        .sort();
      const hash = createHash('sha256');
      for (const f of files) hash.update(f).update(readFileSync(join(outDir, f)));
      const version = hash.digest('hex').slice(0, 12);
      const tpl = readFileSync(resolve(root, 'src/sw.js'), 'utf8');
      const out = tpl
        .replace("'__VERSION__'", JSON.stringify(version))
        .replace('[/*__ASSETS__*/]', JSON.stringify(['./', ...files]));
      writeFileSync(join(outDir, 'sw.js'), out);
    },
  };
}

export default defineConfig({
  base: BASE,
  define: {
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    __BUILD_ID__: JSON.stringify(Date.now().toString(36).slice(-6)),
  },
  build: { target: 'es2022', sourcemap: false },
  plugins: [serviceWorker()],
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
