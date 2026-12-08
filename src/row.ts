// One player row of the "Liste" tab (pure HTML, so it can be unit-tested).
import type { Player } from './types';
import { tallySvg } from './tally';

export const esc = (s: unknown) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export const eur = (n: number) => n.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
export const strokes = (n: number) => n + (n === 1 ? ' Strich' : ' Striche');

/**
 * Line 1: number + name (truncates) | amount with "n Striche" below.
 * Line 2 (only if n > 0): all tally groups on one line, shrinking evenly.
 * − / + only visible while the row is open (tap to toggle).
 */
export function playerRow(p: Player, n: number, price: number, o: { open?: boolean; flash?: boolean } = {}): string {
  n = Math.max(0, n);
  const cls = 'p' + (o.open ? ' open' : '') + (o.flash ? ' flash' : '');
  const tl = n > 0 ? `<div class="tl" aria-hidden="true">${tallySvg(n)}</div>` : '';
  return `<div class="${cls}" data-row="${p.id}">
      <div class="in" role="button" tabindex="0" aria-expanded="${o.open ? 'true' : 'false'}" aria-label="${esc(p.name)}: ${strokes(n)}, ${eur(n * price)}">
      <div class="nm">${p.nr != null ? `<span class="nr">#${esc(p.nr)}</span>` : ''}${esc(p.name)}</div>
      <div class="amt">${eur(n * price)}<small>${strokes(n)}</small></div>${tl}</div>
      <div class="pm"><button data-m="${p.id}" aria-label="Strich weg für ${esc(p.name)}">−</button><button data-p="${p.id}" aria-label="Strich für ${esc(p.name)}">+</button></div></div>`;
}
