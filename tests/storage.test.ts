import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { openDb, openStore, SCHEMA_VERSION } from '../src/storage';
import { roster } from './fixtures';

const fresh = () => ({ idb: new IDBFactory(), name: 'test' });

async function reopen(o: ReturnType<typeof fresh>, s: { idle(): Promise<void>; close(): void }) {
  await s.idle();
  s.close();
  return openStore(o);
}

describe('storage', () => {
  it('starts empty with default price', async () => {
    const s = await openStore(fresh());
    expect(s.get()).toEqual({ price: 0.5, players: [], entries: [], lastBackupAt: null });
  });

  it('stores the schema version', async () => {
    const o = fresh();
    (await openStore(o)).close();
    const db = await openDb(o.idb, o.name);
    expect(db.version).toBe(SCHEMA_VERSION);
    const v = await new Promise((res) => {
      const r = db.transaction('meta').objectStore('meta').get('schemaVersion');
      r.onsuccess = () => res(r.result);
    });
    expect(v).toBe(SCHEMA_VERSION);
    db.close();
  });

  it('players and entries survive a restart', async () => {
    const o = fresh();
    let s = await openStore(o);
    const p = s.addPlayer({ nr: 93, name: 'Quirin Reiter', aliases: ['Q'] });
    const e = s.book(p.id, 3, 'drei Striche für Quirin', 1000);
    s.setPrice(1);
    s.markBackup(5000);
    s = await reopen(o, s);
    expect(s.get().players).toEqual([p]);
    expect(s.get().entries).toEqual([e]);
    expect(s.get().price).toBe(1);
    expect(s.get().lastBackupAt).toBe(5000);
  });

  it('every booking is its own group; undo removes only that group', async () => {
    const o = fresh();
    let s = await openStore(o);
    const a = s.book('p1', 1, 'x');
    const b = s.book('p2', 1, 'x');
    expect(a.g).not.toBe(b.g);
    s.undoGroups([a.g]);
    expect(s.get().entries).toEqual([b]);
    s = await reopen(o, s);
    expect(s.get().entries).toEqual([b]);
  });

  it('undo of several groups at once', async () => {
    const s = await openStore(fresh());
    const a = s.book('p1', 1), b = s.book('p2', 1), c = s.book('p3', 1);
    s.undoGroups([a.g, c.g]);
    expect(s.get().entries.map((e) => e.id)).toEqual([b.id]);
  });

  it('edit and delete entries', async () => {
    const o = fresh();
    let s = await openStore(o);
    const a = s.book('p1', 1), b = s.book('p1', 2);
    s.updateEntry(a.id, { n: 5, pid: 'p2' });
    s.deleteEntry(b.id);
    s = await reopen(o, s);
    expect(s.get().entries).toEqual([{ ...a, n: 5, pid: 'p2' }]);
  });

  it('edit and archive players', async () => {
    const o = fresh();
    let s = await openStore(o);
    const p = s.addPlayer({ nr: 1, name: 'A', aliases: [] });
    s.updatePlayer(p.id, { name: 'B', nr: null, aliases: ['Bee'] });
    s.archivePlayer(p.id);
    s = await reopen(o, s);
    expect(s.get().players).toEqual([{ id: p.id, nr: null, name: 'B', aliases: ['Bee'], heardAs: [], archived: true }]);
  });

  it('replaceData swaps everything atomically and keeps lastBackupAt', async () => {
    const o = fresh();
    let s = await openStore(o);
    s.book('old', 1);
    s.markBackup(42);
    const players = roster();
    const entries = [{ id: 'e1', g: 'g1', pid: players[0].id, n: 2, ts: 10, raw: '' }];
    await s.replaceData({ price: 0.75, players, entries });
    s = await reopen(o, s);
    const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
    expect(s.get()).toEqual({ price: 0.75, players: [...players].sort(byId), entries, lastBackupAt: 42 });
  });

  it('notifies subscribers', async () => {
    const s = await openStore(fresh());
    let calls = 0;
    const off = s.subscribe(() => calls++);
    s.book('p', 1);
    off();
    s.book('p', 1);
    expect(calls).toBe(1);
  });

  it('state is not aliased with stored objects', async () => {
    const o = fresh();
    let s = await openStore(o);
    const p = s.addPlayer({ nr: 1, name: 'A', aliases: [] });
    await s.idle();
    p.name = 'changed without updatePlayer';
    s = await reopen(o, s);
    expect(s.get().players[0].name).toBe('A');
  });

  it('migrates a version-1 database: players get an empty heardAs, aliases stay untouched', async () => {
    const o = fresh();
    await new Promise<void>((res, rej) => {
      const r = o.idb.open(o.name, 1);
      r.onupgradeneeded = () => {
        const db = r.result;
        db.createObjectStore('meta').put(1, 'schemaVersion');
        db.createObjectStore('players', { keyPath: 'id' }).put({ id: 'a', nr: 7, name: 'Coach', aliases: ['Ondä', 'Andere'] });
        const e = db.createObjectStore('entries', { keyPath: 'id' });
        e.createIndex('g', 'g');
        e.createIndex('ts', 'ts');
        e.put({ id: 'e', g: 'g', pid: 'a', n: 2, ts: 1, raw: '' });
      };
      r.onsuccess = () => { r.result.close(); res(); };
      r.onerror = () => rej(r.error);
    });
    const s = await openStore(o);
    expect(s.get().players).toEqual([{ id: 'a', nr: 7, name: 'Coach', aliases: ['Ondä', 'Andere'], heardAs: [] }]);
    expect(s.get().entries).toHaveLength(1);
    s.close();
    const db = await openDb(o.idb, o.name);
    expect(db.version).toBe(2);
    const stored = await new Promise((res) => {
      const r = db.transaction('players').objectStore('players').get('a');
      r.onsuccess = () => res(r.result);
    });
    expect(stored).toMatchObject({ aliases: ['Ondä', 'Andere'], heardAs: [] });
    db.close();
  });

  it('heardAs is stored separately from aliases', async () => {
    const o = fresh();
    let s = await openStore(o);
    const p = s.addPlayer({ nr: 1, name: 'A', aliases: ['Ay'] });
    expect(p.heardAs).toEqual([]);
    s.updatePlayer(p.id, { heardAs: ['eh'] });
    s = await reopen(o, s);
    expect(s.get().players[0]).toMatchObject({ aliases: ['Ay'], heardAs: ['eh'] });
  });
});
