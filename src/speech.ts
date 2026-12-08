/*
 * Web Speech wrapper with the prototype's robust flow:
 *  - live text while speaking (final + current partial)
 *  - finish after ~1.8 s without new results, or when the recogniser ends
 *  - always report what was heard; empty string = nothing usable (UI shows "Nichts verstanden")
 *  - up to MAX_ALTERNATIVES transcripts per utterance, so the caller can pick the one that matches a player
 *  - optional `prepare` hook (name hints / contextual biasing); if the recogniser rejects it,
 *    the same session silently restarts once without it
 */

export const SILENCE_MS = 1800;
/** Safety net: stop if the recogniser never says anything. */
export const MAX_WAIT_MS = 10000;
export const MAX_ALTERNATIVES = 5;

/** One recognition result: its alternatives, best first. */
export interface RecResult {
  isFinal: boolean;
  length: number;
  [k: number]: { transcript: string };
}

/** The bits of SpeechRecognition we use (lets tests pass a fake). */
export interface Recognizer {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<RecResult> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  onaudiostart?: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type SpeechErrorKind = 'not-allowed' | 'network' | 'no-mic' | 'other';

export interface SpeechEvents {
  onStart(): void;
  /** The microphone really started capturing (proves the browser allowed it). */
  onAudio?(): void;
  onLive(text: string): void;
  /**
   * Always called exactly once per session that started; text may be ''.
   * `alternatives` = other transcripts of the same utterance, best first (alternatives[0] === text).
   */
  onDone(text: string, alternatives: string[]): void;
  /** Called (before onDone) when the recogniser reports a real problem. */
  onError(kind: SpeechErrorKind): void;
}

export function getRecognizerCtor(): (new () => Recognizer) | null {
  const w = globalThis as unknown as { SpeechRecognition?: new () => Recognizer; webkitSpeechRecognition?: new () => Recognizer };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

/** Errors that mean "the name hints / on-device mode were not accepted" → retry without them. */
const BIAS_ERRORS = new Set(['phrases-not-supported', 'language-not-supported', 'service-not-allowed']);

export interface ListenerOptions {
  /** Configure extra recogniser features (name hints). Return true if something was applied. */
  prepare?: (r: Recognizer) => boolean;
  /** Called when the recogniser rejected what `prepare` applied; later sessions skip it. */
  onPrepareRejected?: (error: string) => void;
}

/** Combine the k-th alternative of every result (falling back to the best one). */
export function alternatives(results: ArrayLike<RecResult>, max = MAX_ALTERNATIVES): string[] {
  const rs = Array.from(results);
  const n = Math.min(max, Math.max(0, ...rs.map((r) => r.length)));
  const out: string[] = [];
  for (let k = 0; k < n; k++) {
    const t = rs.map((r) => (r[k] ?? r[0])?.transcript ?? '').join(' ').replace(/\s+/g, ' ').trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

export class Listener {
  private rec: Recognizer | null = null;
  private finals = '';
  private partial = '';
  private alts: string[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private active = false;
  private prepared = false;
  private retry = false;
  private skipPrepare = false;

  constructor(private Ctor: new () => Recognizer, private ev: SpeechEvents, private opts: ListenerOptions = {}) {}

  get listening() {
    return this.active;
  }

  /** Start listening. Throws if the browser refuses synchronously (e.g. no user gesture). */
  start(): void {
    if (this.active) return;
    this.finals = '';
    this.partial = '';
    this.alts = [];
    const r = this.create();
    this.rec = r;
    this.active = true;
    try {
      r.start();
    } catch (err) {
      this.active = false;
      this.rec = null;
      throw err;
    }
    this.arm(MAX_WAIT_MS);
    this.ev.onStart();
  }

  private create(): Recognizer {
    const r = new this.Ctor();
    r.lang = 'de-DE';
    r.interimResults = true;
    r.continuous = false;
    r.maxAlternatives = MAX_ALTERNATIVES;
    this.prepared = false;
    this.retry = false;
    if (this.opts.prepare && !this.skipPrepare) {
      try { this.prepared = this.opts.prepare(r); } catch { this.prepared = false; }
    }
    r.onresult = (e) => {
      if (!this.active || this.rec !== r) return;
      let f = '', q = '';
      for (const res of Array.from(e.results)) {
        if (res.isFinal) f += ' ' + res[0].transcript;
        else q += ' ' + res[0].transcript;
      }
      this.finals = f.trim();
      this.partial = q.trim();
      this.alts = alternatives(e.results);
      this.ev.onLive(this.text());
      this.arm(SILENCE_MS);
    };
    r.onerror = (e) => {
      if (!this.active || this.rec !== r) return;
      if (this.prepared && BIAS_ERRORS.has(e.error) && !this.text()) {
        // Name hints / on-device mode not accepted: fall back silently to normal recognition.
        this.skipPrepare = true;
        this.retry = true;
        this.opts.onPrepareRejected?.(e.error);
        return;
      }
      const kind: SpeechErrorKind | null =
        e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'not-allowed'
        : e.error === 'network' ? 'network'
        : e.error === 'audio-capture' ? 'no-mic'
        : e.error === 'no-speech' || e.error === 'aborted' ? null
        : 'other';
      if (kind) this.ev.onError(kind);
    };
    r.onend = () => {
      if (this.rec !== r) return;
      if (this.retry && this.active) { this.restartPlain(); return; }
      this.finish();
    };
    r.onaudiostart = () => { if (this.active && this.rec === r) this.ev.onAudio?.(); };
    return r;
  }

  private restartPlain() {
    const r = this.create();
    this.rec = r;
    try {
      r.start();
      this.arm(MAX_WAIT_MS);
    } catch {
      this.finish();
    }
  }

  /** User pressed the button again: use what we have. */
  stop(): void {
    this.finish();
  }

  /** Throw away the session without reporting a result. */
  cancel(): void {
    if (!this.active) return;
    this.active = false;
    this.clear();
    try { this.rec?.abort(); } catch { /* ignore */ }
    this.rec = null;
  }

  private text() {
    return (this.finals + ' ' + this.partial).replace(/\s+/g, ' ').trim();
  }

  private arm(ms: number) {
    this.clear();
    this.timer = setTimeout(() => this.finish(), ms);
  }

  private clear() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private finish() {
    if (!this.active) return;
    this.active = false;
    this.clear();
    const t = this.text();
    // Alternatives only make sense when they describe the same text we show.
    const alts = this.alts.length && this.alts[0] === t ? this.alts : t ? [t] : [];
    try { this.rec?.stop(); } catch { /* ignore */ }
    this.rec = null;
    this.ev.onDone(t, alts);
  }
}
