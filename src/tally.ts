// Hand-drawn tally marks: groups of 5 = 4 lines + gold cross line ("Zaun").
// Every stroke is always drawn – never replaced by text or a counter.

const jit = (i: number, k: number) => ((Math.sin(i * 12.9898 + k * 78.233) * 43758.5453) % 1) * 1.4;

function group(c: number, i: number): string {
  let p = '';
  for (let j = 0; j < Math.min(c, 4); j++) {
    const x = 5 + j * 8;
    p += `<path d="M${x + jit(i, j)} ${4 + jit(j, i)} L${x + jit(i + 1, j)} ${26 + jit(j, i + 2)}"/>`;
  }
  if (c === 5) p += `<path d="M1 ${22 + jit(i, 9)} L37 ${8 + jit(9, i)}" stroke="var(--gold)" stroke-width="3.4"/>`;
  return `<svg viewBox="0 0 38 30" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" aria-hidden="true">${p}</svg>`;
}

/** SVG groups for n strokes (full Zäune first, then the rest). Empty string for n <= 0. */
export function tallySvg(n: number): string {
  if (!n || n < 0) return '';
  let out = '';
  const full = Math.floor(n / 5), rest = n % 5;
  for (let i = 0; i < full; i++) out += group(5, i);
  if (rest) out += group(rest, full);
  return out;
}
