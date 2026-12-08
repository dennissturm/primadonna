// Fuzzy name matching and command planning. Ported from the prototype – same scores and thresholds.
import { norm, parse } from './parser';
import type { Player } from './types';

function lev(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (!m || !n) return Math.max(m, n);
  const r = [...Array(n + 1).keys()];
  for (let i = 1; i <= m; i++) {
    let p = r[0];
    r[0] = i;
    for (let j = 1; j <= n; j++) {
      const t = r[j];
      r[j] = Math.min(r[j] + 1, r[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1));
      p = t;
    }
  }
  return r[n];
}

const sim = (a: string, b: string) => 1 - lev(a, b) / Math.max(a.length, b.length);

/** Full name, aliases, learned spellings and every word of them (longer than one letter), normalised. */
function keys(p: Player): string[] {
  const k = [p.name, ...p.aliases, ...(p.heardAs ?? [])].map(norm);
  const out = new Set(k);
  k.forEach((x) => x.split(' ').forEach((t) => t.length > 1 && out.add(t)));
  return [...out];
}

export interface Ranked { p: Player; score: number }

export const activePlayers = (players: Player[]) => players.filter((p) => !p.archived);

/**
 * Every active player, best match first. A pure number matches the jersey number only.
 *
 * One spoken word: exactly the prototype's scoring.
 * Several words ("Michael Wagner"): a single matching word is worth a bit less (−0.15),
 * and the average over all words counts too – otherwise "Michael Wagner" would tie with
 * every other Michael. Deviation from the prototype, on purpose.
 */
export function rank(spoken: string, players: Player[]): Ranked[] {
  const q = norm(spoken), qt = q.split(' ').filter((t) => t.length > 1);
  const act = activePlayers(players);
  if (/^\d+$/.test(q)) {
    return act.map((p) => ({ p, score: String(p.nr) === q ? 1 : 0 })).sort((a, b) => b.score - a.score);
  }
  const multi = qt.length > 1;
  return act
    .map((p) => {
      const ks = keys(p);
      let full = 0, tok = 0;
      for (const k of ks) {
        full = Math.max(full, sim(q, k));
        for (const t of qt) tok = Math.max(tok, sim(t, k) - (k.includes(' ') ? 0.1 : 0));
      }
      let score = Math.max(full, tok);
      if (multi) {
        const avg = qt.reduce((s, t) => s + Math.max(...ks.map((k) => sim(t, k))), 0) / qt.length;
        score = Math.max(full, avg, tok - 0.15);
      }
      return { p, score };
    })
    .sort((a, b) => b.score - a.score);
}

/** Confident = score ≥ 0.78 and clearly ahead (> 0.08) of the runner-up. */
export const isConfident = (r: Ranked[]) =>
  !!r[0] && r[0].score >= 0.78 && (!r[1] || r[0].score - r[1].score > 0.08);

export interface OpenQuestion {
  /** The heard name fragment, e.g. "huber" or "#29". */
  nm: string;
  /** Up to 4 candidates with score > 0.3. */
  cands: Ranked[];
}

export interface Plan {
  raw: string;
  n: number;
  /** Players to book immediately. */
  done: Player[];
  /** Questions to ask, in order. `null` = no name at all ("Für wen?"). */
  open: (OpenQuestion | null)[];
  /** Mean best match score over the spoken names (0 if none) – used to compare alternatives. */
  score: number;
}

/** Decide what a command means: who gets booked right away and what must be asked. */
export function planCommand(raw: string, players: Player[]): Plan {
  raw = (raw || '').trim();
  const { n, names } = parse(raw);
  const done: Player[] = [];
  const open: (OpenQuestion | null)[] = [];
  let sum = 0;
  for (const nm of names) {
    const r = rank(nm, players);
    sum += r[0]?.score ?? 0;
    if (isConfident(r)) done.push(r[0].p);
    else open.push({ nm, cands: r.slice(0, 4).filter((x) => x.score > 0.3) });
  }
  if (!names.length) open.push(null);
  return { raw, n, done, open, score: names.length ? sum / names.length : 0 };
}

/**
 * Several recognition alternatives for one utterance (best first, as the recogniser
 * ranked them): plan each and take the first one where every name matched confidently;
 * otherwise the one with the highest match score (earlier wins on a tie).
 */
export function planBest(alternatives: string[], players: Player[]): Plan {
  const alts = alternatives.map((a) => (a || '').trim()).filter(Boolean);
  if (!alts.length) return planCommand('', players);
  const plans = alts.map((a) => planCommand(a, players));
  const sure = plans.find((p) => p.done.length > 0 && p.open.length === 0);
  if (sure) return sure;
  return plans.reduce((best, p) => (p.score > best.score ? p : best));
}

const titleCase = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());

/**
 * After the user picked `picked` for the heard word: the spelling to remember in
 * `picked.heardAs` (lower case, as heard), or null. The user's own aliases are never touched.
 * Not learned: jersey numbers, single letters, words that already match someone
 * exactly (score ≥ 0.95 – e.g. a shared last name), or words the player already has.
 */
export function spellingToLearn(heardWord: string, picked: Player, players: Player[]): string | null {
  const w = heardWord.trim().toLowerCase();
  if (!w || /^#?\d+$/.test(w) || w.length <= 1) return null;
  const top = rank(w, players)[0];
  if (top && top.score >= 0.95) return null;
  if ([...picked.aliases, ...(picked.heardAs ?? [])].some((x) => norm(x) === norm(w))) return null;
  return w;
}

/** Name for a player created from "+ neu: …". */
export const newPlayerName = (heard: string) => titleCase(heard.trim());
