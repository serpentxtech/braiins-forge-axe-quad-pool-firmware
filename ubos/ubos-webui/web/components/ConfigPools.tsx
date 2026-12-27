import { useRef, useState } from 'preact/hooks';
import type { TargetedEvent } from 'preact';
import { saveConfig } from '../lib/api';
import { toast } from '../lib/toast';
import { useDash } from '../lib/store';
import { fmtHr } from '../lib/format';
import {
  POOL_COLORS,
  evenShares,
  modeName,
  modeOf,
  modeShares,
  packPools,
  parseAddr,
  rebalance,
  saveEffect,
  shareWarning,
  sharesOf,
  validateShares,
  withShare,
  withoutShare,
} from '../lib/split';
import type { Endpoint, PoolMode, Shares } from '../lib/split';
import type { PoolConfig, PoolProtocol } from '../lib/types';

const URL_RE = /^(?:(stratum2?\+tcp):\/\/)?([^/]*)(?:\/(.*))?$/;
const DEFAULT_PORT = 3333;

// The authority key travels as base58check, so the alphabet excludes
// the four ambiguous glyphs 0, O, I and l. A 32-byte payload plus its
// version and checksum bytes lands in this length range. The board owns
// checksum validation; this only rejects input that cannot be a key.
const PUBKEY_RE = /^[1-9A-HJ-NP-Za-km-z]{40,60}$/;

interface Slot {
  url: string;
  user: string;
  pass: string;
}

interface Parsed {
  sv2: boolean;
  hostport: string;
  key: string;
}

function parseUrl(url: string): Parsed {
  const match = url.trim().match(URL_RE);
  return {
    sv2: match?.[1] === 'stratum2+tcp',
    hostport: match?.[2] ?? '',
    key: match?.[3] ?? '',
  };
}

const BLANK: Slot = { url: '', user: '', pass: '' };

function initSlot(pool: PoolConfig | null | undefined): Slot {
  if (!pool) return { ...BLANK };
  const sv2 = pool.protocol && 'Sv2' in pool.protocol ? pool.protocol.Sv2 : undefined;
  const sv1 = pool.protocol && 'Sv1' in pool.protocol ? pool.protocol.Sv1 : undefined;
  const proto = sv2 ? 'stratum2+tcp' : 'stratum+tcp';
  const key = sv2?.pool_pubkey ? '/' + sv2.pool_pubkey : '';
  const addr = pool.host + (pool.port ? ':' + pool.port : '');
  return {
    url: proto + '://' + addr + key,
    user: pool.user || '',
    pass: sv1?.password || '',
  };
}

export interface ConfigPoolsProps {
  pools: (PoolConfig | null)[];
  /** SerpentX: pool 4; undefined on a board without the fourth seat. */
  extraPool?: PoolConfig[];
  /** The board's fee pool, shown read-only after the operator's rows. */
  fee?: PoolConfig | null;
  /** The share the fee slot takes, in thousandths, shown on its row. */
  feePermille?: number;
}

interface PoolPatch {
  host: string;
  port: number;
  user: string;
  protocol: PoolProtocol;
  /** SerpentX: sent on every save, so a save keeps the split; 0 is backup only. */
  weight: number;
}

/** The entry a row saves as, or the message that says what is wrong with it. `null` is an empty row. */
function entryOf(slot: Slot): PoolPatch | string | null {
  if (!slot.url.trim()) return null;
  const parsed = parseUrl(slot.url);
  const addr = parseAddr(parsed.hostport);
  if (!addr) return 'This does not look like a pool address. It should read like stratum+tcp://pool.example.com:3333';
  const port = addr.port ?? DEFAULT_PORT;
  if (port < 1 || port > 65535) return 'The port after the colon must be from 1 to 65535';
  let protocol: PoolProtocol;
  if (parsed.sv2) {
    let pool_pubkey: string | null = null;
    if (parsed.key) {
      if (!PUBKEY_RE.test(parsed.key)) return 'The pool key after the last / is not valid base58';
      pool_pubkey = parsed.key;
    }
    protocol = { Sv2: { pool_pubkey } };
  } else {
    protocol = { Sv1: { password: slot.pass || null } };
  }
  return { host: addr.host, port, user: slot.user || '', protocol, weight: 0 };
}

/** SerpentX: a saved or typed pool as the board compares it for a reconnect. */
function endpointOf(pool: { host: string; port: number; user?: string | null; protocol?: PoolProtocol | null }): Endpoint {
  const protocol = pool.protocol;
  const secret =
    protocol && 'Sv2' in protocol ? 'sv2:' + (protocol.Sv2.pool_pubkey ?? '') : 'sv1:' + ((protocol && 'Sv1' in protocol && protocol.Sv1.password) || '');
  return { host: pool.host, port: pool.port, user: pool.user || '', secret };
}

const MODES: { mode: PoolMode; text: string }[] = [
  { mode: 1, text: 'Mines the first pool. The next one takes over only if it goes down.' },
  { mode: 2, text: 'Splits the work between two pools, both mining at once.' },
  { mode: 3, text: 'Splits the work between three pools at once.' },
  { mode: 4, text: 'Splits the work between four pools at once.' },
];

export default function ConfigPools({ pools, extraPool, fee, feePermille }: ConfigPoolsProps) {
  // SerpentX: a board with the fourth seat states pool 4, even when empty.
  const seats: 3 | 4 = extraPool !== undefined ? 4 : 3;
  const loaded = [...[0, 1, 2].map((i) => pools[i] ?? null), ...(seats === 4 ? [extraPool?.[0] ?? null] : [])];
  // Only the rows that hold a pool are shown, at least one; "Add a pool" opens more.
  const shown = Math.max(
    1,
    loaded.reduce((last, pool, i) => (pool ? i + 1 : last), 0)
  );
  const [slots, setSlots] = useState<Slot[]>(() => loaded.slice(0, shown).map(initSlot));
  const [shares, setShares] = useState<Shares>(() => {
    const loadedShares = sharesOf(loaded.slice(0, shown).map((pool) => pool?.weight ?? 0));
    return loadedShares.filter((share) => share !== null).length < 2 ? loadedShares.map(() => null) : loadedShares;
  });
  // The number box being typed in; the split moves when the typing ends.
  const [typing, setTyping] = useState<{ row: number; text: string } | null>(null);
  // SerpentX: the page as it stood before the last removal, for Undo.
  const [undo, setUndo] = useState<{ slots: Slot[]; shares: Shares; row: number } | null>(null);
  // SerpentX: rows whose password shows as plain text.
  const [reveal, setReveal] = useState<number[]>([]);

  const mode = modeOf(shares.map((share) => share ?? 0));
  const split = mode > 1;

  // SerpentX: the last split, so a trip through one pool at a time and back
  // does not lose it.
  const lastSplit = useRef<Shares | null>(null);
  const hashrate = useDash().info?.hashrate ?? null;

  function chooseMode(next: PoolMode): void {
    setUndo(null);
    const rows = Math.max(slots.length, next);
    setSlots((prev) => [...prev, ...Array.from({ length: rows - prev.length }, () => ({ ...BLANK }))]);
    if (split) lastSplit.current = shares;
    const from = !split && lastSplit.current ? lastSplit.current : shares;
    setShares(modeShares(from, next, rows));
    setTyping(null);
  }

  function patch(i: number, field: keyof Slot, value: string): void {
    setUndo(null);
    setSlots((prev) => prev.map((slot, idx) => (idx === i ? { ...slot, [field]: value } : slot)));
  }

  function setShare(i: number, value: number): void {
    setUndo(null);
    setShares((prev) => rebalance(prev, i, value));
  }

  function commitTyping(): void {
    if (!typing) return;
    if (typing.text.trim()) setShare(typing.row, Number(typing.text.trim()));
    setTyping(null);
  }

  function move(i: number, by: -1 | 1): void {
    const j = i + by;
    if (j < 0 || j >= slots.length) return;
    const swap = <T,>(list: T[]): T[] => {
      const next = [...list];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    };
    setSlots(swap);
    setReveal([]);
    setShares(swap);
    setTyping(null);
    setUndo(null);
  }

  function remove(i: number): void {
    setUndo({ slots, shares, row: i });
    const nextShares = withoutShare(shares, i).filter((_, idx) => idx !== i);
    const nextSlots = slots.filter((_, idx) => idx !== i);
    setSlots(nextSlots.length ? nextSlots : [{ ...BLANK }]);
    setShares(nextSlots.length ? nextShares : [null]);
    setReveal([]);
    setTyping(null);
  }

  function addPool(): void {
    if (slots.length >= seats) return;
    setUndo(null);
    setSlots((prev) => [...prev, { ...BLANK }]);
    setShares((prev) => [...prev, null]);
  }

  const entries = slots.map(entryOf);
  const errors = slots.map((_, i): string | null => {
    const entry = entries[i];
    if (typeof entry === 'string') return entry;
    if (entry === null && shares[i] !== null) return `Add a pool address. ${modeName(mode)} needs ${mode} pools.`;
    return null;
  });
  const anyPool = entries.some((entry) => entry !== null && typeof entry !== 'string');

  // SerpentX: the rows as the board would store them, to say what a save does.
  function boardView(rowSlots: Slot[], rowShares: Shares): { endpoints: (Endpoint | null)[]; weights: number[] } {
    const rows = rowSlots.map((slot, i) => {
      const entry = entryOf(slot);
      return entry === null || typeof entry === 'string' ? null : { ...entry, weight: rowShares[i] ?? 0 };
    });
    const { pool, extra } = packPools(rows, seats);
    const stored = [...pool, ...(extra ?? [])];
    const all = Array.from({ length: seats }, (_, i) => stored[i] ?? null);
    return { endpoints: all.map((row) => (row ? endpointOf(row) : null)), weights: all.map((row) => row?.weight ?? 0) };
  }
  const [base, setBase] = useState(() => boardView(slots, shares));
  const now = boardView(slots, shares);
  const effect = saveEffect(base.endpoints, now.endpoints, now.weights.some((weight, i) => weight !== base.weights[i]));

  async function save(event: TargetedEvent<HTMLFormElement, SubmitEvent>): Promise<void> {
    event.preventDefault();
    // A share still being typed counts: Enter or the Save button ends the typing.
    let current = shares;
    if (typing?.text.trim()) current = rebalance(shares, typing.row, Number(typing.text.trim()));
    setShares(current);
    setTyping(null);
    const firstError = errors.findIndex((error) => error !== null);
    if (firstError >= 0) {
      toast.err(`Pool ${firstError + 1}: ${errors[firstError]}`);
      return;
    }
    if (!anyPool) {
      toast.err('Add at least one pool address');
      return;
    }
    const shareError = validateShares(current);
    if (shareError) {
      toast.err(shareError);
      return;
    }
    // Row order is the priority: one pool at a time mines the first and
    // fails over down the list. SerpentX: a split mines the pools with a
    // share at once, and the rest are backups in that order.
    const rows = entries.map((entry, i) =>
      entry === null || typeof entry === 'string' ? null : { ...entry, weight: current[i] ?? 0 }
    );
    const { pool, extra } = packPools(rows, seats);
    if (await saveConfig(extra === undefined ? { pool } : { pool, extra_pool: extra })) {
      setBase(boardView(slots, current));
      setUndo(null);
    }
  }

  function roleOf(i: number): string {
    if (split) return shares[i] !== null ? `Mining · ${shares[i]} %` : 'Backup';
    return i === 0 ? 'Mines first' : `Backup ${i}`;
  }

  return (
    <>
      <h2 class="cfgTitle">Pools</h2>
      <form onSubmit={save}>
        <section class="psec">
          <h3>1. How should the miner use your pools?</h3>
          <div class="poolModes" role="radiogroup" aria-label="Pool mode">
            {MODES.map(({ mode: option, text }) => {
              const unavailable = option > seats;
              return (
                <label class={'poolModeCard' + (mode === option ? ' on' : '') + (unavailable ? ' off' : '')} key={option}>
                  <input
                    type="radio"
                    name="poolMode"
                    checked={mode === option}
                    disabled={unavailable}
                    onChange={() => chooseMode(option)}
                  />
                  <span class="pmName">{modeName(option)}</span>
                  <span class="pmText">{unavailable ? 'Not on this board: its fourth connection runs the dev fee.' : text}</span>
                </label>
              );
            })}
          </div>
        </section>

        <section class="psec">
          <h3>2. Your pools</h3>
          {slots.map((slot, i) => {
            const parsed = parseUrl(slot.url);
            const share = shares[i];
            const error = errors[i];
            const typed = typing?.row === i ? typing.text : share === null ? '' : String(share);
            return (
              <div
                class={'pcard' + (share !== null ? ' live' : '') + (error ? ' bad' : '')}
                key={i}
                style={{ '--pc': POOL_COLORS[i] }}
              >
                <div class="pcHead">
                  <span class="pcName">Pool {i + 1}</span>
                  <span class="pcRole">{roleOf(i)}</span>
                  <span class="pcTools">
                    <button
                      type="button"
                      class="pcTool"
                      disabled={i === 0}
                      onClick={() => move(i, -1)}
                      aria-label={`Move pool ${i + 1} up`}
                      title="Move up. Saving a new order reconnects the pools that moved and restarts their counters."
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      class="pcTool"
                      disabled={i === slots.length - 1}
                      onClick={() => move(i, 1)}
                      aria-label={`Move pool ${i + 1} down`}
                      title="Move down. Saving a new order reconnects the pools that moved and restarts their counters."
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      class="pcTool"
                      onClick={() => remove(i)}
                      aria-label={`Remove pool ${i + 1}`}
                      title="Remove"
                    >
                      ✕
                    </button>
                  </span>
                </div>
                <div class="pcFields">
                  <div class="fld pcUrl">
                    <label for={`pool${i}url`}>Pool address</label>
                    <input
                      id={`pool${i}url`}
                      class="poolInp"
                      value={slot.url}
                      onInput={(e) => patch(i, 'url', e.currentTarget.value)}
                      placeholder="stratum+tcp://pool.example.com:3333"
                    />
                    <small class="pcHint">
                      From your pool's "connect" page. Port 3333 is used when none is given. A Stratum V2 pool
                      reads stratum2+tcp://host:port/pubkey.
                    </small>
                  </div>
                  <div class="fld">
                    <label for={`pool${i}user`}>Worker name</label>
                    <input
                      id={`pool${i}user`}
                      class="poolInp"
                      value={slot.user}
                      onInput={(e) => patch(i, 'user', e.currentTarget.value)}
                      placeholder="wallet-or-account.worker"
                    />
                    <small class="pcHint">Usually your account name or wallet address, then a dot and a name for this miner.</small>
                  </div>
                  <div class="fld">
                    <label for={`pool${i}pass`}>Password</label>
                    {parsed.sv2 && !parsed.key ? (
                      <span class="poolTrust">Trust pool (skip authority check)</span>
                    ) : (
                      // Sv2 carries no password, so its box stays empty and offers no hint.
                      <span class="passWrap">
                        <input
                          id={`pool${i}pass`}
                          class="poolInp"
                          // Preact types a password input apart from a text one; the
                          // element takes either at run time.
                          type={(reveal.includes(i) ? 'text' : 'password') as 'text'}
                          value={parsed.sv2 ? '' : slot.pass}
                          onInput={(e) => patch(i, 'pass', e.currentTarget.value)}
                          placeholder={parsed.sv2 ? '' : 'x'}
                          disabled={parsed.sv2}
                        />
                        {!parsed.sv2 && (
                          <button
                            type="button"
                            class="linkBtn passShow"
                            onClick={() => setReveal((prev) => (prev.includes(i) ? prev.filter((row) => row !== i) : [...prev, i]))}
                            aria-label={reveal.includes(i) ? `Hide pool ${i + 1} password` : `Show pool ${i + 1} password`}
                          >
                            {reveal.includes(i) ? 'Hide' : 'Show'}
                          </button>
                        )}
                      </span>
                    )}
                    <small class="pcHint">
                      {parsed.sv2 ? 'Stratum V2 pools use no password.' : 'Most pools accept anything. Leave it blank if unsure.'}
                    </small>
                  </div>
                </div>
                {share !== null && (
                  <div class="pcShare">
                    <label for={`pool${i}share`}>Share of the work</label>
                    <input
                      id={`pool${i}share`}
                      type="range"
                      min={1}
                      max={100 - (mode - 1)}
                      value={share}
                      onInput={(e) => setShare(i, Number(e.currentTarget.value))}
                      aria-label={`Pool ${i + 1} share in percent`}
                    />
                    <span class="pcPct">
                      <input
                        class="poolInp"
                        inputMode="numeric"
                        value={typed}
                        onInput={(e) => setTyping({ row: i, text: e.currentTarget.value })}
                        onBlur={commitTyping}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitTyping();
                          }
                        }}
                        aria-label={`Pool ${i + 1} share, typed in percent`}
                      />
                      %
                    </span>
                    <button type="button" class="linkBtn" onClick={() => setShares(withoutShare(shares, i))}>
                      Use as backup only
                    </button>
                  </div>
                )}
                {share !== null && shareWarning(share) && <p class="pcWarn">{shareWarning(share)}</p>}
                {share === null && split && (
                  <p class="pcBackup">
                    Backup: mines only when every pool with a share is down.{' '}
                    <button type="button" class="linkBtn" onClick={() => setShares(withShare(shares, i))}>
                      Give it a share
                    </button>
                  </p>
                )}
                {error && <p class="pcErr">{error}</p>}
              </div>
            );
          })}
          {undo && (
            <p class="pcUndo">
              Pool {undo.row + 1} removed.{' '}
              <button
                type="button"
                class="linkBtn"
                onClick={() => {
                  setSlots(undo.slots);
                  setShares(undo.shares);
                  setReveal([]);
                  setUndo(null);
                }}
              >
                Undo
              </button>
            </p>
          )}
          {slots.length < seats && (
            <button type="button" class="pcAdd" onClick={addPool}>
              + Add a pool
            </button>
          )}
          {fee && (
            <div class="pcard fee">
              <div class="pcHead">
                <span class="pcName">Dev fee</span>
                <span class="pcRole">{feePermille != null && `${feePermille / 10} % `}fixed share, not editable</span>
              </div>
              <div class="pcFields">
                <input class="poolInp" value={initSlot(fee).url} disabled />
                <input class="poolInp" value={fee.user} disabled />
              </div>
            </div>
          )}
        </section>

        {split && (
          <section class="psec">
            <h3>3. Check the split</h3>
            <div class="splitBar" aria-hidden="true">
              {shares.map((share, i) =>
                share === null ? null : (
                  <span key={i} style={{ flexGrow: share, background: POOL_COLORS[i] }}>
                    {share >= 12 ? `Pool ${i + 1} · ${share} %` : `${share} %`}
                  </span>
                )
              )}
            </div>
            <p class="poolTotal ok">
              {hashrate
                ? `At the current ${fmtHr(hashrate)}: ` +
                  shares.flatMap((share, i) => (share === null ? [] : [`Pool ${i + 1} ≈ ${fmtHr((hashrate * share) / 100)}`])).join(' · ')
                : 'Adds up to 100 %'}
            </p>
            <button
              type="button"
              class="linkBtn"
              onClick={() => setShares(evenShares(shares.map((share) => share !== null)))}
            >
              Split evenly
            </button>
          </section>
        )}

        <p class="poolNote">
          {split
            ? 'Every pool with a share mines at the same time and gets that part of the work. Changing only the shares keeps every pool connected.'
            : 'The miner mines the first pool and moves down the list only when it cannot reach it. Use the arrows to change the order.'}
        </p>
        <div class={'saveBar' + (effect ? ' dirty' : '')}>
          <span class="saveMsg">{effect ? `Unsaved changes. ${effect}` : 'No unsaved changes.'}</span>
          <button type="submit">Save pools</button>
        </div>
      </form>
    </>
  );
}
