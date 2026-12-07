/*
 * Web Speech wrapper with the prototype's robust flow:
 *  - live text while speaking (final + current partial)
 *  - finish after ~1.8 s without new results, or when the recogniser ends
 *  - always report what was heard; empty string = nothing usable (UI shows "Nichts verstanden")
 */

export const SILENCE_MS = 1800;
/** Safety net: stop if the recogniser never says anything. */
export const MAX_WAIT_MS = 10000;

/** The bits of SpeechRecognition we use (lets tests pass a fake). */
export interface Recognizer {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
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
  /** Always called exactly once per session that started; text may be ''. */
  onDone(text: string): void;
  /** Called (before onDone) when the recogniser reports a real problem. */
  onError(kind: SpeechErrorKind): void;
}

export function getRecognizerCtor(): (new () => Recognizer) | null {
  const w = globalThis as unknown as { SpeechRecognition?: new () => Recognizer; webkitSpeechRecognition?: new () => Recognizer };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export class Listener {
  private rec: Recognizer | null = null;
  private finals = '';
  private partial = '';
  private timer: ReturnType<typeof setTimeout> | null = null;
  private active = false;

  constructor(private Ctor: new () => Recognizer, private ev: SpeechEvents) {}

  get listening() {
    return this.active;
  }

  /** Start listening. Throws if the browser refuses synchronously (e.g. no user gesture). */
  start(): void {
    if (this.active) return;
    const r = new this.Ctor();
    r.lang = 'de-DE';
    r.interimResults = true;
    r.continuous = false;
    r.maxAlternatives = 1;
    this.finals = '';
    this.partial = '';
    r.onresult = (e) => {
      if (!this.active) return;
      let f = '', q = '';
      for (const res of Array.from(e.results)) {
        if (res.isFinal) f += ' ' + res[0].transcript;
        else q += ' ' + res[0].transcript;
      }
      this.finals = f.trim();
      this.partial = q.trim();
      this.ev.onLive(this.text());
      this.arm(SILENCE_MS);
    };
    r.onerror = (e) => {
      if (!this.active) return;
      const kind: SpeechErrorKind | null =
        e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'not-allowed'
        : e.error === 'network' ? 'network'
        : e.error === 'audio-capture' ? 'no-mic'
        : e.error === 'no-speech' || e.error === 'aborted' ? null
        : 'other';
      if (kind) this.ev.onError(kind);
    };
    r.onend = () => this.finish();
    r.onaudiostart = () => { if (this.active) this.ev.onAudio?.(); };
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
    return (this.finals + ' ' + this.partial).trim();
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
    try { this.rec?.stop(); } catch { /* ignore */ }
    this.rec = null;
    this.ev.onDone(t);
  }
}
