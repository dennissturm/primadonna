export interface Player {
  id: string;
  nr: number | null;
  name: string;
  /** Nicknames the user typed in the Kader tab – never changed automatically. */
  aliases: string[];
  /** Spellings the app learned after a question ("erkannt als"). Matched like aliases. */
  heardAs: string[];
  archived?: boolean;
}

export interface Entry {
  id: string;
  /** Group id: everything booked by one action, undone together. */
  g: string;
  /** Player id. */
  pid: string;
  /** Strokes, negative = taken away. */
  n: number;
  /** Timestamp (ms). */
  ts: number;
  /** What was heard/typed; empty for +/− buttons. */
  raw: string;
}

export interface State {
  price: number;
  players: Player[];
  entries: Entry[];
  /** When a full JSON backup was last exported (ms), or null. */
  lastBackupAt: number | null;
}

/** Backup file format, compatible with the prototype. */
export interface BackupV1 {
  app: 'primadonna';
  format: 1;
  exportedAt: string;
  price: number;
  players: Player[];
  entries: Entry[];
}

export const uid = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
    : Math.random().toString(36).slice(2, 11);
