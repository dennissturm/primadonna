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
  ok((await card()).includes('„kwirin“ wird ab jetzt als Quirin Reiter erkannt'), 'spelling learned after pick');
  await say('Strich für Kwirin');
  ok((await card()).includes('+1 Strich') && !(await card()).includes('Wen meinst'), 'learned alias matches next time');

  await say('Strich für Huber');
  await page.click('#card button:has-text("Jakob Huber")');
  ok(!(await card()).includes('gemerkt'), 'ambiguous "huber" is not learned');

  await say('');
  await page.evaluate(() => document.getElementById('form').requestSubmit());
  ok((await card()).includes('Nichts verstanden'), 'empty input → "Nichts verstanden"');

  ok(await page.locator('.pm button[data-p] >> nth=0').isHidden(), '− / + hidden until a row is tapped');
  await page.click('#list .p >> nth=0');
  ok(await page.locator('#list .p.open .pm button[data-p]').isVisible(), 'tap on row shows − / +');
  const pmBox = await page.locator('#list .p.open .pm button[data-p]').boundingBox();
  ok(pmBox.width >= 44 && pmBox.height >= 44, '+ button is a 44px touch target');
  await page.click('#list .p >> nth=1');
  ok(await page.locator('#list .p.open').count() === 1 && await page.locator('#list .p >> nth=1').evaluate((r) => r.classList.contains('open')), 'only one row open at a time');
  await page.click('#list .p >> nth=1');
  ok(await page.locator('#list .p.open').count() === 0, 'second tap closes the row');
  await page.click('#list .p >> nth=0');
  await page.click('#list .p.open .pm button[data-p]');
  ok((await card()).includes('+1 Strich'), '+ button books');
  ok(await page.locator('#list .p.open').count() === 1, 'row stays open after booking');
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

  console.log('Tally layout at 360px');
  await page.setViewportSize({ width: 360, height: 800 });
  await say('95 Striche für Jonas');
  await say('47 Striche für Simon');
  ok(!(await page.locator('header').textContent()).includes('Strichliste'), 'header sub-headline removed');
  for (const [n, g] of [[95, 19], [47, 10]]) {
    const row = page.locator('#list .p', { hasText: `${n} Striche` }).first();
    const m = await row.evaluate((r) => {
      const tl = r.querySelector('.tl'), box = tl.getBoundingClientRect();
      const svgs = [...tl.querySelectorAll('svg')].map((s) => s.getBoundingClientRect());
      return {
        count: svgs.length, oneLine: new Set(svgs.map((b) => Math.round(b.top))).size === 1,
        minW: Math.min(...svgs.map((b) => b.width)), maxW: Math.max(...svgs.map((b) => b.width)),
        inside: svgs.every((b) => b.left >= box.left - 0.5 && b.right <= box.right + 0.5),
        rowFits: r.scrollWidth <= r.clientWidth, pageFits: document.documentElement.scrollWidth <= innerWidth,
      };
    });
    ok(m.count === g && m.oneLine && m.inside && m.rowFits && m.pageFits, `${n} strokes: ${m.count} groups on one line, none cut off`);
    ok(m.minW >= 8 && m.maxW - m.minW < 0.5 && m.maxW <= 22, `${n} strokes: groups shrink evenly (${m.minW.toFixed(1)}–${m.maxW.toFixed(1)}px, max 22)`);
  }
  const zero = page.locator('#list .p', { hasText: /(^|[^0-9])0 Striche/ }).first();
  ok(await zero.locator('.tl').count() === 0, 'row with 0 strokes has no tally line');
  await page.screenshot({ path: `${SHOTS}/list-360.png`, fullPage: true });

  console.log('Learned spellings & name hints in Kader');
  await page.setViewportSize({ width: 412, height: 915 });
  await page.click('[data-v=roster]');
  const qRow = page.locator('.rf', { has: page.locator('input[value="Quirin Reiter"]') });
  ok((await qRow.locator('[data-al]').inputValue()) === '', 'nickname field of Quirin stays empty (nothing auto-added)');
  ok((await qRow.locator('.ha').textContent()).includes('erkannt als: kwirin'), 'learned spelling shown as "erkannt als: kwirin"');
  ok((await page.locator('#bias').textContent()).startsWith('Namens-Hinweise: '), 'status line: ' + (await page.locator('#bias').textContent()));
  await page.screenshot({ path: `${SHOTS}/roster.png`, fullPage: true });
  await qRow.locator('[data-rmha]').click();
  ok(await qRow.locator('.ha').count() === 0, '× removes the learned spelling');

  console.log('Recognition alternatives (fake recogniser)');
  const jRow = page.locator('.rf', { has: page.locator('input[value="Jonas Weber"]') });
  await jRow.locator('[data-al]').fill('Ondä');
  await jRow.locator('[data-al]').press('Tab');
  await ctx.addInitScript(() => {
    class FakeSR {
      start() {
        setTimeout(() => {
          const r = [{ transcript: 'Strich für andere' }, { transcript: 'Strich für Ondä' }];
          r.isFinal = true;
          this.onresult({ results: [r] });
          setTimeout(() => this.onend?.(), 30);
        }, 30);
      }
      stop() {} abort() {}
    }
    window.SpeechRecognition = FakeSR;
  });
  await page.reload();
  await page.click('[data-v=list]');
  await page.click('#mic');
  await page.locator('#card >> text=Gehört').waitFor({ timeout: 5000 });
  c = await card();
  ok(c.includes('Gehört: „Strich für Ondä“') && c.includes('+1 Strich') && c.includes('Jonas Weber'), 'best alternative chosen: ' + c);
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
