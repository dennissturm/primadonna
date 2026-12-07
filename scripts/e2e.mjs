// End-to-end smoke test of the PRODUCTION build under /primadonna/ in a real Chrome.
// Run: npm run e2e   (needs Google Chrome installed; uses fictional test data only)
import { execSync, spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const PORT = 4179;
const URL = `http://localhost:${PORT}/primadonna/`;
const SHOTS = process.env.SHOTS || 'e2e-shots';
const sh = (c) => execSync(c, { stdio: 'inherit' });
let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if (!cond) failed++; };

sh('npm run build --silent');
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' });
await new Promise((res) => server.stdout.on('data', (d) => String(d).includes(String(PORT)) && res()));

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, locale: 'de-DE', isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
mkdirSync(SHOTS, { recursive: true });
const card = () => page.locator('#card').textContent();
const say = async (t) => { await page.fill('#txt', t); await page.press('#txt', 'Enter'); };

try {
  console.log('Start & service worker');
  await page.goto(URL);
  await page.waitForFunction(() => navigator.serviceWorker.controller || navigator.serviceWorker.ready);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  ok(await page.evaluate(() => !!navigator.serviceWorker.controller), 'service worker controls the page');
  ok(await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).scope.endsWith('/primadonna/')), 'service worker scope is /primadonna/');
  const man = await page.evaluate(async () => (await fetch(document.querySelector('link[rel=manifest]').href)).json());
  ok(man.shortcuts[0].url === './?speak=1' && man.start_url === './', 'manifest start_url and shortcut are relative');
  ok((await page.locator('#list').textContent()).includes('Noch kein Kader'), 'empty roster hint on first start');
  ok(await page.locator('#updBanner').isHidden(), 'no update banner on first install');

  console.log('Import backup (prototype format)');
  const backup = {
    app: 'primadonna', format: 1, exportedAt: new Date().toISOString(), price: 0.5,
    players: [
      [17, 'Quirin Reiter'], [29, 'Lukas Hartl'], [8, 'Jakob Huber'], [81, 'Felix Huber'], [29, 'Simon Henke'], [31, 'Fabio Marten'], [79, 'Jonas Weber'], [14, 'Nico Rossberg'],
    ].map(([nr, name], i) => ({ id: 'w' + i, nr, name, aliases: [] })),
    entries: [{ id: 'old1', g: 'g1', pid: 'w0', n: 2, ts: Date.now() - 86400000, raw: 'zwei Striche für Quirin' }],
  };
  await page.click('[data-v=roster]');
  await page.setInputFiles('#impFile', { name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
  await page.locator('#impPreview >> text=Backup prüfen').waitFor({ timeout: 5000 });
  const pv = await page.locator('#impPreview').textContent();
  ok(pv.includes('8 Spieler') && pv.includes('1 Einträge'), 'import preview shows counts: ' + pv.slice(0, 160));
  await page.screenshot({ path: `${SHOTS}/import-preview.png`, fullPage: true });
  await page.click('[data-imp=replace]');
  await page.locator('#impPreview >> text=Import fertig').waitFor({ timeout: 5000 }).catch(() => {});
  ok((await page.locator('#impPreview').textContent()).includes('Import fertig'), 'import replace done');

  console.log('Commands');
  await page.click('[data-v=list]');
  await say('drei Striche für Quirin');
  let c = await card();
  ok(c.includes('Gehört: „drei Striche für Quirin“') && c.includes('+3 Striche') && c.includes('Quirin Reiter'), 'confident name booked immediately');
  ok((await page.locator('#sumStr').textContent()).startsWith('3 Striche') || (await page.locator('#sumStr').textContent()).startsWith('5 Striche'), 'total updated');
  await page.click('[data-undo]');
  ok((await card()).includes('Rückgängig gemacht'), 'undo works');

  await say('Zaun für Fabio');
  ok((await card()).includes('Zaun (5 Striche)'), 'Zaun booked for Fabio');

  await say('Strich für 29');
  c = await card();
  ok(c.includes('Wen meinst du mit „#29“?') && c.includes('Simon Henke') && c.includes('Lukas Hartl') && c.includes('Alle Spieler') && c.includes('+ neu') && c.includes('Abbrechen'), 'tie on #29 asks with candidates');
  await page.screenshot({ path: `${SHOTS}/question.png` });
  await page.click('#card [data-x]');
  ok((await card()).includes('Abgebrochen'), 'cancel books nothing');

  await say('Strich für Kwirin');
  ok((await card()).includes('Wen meinst du mit „kwirin“?'), 'unclear name asks');
  await page.click('#card button:has-text("Quirin Reiter")');
  ok((await card()).includes('„kwirin“ als Spitzname für Quirin Reiter gemerkt'), 'alias learned after pick');
  await say('Strich für Kwirin');
  ok((await card()).includes('+1 Strich') && !(await card()).includes('Wen meinst'), 'learned alias matches next time');

  await say('Strich für Huber');
  await page.click('#card button:has-text("Jakob Huber")');
  ok(!(await card()).includes('gemerkt'), 'ambiguous "huber" is not learned');

  await say('');
  await page.evaluate(() => document.getElementById('form').requestSubmit());
  ok((await card()).includes('Nichts verstanden'), 'empty input → "Nichts verstanden"');

  await page.click('.pm button[data-p]');
  ok((await card()).includes('+1 Strich'), '+ button books');
  await page.screenshot({ path: `${SHOTS}/list.png`, fullPage: true });

  console.log('History edit');
  await page.click('[data-v=log]');
  await page.click('#log [data-edit] >> nth=0');
  await page.fill('#log [data-edn]', '4');
  await page.click('#log [data-save]');
  ok((await page.locator('#log').textContent()).includes('+4'), 'entry edited in history');
  await page.screenshot({ path: `${SHOTS}/history.png`, fullPage: true });

  const before = await page.evaluate(() => document.getElementById('sumStr').textContent);

  console.log('Persistence & offline');
  await page.reload();
  ok((await page.locator('#sumStr').textContent()) === before, 'data survives reload');
  await ctx.setOffline(true);
  await page.goto(URL + '?speak=1');
  ok((await page.locator('h1').textContent()).toLowerCase() === 'primadonna', 'app opens offline via shortcut URL');
  await page.waitForFunction((b) => document.getElementById('sumStr').textContent === b, before, { timeout: 5000 }).catch(() => {});
  ok((await page.locator('#sumStr').textContent()) === before, 'data available offline: ' + (await page.locator('#sumStr').textContent()) + ' vs ' + before);
  ok(!page.url().includes('speak=1'), 'speak flag removed from URL: ' + page.url());
  await page.waitForTimeout(800);
  c = await card();
  ok(!/blockiert|Fehler|nicht verfügbar/.test(c), 'auto-start without permission falls back quietly: ' + JSON.stringify(c.slice(0, 80)));
  ok(c.includes('Offline'), 'offline hint shown: ' + c);
  await page.screenshot({ path: `${SHOTS}/offline.png` });
  await ctx.setOffline(false);

  console.log('Update flow');
  await page.goto(URL);
  sh('npm run build --silent'); // new build time → new hashes → new sw.js
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  await page.locator('#updBanner').waitFor({ state: 'visible', timeout: 15000 });
  ok(true, 'update banner "Neue Version – neu laden" appears');
  ok((await page.locator('#updBtn').textContent()).includes('Neue Version – neu laden'), 'banner wording');
  await page.screenshot({ path: `${SHOTS}/update.png` });
  const oldVer = await page.locator('#ver').textContent();
  await Promise.all([page.waitForEvent('load'), page.click('#updBtn')]);
  await page.waitForSelector('#sumStr');
  ok((await page.locator('#ver').textContent()) !== oldVer, 'new version active after tap');
  ok((await page.locator('#sumStr').textContent()) === before, 'no data lost during update');
  ok(await page.locator('#updBanner').isHidden(), 'banner gone after update');

  console.log('Export');
  await page.click('[data-v=list]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#csvDl')]);
  const csvText = await (await dl.createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'));
  ok(csvText.charCodeAt(0) === 0xfeff && csvText.includes('Spieler;Striche;Betrag (EUR)'), 'CSV download with BOM');
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('#bkDl')]);
  const bk = JSON.parse(await (await dl2.createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8')));
  ok(bk.app === 'primadonna' && bk.format === 1 && bk.players.length === 8, 'backup download in prototype format');
  ok((await page.locator('#lastBk').textContent()).startsWith('Letztes Backup'), 'last backup time recorded');

  await page.click('[data-v=roster]');
  await page.screenshot({ path: `${SHOTS}/roster.png`, fullPage: true });
  ok(errors.length === 0, 'no JavaScript errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
} catch (e) {
  console.error(e);
  failed++;
} finally {
  await browser.close();
  server.kill();
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll e2e checks passed');
process.exit(failed ? 1 : 0);
