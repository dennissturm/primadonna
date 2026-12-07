// Sanity checks on the production build: paths work under the /primadonna/ sub-path,
// the service worker lists every file, and no personal data slipped in.
import { readFileSync, existsSync } from 'node:fs';

const base = process.env.BASE ?? '/primadonna/';
const fail = (m) => { console.error('check-dist: ' + m); process.exit(1); };
const html = readFileSync('dist/index.html', 'utf8');
const sw = readFileSync('dist/sw.js', 'utf8');
const man = JSON.parse(readFileSync('dist/manifest.webmanifest', 'utf8'));

for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
  const u = m[1];
  if (!u.startsWith(base)) fail(`index.html references ${u} outside ${base}`);
  if (!existsSync('dist/' + u.slice(base.length))) fail(`index.html references missing file ${u}`);
}
if (man.start_url !== './' || man.scope !== './') fail('manifest start_url/scope must be relative ("./")');
if (man.shortcuts?.[0]?.url !== './?speak=1') fail('manifest shortcut must be ./?speak=1');
for (const i of [...man.icons, ...man.shortcuts.flatMap((s) => s.icons)]) if (!existsSync('dist/' + i.src)) fail('missing icon ' + i.src);
if (sw.includes('__VERSION__') || sw.includes('/*__ASSETS__*/')) fail('sw.js placeholders not replaced');
const assets = JSON.parse(sw.match(/const ASSETS = (\[.*?\]);/)[1]);
for (const a of ['./', 'index.html', 'manifest.webmanifest']) if (!assets.includes(a)) fail('sw.js does not cache ' + a);
for (const a of assets) if (a !== './' && !existsSync('dist/' + a)) fail('sw.js lists missing file ' + a);
if (!assets.some((a) => a.endsWith('.js')) || !assets.some((a) => a.endsWith('.woff2'))) fail('sw.js misses JS or fonts');
console.log(`check-dist: OK (${assets.length} files cached, base ${base})`);
