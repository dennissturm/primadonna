import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { alternatives, Listener, MAX_WAIT_MS, SILENCE_MS, type ListenerOptions, type Recognizer, type SpeechEvents } from '../src/speech';

class FakeRec implements Recognizer {
  static last: FakeRec;
  lang = ''; interimResults = false; continuous = true; maxAlternatives = 0;
  onresult: Recognizer['onresult'] = null;
  onerror: Recognizer['onerror'] = null;
  onend: Recognizer['onend'] = null;
  onaudiostart: Recognizer['onaudiostart'] = null;
  started = false; stopped = false; aborted = false;
  throwOnStart = false;
  constructor() { FakeRec.last = this; }
  start() { if (FakeRec.failNext) { FakeRec.failNext = false; throw new Error('not allowed'); } this.started = true; }
  stop() { this.stopped = true; }
  abort() { this.aborted = true; }
  static failNext = false;
  /** Simulate results: [text | alternatives, isFinal][] */
  emit(rs: [string | string[], boolean][]) {
    this.onresult!({
      results: rs.map(([t, f]) => {
        const alts = typeof t === 'string' ? [t] : t;
        return Object.assign(alts.map((transcript) => ({ transcript })), { isFinal: f });
      }),
    });
  }
}

function setup(opts?: ListenerOptions) {
  const ev = { onStart: vi.fn(), onAudio: vi.fn(), onLive: vi.fn(), onDone: vi.fn(), onError: vi.fn() } satisfies SpeechEvents;
  const l = new Listener(FakeRec, ev, opts);
  return { l, ev };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('speech flow', () => {
  it('configures German with interim results', () => {
    const { l } = setup();
    l.start();
    expect(FakeRec.last).toMatchObject({ lang: 'de-DE', interimResults: true, continuous: false, started: true });
  });

  it('shows live text and finishes after ~1.8 s of silence with final + partial text', () => {
    const { l, ev } = setup();
    l.start();
    FakeRec.last.emit([['drei Striche', true], ['für Qui', false]]);
    expect(ev.onLive).toHaveBeenLastCalledWith('drei Striche für Qui');
    vi.advanceTimersByTime(SILENCE_MS - 100);
    FakeRec.last.emit([['drei Striche', true], ['für Quirin', false]]);
    vi.advanceTimersByTime(SILENCE_MS - 100);
    expect(ev.onDone).not.toHaveBeenCalled(); // timer was reset by the new result
    vi.advanceTimersByTime(200);
    expect(ev.onDone).toHaveBeenCalledExactlyOnceWith('drei Striche für Quirin', ['drei Striche für Quirin']);
    expect(FakeRec.last.stopped).toBe(true);
    expect(l.listening).toBe(false);
  });

  it('uses the last partial text when the recogniser ends without a final', () => {
    const { l, ev } = setup();
    l.start();
    FakeRec.last.emit([['Strich für Nico', false]]);
    FakeRec.last.onend!();
    expect(ev.onDone).toHaveBeenCalledExactlyOnceWith('Strich für Nico', ['Strich für Nico']);
  });

  it('reports empty text when nothing was heard (UI shows "Nichts verstanden")', () => {
    const { l, ev } = setup();
    l.start();
    FakeRec.last.onerror!({ error: 'no-speech' });
    FakeRec.last.onend!();
    expect(ev.onError).not.toHaveBeenCalled();
    expect(ev.onDone).toHaveBeenCalledExactlyOnceWith('', []);
  });

  it('gives up after the safety timeout if the recogniser never answers', () => {
    const { l, ev } = setup();
    l.start();
    vi.advanceTimersByTime(MAX_WAIT_MS);
    expect(ev.onDone).toHaveBeenCalledExactlyOnceWith('', []);
  });

  it('second press stops and uses what was heard', () => {
    const { l, ev } = setup();
    l.start();
    FakeRec.last.emit([['Zaun für Fabio', false]]);
    l.stop();
    expect(ev.onDone).toHaveBeenCalledExactlyOnceWith('Zaun für Fabio', ['Zaun für Fabio']);
    FakeRec.last.onend!(); // late end event must not report twice
    vi.advanceTimersByTime(MAX_WAIT_MS);
    expect(ev.onDone).toHaveBeenCalledTimes(1);
  });

  it('reports blocked microphone and network errors', () => {
    for (const [error, kind] of [['not-allowed', 'not-allowed'], ['network', 'network'], ['audio-capture', 'no-mic']]) {
      const { l, ev } = setup();
      l.start();
      FakeRec.last.onerror!({ error });
      FakeRec.last.onend!();
      expect(ev.onError).toHaveBeenCalledWith(kind);
      expect(ev.onDone).toHaveBeenCalledWith('', []);
    }
  });

  it('a synchronous start failure throws and leaves the listener idle', () => {
    const { l, ev } = setup();
    FakeRec.failNext = true;
    expect(() => l.start()).toThrow();
    expect(l.listening).toBe(false);
    expect(ev.onStart).not.toHaveBeenCalled();
  });

  it('signals when audio capture really started', () => {
    const { l, ev } = setup();
    l.start();
    FakeRec.last.onaudiostart!();
    expect(ev.onAudio).toHaveBeenCalled();
  });

  it('cancel drops the session silently', () => {
    const { l, ev } = setup();
    l.start();
    FakeRec.last.emit([['Strich', false]]);
    l.cancel();
    FakeRec.last.onend!();
    vi.advanceTimersByTime(MAX_WAIT_MS);
    expect(ev.onDone).not.toHaveBeenCalled();
    expect(FakeRec.last.aborted).toBe(true);
  });

  it('asks for 5 alternatives and passes them on, best first', () => {
    const { l, ev } = setup();
    l.start();
    expect(FakeRec.last.maxAlternatives).toBe(5);
    FakeRec.last.emit([[['Strich für andere', 'Strich für Ondä', 'Strich für andere'], true]]);
    vi.advanceTimersByTime(SILENCE_MS);
    expect(ev.onDone).toHaveBeenCalledExactlyOnceWith('Strich für andere', ['Strich für andere', 'Strich für Ondä']);
  });

  it('applies the prepare hook and silently restarts without it when the recogniser rejects it', () => {
    const prepare = vi.fn(() => true);
    const onPrepareRejected = vi.fn();
    const { l, ev } = setup({ prepare, onPrepareRejected });
    l.start();
    const first = FakeRec.last;
    expect(prepare).toHaveBeenCalledTimes(1);
    first.onerror!({ error: 'phrases-not-supported' });
    first.onend!();
    expect(onPrepareRejected).toHaveBeenCalledWith('phrases-not-supported');
    expect(ev.onError).not.toHaveBeenCalled();
    expect(ev.onDone).not.toHaveBeenCalled();
    const second = FakeRec.last;
    expect(second).not.toBe(first);
    expect(second.started).toBe(true);
    expect(prepare).toHaveBeenCalledTimes(1); // not applied again
    second.emit([['Zaun für Fabio', true]]);
    second.onend!();
    expect(ev.onDone).toHaveBeenCalledExactlyOnceWith('Zaun für Fabio', ['Zaun für Fabio']);
    l.start(); // later sessions skip the hook too
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  it('a failing prepare hook never breaks listening', () => {
    const { l, ev } = setup({ prepare: () => { throw new Error('boom'); } });
    l.start();
    FakeRec.last.emit([['Strich für Nico', true]]);
    FakeRec.last.onend!();
    expect(ev.onDone).toHaveBeenCalledExactlyOnceWith('Strich für Nico', ['Strich für Nico']);
  });
});

describe('alternatives()', () => {
  const res = (alts: string[], isFinal = true) => Object.assign(alts.map((transcript) => ({ transcript })), { isFinal });
  it('combines the k-th alternative of every result, falling back to the best', () => {
    expect(alternatives([res(['drei Striche']), res([' für andere', ' für Ondä'])]))
      .toEqual(['drei Striche für andere', 'drei Striche für Ondä']);
  });
  it('dedupes and caps at 5', () => {
    expect(alternatives([res(['a', 'a', 'b', 'c', 'd', 'e', 'f'])])).toEqual(['a', 'b', 'c', 'd']);
    expect(alternatives([])).toEqual([]);
  });
});
