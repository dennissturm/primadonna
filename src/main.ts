import '@fontsource/anton/latin-400.css';
import '@fontsource/barlow-condensed/latin-500.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/barlow/latin-400.css';
import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow/latin-700.css';
import './styles.css';

import { amountTxt } from './parser';
import { activePlayers, newPlayerName, planBest, spellingToLearn, type OpenQuestion } from './match';
import { openStore, SCHEMA_VERSION, type Store } from './storage';
import {
  backupJson, backupName, BackupError, csv, csvName, mergeBackup, mkey, mname,
  needsBackupReminder, parseBackup, previewImport, totals, type ImportPreview,
} from './backup';
import type { BackupV1, Player } from './types';
import { esc, eur, playerRow, strokes } from './row';
import { Listener, getRecognizerCtor, type SpeechErrorKind } from './speech';
import { applyBias, BIAS_TEXT, detectBias, installGerman, type BiasState } from './bias';
import {
  canShareFiles, download, ensurePersistence, isStandalone, registerSW, shareFile, takeSpeakFlag,
} from './pwa';

declare const __BUILD_TIME__: string;
declare const __BUILD_ID__: string;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const fmtDateTime = (ts: number) => {
  const d = new Date(ts);
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) + ', ' +
    d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr';
};

const IDLE_HINT = 'Sag z. B. „Strich für Max“, „drei Striche für 79“ oder „Zaun für Tom“.';

let store: Store;
let month = mkey(new Date());
let view = 'list';
let flashId: string | null = null;
let editingId: string | null = null;
let openId: string | null = null; // row in the list whose − / + buttons are shown

// ---------- Card (result / questions) ----------

const C = $('card');
const card = (h: string) => { C.innerHTML = h; };
const liveCard = (t: string) => card(`<span class="live">${esc(t)}</span>`);
function idleCard() {
  const off = !navigator.onLine
    ? '<div class="offline">Offline – Spracherkennung braucht meist Internet. Tippen geht immer.</div>' : '';
  card(off + `<span class="live">${esc(IDLE_HINT)}</span>`);
}

interface Pending { n: number; raw: string; queue: (OpenQuestion | null)[] }
let pendingCmd: Pending | null = null;

const label = (p: Player) => (p.nr != null ? '#' + p.nr + ' ' : '') + p.name;
const sortedActive = () => activePlayers(store.get().players).sort((a, b) => (a.nr ?? 999) - (b.nr ?? 999));
const pname = (id: string) => (store.get().players.find((p) => p.id === id) || { name: '(gelöscht)' }).name;
const heard = (raw: string) => (raw ? `<div class="heard">Gehört: „${esc(raw)}“</div>` : '');
const resLine = (n: number, ps: Player[], gs: string[]) =>
  `<div class="res"><b>${esc(amountTxt(n))}</b><span>für ${ps.map((p) => esc(p.name)).join(', ')}</span><button class="chip u" data-undo="${gs.join(',')}">Rückgängig</button></div>`;
const chipsFor = (ps: Player[]) => ps.map((p) => `<button class="chip" data-pick="${p.id}">${esc(label(p))}</button>`).join('');

function askBlock(a: OpenQuestion | null, n: number) {
  const top = a ? a.cands.map((c) => c.p) : [];
  return `<div class="res err"><b>${a ? `Wen meinst du mit „${esc(a.nm)}“?` : 'Für wen?'}</b><span>${esc(amountTxt(n))}</span></div>
  <div class="pick">${a ? chipsFor(top) + '<button class="chip" data-all>Alle Spieler</button>' + `<button class="chip" data-new="${esc(a.nm)}">+ neu: ${esc(a.nm)}</button>` : chipsFor(sortedActive())}<button class="chip u" data-x>Abbrechen</button></div>`;
}

function book(pid: string, n: number, raw: string) {
  const e = store.book(pid, n, raw);
  month = mkey(new Date());
  flashId = pid;
  render();
  return e.g;
}

/**
 * Entry point for every command (speech, typing – later also a widget).
 * `alternatives`: other transcripts of the same utterance; the best-matching one is used.
 */
function handle(raw: string, alternatives: string[] = []) {
  if (!store) return;
  raw = (raw || '').trim();
  if (!raw) {
    card('<div class="res err"><b>Nichts verstanden</b><span>Drück nochmal und sprich etwas lauter.</span></div>');
    return;
  }
  const plan = planBest([raw, ...alternatives.filter((a) => a.trim() !== raw)], store.get().players);
  const gs = plan.done.map((p) => book(p.id, plan.n, plan.raw));
  let h = heard(plan.raw);
  if (plan.done.length) h += resLine(plan.n, plan.done, gs);
  pendingCmd = null;
  if (plan.open.length) {
    pendingCmd = { n: plan.n, raw: plan.raw, queue: plan.open };
    h += askBlock(plan.open[0], plan.n);
  }
  card(h);
}

C.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (!b) return;
  if (b.dataset.undo) {
    store.undoGroups(b.dataset.undo.split(','));
    render();
    liveCard('Rückgängig gemacht.');
    return;
  }
  if (b.hasAttribute('data-x')) { pendingCmd = null; liveCard('Abgebrochen – nichts eingetragen.'); return; }
  if (!pendingCmd) return;
  if (b.hasAttribute('data-all')) {
    b.closest('.pick')!.innerHTML = chipsFor(sortedActive()) + '<button class="chip u" data-x>Abbrechen</button>';
    return;
  }
  let p: Player | undefined;
  if (b.dataset.pick) p = store.get().players.find((x) => x.id === b.dataset.pick);
  else if (b.dataset.new != null) p = store.addPlayer({ nr: null, name: newPlayerName(b.dataset.new), aliases: [] });
  if (!p) return;
  const { n, raw, queue } = pendingCmd;
  const a = queue[0];
  let learned = '';
  if (a && a.nm && b.dataset.pick) {
    const w = spellingToLearn(a.nm, p, store.get().players);
    if (w) { store.updatePlayer(p.id, { heardAs: [...p.heardAs, w] }); learned = w; }
  }
  const g = book(p.id, n, raw);
  queue.shift();
  let h = heard(raw) + resLine(n, [p], [g]) +
    (learned ? `<div class="heard">„${esc(learned)}“ wird ab jetzt als ${esc(p.name)} erkannt.</div>` : '');
  if (queue.length) h += askBlock(queue[0], n);
  else pendingCmd = null;
  card(h);
});

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const t = $<HTMLInputElement>('txt');
  handle(t.value);
  t.value = '';
  t.blur();
});

// ---------- Views ----------

function render() {
  const s = store.get();
  const t = totals(s.entries, month);
  const all = Object.values(t).reduce((a, b) => a + Math.max(0, b), 0);
  $('sumEur').textContent = eur(all * s.price);
  $('sumStr').textContent = strokes(all) + ' · ' + mname(month);

  const months = new Set(s.entries.map((e) => mkey(new Date(e.ts))));
  months.add(mkey(new Date()));
  months.add(month);
  $('month').innerHTML = [...months].sort().reverse()
    .map((k) => `<option value="${k}"${k === month ? ' selected' : ''}>${esc(mname(k))}</option>`).join('');

  // List
  const ps = s.players.filter((p) => !p.archived || t[p.id])
    .sort((a, b) => (t[b.id] || 0) - (t[a.id] || 0) || a.name.localeCompare(b.name));
  $('list').innerHTML = ps.length
    ? ps.map((p) => playerRow(p, t[p.id] || 0, s.price, { open: openId === p.id, flash: flashId === p.id })).join('')
    : `<div class="empty">Noch kein Kader auf diesem Handy.<br>Importiere dein Backup oder leg Spieler an.<br><button class="btn pri" data-goto="roster">Zum Kader</button></div>`;
  flashId = null;

  // History
  const es = s.entries.filter((e) => mkey(new Date(e.ts)) === month).sort((a, b) => b.ts - a.ts);
  $('log').innerHTML = es.length
    ? es.map((e) => {
      const d = new Date(e.ts);
      const ed = editingId === e.id
        ? `<div class="ed"><input type="number" inputmode="numeric" step="1" data-edn value="${e.n}" aria-label="Striche (minus = abziehen)">
          <select data-edp aria-label="Spieler">${s.players.filter((p) => !p.archived || p.id === e.pid)
            .map((p) => `<option value="${p.id}"${p.id === e.pid ? ' selected' : ''}>${esc(label(p))}</option>`).join('')}</select>
          <button class="btn pri" data-save="${e.id}">Speichern</button><button class="btn" data-cancel>Abbrechen</button></div>`
        : '';
      return `<div class="lg"><time>${d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })} ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}</time>
      <div class="what">${esc(pname(e.pid))} <span class="n${e.n < 0 ? ' neg' : ''}">${e.n > 0 ? '+' : '−'}${Math.abs(e.n)}</span></div>
      <div class="acts"><button data-edit="${e.id}">ändern</button><button data-del="${e.id}">löschen</button></div>
      ${e.raw ? `<div class="raw">„${esc(e.raw)}“</div>` : ''}${ed}</div>`;
    }).join('')
    : '<div class="empty">In diesem Monat noch keine Striche.</div>';

  // Roster
  $('roster').innerHTML = sortedActive().map((p) =>
    `<div class="rf"><input class="nri" data-nr="${p.id}" value="${p.nr ?? ''}" inputmode="numeric" placeholder="#" aria-label="Nummer"><input data-nm="${p.id}" value="${esc(p.name)}" aria-label="Name"><input class="ali" data-al="${p.id}" value="${esc(p.aliases.join(', '))}" placeholder="Spitznamen, mit Komma" aria-label="Spitznamen"><button data-rm="${p.id}">Entfernen</button>${heardAsLine(p)}</div>`).join('') +
    `<div class="rf add"><input class="nri" id="nnr" inputmode="numeric" placeholder="#" aria-label="Nummer"><input id="nn" placeholder="Neuer Spieler" aria-label="Neuer Spieler"><input class="ali" id="na" placeholder="Spitznamen" aria-label="Spitznamen"><button id="addp">Hinzufügen</button></div>`;

  const price = $<HTMLInputElement>('price');
  if (document.activeElement !== price) price.value = String(s.price).replace('.', ',');
  $('lastBk').textContent = s.lastBackupAt ? 'Letztes Backup: ' + fmtDateTime(s.lastBackupAt) : 'Noch kein Backup gemacht.';
  $('bkBanner').hidden = !(s.entries.length && needsBackupReminder(new Date(), s.lastBackupAt));
  const err = store.lastError();
  $('saveErr').hidden = !err;
  if (err) $('saveErr').textContent = `Speichern fehlgeschlagen (${err.message}). Bitte sofort ein Backup machen.`;
}

function heardAsLine(p: Player) {
  if (!p.heardAs.length) return '';
  return `<div class="ha">erkannt als: ${p.heardAs.map((w, i) =>
    `<span>${esc(w)}<button data-rmha="${p.id}" data-i="${i}" aria-label="„${esc(w)}“ bei ${esc(p.name)} vergessen">×</button></span>`).join(', ')}</div>`;
}

function showView(v: string) {
  view = v;
  document.querySelectorAll<HTMLButtonElement>('.tabs button').forEach((x) => x.setAttribute('aria-selected', String(x.dataset.v === v)));
  ['list', 'log', 'roster'].forEach((k) => ($('v-' + k).hidden = k !== view));
}

function toggleRow(id: string) {
  openId = openId === id ? null : id;
  document.querySelectorAll<HTMLElement>('#list .p').forEach((r) => {
    const on = r.dataset.row === openId;
    r.classList.toggle('open', on);
    r.querySelector('.in')!.setAttribute('aria-expanded', String(on));
  });
}

$('list').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (!b) {
    const row = (e.target as HTMLElement).closest<HTMLElement>('.p');
    if (row?.dataset.row) toggleRow(row.dataset.row);
    return;
  }
  if (b.dataset.goto) { showView(b.dataset.goto); return; }
  const id = b.dataset.p || b.dataset.m;
  if (!id) return;
  const n = b.dataset.p ? 1 : -1;
  const g = book(id, n, '');
  card(`<div class="res"><b>${esc(amountTxt(n))}</b><span>für ${esc(pname(id))}</span><button class="chip u" data-undo="${g}">Rückgängig</button></div>`);
});
$('list').addEventListener('keydown', (e) => {
  const el = e.target as HTMLElement;
  if (!el.classList.contains('in') || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault();
  const id = el.closest<HTMLElement>('.p')?.dataset.row;
  if (id) toggleRow(id);
});

$('log').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (!b) return;
  if (b.dataset.del) {
    const en = store.get().entries.find((x) => x.id === b.dataset.del);
    if (en && confirm(`Eintrag löschen: ${pname(en.pid)} ${en.n > 0 ? '+' : '−'}${Math.abs(en.n)}?`)) {
      store.deleteEntry(en.id);
      render();
    }
  } else if (b.dataset.edit) { editingId = b.dataset.edit; render(); }
  else if (b.hasAttribute('data-cancel')) { editingId = null; render(); }
  else if (b.dataset.save) {
    const row = b.closest('.lg')!;
    const n = Math.trunc(Number(row.querySelector<HTMLInputElement>('[data-edn]')!.value));
    const pid = row.querySelector<HTMLSelectElement>('[data-edp]')!.value;
    if (!n) { alert('Bitte eine Zahl ungleich 0 eingeben (minus = abziehen).'); return; }
    store.updateEntry(b.dataset.save, { n, pid });
    editingId = null;
    render();
  }
});

$('roster').addEventListener('change', (e) => {
  const el = e.target as HTMLInputElement;
  const id = el.dataset.nm || el.dataset.al || el.dataset.nr;
  if (!id) return;
  if (el.dataset.nr) { const v = el.value.trim(); store.updatePlayer(id, { nr: v === '' || isNaN(+v) ? null : +v }); }
  if (el.dataset.nm && el.value.trim()) store.updatePlayer(id, { name: el.value.trim() });
  if (el.dataset.al) store.updatePlayer(id, { aliases: el.value.split(',').map((x) => x.trim()).filter(Boolean) });
  render();
});

$('roster').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (!b) return;
  if (b.id === 'addp') {
    const n = $<HTMLInputElement>('nn').value.trim();
    if (!n) return;
    const nr = $<HTMLInputElement>('nnr').value.trim();
    store.addPlayer({ nr: nr === '' || isNaN(+nr) ? null : +nr, name: n, aliases: $<HTMLInputElement>('na').value.split(',').map((x) => x.trim()).filter(Boolean) });
    render();
    $('nn').focus();
  }
  if (b.dataset.rmha) {
    const p = store.get().players.find((x) => x.id === b.dataset.rmha);
    if (p) { store.updatePlayer(p.id, { heardAs: p.heardAs.filter((_, i) => i !== Number(b.dataset.i)) }); render(); }
    return;
  }
  if (b.dataset.rm) {
    const p = store.get().players.find((x) => x.id === b.dataset.rm);
    if (p && confirm(`${p.name} aus dem Kader entfernen? Bisherige Striche bleiben erhalten.`)) { store.archivePlayer(p.id); render(); }
  }
});

$('price').addEventListener('change', (e) => {
  const v = parseFloat((e.target as HTMLInputElement).value.replace(',', '.'));
  if (v >= 0) store.setPrice(v);
  render();
});
$('month').addEventListener('change', (e) => { month = (e.target as HTMLSelectElement).value; editingId = null; render(); });
document.querySelector('.tabs')!.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (b?.dataset.v) showView(b.dataset.v);
});

// ---------- Export ----------

const CSV_TYPE = 'text/csv;charset=utf-8';
const JSON_TYPE = 'application/json';

async function exportCsv(mode: 'share' | 'download') {
  const data = csv(store.get(), month), name = csvName(month);
  if (mode === 'download') { download(name, data, CSV_TYPE); liveCard(`${name} heruntergeladen.`); return; }
  try {
    if (await shareFile(name, data, 'text/csv')) liveCard('CSV geteilt.');
  } catch { download(name, data, CSV_TYPE); liveCard('Teilen ging nicht – CSV stattdessen heruntergeladen.'); }
}

async function exportBackup(mode: 'share' | 'download') {
  await store.idle();
  const now = new Date(), data = backupJson(store.get(), now), name = backupName(now);
  if (mode === 'download') {
    download(name, data, JSON_TYPE);
    store.markBackup();
    liveCard(`Backup ${name} heruntergeladen.`);
  } else {
    try {
      if (!(await shareFile(name, data, JSON_TYPE))) return;
      store.markBackup();
      liveCard('Backup geteilt.');
    } catch {
      download(name, data, JSON_TYPE);
      store.markBackup();
      liveCard('Teilen ging nicht – Backup stattdessen heruntergeladen.');
    }
  }
  render();
}

$('csvShare').onclick = () => exportCsv('share');
$('csvDl').onclick = () => exportCsv('download');
$('bkShare').onclick = $('bkShare2').onclick = () => exportBackup('share');
$('bkDl').onclick = $('bkDl2').onclick = () => exportBackup('download');
$('bkBannerBtn').onclick = () => exportBackup(canShareFiles() ? 'share' : 'download');
if (!canShareFiles()) document.querySelectorAll<HTMLElement>('.share-only').forEach((el) => (el.hidden = true));

// ---------- Import ----------

const impBox = $('impPreview');
let impData: BackupV1 | null = null;

function previewHtml(pv: ImportPreview) {
  const s = store.get();
  const when = pv.exportedAt ? fmtDateTime(Date.parse(pv.exportedAt)) : 'unbekannt';
  const range = pv.from ? (pv.from === pv.to ? mname(pv.from) : `${mname(pv.from)} bis ${mname(pv.to!)}`) : 'keine Einträge';
  const lose = pv.localOnlyEntries
    ? `<li><b>Achtung:</b> ${pv.localOnlyEntries} Einträge auf diesem Handy sind nicht im Backup und gehen beim Ersetzen verloren.</li>` : '';
  return `<div class="imp"><h3>Backup prüfen</h3><ul>
    <li>Erstellt: ${esc(when)}</li>
    <li>${pv.activePlayers} Spieler im Kader${pv.players > pv.activePlayers ? ` (+ ${pv.players - pv.activePlayers} entfernte)` : ''}</li>
    <li>${pv.entries} Einträge (${esc(range)})</li>
    <li>Preis pro Strich: ${eur(pv.price)}</li></ul>
    <p class="hint">Auf diesem Handy jetzt: ${activePlayers(s.players).length} Spieler, ${s.entries.length} Einträge.</p>
    <ul><li><b>Ersetzen:</b> Handy-Daten werden durch das Backup ersetzt.</li>${lose}
    <li><b>Zusammenführen:</b> ${pv.newEntries} neue Einträge und ${pv.newPlayers} neue Spieler kommen dazu, nichts geht verloren.</li></ul>
    <div class="exp"><button class="btn pri" data-imp="replace">Ersetzen</button><button class="btn" data-imp="merge">Zusammenführen</button><button class="btn" data-imp="cancel">Abbrechen</button></div></div>`;
}

$('impBtn').onclick = () => $<HTMLInputElement>('impFile').click();
$<HTMLInputElement>('impFile').addEventListener('change', async (e) => {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  input.value = '';
  if (!f) return;
  try {
    impData = parseBackup(await f.text());
    impBox.innerHTML = previewHtml(previewImport(store.get(), impData));
  } catch (err) {
    impData = null;
    const msg = err instanceof BackupError ? err.message : 'Datei konnte nicht gelesen werden.';
    impBox.innerHTML = `<div class="imp err"><h3>Import nicht möglich</h3><p>${esc(msg)}</p></div>`;
  }
  impBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});

impBox.addEventListener('click', async (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-imp]');
  if (!b) return;
  const mode = b.dataset.imp;
  if (mode === 'cancel' || !impData) { impData = null; impBox.innerHTML = ''; return; }
  if (mode === 'replace' && store.get().entries.length &&
      !confirm('Wirklich alle Daten auf diesem Handy durch das Backup ersetzen?')) return;
  try {
    await store.idle();
    const s = store.get();
    const data = mode === 'replace'
      ? { price: impData.price, players: impData.players, entries: impData.entries }
      : mergeBackup(s, impData);
    await store.replaceData(data);
    impBox.innerHTML = `<div class="imp"><h3>Import fertig</h3><p>${activePlayers(data.players).length} Spieler, ${data.entries.length} Einträge.</p></div>`;
    impData = null;
    month = mkey(new Date());
    render();
  } catch (err) {
    impBox.innerHTML = `<div class="imp err"><h3>Import fehlgeschlagen</h3><p>${esc((err as Error).message)} – es wurde nichts geändert.</p></div>`;
  }
});

// ---------- Speech ----------

const mic = $<HTMLButtonElement>('mic');
const Ctor = getRecognizerCtor();
let autoSession = false;
let audioStarted = false;
let speechError: SpeechErrorKind | null = null;
let bias: BiasState = 'checking';

function showBias(s: BiasState) {
  bias = s;
  $('bias').textContent = BIAS_TEXT[s];
  $('biasInstall').hidden = s !== 'downloadable';
}

const setOn = (on: boolean) => {
  mic.classList.toggle('on', on);
  mic.setAttribute('aria-label', on ? 'Aufnahme stoppen' : 'Sprechen');
};

const listener = Ctor && new Listener(
  Ctor,
  {
    onStart() { setOn(true); speechError = null; liveCard('Ich höre …'); },
    onAudio() { audioStarted = true; },
    onLive(t) { liveCard(t + ' …'); },
    onError(kind) { speechError = kind; },
    onDone(text, alts) {
      setOn(false);
      const wasAuto = autoSession;
      autoSession = false;
      if (text) { handle(text, alts); return; }
      // Auto-start that the browser silently refused: just fall back to the button.
      if (wasAuto && (!audioStarted || speechError === 'not-allowed')) { idleCard(); return; }
      if (speechError === 'not-allowed') card('<div class="res err"><b>Mikrofon blockiert</b><span>In Chrome: Schloss-Symbol → Berechtigungen → Mikrofon erlauben. Tippen geht weiter.</span></div>');
      else if (speechError === 'network') card('<div class="res err"><b>Keine Verbindung</b><span>Die Spracherkennung braucht Internet. Tippen geht weiter.</span></div>');
      else if (speechError === 'no-mic') card('<div class="res err"><b>Kein Mikrofon</b><span>Mikrofon wird gerade von einer anderen App benutzt?</span></div>');
      else handle('');
    },
  },
  {
    prepare: (r) => !!store && applyBias(r, bias, store.get().players),
    onPrepareRejected: () => showBias('rejected'),
  },
);

function startListening(auto: boolean) {
  if (!listener || listener.listening) return;
  autoSession = auto;
  audioStarted = false;
  try {
    listener.start();
  } catch {
    autoSession = false;
    setOn(false);
    if (auto) idleCard();
    else liveCard('Mikro gerade nicht verfügbar – nochmal drücken.');
  }
}

if (listener) {
  detectBias().then(showBias);
  $('biasInstall').onclick = async () => {
    showBias('downloading');
    showBias(await installGerman());
  };
} else showBias('unsupported');

if (listener) {
  mic.hidden = false;
  mic.addEventListener('click', () => {
    if (listener.listening) listener.stop();
    else startListening(false);
  });
} else {
  $<HTMLInputElement>('txt').placeholder = 'Spracheingabe geht hier nicht – tippen: zwei Striche für Max';
}

window.addEventListener('online', () => { if (!listener?.listening && !pendingCmd) idleCard(); });
window.addEventListener('offline', () => { if (!listener?.listening && !pendingCmd) idleCard(); });

// ---------- Start ----------

async function start() {
  try {
    store = await openStore();
  } catch (e) {
    card(`<div class="res err"><b>Speicher nicht verfügbar</b><span>${esc((e as Error).message)}</span></div>`);
    return;
  }
  store.subscribe(() => { if (store.lastError()) render(); });
  idleCard();
  render();
  $('ver').textContent = `Version ${__BUILD_ID__} vom ${fmtDateTime(Date.parse(__BUILD_TIME__))} · Datenformat ${SCHEMA_VERSION}`;

  ensurePersistence().then((p) => {
    $('persist').textContent =
      p === 'granted' ? 'Speicherschutz: aktiv – Chrome löscht die Daten nicht von selbst.'
      : p === 'denied' ? 'Speicherschutz: nicht gewährt – Chrome könnte die Daten bei Speichermangel löschen. Installiere die App auf dem Startbildschirm (dann wird er meist gewährt) und mach regelmäßig Backups.'
      : 'Speicherschutz: von diesem Browser nicht unterstützt. Mach regelmäßig Backups.';
  });

  registerSW(
    (apply) => {
      $('updBanner').hidden = false;
      $('updBtn').onclick = () => { $<HTMLButtonElement>('updBtn').disabled = true; apply(); };
    },
    () => store.idle(),
  );

  // One-tap goal: from the shortcut (?speak=1) or as installed app, try to listen right away.
  const fromShortcut = takeSpeakFlag();
  if (fromShortcut || isStandalone()) startListening(true);

  // Installed app brought back from the background after a while: listen again.
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); listener?.cancel(); setOn(false); return; }
    render(); // month may have changed, backup banner
    if (isStandalone() && hiddenAt && Date.now() - hiddenAt > 30000 && !pendingCmd) startListening(true);
  });
}

start();
