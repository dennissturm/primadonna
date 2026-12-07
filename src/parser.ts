// Parser for spoken/typed commands. Ported 1:1 from the prototype – keep behaviour identical.

const NUM: Record<string, number> = {
  ein: 1, eins: 1, einen: 1, eine: 1, einer: 1, nen: 1, n: 1,
  zwei: 2, zwo: 2, drei: 3, vier: 4, fuenf: 5, sechs: 6, sieben: 7, acht: 8,
  neun: 9, zehn: 10, elf: 11, zwoelf: 12, doppelt: 2, doppel: 2,
};

const FILL = new Set([
  'fuer', 'an', 'und', 'noch', 'mal', 'bitte', 'gib', 'gibt', 'geben', 'plus', 'den', 'dem',
  'der', 'die', 'das', 'fuers', 'fur', 'strichliste', 'primadonna', 'nummer', 'nr', 'minus',
  'weg', 'abziehen', 'weniger', 'zurueck', 'streichen',
]);

/** Lowercase, umlauts → ae/oe/ue/ss, strip punctuation except commas, collapse spaces. */
export const norm = (s: string): string =>
  s
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9\s,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const isStrich = (w: string) => /^(strich|stich|strick|stric)/.test(w);
const isZaun = (w: string) => /^(zaun|zaeun|zaum|saun)/.test(w);

export interface Parsed {
  /** Strokes to book per named player; negative = take away. */
  n: number;
  /** Spoken name fragments; "#79" for a jersey number after "für". */
  names: string[];
}

export function parse(raw: string): Parsed {
  const s = norm(raw);
  const neg = /\b(minus|weg|abziehen|weniger|zurueck|streichen)\b/.test(s);
  const toks = s.replace(/,/g, ' , ').split(' ').filter(Boolean);
  let total = 0;
  let pending: number | null = null;
  let seenFuer = false;
  const named: string[] = [];
  for (const w of toks) {
    if (w === 'fuer' || w === 'fur' || w === 'an') { seenFuer = true; named.push('|'); continue; }
    if (/^\d+$/.test(w)) { if (seenFuer) named.push('#' + w); else pending = +w; continue; }
    if (NUM[w] != null && !seenFuer) { pending = NUM[w]; continue; }
    if (isStrich(w)) { total += pending || 1; pending = null; continue; }
    if (isZaun(w)) { total += (pending || 1) * 5; pending = null; continue; }
    if (w === ',' || w === 'und') { named.push('|'); continue; }
    if (FILL.has(w)) continue;
    named.push(w);
  }
  if (!total) total = pending || 1;
  const names = named.join(' ').split('|').map((x) => x.trim()).filter(Boolean);
  return { n: neg ? -total : total, names };
}

/** "+3 Striche", "−Zaun (5 Striche)", "+1 Strich" – as shown on the result card. */
export const amountTxt = (n: number): string => {
  const a = Math.abs(n);
  return (n < 0 ? '−' : '+') + (a === 5 ? 'Zaun (5 Striche)' : a + (a === 1 ? ' Strich' : ' Striche'));
};
