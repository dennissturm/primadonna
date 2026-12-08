// Backup (JSON) and CSV – pure functions, no DOM.
import type { BackupV1, Entry, Player, State } from './types';

export const mkey = (d: Date) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
export const mname = (k: string) => {
  const [y, m] = k.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
};
const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Sum of strokes per player id in a month ("YYYY-MM"). */
export function totals(entries: Entry[], month: string): Record<string, number> {
  const t: Record<string, number> = {};
  for (const e of entries) if (mkey(new Date(e.ts)) === month) t[e.pid] = (t[e.pid] || 0) + e.n;
  return t;
}

// ---------- CSV (German Excel: semicolons, decimal comma, BOM) ----------

const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
const money = (n: number) => n.toFixed(2).replace('.', ',');

export function csv(s: Pick<State, 'players' | 'entries' | 'price'>, month: string): string {
  const t = totals(s.entries, month);
  const pname = (id: string) => (s.players.find((p) => p.id === id) || { name: '(gelöscht)' }).name;
  let o = `Primadonna;${mname(month)}\nSpieler;Striche;Betrag (EUR)\n`;
  s.players
    .filter((p) => t[p.id])
    .sort((a, b) => t[b.id] - t[a.id])
    .forEach((p) => (o += `${q(p.name)};${t[p.id]};${money(t[p.id] * s.price)}\n`));
  const all = Object.values(t).reduce((a, b) => a + b, 0);
  o += `Summe;${all};${money(all * s.price)}\n\nDatum;Uhrzeit;Spieler;Striche;Gesagt\n`;
  s.entries
    .filter((e) => mkey(new Date(e.ts)) === month)
    .sort((a, b) => a.ts - b.ts)
    .forEach((e) => {
      const d = new Date(e.ts);
      o += `${d.toLocaleDateString('de-DE')};${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })};${q(pname(e.pid))};${e.n};${q(e.raw || '')}\n`;
    });
  return '﻿' + o;
}

export const csvName = (month: string) => `primadonna-${month}.csv`;

// ---------- JSON backup ----------

export function toBackup(s: Pick<State, 'players' | 'entries' | 'price'>, now = new Date()): BackupV1 {
  return {
    app: 'primadonna',
    format: 1,
    exportedAt: now.toISOString(),
    price: s.price,
    players: s.players,
    entries: s.entries,
  };
}

export const backupJson = (s: Pick<State, 'players' | 'entries' | 'price'>, now = new Date()) =>
  JSON.stringify(toBackup(s, now), null, 1);

export const backupName = (now = new Date()) => `primadonna-backup-${ymd(now)}.json`;

export class BackupError extends Error {}

const strs = (x: unknown): string[] => (Array.isArray(x) ? x.filter((a): a is string => typeof a === 'string') : []);
/** a ∪ b, case-insensitive, order kept. */
const union = (a: string[], b: string[]) => {
  const out = [...a];
  for (const x of b) if (!out.some((y) => y.toLowerCase() === x.toLowerCase())) out.push(x);
  return out;
};

/** Parse and validate a backup file (prototype format 1). Throws BackupError with a German message. */
export function parseBackup(text: string): BackupV1 {
  let x: unknown;
  try {
    x = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    throw new BackupError('Die Datei ist kein gültiges JSON.');
  }
  const o = x as Record<string, unknown>;
  if (!o || typeof o !== 'object' || o.app !== 'primadonna') throw new BackupError('Das ist kein Primadonna-Backup.');
  if (o.format !== 1) throw new BackupError(`Unbekanntes Backup-Format (${String(o.format)}).`);
  if (!Array.isArray(o.players) || !Array.isArray(o.entries)) throw new BackupError('Backup unvollständig: Spieler oder Einträge fehlen.');

  const players: Player[] = o.players.map((p: Record<string, unknown>, i: number) => {
    if (!p || typeof p.id !== 'string' || typeof p.name !== 'string')
      throw new BackupError(`Spieler Nr. ${i + 1} ist beschädigt.`);
    const nr = p.nr === null || p.nr === undefined || p.nr === '' ? null : Number(p.nr);
    const pl: Player = {
      id: p.id,
      nr: nr === null || Number.isNaN(nr) ? null : nr,
      name: p.name,
      aliases: strs(p.aliases),
      heardAs: strs(p.heardAs), // missing in older backups → []
    };
    if (p.archived) pl.archived = true;
    return pl;
  });
  const entries: Entry[] = o.entries.map((e: Record<string, unknown>, i: number) => {
    if (!e || typeof e.id !== 'string' || typeof e.pid !== 'string' || typeof e.n !== 'number' || typeof e.ts !== 'number')
      throw new BackupError(`Eintrag Nr. ${i + 1} ist beschädigt.`);
    return { id: e.id, g: typeof e.g === 'string' ? e.g : e.id, pid: e.pid, n: e.n, ts: e.ts, raw: typeof e.raw === 'string' ? e.raw : '' };
  });
  const price = typeof o.price === 'number' && o.price >= 0 ? o.price : 0.5;
  return { app: 'primadonna', format: 1, exportedAt: typeof o.exportedAt === 'string' ? o.exportedAt : '', price, players, entries };
}

export interface ImportPreview {
  exportedAt: string;
  players: number;
  activePlayers: number;
  entries: number;
  /** First and last month with entries ("YYYY-MM"), or null. */
  from: string | null;
  to: string | null;
  price: number;
  /** For "merge": what would be added. */
  newPlayers: number;
  newEntries: number;
  /** For "replace": what would be lost (local entries not in the backup). */
  localOnlyEntries: number;
}

export function previewImport(cur: Pick<State, 'players' | 'entries'>, b: BackupV1): ImportPreview {
  const pIds = new Set(cur.players.map((p) => p.id));
  const eIds = new Set(cur.entries.map((e) => e.id));
  const bIds = new Set(b.entries.map((e) => e.id));
  const months = b.entries.map((e) => mkey(new Date(e.ts))).sort();
  return {
    exportedAt: b.exportedAt,
    players: b.players.length,
    activePlayers: b.players.filter((p) => !p.archived).length,
    entries: b.entries.length,
    from: months[0] ?? null,
    to: months[months.length - 1] ?? null,
    price: b.price,
    newPlayers: b.players.filter((p) => !pIds.has(p.id)).length,
    newEntries: b.entries.filter((e) => !eIds.has(e.id)).length,
    localOnlyEntries: cur.entries.filter((e) => !bIds.has(e.id)).length,
  };
}

/**
 * Merge by id. Entries: union, local wins on equal id. Players: unknown ones are added;
 * known ones keep local edits but gain aliases and learned spellings from the backup. Local price is kept.
 */
export function mergeBackup(cur: Pick<State, 'players' | 'entries' | 'price'>, b: BackupV1): Pick<State, 'players' | 'entries' | 'price'> {
  const players = cur.players.map((p) => {
    const o = b.players.find((x) => x.id === p.id);
    if (!o) return { ...p, aliases: [...p.aliases], heardAs: [...p.heardAs] };
    return { ...p, aliases: union(p.aliases, o.aliases), heardAs: union(p.heardAs, o.heardAs) };
  });
  const have = new Set(players.map((p) => p.id));
  for (const p of b.players) if (!have.has(p.id)) players.push({ ...p, aliases: [...p.aliases], heardAs: [...p.heardAs] });
  const eIds = new Set(cur.entries.map((e) => e.id));
  const entries = [...cur.entries.map((e) => ({ ...e })), ...b.entries.filter((e) => !eIds.has(e.id)).map((e) => ({ ...e }))];
  entries.sort((a, z) => a.ts - z.ts);
  return { price: cur.price, players, entries };
}

// ---------- Backup reminder ----------

/**
 * The reminder window is the last 3 days of a month plus the first 3 days of the next.
 * Returns the start (00:00 on day "last-2") of the window `now` is in, or null if outside.
 */
export function reminderWindowStart(now: Date): Date | null {
  const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
  const last = new Date(y, m + 1, 0).getDate();
  if (d >= last - 2) return new Date(y, m, last - 2);
  if (d <= 3) {
    const prevLast = new Date(y, m, 0).getDate();
    return new Date(y, m - 1, prevLast - 2);
  }
  return null;
}

export function needsBackupReminder(now: Date, lastBackupAt: number | null): boolean {
  const start = reminderWindowStart(now);
  if (!start) return false;
  return lastBackupAt === null || lastBackupAt < start.getTime();
}
