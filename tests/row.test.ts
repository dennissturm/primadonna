import { describe, expect, it } from 'vitest';
import { playerRow } from '../src/row';
import { tallySvg } from '../src/tally';
import type { Player } from '../src/types';

const P: Player = { id: 'p1', nr: 17, name: 'Quirin Reiter', aliases: ['Kwirin'], heardAs: [] };

const count = (s: string, re: RegExp) => (s.match(re) || []).length;
const groups = (h: string) => count(h, /<svg/g);
const crosses = (h: string) => count(h, /stroke="var\(--gold\)"/g);
const lines = (h: string) => count(h, /<path/g) - crosses(h);

describe('tallySvg', () => {
  it.each([
    [0, 0, 0, 0],
    [1, 1, 1, 0],
    [4, 1, 4, 0],
    [5, 1, 4, 1],
    [47, 10, 4 * 9 + 2, 9],
    [95, 19, 4 * 19, 19],
  ])('%i strokes → %i groups, %i lines, %i gold crosses', (n, g, l, c) => {
    const h = tallySvg(n);
    expect(groups(h)).toBe(g);
    expect(lines(h)).toBe(l);
    expect(crosses(h)).toBe(c);
    // every drawn stroke counts: line = 1, gold cross = completes a Zaun (5th stroke)
    expect(lines(h) + crosses(h)).toBe(n);
  });

  it('draws nothing for negative totals', () => {
    expect(tallySvg(-3)).toBe('');
  });
});

describe('playerRow', () => {
  it('0 strokes: name and amount, no tally line', () => {
    const h = playerRow(P, 0, 0.5);
    expect(h).toContain('<span class="nr">#17</span>Quirin Reiter');
    expect(h).toContain('0,00 €<small>0 Striche</small>');
    expect(h).not.toContain('class="tl"');
    expect(h).not.toContain('<svg');
  });

  it.each([
    [4, 1, '2,00', '4 Striche'],
    [5, 1, '2,50', '5 Striche'],
    [47, 10, '23,50', '47 Striche'],
    [95, 19, '47,50', '95 Striche'],
  ])('%i strokes: tally line with %i groups, amount and count', (n, g, amt, txt) => {
    const h = playerRow(P, n, 0.5);
    expect(h).toContain('<div class="tl" aria-hidden="true">');
    expect(groups(h)).toBe(g);
    expect(h).toContain(`${amt} €<small>${txt}</small>`);
    expect(h).not.toMatch(/\+\d+|…|×/); // never a counter instead of strokes
  });

  it('1 stroke uses singular', () => {
    expect(playerRow(P, 1, 0.5)).toContain('<small>1 Strich</small>');
  });

  it('− / + buttons are present but only the open row is marked open', () => {
    const closed = playerRow(P, 3, 0.5);
    expect(closed).toMatch(/^<div class="p" data-row="p1">/);
    expect(closed).toContain('aria-expanded="false"');
    expect(closed).toContain('data-m="p1"');
    expect(closed).toContain('data-p="p1"');
    const open = playerRow(P, 3, 0.5, { open: true, flash: true });
    expect(open).toMatch(/^<div class="p open flash" data-row="p1">/);
    expect(open).toContain('aria-expanded="true"');
  });

  it('player without number, names are escaped', () => {
    const h = playerRow({ id: 'x', nr: null, name: '<Coach & Co>', aliases: [], heardAs: [] }, 2, 0.5);
    expect(h).not.toContain('class="nr"');
    expect(h).toContain('&lt;Coach &amp; Co&gt;');
  });
});
