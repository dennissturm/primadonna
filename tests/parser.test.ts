import { describe, expect, it } from 'vitest';
import { amountTxt, norm, parse } from '../src/parser';

describe('parse – examples from the brief', () => {
  it.each([
    ['drei Striche für Quirin', 3, ['quirin']],
    ['Strich für Quirin', 1, ['quirin']],
    ['Strich für 79', 1, ['#79']],
    ['drei Striche für 79', 3, ['#79']],
    ['Zaun für Fabio', 5, ['fabio']],
    ['zwei Striche für Nico', 2, ['nico']],
  ])('%s', (raw, n, names) => {
    expect(parse(raw)).toEqual({ n, names });
  });
});

describe('parse – numbers', () => {
  it.each([
    ['einen Strich für Nico', 1],
    ['ein Strich für Nico', 1],
    ['zwo Striche für Nico', 2],
    ['vier Striche für Nico', 4],
    ['fünf Striche für Nico', 5],
    ['zwölf Striche für Nico', 12],
    ['doppelt für Nico', 2],
    ['5 Striche für Nico', 5],
    ['12 Striche für Nico', 12],
    ['zwei Zäune für Nico', 10],
    ['Zaun und zwei Striche für Nico', 7],
  ])('%s → %i', (raw, n) => {
    expect(parse(raw).n).toBe(n);
  });

  it('a number word without Strich/Zaun counts as strokes', () => {
    expect(parse('drei für Nico')).toEqual({ n: 3, names: ['nico'] });
  });

  it('only a name = one stroke', () => {
    expect(parse('Quirin')).toEqual({ n: 1, names: ['quirin'] });
  });
});

describe('parse – mis-hearings', () => {
  it.each([
    ['Stich für Quirin', 1],
    ['Strick für Quirin', 1],
    ['drei Stiche für Quirin', 3],
    ['Sauna für Fabio', 5],
    ['Zaum für Fabio', 5],
    ['Zäune für Fabio', 5],
  ])('%s → %i', (raw, n) => {
    expect(parse(raw).n).toBe(n);
  });
});

describe('parse – jersey numbers', () => {
  it('digits after "für" are jersey numbers', () => {
    expect(parse('Strich für 79').names).toEqual(['#79']);
    expect(parse('Strich für Nummer 79').names).toEqual(['#79']);
    expect(parse('zwei Striche für Nr. 29').names).toEqual(['#29']);
  });
  it('digits before "für" are the count', () => {
    expect(parse('3 Striche für 79')).toEqual({ n: 3, names: ['#79'] });
  });
});

describe('parse – several names', () => {
  it('joined with "und"', () => {
    expect(parse('Strich für Quirin und Nico')).toEqual({ n: 1, names: ['quirin', 'nico'] });
  });
  it('joined with comma and "und"', () => {
    expect(parse('zwei Striche für Quirin, Nico und Fabio')).toEqual({ n: 2, names: ['quirin', 'nico', 'fabio'] });
  });
  it('mixed names and numbers', () => {
    expect(parse('Strich für 79 und Quirin').names).toEqual(['#79', 'quirin']);
  });
  it('full names stay together', () => {
    expect(parse('Strich für Michael Wagner').names).toEqual(['michael wagner']);
  });
});

describe('parse – taking strokes away', () => {
  it.each([
    ['einen Strich weg für Nico', -1],
    ['Strich weg für Nico', -1],
    ['minus zwei Striche für Nico', -2],
    ['zwei Striche weniger für Nico', -2],
    ['Zaun weg für Fabio', -5],
    ['Strich zurück für Nico', -1],
    ['Strich streichen für Nico', -1],
  ])('%s → %i', (raw, n) => {
    const r = parse(raw);
    expect(r.n).toBe(n);
    expect(r.names).toEqual([raw.includes('Fabio') ? 'fabio' : 'nico']);
  });
});

describe('parse – edge cases', () => {
  it('no name', () => expect(parse('drei Striche')).toEqual({ n: 3, names: [] }));
  it('punctuation and capitals from speech recognition', () => {
    expect(parse('Drei Striche für Quirin.')).toEqual({ n: 3, names: ['quirin'] });
  });
  it('umlauts are normalised', () => {
    expect(parse('Strich für Jäger').names).toEqual(['jaeger']);
    expect(norm('Groß Müller')).toBe('gross mueller');
  });
  it('filler words are dropped', () => {
    expect(parse('gib bitte noch mal einen Strich für den Quirin').names).toEqual(['quirin']);
  });
  it('prototype behaviour kept: a number word AFTER "für" is part of the name', () => {
    // Known prototype quirk – kept on purpose so behaviour is identical.
    expect(parse('für Quirin zwei Striche')).toEqual({ n: 1, names: ['quirin zwei'] });
  });
});

describe('amountTxt', () => {
  it.each([
    [1, '+1 Strich'],
    [3, '+3 Striche'],
    [5, '+Zaun (5 Striche)'],
    [-1, '−1 Strich'],
    [-5, '−Zaun (5 Striche)'],
  ])('%i → %s', (n, t) => expect(amountTxt(n)).toBe(t));
});
