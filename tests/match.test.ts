import { describe, expect, it } from 'vitest';
import { aliasToLearn, planCommand, rank } from '../src/match';
import { byName, roster } from './fixtures';

const names = (ps: { name: string }[]) => ps.map((p) => p.name);

describe('confident matches book immediately', () => {
  const ps = roster();
  it.each([
    ['drei Striche für Quirin', 3, ['Quirin Reiter']],
    ['Strich für 79', 1, ['Jonas Weber']],
    ['drei Striche für 79', 3, ['Jonas Weber']],
    ['Zaun für Fabio', 5, ['Fabio Marten']],
    ['zwei Striche für Nico', 2, ['Nico Rossberg']],
    ['Stich für Quirin', 1, ['Quirin Reiter']],
    ['Sauna für Fabio', 5, ['Fabio Marten']],
    ['Strich für Quirin und Nico', 1, ['Quirin Reiter', 'Nico Rossberg']],
    ['Strich weg für Nico', -1, ['Nico Rossberg']],
    ['Strich für Michael Wagner', 1, ['Michael Wagner']],
    ['Strich für Felix Huber', 1, ['Felix Huber']],
    ['Strich für Jakob Huber', 1, ['Jakob Huber']],
    ['Strich für Michael Fischbach', 1, ['Michael Fischbach']],
    ['Strich für Erik Fischbach', 1, ['Erik Fischbach']],
    ['Strich für Paul Brandl', 1, ['Paul Brandl']],
    ['Strich für Flixi Huber', 1, ['Felix Huber']], // alias + last name
    ['Strich für Quirin äh', 1, ['Quirin Reiter']], // stray word from speech
    ['Strich für Flixi', 1, ['Felix Huber']], // alias
    ['Strich für Lux', 1, ['Lukas Hartl']], // second alias
    ['Strich für Wagner', 1, ['Michael Wagner']], // unique last name
    ['Strich für Quirinn', 1, ['Quirin Reiter']], // small mis-hearing
    ['Strich für Coach', 1, ['Coach']],
  ])('%s', (raw, n, who) => {
    const plan = planCommand(raw, ps);
    expect(plan.n).toBe(n);
    expect(names(plan.done)).toEqual(who);
    expect(plan.open).toEqual([]);
  });
});

describe('ties and ambiguity ask instead of guessing', () => {
  const ps = roster();

  it('two players with #29', () => {
    const plan = planCommand('Strich für 29', ps);
    expect(plan.done).toEqual([]);
    expect(plan.open).toHaveLength(1);
    expect(plan.open[0]!.nm).toBe('#29');
    expect(names(plan.open[0]!.cands.map((c) => c.p)).sort()).toEqual(['Lukas Hartl', 'Simon Henke']);
  });

  it.each([
    ['Huber', ['Felix Huber', 'Jakob Huber']],
    ['Brandl', ['Ben Brandl', 'Paul Brandl']],
    ['Michael', ['Michael Fischbach', 'Michael Wagner']],
    ['Fischbach', ['Erik Fischbach', 'Michael Fischbach']],
  ])('shared name "%s"', (nm, both) => {
    const plan = planCommand('Strich für ' + nm, ps);
    expect(plan.done).toEqual([]);
    const top2 = names(plan.open[0]!.cands.slice(0, 2).map((c) => c.p)).sort();
    expect(top2).toEqual(both);
  });

  it('one clear and one ambiguous name: books the clear one, asks for the other', () => {
    const plan = planCommand('Strich für Quirin und Huber', ps);
    expect(names(plan.done)).toEqual(['Quirin Reiter']);
    expect(plan.open.map((o) => o!.nm)).toEqual(['huber']);
  });

  it('no name at all → "Für wen?"', () => {
    const plan = planCommand('drei Striche', ps);
    expect(plan.done).toEqual([]);
    expect(plan.open).toEqual([null]);
  });

  it('unknown name → question with few or no candidates', () => {
    const plan = planCommand('Strich für Xaver', ps);
    expect(plan.done).toEqual([]);
    expect(plan.open[0]!.nm).toBe('xaver');
    expect(plan.open[0]!.cands.length).toBeLessThanOrEqual(4);
  });

  it('unknown jersey number → question', () => {
    const plan = planCommand('Strich für 55', ps);
    expect(plan.done).toEqual([]);
    expect(plan.open[0]!.cands).toEqual([]);
  });

  it('archived players are never matched', () => {
    const ps2 = roster();
    byName(ps2, 'Quirin Reiter').archived = true;
    expect(planCommand('Strich für Quirin', ps2).done).toEqual([]);
  });
});

describe('alias learning after picking from a question', () => {
  it('learns a mis-heard word, then matches it next time', () => {
    const ps = roster();
    const plan = planCommand('Strich für Kwirin', ps);
    expect(plan.done).toEqual([]);
    expect(plan.open[0]!.cands[0].p.name).toBe('Quirin Reiter');
    const q = byName(ps, 'Quirin Reiter');
    const alias = aliasToLearn(plan.open[0]!.nm, q, ps);
    expect(alias).toBe('Kwirin');
    q.aliases.push(alias!);
    expect(names(planCommand('Strich für Kwirin', ps).done)).toEqual(['Quirin Reiter']);
  });

  it.each(['huber', 'brandl', 'michael', 'fischbach'])('does not learn the ambiguous word "%s"', (w) => {
    const ps = roster();
    const picked = ps.find((p) => p.name.toLowerCase().includes(w))!;
    expect(aliasToLearn(w, picked, ps)).toBeNull();
  });

  it('does not learn jersey numbers', () => {
    const ps = roster();
    expect(aliasToLearn('#29', byName(ps, 'Lukas Hartl'), ps)).toBeNull();
    expect(aliasToLearn('29', byName(ps, 'Lukas Hartl'), ps)).toBeNull();
  });

  it('does not learn single letters or known aliases', () => {
    const ps = roster();
    const k = byName(ps, 'Felix Huber');
    expect(aliasToLearn('k', k, ps)).toBeNull();
    expect(aliasToLearn('flixi', k, ps)).toBeNull();
  });
});

describe('rank', () => {
  it('pure number matches jersey only', () => {
    const r = rank('79', roster());
    expect(r[0].p.name).toBe('Jonas Weber');
    expect(r[0].score).toBe(1);
    expect(r[1].score).toBe(0);
  });
});
