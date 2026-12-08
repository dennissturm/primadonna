// Contextual biasing ("Namens-Hinweise"): tell the recogniser which names and command
// words to expect. Everything is feature-detected; when anything is missing the app uses
// normal (cloud) recognition exactly as before.
import { activePlayers } from './match';
import type { Recognizer } from './speech';
import type { Player } from './types';

export const BOOST = 3;
export const COMMAND_WORDS = ['Strich', 'Striche', 'Zaun', 'Zäune', 'für'];
const LANGS = ['de-DE'];

export type BiasState =
  | 'checking'
  /** Hints on, recognition runs on the phone (required by Chrome for hints). */
  | 'active-local'
  /** Hints on, normal recognition (browser accepts hints without on-device mode). */
  | 'active'
  /** Hints possible, but the German on-device pack is not installed yet. */
  | 'downloadable'
  | 'downloading'
  | 'unsupported'
  /** The recogniser refused the hints at runtime; normal recognition is used. */
  | 'rejected';

export const BIAS_TEXT: Record<BiasState, string> = {
  checking: 'Namens-Hinweise: werden geprüft …',
  'active-local': 'Namens-Hinweise: aktiv (Erkennung direkt auf dem Handy).',
  active: 'Namens-Hinweise: aktiv.',
  downloadable: 'Namens-Hinweise: nicht aktiv – dafür fehlt das deutsche Sprachpaket für die Erkennung auf dem Handy.',
  downloading: 'Namens-Hinweise: deutsches Sprachpaket wird geladen …',
  unsupported: 'Namens-Hinweise: von diesem Browser nicht unterstützt – normale Erkennung.',
  rejected: 'Namens-Hinweise: vom Browser abgelehnt – normale Erkennung.',
};

type PhraseCtor = new (phrase: string, boost: number) => unknown;
interface RecCtorStatic {
  prototype: object;
  available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string>;
  install?: (o: { langs: string[]; processLocally: boolean }) => Promise<boolean>;
}
interface Env {
  SpeechRecognition?: RecCtorStatic;
  webkitSpeechRecognition?: RecCtorStatic;
  SpeechRecognitionPhrase?: PhraseCtor;
}

const env = (w: unknown = globalThis) => w as Env;
const ctor = (e: Env) => e.SpeechRecognition || e.webkitSpeechRecognition;
const needsLocal = (C: RecCtorStatic) => 'processLocally' in C.prototype && typeof C.available === 'function';

/** First names, last names (every word of the name) and nicknames of active players + command words. */
export function biasPhrases(players: Player[]): string[] {
  const out = new Map<string, string>();
  const add = (s: string) => {
    const t = s.trim();
    if (t.length > 1 && !/^\d+$/.test(t) && !out.has(t.toLowerCase())) out.set(t.toLowerCase(), t);
  };
  for (const p of activePlayers(players)) {
    p.name.split(/\s+/).forEach(add);
    p.aliases.forEach(add);
  }
  COMMAND_WORDS.forEach(add);
  return [...out.values()];
}

/** What this browser supports. Never throws. */
export async function detectBias(w?: unknown): Promise<BiasState> {
  try {
    const e = env(w), C = ctor(e);
    if (!C || typeof e.SpeechRecognitionPhrase !== 'function' || !('phrases' in C.prototype)) return 'unsupported';
    if (!needsLocal(C)) return 'active';
    const a = await C.available!({ langs: LANGS, processLocally: true });
    if (a === 'available') return 'active-local';
    if (a === 'downloadable' || a === 'downloading') return a;
    return 'unsupported';
  } catch {
    return 'unsupported';
  }
}

/** Download the German on-device pack (needs a tap). Resolves to the new state. */
export async function installGerman(w?: unknown): Promise<BiasState> {
  try {
    const C = ctor(env(w));
    if (!C?.install) return 'unsupported';
    await C.install({ langs: LANGS, processLocally: true });
  } catch { /* fall through to a fresh check */ }
  return detectBias(w);
}

/** Apply the hints to a recogniser if `state` allows it. Returns true if applied. */
export function applyBias(r: Recognizer, state: BiasState, players: Player[], w?: unknown): boolean {
  if (state !== 'active' && state !== 'active-local') return false;
  const Ph = env(w).SpeechRecognitionPhrase;
  if (!Ph) return false;
  const rr = r as Recognizer & { processLocally?: boolean; phrases?: unknown[] };
  if (state === 'active-local') rr.processLocally = true;
  rr.phrases = biasPhrases(players).map((t) => new Ph(t, BOOST));
  return true;
}
