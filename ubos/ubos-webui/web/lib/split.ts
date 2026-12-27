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

/** Each pool's part of the work, and whether it is the split since boot because the window has not filled yet. */
export interface LiveShares {
  fractions: number[];
  sinceBoot: boolean;
}

/**
 * The shares the dashboard shows: the window's once it has filled, and
 * until then each pool's part of all the work since boot, so a pool never
 * reads blank after a page load. `null` while no work has arrived.
 */
export function liveShares(window: number[] | null, work: number[] | null | undefined): LiveShares | null {
  if (window) return { fractions: window, sinceBoot: false };
  const total = work?.reduce((sum, value) => sum + value, 0) ?? 0;
  if (!work || total <= 0) return null;
  return { fractions: work.map((value) => value / total), sinceBoot: true };
}

/**
 * The shares after choosing a mode. A split already set is kept where it
 * fits: fewer pools drop the last ones, whose share goes to the rest by
 * their ratio; more pools give each new one an even part. From one pool at
 * a time, a split starts even.
 */
export function modeShares(current: Shares, next: PoolMode, rows: number): Shares {
  let shares: Shares = Array.from({ length: rows }, (_, i) => current[i] ?? null);
  if (next === 1) return shares.map(() => null);
  const set = shares.flatMap((share, i) => (share === null ? [] : [i]));
  if (set.length < 2) return presetShares(next, rows);
  while (set.length > next) shares = withoutShare(shares, set.pop() as number);
  while (set.length < next) {
    const free = shares.findIndex((share) => share === null);
    shares = withShare(shares, free);
    set.push(free);
  }
  return shares;
}

/** What the dashboard knows about one pool on a poll. */
export interface PoolFacts {
  /** The board has a working connection to it. */
  alive: boolean;
  /** The miner is hashing. */
  running: boolean;
  /** It has a share of a split. */
  share: boolean;
  /** One pool at a time: the chains mine this pool now. */
  mined: boolean;
  /** One pool at a time: the first pool, the one meant to be mined. */
  primary: boolean;
}

/**
 * A pool card's status. A pool meant to be mining that is down reads
 * `down` (red); a backup that is down reads `off` (grey), as nothing waits
 * on it. Words a newcomer can read: Mining, Connected, Standing by, Down.
 */
export function poolStatus({ alive, running, share, mined, primary }: PoolFacts): { text: string; cls: string } {
  const meant = share || primary;
  if (!alive) return { text: 'Down', cls: meant ? 'down' : 'off' };
  if (running && (share || mined)) return { text: 'Mining', cls: 'live' };
  if (meant) return { text: 'Connected', cls: 'live' };
  return { text: 'Standing by', cls: 'standby' };
}

/**
 * The slot the miner fell back to: the pool the chains mine, when no pool
 * with a share is up to split the work, or when it mines one pool at a time.
 * `null` while a split runs, or while the chains' pool is down.
 */
export function minedSlot(alive: boolean[], weights: number[], chainPools: (number | null | undefined)[]): number | null {
  if (modeOf(weights) > 1 && weights.some((weight, slot) => weight > 0 && alive[slot])) return null;
  return chainPools.find((slot): slot is number => slot != null && !!alive[slot]) ?? null;
}

/** What the dashboard knows when it says which pools are down. */
export interface DownFacts {
  /** The slots of the pools meant to be mining that are down. */
  down: number[];
  splitting: boolean;
  /** A split still has a pool with a share that is up. */
  sharesUp: boolean;
  /** The slot the miner fell back to; see `minedSlot`. */
  mining: number | null;
  /** False while mining is paused or stopped. */
  running: boolean;
}

/** The line over the pool cards, and the one on each card that is down. It claims a takeover only when there is one. */
export function downNotes({ down, splitting, sharesUp, mining, running }: DownFacts): { banner: string; card: string } {
  if (down.length === 0) return { banner: '', card: '' };
  const one = down.length === 1;
  const numbers = down.map((slot) => String(slot + 1));
  const who = one ? `Pool ${numbers[0]} is down` : `Pools ${numbers.slice(0, -1).join(', ')} and ${numbers[numbers.length - 1]} are down`;
  if (!running) return { banner: `${who}.`, card: '' };
  const back = one ? 'it is back' : 'they are back';
  if (splitting && sharesUp) {
    return {
      banner: `${who}. ${one ? 'Its share goes' : 'Their shares go'} to the other pools until ${back}.`,
      card: 'Down: its share is going to the other pools',
    };
  }
  if (mining !== null) return { banner: `${who}. The miner is on Pool ${mining + 1} until ${back}.`, card: `Down: the miner is on Pool ${mining + 1}` };
  return {
    banner: `${who}, and no other pool is mining. Check the pool addresses and your internet connection.`,
    card: 'Down: no other pool is mining',
  };
}

const ADDR_RE = /^([^:/\s]+)(?::(\d+))?$/;

/** The host and port of a typed `host:port`, or `null` when it cannot be one. */
export function parseAddr(text: string): { host: string; port: number | undefined } | null {
  const match = text.match(ADDR_RE);
  return match ? { host: match[1], port: match[2] ? +match[2] : undefined } : null;
}

/** A note for a share under 5 %, which gets work in short bursts far apart. */
export function shareWarning(share: number): string | null {
  if (share >= 5) return null;
  return (
    `At ${share} % this pool gets work for about one second in every ${Math.round(100 / share)}, ` +
    'so it finds shares slowly and the pool may show the miner as offline.'
  );
}

/** A share difficulty as the pool cards show it: 950, 1.23 K, 4.29 G, 1.50 T. `0` is none yet. */
export function fmtDiff(difficulty: number): string {
  if (!difficulty) return '—';
  const units = ['', ' K', ' M', ' G', ' T', ' P', ' E'];
  let value = difficulty;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return unit === 0 ? String(Math.floor(value)) : value.toFixed(2) + units[unit];
}

/** How long ago the last share was: 5 s ago, 2 min ago, 2 h ago, 1 d ago. */
export function fmtAgo(seconds: number | null | undefined): string {
  if (seconds == null) return 'None yet';
  if (seconds < 60) return `${seconds} s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h ago`;
  return `${Math.floor(seconds / 86_400)} d ago`;
}

/** What a pool connection is made of; a change to any part reconnects it. */
export interface Endpoint {
  host: string;
  port: number;
  user: string;
  /** The password, or the protocol and key for Stratum V2. */
  secret: string;
}

const sameEndpoint = (a: Endpoint, b: Endpoint): boolean =>
  a.host === b.host && a.port === b.port && a.user === b.user && a.secret === b.secret;

const joinPools = (slots: number[]): string => {
  const names = slots.map((slot) => `Pool ${slot + 1}`);
  return names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0];
};

/**
 * What saving does, as one sentence for the unsaved-changes bar, or `null`
 * when nothing changed. A pool reconnects when anything but its share
 * changed, as the board decides it; a change of shares alone keeps every
 * pool connected. Both lists are in board order, pool 4 last.
 */
export function saveEffect(saved: (Endpoint | null)[], next: (Endpoint | null)[], sharesChanged: boolean): string | null {
  const connects: number[] = [];
  const reconnects: number[] = [];
  const disconnects: number[] = [];
  for (let slot = 0; slot < Math.max(saved.length, next.length); slot++) {
    const was = saved[slot] ?? null;
    const now = next[slot] ?? null;
    if (!was && now) connects.push(slot);
    else if (was && !now) disconnects.push(slot);
    else if (was && now && !sameEndpoint(was, now)) reconnects.push(slot);
  }
  const parts = [
    reconnects.length ? `reconnects ${joinPools(reconnects)}` : '',
    connects.length ? `connects ${joinPools(connects)}` : '',
    disconnects.length ? `disconnects ${joinPools(disconnects)}` : '',
  ].filter(Boolean);
  if (parts.length) return 'Saving ' + (parts.length > 1 ? parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1] : parts[0]) + '.';
  return sharesChanged ? 'Saving keeps every pool connected.' : null;
}
