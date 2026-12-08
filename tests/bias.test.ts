import { describe, expect, it } from 'vitest';
import { applyBias, biasPhrases, BOOST, detectBias, installGerman } from '../src/bias';
import type { Recognizer } from '../src/speech';
import { roster } from './fixtures';

class Phrase { constructor(public phrase: string, public boost: number) {} }

/** A fake window. `local` = what available({processLocally:true}) answers; null = no such API. */
function win(o: { phrases?: boolean; phraseCtor?: boolean; local?: string | null; throws?: boolean } = {}) {
  const proto: Record<string, unknown> = {};
  if (o.phrases !== false) proto.phrases = [];
  if (o.local !== null) proto.processLocally = false;
  const C: Record<string, unknown> = { prototype: proto };
  if (o.local !== null) {
    C.available = async (q: { langs: string[]; processLocally: boolean }) => {
      if (o.throws) throw new Error('x');
      expect(q).toEqual({ langs: ['de-DE'], processLocally: true });
      return o.local ?? 'available';
    };
    C.install = async () => { o.local = 'available'; return true; };
  }
  return { SpeechRecognition: C, ...(o.phraseCtor === false ? {} : { SpeechRecognitionPhrase: Phrase }) };
}

describe('name hints: feature detection', () => {
  it('no SpeechRecognitionPhrase (e.g. current desktop Chrome) → unsupported', async () => {
    expect(await detectBias(win({ phraseCtor: false }))).toBe('unsupported');
  });
  it('no phrases property → unsupported', async () => {
    expect(await detectBias(win({ phrases: false }))).toBe('unsupported');
  });
  it('no speech recognition at all → unsupported', async () => {
    expect(await detectBias({})).toBe('unsupported');
  });
  it('German on-device available → active-local', async () => {
    expect(await detectBias(win({ local: 'available' }))).toBe('active-local');
  });
  it('German on-device downloadable → not active (cloud recognition stays)', async () => {
    expect(await detectBias(win({ local: 'downloadable' }))).toBe('downloadable');
    expect(await detectBias(win({ local: 'unavailable' }))).toBe('unsupported');
  });
  it('errors while checking → unsupported, never throws', async () => {
    expect(await detectBias(win({ throws: true }))).toBe('unsupported');
  });
  it('browser with phrases but without on-device API → active (cloud)', async () => {
    expect(await detectBias(win({ local: null }))).toBe('active');
  });
  it('installing the pack switches to active-local', async () => {
    const w = win({ local: 'downloadable' });
    expect(await installGerman(w)).toBe('active-local');
  });
});

describe('name hints: phrases', () => {
  it('first names, last names, nicknames and command words; no numbers, no duplicates, no archived', () => {
    const ps = roster();
    ps[0].heardAs = ['andere'];
    ps[1].archived = true; // Paul Brandl
    const ph = biasPhrases(ps);
    expect(ph).toEqual(expect.arrayContaining(['Ben', 'Brandl', 'Felix', 'Huber', 'Flixi', 'Luki', 'Lux', 'Coach', 'Strich', 'Striche', 'Zaun', 'Zäune', 'für']));
    expect(ph).not.toContain('Paul');
    expect(ph).not.toContain('andere'); // learned mis-hearings are not hints
    expect(ph.filter((x) => x.toLowerCase() === 'huber')).toHaveLength(1);
    expect(ph.some((x) => /^\d+$/.test(x))).toBe(false);
  });

  it('applies phrases with boost 3 and on-device mode only when active', () => {
    const w = win();
    const r = {} as Recognizer & { phrases?: Phrase[]; processLocally?: boolean };
    expect(applyBias(r, 'downloadable', roster(), w)).toBe(false);
    expect(applyBias(r, 'unsupported', roster(), w)).toBe(false);
    expect(r.phrases).toBeUndefined();
    expect(applyBias(r, 'active-local', roster(), w)).toBe(true);
    expect(r.processLocally).toBe(true);
    expect(r.phrases![0]).toBeInstanceOf(Phrase);
    expect(r.phrases!.every((p) => p.boost === BOOST && BOOST === 3)).toBe(true);
    const r2 = {} as Recognizer & { processLocally?: boolean };
    expect(applyBias(r2, 'active', roster(), w)).toBe(true);
    expect(r2.processLocally).toBeUndefined();
  });
});
