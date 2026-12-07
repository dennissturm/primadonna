// Hand-drawn tally marks, as in the prototype: groups of 5 = 4 lines + gold cross line.

const jit = (i: number, k: number) => ((Math.sin(i * 12.9898 + k * 78.233) * 43758.5453) % 1) * 1.6;

export function tallySvg(n: number): string {
  if (!n || n < 0) return '<span class="none">keine Striche</span>';
  let out = '', i = 0;
  while (n > 0) {
    const c = Math.min(5, n);
    let p = '';
    for (let j = 0; j < Math.min(c, 4); j++) {
      const x = 6 + j * 8;
      p += `<path d="M${x + jit(i, j)} ${4 + jit(j, i)} L${x + jit(i + 1, j)} ${26 + jit(j, i + 2)}"/>`;
    }
    if (c === 5) p += `<path d="M2 ${22 + jit(i, 9)} L38 ${8 + jit(9, i)}" stroke="var(--gold)" stroke-width="3.2"/>`;
    out += `<svg viewBox="0 0 40 30" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true">${p}</svg>`;
    n -= c;
    i++;
  }
  return out;
}
