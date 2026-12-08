import { describe, expect, it } from 'vitest';
import {
  backupJson, backupName, BackupError, csv, mergeBackup, needsBackupReminder, parseBackup,
  previewImport, reminderWindowStart, toBackup, totals,
} from '../src/backup';
import type { Entry, State } from '../src/types';
import { roster } from './fixtures';

const ts = (y: number, m: number, d: number, h = 20) => new Date(y, m - 1, d, h, 15).getTime();

/** A backup exactly as the prototype writes it (fictional data). */
const prototypeBackup = JSON.stringify({
  app: 'primadonna',
  format: 1,
  exportedAt: '2026-11-30T19:00:00.000Z',
  price: 0.5,
  players: [
    { id: 'w0', nr: 3, name: 'Ben Brandl', aliases: [] },
    { id: 'w1', nr: null, name: 'Coach', aliases: ['Trainer'] },
    { id: 'abc1234', nr: 17, name: 'Quirin Reiter', aliases: ['Kwirin'], archived: true },
  ],
  entries: [
    { id: 'e1', g: 'g1', pid: 'w0', n: 3, ts: ts(2026, 11, 3), raw: 'drei Striche für Ben' },
    { id: 'e2', g: 'g2', pid: 'w1', n: -1, ts: ts(2026, 11, 4), raw: '' },
    { id: 'e3', g: 'g3', pid: 'abc1234', n: 5, ts: ts(2026, 10, 20), raw: 'Zaun für Quirin' },
  ],
}, null, 1);

describe('parseBackup', () => {
  it('accepts the prototype format', () => {
    const b = parseBackup(prototypeBackup);
    expect(b.players).toHaveLength(3);
    expect(b.players[2]).toEqual({ id: 'abc1234', nr: 17, name: 'Quirin Reiter', aliases: ['Kwirin'], heardAs: [], archived: true });
    expect(b.players[1].nr).toBeNull();
    expect(b.entries).toHaveLength(3);
    expect(b.price).toBe(0.5);
  });

  it('accepts a BOM and missing optional fields', () => {
    const b = parseBackup('﻿' + JSON.stringify({
      app: 'primadonna', format: 1, players: [{ id: 'a', name: 'A' }], entries: [{ id: 'e', pid: 'a', n: 1, ts: 1 }],
    }));
    expect(b.players[0]).toEqual({ id: 'a', nr: null, name: 'A', aliases: [], heardAs: [] });
    expect(b.entries[0]).toEqual({ id: 'e', g: 'e', pid: 'a', n: 1, ts: 1, raw: '' });
    expect(b.price).toBe(0.5);
  });

  it.each([
    ['not json', 'kein gültiges JSON'],
    [JSON.stringify({ app: 'other' }), 'kein Primadonna-Backup'],
    [JSON.stringify({ app: 'primadonna', format: 2, players: [], entries: [] }), 'Unbekanntes Backup-Format'],
    [JSON.stringify({ app: 'primadonna', format: 1, players: [] }), 'unvollständig'],
    [JSON.stringify({ app: 'primadonna', format: 1, players: [{ name: 'x' }], entries: [] }), 'Spieler Nr. 1'],
    [JSON.stringify({ app: 'primadonna', format: 1, players: [], entries: [{ id: 'e' }] }), 'Eintrag Nr. 1'],
  ])('rejects bad input %#', (text, msg) => {
    expect(() => parseBackup(text)).toThrow(BackupError);
    expect(() => parseBackup(text)).toThrow(msg);
  });

  it('old backups without heardAs import with an empty list', () => {
    const b = parseBackup(prototypeBackup);
    expect(b.players.every((p) => Array.isArray(p.heardAs) && p.heardAs.length === 0)).toBe(true);
  });

  it('round-trips our own export including learned spellings', () => {
    const ps = roster();
    ps[0].heardAs = ['andere', 'brandel'];
    const s = { price: 0.6, players: ps, entries: [{ id: 'e', g: 'g', pid: 'p0', n: 2, ts: 5, raw: 'x' }] };
    const b = parseBackup(backupJson(s));
    expect(b.players).toEqual(s.players);
    expect(b.players[0].heardAs).toEqual(['andere', 'brandel']);
    expect(b.entries).toEqual(s.entries);
    expect(b.price).toBe(0.6);
  });

  it('export has the prototype shape', () => {
    const b = toBackup({ price: 0.5, players: [], entries: [] }, new Date('2026-12-01T10:00:00Z'));
    expect(Object.keys(b)).toEqual(['app', 'format', 'exportedAt', 'price', 'players', 'entries']);
    expect(b.exportedAt).toBe('2026-12-01T10:00:00.000Z');
    expect(backupName(new Date(2026, 11, 7))).toBe('primadonna-backup-2026-12-07.json');
  });
});

describe('import preview and merge', () => {
  const local = (): Pick<State, 'players' | 'entries' | 'price'> => ({
    price: 1,
    players: [{ id: 'w0', nr: 3, name: 'Ben B.', aliases: ['Ben'], heardAs: ['bän'] }],
    entries: [
      { id: 'e1', g: 'g1', pid: 'w0', n: 3, ts: ts(2026, 11, 3), raw: 'drei Striche für Ben' },
      { id: 'local', g: 'gl', pid: 'w0', n: 1, ts: ts(2026, 12, 1), raw: '' },
    ],
  });

  it('preview counts', () => {
    const pv = previewImport(local(), parseBackup(prototypeBackup));
    expect(pv).toMatchObject({
      players: 3, activePlayers: 2, entries: 3, from: '2026-10', to: '2026-11',
      newPlayers: 2, newEntries: 2, localOnlyEntries: 1, price: 0.5,
    });
  });

  it('merge by entry id: no duplicates, nothing lost, local edits win', () => {
    const m = mergeBackup(local(), parseBackup(prototypeBackup));
    expect(m.entries.map((e) => e.id).sort()).toEqual(['e1', 'e2', 'e3', 'local']);
    expect(m.price).toBe(1);
    const ben = m.players.find((p) => p.id === 'w0')!;
    expect(ben.name).toBe('Ben B.');
    expect(m.players.map((p) => p.id).sort()).toEqual(['abc1234', 'w0', 'w1']);
    expect(m.entries.map((e) => e.ts)).toEqual([...m.entries.map((e) => e.ts)].sort((a, b) => a - b));
  });

  it('merge unions aliases', () => {
    const cur = local();
    const b = parseBackup(prototypeBackup);
    b.players[0].aliases = ['ben', 'Benjamin'];
    const ben = mergeBackup(cur, b).players.find((p) => p.id === 'w0')!;
    expect(ben.aliases).toEqual(['Ben', 'Benjamin']);
  });

  it('merge unions learned spellings separately from aliases', () => {
    const b = parseBackup(prototypeBackup);
    b.players[0].heardAs = ['BÄN', 'penn'];
    const ben = mergeBackup(local(), b).players.find((p) => p.id === 'w0')!;
    expect(ben.heardAs).toEqual(['bän', 'penn']);
    expect(ben.aliases).toEqual(['Ben']);
  });

  it('merging the same backup twice changes nothing', () => {
    const b = parseBackup(prototypeBackup);
    const once = mergeBackup(local(), b);
    expect(mergeBackup(once, b)).toEqual(once);
  });

  it('merge does not mutate its inputs', () => {
    const cur = local();
    const before = JSON.stringify(cur);
    mergeBackup(cur, parseBackup(prototypeBackup));
    expect(JSON.stringify(cur)).toBe(before);
  });
});

describe('CSV for German Excel', () => {
  const players = roster();
  const entries: Entry[] = [
    { id: '1', g: '1', pid: 'p11', n: 3, ts: ts(2026, 12, 2), raw: 'drei Striche für 79' },
    { id: '2', g: '2', pid: 'p11', n: 5, ts: ts(2026, 12, 3), raw: 'Zaun für "Jonas"' },
    { id: '3', g: '3', pid: 'p4', n: 1, ts: ts(2026, 12, 4), raw: '' },
    { id: '4', g: '4', pid: 'p4', n: 9, ts: ts(2026, 11, 30), raw: 'previous month' },
  ];
  const out = csv({ players, entries, price: 0.5 }, '2026-12');
  const lines = out.slice(1).split('\n');

  it('starts with a BOM', () => expect(out.charCodeAt(0)).toBe(0xfeff));
  it('header and per-player totals with decimal comma, sorted by strokes', () => {
    expect(lines[0]).toBe('Primadonna;Dezember 2026');
    expect(lines[1]).toBe('Spieler;Striche;Betrag (EUR)');
    expect(lines[2]).toBe('"Jonas Weber";8;4,00');
    expect(lines[3]).toBe('"Nico Rossberg";1;0,50');
    expect(lines[4]).toBe('Summe;9;4,50');
  });
  it('entry list for the month only, quotes escaped', () => {
    expect(lines[6]).toBe('Datum;Uhrzeit;Spieler;Striche;Gesagt');
    expect(lines[7]).toBe('2.12.2026;20:15;"Jonas Weber";3;"drei Striche für 79"');
    expect(lines[8]).toBe('3.12.2026;20:15;"Jonas Weber";5;"Zaun für ""Jonas"""');
    expect(out).not.toContain('previous month');
  });
  it('totals per month', () => {
    expect(totals(entries, '2026-11')).toEqual({ p4: 9 });
  });
});

describe('backup reminder: last 3 days of a month + first 3 of the next', () => {
  const d = (y: number, m: number, day: number) => new Date(y, m - 1, day, 12);
  it.each([
    [d(2026, 1, 28), false],
    [d(2026, 1, 29), true],
    [d(2026, 1, 31), true],
    [d(2026, 2, 1), true],
    [d(2026, 2, 3), true],
    [d(2026, 2, 4), false],
    [d(2026, 2, 25), false],
    [d(2026, 2, 26), true], // February 2026 has 28 days
    [d(2026, 4, 28), true], // April has 30 days
    [d(2026, 4, 27), false],
    [d(2026, 12, 15), false],
  ])('%s → %s (no backup yet)', (now, show) => {
    expect(needsBackupReminder(now, null)).toBe(show);
  });

  it('disappears after a backup in the same window, also across the month change', () => {
    expect(needsBackupReminder(d(2026, 2, 2), d(2026, 1, 30).getTime())).toBe(false);
    expect(needsBackupReminder(d(2026, 1, 30), d(2026, 1, 29).getTime())).toBe(false);
  });

  it('comes back if the last backup is older than the window', () => {
    expect(needsBackupReminder(d(2026, 1, 30), d(2026, 1, 15).getTime())).toBe(true);
    expect(needsBackupReminder(d(2026, 3, 1), d(2026, 1, 30).getTime())).toBe(true);
  });

  it('works across the year change', () => {
    expect(reminderWindowStart(d(2027, 1, 2))).toEqual(new Date(2026, 11, 29));
    expect(needsBackupReminder(d(2027, 1, 2), d(2026, 12, 30).getTime())).toBe(false);
  });
});
