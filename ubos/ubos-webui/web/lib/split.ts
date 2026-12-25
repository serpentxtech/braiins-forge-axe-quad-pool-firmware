// Copyright (C) 2026  SerpentX
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

// SerpentX: multi-pool split helpers for the Pools page and the dashboard.

/** One colour per pool slot, shared by the Pools page and the dashboard. */
export const POOL_COLORS = ['#8b7cff', '#2bb3a3', '#e8a33d', '#4a9eff'];

/** Percent shares as the Pools page holds them: `null` is a blank box, a backup pool. */
export type Shares = (number | null)[];

/** `null` when the shares can be saved, the message to show otherwise. All blank is failover. */
export function validateShares(shares: Shares): string | null {
  const set = shares.filter((share): share is number => share !== null);
  if (set.length === 0) return null;
  if (set.some((share) => !Number.isInteger(share) || share < 1 || share > 100)) {
    return 'Each share is a whole number from 1 to 100 %';
  }
  if (set.reduce((sum, share) => sum + share, 0) !== 100) return 'Shares must add up to 100 %';
  return null;
}

/**
 * The percent each stored weight shows as. Weights that already add up to
 * 100 show as they are; other weights show as their part of the sum, rounded
 * so the shares still add up to 100 and the page can save them unchanged.
 */
export function sharesOf(weights: number[]): Shares {
  const live = weights.map((weight) => (weight > 0 ? weight : 0));
  const sum = live.reduce((total, weight) => total + weight, 0);
  if (sum === 0) return weights.map(() => null);
  if (sum === 100) return live.map((weight) => (weight > 0 ? weight : null));
  const exact = live.map((weight) => (100 * weight) / sum);
  // Every weighted pool keeps at least 1 %, then the rest goes by the
  // largest remainder, so the total is exactly 100.
  const shares = exact.map((value, i) => (live[i] > 0 ? Math.max(1, Math.floor(value)) : 0));
  let left = 100 - shares.reduce((total, share) => total + share, 0);
  const order = exact.map((_, i) => i).filter((i) => live[i] > 0);
  order.sort((a, b) => exact[b] - Math.floor(exact[b]) - (exact[a] - Math.floor(exact[a])));
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) shares[order[k]]++;
  // A 1 % floor can overshoot: take it back from the largest shares.
  while (left < 0) {
    const largest = shares.indexOf(Math.max(...shares));
    shares[largest]--;
    left++;
  }
  return shares.map((share, i) => (live[i] > 0 ? share : null));
}

/**
 * The shares typed on the Pools page, ready to validate and save. A blank
 * box, a 0, or a row with no pool is a backup (null); anything else is
 * passed on as typed so validateShares can reject it.
 */
export function parseShares(typed: string[], hasPool: boolean[]): Shares {
  return typed.map((text, i) => {
    const trimmed = text.trim();
    if (!hasPool[i] || !trimmed) return null;
    const value = Number(trimmed);
    return value === 0 ? null : value;
  });
}

/** Even shares for the rows that hold a pool, adding up to 100; the first rows take the remainder. */
export function evenShares(hasPool: boolean[]): Shares {
  const count = hasPool.filter(Boolean).length;
  let extra = count ? 100 % count : 0;
  return hasPool.map((present) => {
    if (!present) return null;
    const share = Math.floor(100 / count) + (extra > 0 ? 1 : 0);
    extra--;
    return share;
  });
}

/** How the miner uses its pools: one at a time (failover), or a split between 2, 3 or 4. */
export type PoolMode = 1 | 2 | 3 | 4;

const MODE_NAMES: Record<PoolMode, string> = {
  1: 'One pool at a time',
  2: 'Dual pool',
  3: 'Three pools',
  4: 'Four pools',
};

export function modeName(mode: PoolMode): string {
  return MODE_NAMES[mode];
}

/** The mode stored weights make: how many pools have a share. One or none is one pool at a time. */
export function modeOf(weights: number[]): PoolMode {
  const count = weights.filter((weight) => weight > 0).length;
  return Math.min(4, Math.max(1, count)) as PoolMode;
}

/** "One pool at a time", or the mode and the split, such as "Three pools 60 / 20 / 20". */
export function modeLabel(weights: number[]): string {
  const mode = modeOf(weights);
  if (mode === 1) return modeName(1);
  const shares = sharesOf(weights).filter((share): share is number => share !== null);
  return modeName(mode) + ' ' + shares.join(' / ');
}

/** The shares a mode starts from: an even split of the first `mode` rows, the rest backups. */
export function presetShares(mode: PoolMode, rows: number): Shares {
  if (mode === 1) return Array.from({ length: rows }, () => null);
  return evenShares(Array.from({ length: rows }, (_, i) => i < mode));
}

/**
 * `total` split by `weights` in whole numbers, each at least 1, adding up to
 * exactly `total`. Needs `total` >= the number of weights.
 */
function distribute(total: number, weights: number[]): number[] {
  const sum = weights.reduce((t, w) => t + Math.max(0, w), 0);
  const exact = weights.map((w) => (sum > 0 ? (total * Math.max(0, w)) / sum : total / weights.length));
  const parts = exact.map((value) => Math.max(1, Math.floor(value)));
  let left = total - parts.reduce((t, p) => t + p, 0);
  const order = exact.map((_, i) => i);
  order.sort((a, b) => exact[b] - Math.floor(exact[b]) - (exact[a] - Math.floor(exact[a])));
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) parts[order[k]]++;
  while (left < 0) {
    const largest = parts.indexOf(Math.max(...parts));
    parts[largest]--;
    left++;
  }
  return parts;
}

/**
 * Set the share of row `index` to `value` and move the other split rows so
 * the total stays 100. The rows below make room, by their ratio to each
 * other, so shares set from the top down stay put. The rows above move only
 * when the rows below cannot give enough, or when this is the last row. None
 * goes below 1 %. The value is rounded and clamped to what fits. A backup row,
 * or a value that is not a number, changes nothing.
 */
export function rebalance(shares: Shares, index: number, value: number): Shares {
  const split = shares.flatMap((share, i) => (share === null ? [] : [i]));
  if (shares[index] === null || shares[index] === undefined || !Number.isFinite(value)) return [...shares];
  const next = [...shares];
  if (split.length === 1) {
    next[index] = 100;
    return next;
  }
  const own = Math.min(100 - (split.length - 1), Math.max(1, Math.round(value)));
  const above = split.filter((i) => i < index);
  const below = split.filter((i) => i > index);
  const spread = (rows: number[], total: number): void => {
    const parts = distribute(total, rows.map((i) => shares[i] as number));
    rows.forEach((i, k) => (next[i] = parts[k]));
  };
  next[index] = own;
  const aboveSum = above.reduce((total, i) => total + (shares[i] as number), 0);
  if (below.length === 0) {
    spread(above, 100 - own);
  } else if (100 - own - aboveSum >= below.length) {
    spread(below, 100 - own - aboveSum);
  } else {
    below.forEach((i) => (next[i] = 1));
    spread(above, 100 - own - below.length);
  }
  return next;
}

/** Row `index` made a backup: its share goes to the other split pools by their ratio. One left is one pool at a time. */
export function withoutShare(shares: Shares, index: number): Shares {
  if (shares[index] === null) return [...shares];
  const rest = shares.map((share, i) => (i === index ? 0 : (share ?? 0)));
  if (rest.filter((share) => share > 0).length < 2) return shares.map(() => null);
  return sharesOf(rest);
}

/** Backup row `index` given an even part of the split, taken from the others by their ratio. */
export function withShare(shares: Shares, index: number): Shares {
  if (shares[index] !== null || shares.every((share) => share === null)) return [...shares];
  const count = shares.filter((share) => share !== null).length + 1;
  const next = [...shares];
  next[index] = 1;
  return rebalance(next, index, Math.round(100 / count));
}

/**
 * The page's rows as the board stores them: the rows that hold a pool, in
 * order, the first three in the stock list and a fourth as pool 4. `extra`
 * is an empty list when there is no fourth, so a save clears pool 4, and
 * undefined on a board with only three seats, which takes no pool 4.
 */
export function packPools<T>(rows: (T | null)[], seats: 3 | 4): { pool: T[]; extra: T[] | undefined } {
  const set = rows.filter((row): row is T => row !== null);
  return { pool: set.slice(0, 3), extra: seats === 4 ? set.slice(3, 4) : undefined };
}

/** The sum of the shares typed so far; anything that is not a whole number counts as nothing. */
export function shareTotal(typed: string[]): number {
  return typed.reduce((sum, text) => {
    const value = Number(text.trim());
    return text.trim() && Number.isInteger(value) && value > 0 ? sum + value : sum;
  }, 0);
}

/**
 * Each pool's part of the chip work over a trailing window, five minutes by
 * default, from the `work` counters of `/api/info`.
 */
export class ShareWindow {
  private samples: { t: number; work: number[] }[] = [];
  private key: string | null = null;

  private readonly windowMs: number;
  private readonly minSpanMs: number;

  constructor(windowMs = 300_000, minSpanMs = 20_000) {
    this.windowMs = windowMs;
    this.minSpanMs = minSpanMs;
  }

  /** Starts the window over when `key` changes, so a new split or pool list is measured on its own. */
  setKey(key: string): void {
    if (key !== this.key) this.samples = [];
    this.key = key;
  }

  push(timeMs: number, work: number[]): void {
    const last = this.samples[this.samples.length - 1];
    if (last && work.length === last.work.length && work.some((value, i) => value < last.work[i])) {
      // Counters only grow, so a lower reading is either a restart (the
      // total falls to a fraction of what it was) or a slow poll answered
      // after a newer one, which is skipped rather than ending the window.
      const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
      if (sum(work) * 2 > sum(last.work)) return;
    }
    // A restart, a different pool list, or a gap past the window: start over.
    if (
      last &&
      (work.length !== last.work.length || work.some((value, i) => value < last.work[i]) || timeMs - last.t > this.windowMs)
    ) {
      this.samples = [];
    }
    this.samples.push({ t: timeMs, work });
    while (this.samples.length > 2 && timeMs - this.samples[1].t >= this.windowMs) this.samples.shift();
  }

  /** `null` until the window spans its minimum and some work arrived in it. */
  fractions(): number[] | null {
    const first = this.samples[0];
    const last = this.samples[this.samples.length - 1];
    if (!first || last.t - first.t < this.minSpanMs) return null;
    const deltas = last.work.map((value, i) => value - first.work[i]);
    const total = deltas.reduce((sum, delta) => sum + delta, 0);
    if (total <= 0) return null;
    return deltas.map((delta) => delta / total);
  }
}

/**
 * Holds the last per-pool shares through a short gap, such as the seconds
 * after a save while the share window measures again, so a chart line does
 * not break. A gap longer than `holdMs` drops the line until fresh shares
 * arrive.
 */
export class LineHold {
  private last: { t: number; fractions: number[] } | null = null;

  private readonly holdMs: number;

  constructor(holdMs = 30_000) {
    this.holdMs = holdMs;
  }

  value(timeMs: number, fractions: number[] | null): number[] | null {
    if (fractions) {
      this.last = { t: timeMs, fractions };
      return fractions;
    }
    if (this.last && timeMs - this.last.t <= this.holdMs) return this.last.fractions;
    this.last = null;
    return null;
  }
}
