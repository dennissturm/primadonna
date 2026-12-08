import { describe, expect, it } from 'vitest';
import { planBest, planCommand, rank, spellingToLearn } from '../src/match';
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

describe('learning heard spellings after picking from a question', () => {
  it('learns a mis-heard word into heardAs (not aliases), then matches it next time', () => {
    const ps = roster();
    const plan = planCommand('Strich für Kwirin', ps);
    expect(plan.done).toEqual([]);
    expect(plan.open[0]!.cands[0].p.name).toBe('Quirin Reiter');
    const q = byName(ps, 'Quirin Reiter');
    const w = spellingToLearn(plan.open[0]!.nm, q, ps);
    expect(w).toBe('kwirin');
    q.heardAs.push(w!);
    expect(q.aliases).toEqual([]);
    expect(names(planCommand('Strich für Kwirin', ps).done)).toEqual(['Quirin Reiter']);
  });

  it('a nickname misheard as a real word: "andere" is learned for the player with alias "Ondä"', () => {
    const ps = roster();
    const c = ps.find((p) => p.name === 'Coach')!;
    c.aliases = ['Ondä'];
    expect(planCommand('Strich für andere', ps).done).toEqual([]);
    const w = spellingToLearn('andere', c, ps);
    expect(w).toBe('andere');
    c.heardAs.push(w!);
    expect(c.aliases).toEqual(['Ondä']);
    expect(names(planCommand('Strich für andere', ps).done)).toEqual(['Coach']);
    expect(spellingToLearn('andere', c, ps)).toBeNull(); // already known
  });

  it.each(['huber', 'brandl', 'michael', 'fischbach'])('does not learn the ambiguous word "%s"', (w) => {
    const ps = roster();
    const picked = ps.find((p) => p.name.toLowerCase().includes(w))!;
    expect(spellingToLearn(w, picked, ps)).toBeNull();
  });

  it('does not learn jersey numbers', () => {
    const ps = roster();
    expect(spellingToLearn('#29', byName(ps, 'Lukas Hartl'), ps)).toBeNull();
    expect(spellingToLearn('29', byName(ps, 'Lukas Hartl'), ps)).toBeNull();
  });

  it('does not learn a word that already matches another player exactly', () => {
    const ps = roster();
    expect(spellingToLearn('jonas', byName(ps, 'Coach'), ps)).toBeNull();
  });

  it('does not learn single letters or known aliases', () => {
    const ps = roster();
    const k = byName(ps, 'Felix Huber');
    expect(spellingToLearn('k', k, ps)).toBeNull();
    expect(spellingToLearn('flixi', k, ps)).toBeNull();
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

describe('recognition alternatives', () => {
  const withOndae = () => {
    const ps = roster();
    ps.find((p) => p.name === 'Coach')!.aliases = ['Ondä'];
    return ps;
  };

  it('picks the alternative where every name matches confidently', () => {
    const plan = planBest(['Strich für andere', 'Strich für Ondä'], withOndae());
    expect(plan.raw).toBe('Strich für Ondä');
    expect(names(plan.done)).toEqual(['Coach']);
    expect(plan.open).toEqual([]);
  });

  it('keeps the recogniser order when several alternatives are confident', () => {
    const plan = planBest(['zwei Striche für Quirin', 'drei Striche für Quirin'], roster());
    expect(plan.raw).toBe('zwei Striche für Quirin');
    expect(plan.n).toBe(2);
  });

  it('without a confident one, takes the highest match score', () => {
    const plan = planBest(['Strich für xyzzy', 'Strich für Kwirin'], roster());
    expect(plan.raw).toBe('Strich für Kwirin');
    expect(plan.open[0]!.cands[0].p.name).toBe('Quirin Reiter');
  });

  it('several names: needs all of them confident', () => {
    const plan = planBest(['Strich für Quirin und andere', 'Strich für Quirin und Ondä'], withOndae());
    expect(plan.raw).toBe('Strich für Quirin und Ondä');
    expect(names(plan.done).sort()).toEqual(['Coach', 'Quirin Reiter']);
  });

  it('single or empty input behaves like planCommand', () => {
    expect(planBest(['Zaun für Fabio'], roster())).toEqual(planCommand('Zaun für Fabio', roster()));
    expect(planBest(['', '  '], roster()).open).toEqual([null]);
  });
});
