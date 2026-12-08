import type { Player } from '../src/types';

/*
 * Fictional roster (NO real people). It mirrors the tricky structure of a real one:
 *  - two players share #29
 *  - two pairs share a last name ("Huber", "Brandl")
 *  - two players share the first name "Michael"
 *  - one player without a number ("Coach")
 */
const ROSTER: [number | null, string, string[]?][] = [
  [3, 'Ben Brandl'],
  [26, 'Paul Brandl'],
  [8, 'Jakob Huber'],
  [81, 'Felix Huber', ['Flixi']],
  [14, 'Nico Rossberg'],
  [18, 'Michael Wagner'],
  [23, 'Michael Fischbach'],
  [29, 'Simon Henke'],
  [31, 'Fabio Marten'],
  [29, 'Lukas Hartl', ['Luki', 'Lux']],
  [66, 'Erik Fischbach'],
  [79, 'Jonas Weber'],
  [17, 'Quirin Reiter'],
  [null, 'Coach'],
];

export const roster = (): Player[] =>
  ROSTER.map(([nr, name, aliases], i) => ({ id: 'p' + i, nr, name, aliases: aliases ? [...aliases] : [], heardAs: [] }));

export const byName = (ps: Player[], name: string) => {
  const p = ps.find((x) => x.name === name);
  if (!p) throw new Error('no player ' + name);
  return p;
};
