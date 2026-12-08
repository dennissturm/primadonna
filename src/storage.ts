/*
 * Storage layer – the only module that knows where data lives.
 *
 * Today: IndexedDB on this phone. Later (part 2) a server-sync implementation can
 * provide the same `Store` interface, or wrap this one; the UI only talks to `Store`.
 *
 * Layout (database "primadonna"):
 *   meta     key/value: schemaVersion, price, lastBackupAt
 *   players  keyPath "id"
 *   entries  keyPath "id", index "g" (group) and "ts"
 *
 * Versioning: SCHEMA_VERSION is both the IndexedDB version (for new stores/indexes,
 * done in onupgradeneeded) and stored in meta.schemaVersion. To change the data shape
 * later, bump SCHEMA_VERSION and add a step to UPGRADES. Steps run inside the upgrade
 * transaction, so either the whole migration succeeds or nothing changes.
 */
import type { Entry, Player, State } from './types';
import { uid } from './types';

export const SCHEMA_VERSION = 2;
export const DB_NAME = 'primadonna';
export const DEFAULT_PRICE = 0.5;

type Upgrade = (db: IDBDatabase, tx: IDBTransaction) => void;

/** UPGRADES[v] brings a database from version v-1 to v. */
const UPGRADES: Record<number, Upgrade> = {
  1: (db, tx) => {
    db.createObjectStore('meta');
    db.createObjectStore('players', { keyPath: 'id' });
    const e = db.createObjectStore('entries', { keyPath: 'id' });
    e.createIndex('g', 'g');
    e.createIndex('ts', 'ts');
    const meta = tx.objectStore('meta');
    meta.put(DEFAULT_PRICE, 'price');
    meta.put(null, 'lastBackupAt');
  },
  // v2: learned spellings ("heardAs") separate from the user's nicknames. Existing aliases stay as they are.
  2: (_db, tx) => {
    const c = tx.objectStore('players').openCursor();
    c.onsuccess = () => {
      const cur = c.result;
      if (!cur) return;
      const p = cur.value as Player;
      if (!Array.isArray(p.heardAs)) cur.update({ ...p, heardAs: [] });
      cur.continue();
    };
  },
};

export interface Store {
  /** Current state. Treat as read-only; change it only through the methods below. */
  get(): State;
  /** Called after every change. Returns an unsubscribe function. */
  subscribe(fn: (s: State) => void): () => void;
  /** Book strokes for one player as one new group. */
  book(pid: string, n: number, raw?: string, ts?: number): Entry;
  /** Remove every entry of the given groups. */
  undoGroups(groups: string[]): void;
  updateEntry(id: string, patch: Partial<Pick<Entry, 'n' | 'pid'>>): void;
  deleteEntry(id: string): void;
  addPlayer(p: Omit<Player, 'id' | 'heardAs'> & { id?: string; heardAs?: string[] }): Player;
  updatePlayer(id: string, patch: Partial<Omit<Player, 'id'>>): void;
  /** Hide from roster and voice matching; history stays. */
  archivePlayer(id: string): void;
  setPrice(price: number): void;
  markBackup(ts?: number): void;
  /** Replace players, entries and price in one transaction (used by import). */
  replaceData(data: Pick<State, 'price' | 'players' | 'entries'>): Promise<void>;
  /** Resolves when every write so far is on disk. */
  idle(): Promise<void>;
  /** Last write error, if any (shown in the UI). */
  lastError(): Error | null;
  close(): void;
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error ?? new Error('Transaktion abgebrochen'));
  });
}

export function openDb(idb: IDBFactory = indexedDB, name = DB_NAME): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = idb.open(name, SCHEMA_VERSION);
    r.onupgradeneeded = (ev) => {
      const db = r.result, tx = r.transaction!;
      for (let v = ev.oldVersion + 1; v <= SCHEMA_VERSION; v++) UPGRADES[v](db, tx);
      tx.objectStore('meta').put(SCHEMA_VERSION, 'schemaVersion');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error('Datenbank ist in einem anderen Tab geöffnet – bitte dort schließen.'));
  });
}

export async function openStore(opts: { idb?: IDBFactory; name?: string } = {}): Promise<Store> {
  const db = await openDb(opts.idb, opts.name);
  // An older open tab must let a newer version upgrade the database.
  db.onversionchange = () => db.close();

  const rtx = db.transaction(['meta', 'players', 'entries'], 'readonly');
  const meta = rtx.objectStore('meta');
  const [price, lastBackupAt, players, entries] = await Promise.all([
    req(meta.get('price')),
    req(meta.get('lastBackupAt')),
    req(rtx.objectStore('players').getAll()),
    req(rtx.objectStore('entries').getAll()),
  ]);
  const state: State = {
    price: typeof price === 'number' ? price : DEFAULT_PRICE,
    lastBackupAt: typeof lastBackupAt === 'number' ? lastBackupAt : null,
    players: (players as Player[]).map((p) => (Array.isArray(p.heardAs) ? p : { ...p, heardAs: [] })),
    entries: (entries as Entry[]).sort((a, b) => a.ts - b.ts),
  };

  const listeners = new Set<(s: State) => void>();
  let queue: Promise<void> = Promise.resolve();
  let error: Error | null = null;

  const emit = () => listeners.forEach((f) => f(state));

  /** Run writes in order; a failed write is remembered and reported, later writes still run. */
  function write(stores: string[], fn: (tx: IDBTransaction) => void): Promise<void> {
    const p = queue.then(async () => {
      const tx = db.transaction(stores, 'readwrite');
      fn(tx);
      await done(tx);
    });
    queue = p.then(
      () => { error = null; },
      (e) => { error = e instanceof Error ? e : new Error(String(e)); emit(); },
    );
    return p;
  }

  const clone = <T>(x: T): T => structuredClone(x);
  const putPlayer = (p: Player) => write(['players'], (tx) => tx.objectStore('players').put(clone(p)));
  const putEntry = (e: Entry) => write(['entries'], (tx) => tx.objectStore('entries').put(clone(e)));
  const player = (id: string) => state.players.find((p) => p.id === id);

  return {
    get: () => state,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    book(pid, n, raw = '', ts = Date.now()) {
      const e: Entry = { id: uid(), g: uid(), pid, n, ts, raw };
      state.entries.push(e);
      putEntry(e);
      emit();
      return e;
    },
    undoGroups(groups) {
      const gs = new Set(groups);
      const gone = state.entries.filter((e) => gs.has(e.g));
      if (!gone.length) return;
      state.entries = state.entries.filter((e) => !gs.has(e.g));
      write(['entries'], (tx) => gone.forEach((e) => tx.objectStore('entries').delete(e.id)));
      emit();
    },
    updateEntry(id, patch) {
      const e = state.entries.find((x) => x.id === id);
      if (!e) return;
      Object.assign(e, patch);
      putEntry(e);
      emit();
    },
    deleteEntry(id) {
      state.entries = state.entries.filter((e) => e.id !== id);
      write(['entries'], (tx) => tx.objectStore('entries').delete(id));
      emit();
    },
    addPlayer(p) {
      const np: Player = { id: p.id ?? uid(), nr: p.nr ?? null, name: p.name, aliases: [...(p.aliases ?? [])], heardAs: [...(p.heardAs ?? [])] };
      state.players.push(np);
      putPlayer(np);
      emit();
      return np;
    },
    updatePlayer(id, patch) {
      const p = player(id);
      if (!p) return;
      Object.assign(p, patch);
      putPlayer(p);
      emit();
    },
    archivePlayer(id) {
      const p = player(id);
      if (!p) return;
      p.archived = true;
      putPlayer(p);
      emit();
    },
    setPrice(price) {
      state.price = price;
      write(['meta'], (tx) => tx.objectStore('meta').put(price, 'price'));
      emit();
    },
    markBackup(ts = Date.now()) {
      state.lastBackupAt = ts;
      write(['meta'], (tx) => tx.objectStore('meta').put(ts, 'lastBackupAt'));
      emit();
    },
    async replaceData(data) {
      // Write first, then swap memory: if the write fails, nothing changes.
      await write(['meta', 'players', 'entries'], (tx) => {
        const ps = tx.objectStore('players'), es = tx.objectStore('entries');
        ps.clear();
        es.clear();
        data.players.forEach((p) => ps.put(clone(p)));
        data.entries.forEach((e) => es.put(clone(e)));
        tx.objectStore('meta').put(data.price, 'price');
      });
      state.price = data.price;
      state.players = clone(data.players);
      state.entries = clone(data.entries).sort((a, b) => a.ts - b.ts);
      emit();
    },
    idle: () => queue,
    lastError: () => error,
    close: () => db.close(),
  };
}
