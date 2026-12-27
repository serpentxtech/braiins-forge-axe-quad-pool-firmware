import { useEffect, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import Chart from './Chart';
import { setPoolKey, tempKey, useDash } from '../lib/store';
import { getConfig } from '../lib/api';
import { POOL_COLORS, fmtAgo, fmtDiff, modeLabel, modeOf, poolStatus, sharesOf } from '../lib/split';
import { fmtHr, fmtUp, fmtPower, fmtVolts } from '../lib/format';
import { MC_PER_C, MINING_STATE_CLASS, MINING_STATE_LABEL, PAUSE_LABEL, SOURCE_LABEL, SOURCES } from '../lib/types';
import type { ChainInfo, CoolingConfig, ErrorRate, Info, PoolStats, Source, Statistic } from '../lib/types';

// The colour of each kind's temperature line. The temperature card puts
// a dot of it before the reading the PID follows.
// Neither hue reads as hot or as a status, so a line never looks like
// the green or red that the card gives a reading.
const TEMP_COLOR: Record<Source, string> = { chip: '#d946ef', hashboard: '#0891b2' };

// A pool slot's display metadata, derived from GET /api/config. `null`
// means the slot answered but is unconfigured; `undefined` (the initial
// state) means the config fetch has not resolved yet.
interface PoolMeta {
  host: string;
  port: number;
  user: string;
  sv2: boolean;
  /** SerpentX: the stored split weight; 0 is a failover or backup pool. */
  weight: number;
}

interface Status {
  text: string;
  cls: string;
  // False while the state is not known yet: the text is then the same
  // placeholder the other empty cells show, and a dot would colour it.
  dot?: boolean;
}

function statusOf(info: Info | null): Status {
  if (!info || info.paused == null) return { text: '–', cls: '', dot: false };
  if (info.paused) {
    return {
      // The union covers the reasons this page knows. The string comes
      // from the board, and a firmware ahead of its bundled dashboard
      // sends one the map lacks, so that reads as a plain stop rather
      // than an empty status.
      text: info.pause_reason ? (PAUSE_LABEL[info.pause_reason] ?? 'Stopped') : 'Stopped',
      cls: info.pause_reason === 'userRequest' ? 'stopped' : 'warn',
    };
  }
  // The pause axis above is the operator's and the safety loops'; the
  // miner's own lifecycle below says where bring-up stands. A state
  // this page lacks reads as a plain stop, as `PAUSE_LABEL` does.
  const state = info.mining_state ?? 'stopped';
  return {
    text: MINING_STATE_LABEL[state] ?? MINING_STATE_LABEL.stopped,
    cls: MINING_STATE_CLASS[state] ?? MINING_STATE_CLASS.stopped,
  };
}

// The board reports one entry per chain it actually owns, so the card
// shows every entry the API returns.
function visibleChains(info: Info | null): ChainInfo[] {
  return info?.chains ?? [];
}

function chainStatus(state: ChainInfo['state']): Status {
  switch (state) {
    case 'present':
      return { cls: 'live', text: 'Alive' };
    case 'absent':
      return { cls: 'empty', text: 'Absent' };
    case 'faulted':
      return { cls: 'fault', text: 'Faulted' };
    default:
      return { cls: 'unknown', text: '—', dot: false };
  }
}

interface StatCardProps {
  label: ComponentChildren;
  value: ComponentChildren;
  cls?: string;
  wide?: boolean;
}

// The error rate reads green under 2 %, amber under 5 % and red above:
// the bands the benchmark tool passes and fails a setting at.
function fmtError(rate: ErrorRate | null | undefined): string {
  if (!rate) return 'collecting…';
  return (rate.errorMillipercent / 1000).toFixed(2) + ' %';
}

function errorClass(rate: ErrorRate | null | undefined): string {
  if (!rate) return '';
  const percent = rate.errorMillipercent / 1000;
  return percent < 2 ? 'err-ok' : percent < 5 ? 'err-warn' : 'err-bad';
}

function errorTitle(rate: ErrorRate | null | undefined): string {
  if (!rate) return 'Reads after a minute at a steady clock. Starts again when the clock changes, the miner stops or a chain has no pool work.';
  const noise = 100 / Math.sqrt(Math.max(rate.validShares, 1));
  return (
    `±${noise.toFixed(2)} % noise over ${Math.round(rate.windowSeconds / 60)} min: ` +
    `${rate.validShares} valid of ${rate.expectedShares} expected shares`
  );
}

// Two hashrates sharing one unit when they can, so the pair fits a card.
function fmtHrPair(real: number | null | undefined, expected: number | null | undefined): string {
  if (!expected) return fmtHr(real);
  const a = fmtHr(real);
  const b = fmtHr(expected);
  const unit = b.slice(b.indexOf(' '));
  return a.endsWith(unit) ? a.slice(0, -unit.length) + ' / ' + b : a + ' / ' + b;
}

// Accepted and rejected submits with the reject share, the reject part
// amber once it passes one percent.
function fmtShares(stats: PoolStats | undefined) {
  if (!stats || stats.accepted + stats.rejected === 0) return '—';
  const percent = (100 * stats.rejected) / (stats.accepted + stats.rejected);
  return (
    <>
      {stats.accepted.toLocaleString()} /{' '}
      <span class={percent > 1 ? 'rej-bad' : ''}>
        {stats.rejected.toLocaleString()} ({percent.toFixed(2)} %)
      </span>
    </>
  );
}

// Joules per terahash from the wall power and the hashrate. Blank until
// the hashrate reaches a tenth of the expected, so the ramp after boot
// does not show an absurd figure.
function fmtEfficiency(powerMw: number | null | undefined, hashrate: number | null | undefined, expected: number | null | undefined): string {
  if (!powerMw || !hashrate || (expected && hashrate < expected / 10)) return '–';
  return (powerMw / 1000 / (hashrate / 1e12)).toFixed(1) + ' J/TH';
}

// Every chip's die, coloured against the board's chip halt limit: amber
// within 20 °C of it, red within 10 °C. The hottest chip is underlined.
function chipTemps(info: Info | null | undefined, limitC: number | null) {
  const chains = info?.chains ?? [];
  const dies = chains.flatMap((chain) =>
    (chain.chip_temps_c ?? []).map((die, chip) => ({
      die,
      name: chains.length > 1 ? `Chain ${chain.chain} chip ${chip}` : `Chip ${chip}`,
    })),
  );
  if (!dies.some(({ die }) => die != null)) return '–';
  const hottest = Math.max(...dies.map(({ die }) => die ?? -Infinity));
  return dies.map(({ die, name }, index) => {
    const cls =
      die == null || limitC === null ? '' : die >= limitC - 10 ? 'temp-red' : die >= limitC - 20 ? 'err-warn' : 'temp-ok';
    return (
      <span key={index} class={'chip ' + cls + (die === hottest ? ' hottest' : '')} title={name}>
        {die == null ? '–' : die + ' °C'}
      </span>
    );
  });
}

function StatCard({ label, value, cls, wide }: StatCardProps) {
  return (
    <div class={'card' + (wide ? ' wide' : '')}>
      <div class="k">{label}</div>
      <div class={'v' + (cls ? ' ' + cls : '')}>{value}</div>
    </div>
  );
}

// The board's halt thresholds, one for each kind of reading it measures.
// The temperature card turns red when the hottest reading of a kind
// reaches the threshold of that kind.
interface TempThresholds {
  hashboardC: number | null;
  chipC: number | null;
}

/** A threshold in degrees, or null where the machine has none. */
const celsius = (millicelsius: number | null) => (millicelsius === null ? null : millicelsius / MC_PER_C);

function StatusDot({ text, dot = true }: { text: string; dot?: boolean }) {
  return (
    <span class="ps">
      {dot && <span class="pd" />}
      {text}
    </span>
  );
}

export interface DashboardProps {
  shown: boolean;
}

export default function Dashboard({ shown }: DashboardProps) {
  const dash = useDash();
  const info = dash.info;
  const temperature = dash.temperature;
  const status = statusOf(info);
  const measuredVoltage = info?.psu_voltage_measured_mv;

  const [poolCfg, setPoolCfg] = useState<(PoolMeta | null | undefined)[]>([undefined, undefined, undefined, undefined]);
  const [tempThresh, setTempThresh] = useState<TempThresholds | null>(null);
  const [cooling, setCooling] = useState<CoolingConfig | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);

  // Re-read on every return to the view: the dashboard stays mounted while
  // hidden, so a config edit would otherwise show only after a reload.
  useEffect(() => {
    if (!shown) return;
    (async () => {
      try {
        const data = await getConfig();
        // SerpentX: pool 4 runs in slot 3 on a board with the fourth seat.
        const pools = [...[0, 1, 2].map((slot) => data.pool?.[slot] ?? null), ...(data.extra_pool ? [data.extra_pool[0] ?? null] : [])];
        setPoolCfg(
          pools.map((pool): PoolMeta | null => {
            if (!pool) return null;
            return {
              host: pool.host,
              port: pool.port,
              user: pool.user || '',
              sv2: !!(pool.protocol && 'Sv2' in pool.protocol),
              weight: pool.weight ?? 0,
            };
          })
        );
        if (data.thermal) {
          setTempThresh({
            hashboardC: celsius(data.thermal.dangerous_hashboard_temp),
            chipC: celsius(data.thermal.dangerous_chip_temp),
          });
        }
        if (data.cooling) setCooling(data.cooling);
      } catch (_) {
        /* leave labels blank; the poll still drives alive/dead */
      }
    })();
  }, [shown]);

  // The target's kind at its statistic, and the other kind at its
  // hottest, which the halt judges. So the card's reading sits on the line
  // of its dot's colour.
  const pidTarget = cooling?.target;
  const statisticOf = (kind: Source): Statistic => (pidTarget?.source === kind ? pidTarget.statistic : 'max');
  // One line for each kind with a reading in the window.
  const tempLines = SOURCES.map((kind) => ({ kind, buf: dash.temp[tempKey(kind, statisticOf(kind))] }))
    .filter(({ buf }) => buf.some((value) => value != null))
    .map(({ kind, buf }) => ({
      buf,
      color: TEMP_COLOR[kind],
      label: `${SOURCE_LABEL[kind]} Temp. (°C)`,
      tip: `${SOURCE_LABEL[kind]} ${statisticOf(kind)} (°C)`,
    }));
  // The kind the PID follows, or the target's kind while the PID does not
  // run, which then has no target in force.
  const active = temperature?.pidSource;
  const cardKind = active ?? pidTarget?.source;
  const cardTemp = cardKind ? temperature?.[tempKey(cardKind, statisticOf(cardKind))] : null;
  const cardTarget = active && pidTarget ? `${pidTarget.temp / MC_PER_C} °C` : '–';

  function tempCls(): string {
    if (cardTemp == null || !tempThresh) return '';
    const hot = (value: number | null | undefined, limit: number | null) =>
      value != null && limit !== null && value >= limit;
    return hot(temperature?.chipMax, tempThresh.chipC) ||
      hot(temperature?.hashboardMax, tempThresh.hashboardC)
      ? 'temp-red'
      : 'temp-ok';
  }

  // SerpentX: the store's share window is measured per split and pool list,
  // so a new one is not blended with the last.
  const shareKey = JSON.stringify(poolCfg.map((meta) => meta && [meta.host, meta.port, meta.user, meta.weight]));
  useEffect(() => {
    if (poolCfg.every((meta) => meta !== undefined)) setPoolKey(shareKey);
  }, [shareKey]);
  // Two or more pools with a share split the work; one alone is one pool at a time.
  const splitting = modeOf(poolCfg.map((meta) => meta?.weight ?? 0)) > 1;
  const fractions = splitting ? (dash.poolShare?.fractions ?? null) : null;
  const sinceBoot = !!dash.poolShare?.sinceBoot;

  // SerpentX: "Failover" or the split, once the config has loaded.
  const loaded = poolCfg.every((meta) => meta !== undefined);
  const mode = loaded ? modeLabel(poolCfg.map((meta) => meta?.weight ?? 0)) : '';
  const targets = sharesOf(poolCfg.map((meta) => meta?.weight ?? 0));

  // SerpentX: the pool's live share and hashrate, while the board splits
  // work between pools; the target is in the card header.
  function shareText(slot: number): { text: string; title?: string } {
    const meta = poolCfg[slot];
    if (!meta) return { text: '—' };
    if (meta.weight === 0) return { text: 'Backup', title: 'Mined only when every pool with a share is down' };
    const fraction = fractions?.[slot];
    if (fraction == null) return { text: `Target ${targets[slot]} %, waiting for the first work`, title: 'Shows once the pool has been sent work' };
    return {
      text: `${(100 * fraction).toFixed(1)} % of work${sinceBoot ? ' since boot' : ''} · target ${targets[slot]} %`,
      title: sinceBoot
        ? 'Since the miner started; switches to the last five minutes after 20 seconds on this page'
        : `Target ${targets[slot]} %, measured over the last five minutes`,
    };
  }

  // SerpentX: while splitting, one line per pool with a share under the total.
  const hrLines = splitting
    ? [
        { buf: dash.hr, color: 'var(--fg)', label: 'Total (TH/s)' },
        ...poolCfg.flatMap((meta, slot) =>
          meta && meta.weight > 0
            ? [{ buf: dash.poolHr[slot], color: POOL_COLORS[slot], label: `Pool ${slot + 1}`, tip: `Pool ${slot + 1} (TH/s)` }]
            : []
        ),
      ]
    : [{ buf: dash.hr, color: '#6b50ff', label: 'Hashrate (TH/s)' }];

  // SerpentX: the part of the work a pool gets now. While splitting, its part
  // of the chip work over five minutes; one pool at a time, all of it for the
  // pool the chains mine.
  function liveFraction(slot: number): number | null {
    if (splitting) return fractions?.[slot] ?? null;
    return info?.running && info.chains?.some((chain) => chain.pool === slot) ? 1 : 0;
  }

  function roleText(slot: number): string {
    const meta = poolCfg[slot];
    if (!meta) return '';
    if (splitting) return meta.weight > 0 ? `${targets[slot]} % share` : 'Backup';
    return slot === 0 ? 'Mines first' : `Backup ${slot}`;
  }

  // SerpentX: status from the stored split and the link, not from which pool
  // the last 1 s tick went to, so it does not flicker while splitting.
  function poolState(slot: number): Status {
    const mask = (info?.pools ?? 0) | 0;
    const meta = poolCfg[slot];
    return poolStatus({
      alive: ((mask >> slot) & 1) === 1,
      running: !!info?.running && !info.paused,
      share: splitting && !!meta && meta.weight > 0,
      mined: !splitting && !!info?.chains?.some((chain) => chain.pool === slot),
      primary: !splitting && slot === 0,
    });
  }

  // SerpentX: the pools meant to be mining that are down, named in the
  // Pools header so a dropped pool is hard to miss.
  const downPools = info ? poolCfg.flatMap((meta, slot) => (meta && poolState(slot).cls === 'down' ? [slot + 1] : [])) : [];
  const downText =
    downPools.length === 0
      ? ''
      : `${downPools.length === 1 ? 'Pool' : 'Pools'} ${downPools.join(', ')} ${downPools.length === 1 ? 'is' : 'are'} down. ` +
        (splitting
          ? downPools.length === 1
            ? 'Its share goes to the other pools until it is back.'
            : 'Their shares go to the other pools until they are back.'
          : 'The miner has moved to a backup pool.');

  return (
    <>
      <div class="left" onPointerLeave={() => setCursor(null)}>
        <Chart
          lines={hrLines}
          min={0}
          max={2e12}
          minSpan={2e11}
          axis={(v) => {
            const t = v / 1e12;
            return Number.isInteger(t) ? t.toFixed(0) : t.toFixed(1);
          }}
          val={fmtHr}
          cursor={cursor}
          onCursor={setCursor}
        />
        <Chart
          lines={tempLines}
          min={20}
          max={100}
          minSpan={20}
          axis={(v) => String(v)}
          val={(v) => v + ' °C'}
          cursor={cursor}
          onCursor={setCursor}
        />
        <Chart
          lines={[
            { buf: dash.pin, color: '#f9c74f', label: 'Power IN (W)' },
            { buf: dash.pout, color: '#4cc9f0', label: 'Power OUT (W)' },
          ]}
          min={0}
          max={60}
          minSpan={10}
          axis={(v) => String(v)}
          val={(v) => v.toFixed(0) + ' W'}
          cursor={cursor}
          onCursor={setCursor}
        />
      </div>

      <aside class="side">
        <StatCard
          label="Hashrate / Expected"
          value={fmtHrPair(info?.hashrate, info?.expected_hashrate)}
        />
        <StatCard
          label="Error rate (10 min)"
          value={
            <span class={errorClass(info?.error_rate)} title={errorTitle(info?.error_rate)}>
              {fmtError(info?.error_rate)}
            </span>
          }
        />
        <div class="card wide">
          <div class="k">Chip temperatures</div>
          <div class="v chips">{chipTemps(info, tempThresh?.chipC ?? null)}</div>
        </div>
        <StatCard label="Efficiency" value={fmtEfficiency(info?.power_in_mw, info?.hashrate, info?.expected_hashrate)} />
        <StatCard
          label="Power in / out"
          value={<><span>{fmtPower(info?.power_in_mw)}</span> / <span>{fmtPower(info?.power_out_mw)}</span></>}
        />
        <StatCard
          label="Temperature / Target"
          value={
            cardKind && cardTemp != null ? (
              <span class="ps">
                <span class="pd" style={{ background: TEMP_COLOR[cardKind] }} />
                <span class={tempCls()}>{cardTemp} °C</span> / {cardTarget}
              </span>
            ) : (
              '–'
            )
          }
        />
        <StatCard
          label="PSU / regulator temp"
          value={
            <>
              <span>{info?.psu_temp_c != null ? info.psu_temp_c + ' °C' : '–'}</span> /{' '}
              <span>{info?.vrm_temp_c != null ? info.vrm_temp_c + ' °C' : '–'}</span>
            </>
          }
        />
        <StatCard
          label="Input voltage / current"
          value={
            <>
              <span>{fmtVolts(info?.psu_input_mv)}</span> /{' '}
              <span>{info?.psu_input_ma != null ? (info.psu_input_ma / 1000).toFixed(1) + ' A' : '–'}</span>
            </>
          }
        />
        <StatCard
          label="Voltage set / measured"
          value={<><span>{fmtVolts(info?.psu_voltage_set_mv)}</span> / <span>{fmtVolts(measuredVoltage)}</span></>}
        />
        <StatCard
          label="Fan speed / PWM"
          value={<><span>{info?.fan_rpm ? info.fan_rpm + ' RPM' : '–'}</span> / <span>{info?.fan_pwm ? info.fan_pwm + ' %' : '–'}</span></>}
        />
        <StatCard label="Uptime" value={fmtUp(info?.uptime)} />
        <div class={'card lkc' + (status.cls === 'running' ? ' live' : status.cls ? ' dead' : '')}>
          <div class="k">Status</div>
          <StatusDot text={status.text} dot={status.dot} />
        </div>
        <div class={'card lkc' + (dash.link ? ' live' : ' dead')}>
          <div class="k">Link</div>
          <StatusDot text={dash.link ? 'Alive' : 'Dead'} />
        </div>
        <StatCard label="Time UTC" value={info?.time ? info.time.replace(/ UTC$/, '') : '–'} />
        {temperature?.ambient != null && <StatCard label="Ambient Temperature" value={temperature.ambient + ' °C'} />}
        {/* SerpentX: full width where the ambient card fills the row before it. */}
        <StatCard
          label="Best share ever"
          wide={temperature?.ambient != null}
          value={
            <span title="The highest difficulty any share of this miner ever reached, over every pool. It is kept through restarts and updates; a factory reset clears it.">
              {fmtDiff(info?.best_ever ?? 0)}
            </span>
          }
        />
      </aside>

      <div class="card pools">
        <div class="ph">
          <div class="k">
            Pools{mode && <span class="pmode"> · {mode}</span>}
          </div>
          <a class="plink" href="#config/pools">Configure</a>
        </div>
        {downText && (
          <p class="pdown" role="alert">
            {downText}
          </p>
        )}
        {loaded && poolCfg.every((meta) => !meta) && (
          <p class="pcdNone">
            No pool is set up yet. <a href="#config/pools">Add one</a> to start mining.
          </p>
        )}
        <div class="pcds">
          {poolCfg.map((meta, slot) => {
            if (!meta) return null;
            const st = poolState(slot);
            const stats = info?.pool_stats?.[slot];
            const fraction = liveFraction(slot);
            const share = shareText(slot);
            const backup = splitting ? meta.weight === 0 : slot > 0;
            const hr = fraction != null && fraction > 0 && info?.hashrate != null ? fmtHr(info.hashrate * fraction) : '—';
            return (
              <div
                class={'pcd ' + st.cls + (backup ? ' backup' : '')}
                key={slot}
                style={{ '--pc': POOL_COLORS[slot] }}
              >
                <div class="pcdHead">
                  <span class="pcdName">Pool {slot + 1}</span>
                  <span class="pcdRole">{roleText(slot)}</span>
                  <span class="ps">
                    <span class="pd" />
                    {st.text}
                  </span>
                </div>
                <div class="pcdUrl" title={meta.sv2 ? 'Stratum V2' : 'Stratum V1'}>
                  {meta.host}:{meta.port} · {meta.sv2 ? 'SV2' : 'SV1'}
                </div>
                <div class="pcdUser" title={meta.user}>
                  {meta.user || '—'}
                </div>
                <div class="pcdHr">{hr}</div>
                {splitting && meta.weight > 0 && (
                  <>
                    <div class="pcdWork" title={share.title}>
                      {share.text}
                    </div>
                    <div class="pcdBar">
                      <span style={{ width: `${Math.min(100, 100 * (fraction ?? 0))}%` }} />
                      <i style={{ left: `${targets[slot]}%` }} title={`Target ${targets[slot]} %`} />
                    </div>
                  </>
                )}
                {st.cls === 'down' && (
                  <div class="pcdWork pcdDown">
                    {splitting ? 'Down: its share is going to the other pools' : 'Down: the miner is on a backup pool'}
                  </div>
                )}
                {backup && st.cls !== 'off' && (
                  <div class="pcdWork">{splitting ? 'Standing by: mines only if every pool with a share is down' : 'Takes over if the pools above go down'}</div>
                )}
                <dl class="pcdStats">
                  <dt title="Since the miner started">Accepted / rejected</dt>
                  <dd>{fmtShares(stats)}</dd>
                  <dt title="The pool's most recent accepted share">Last share</dt>
                  <dd>{stats ? fmtAgo(stats.last_share_s) : '—'}</dd>
                  <dt title="The highest difficulty a share for this pool reached since the miner started. A share at the network difficulty is a block.">
                    Best share
                  </dt>
                  <dd class="pcdBest">{fmtDiff(stats?.best ?? 0)}</dd>
                  <dt title="The share difficulty the pool set">Pool difficulty</dt>
                  <dd>{stats?.difficulty ? stats.difficulty.toLocaleString() : '—'}</dd>
                  <dt title="Connections opened again since boot">Reconnects</dt>
                  <dd>{stats ? stats.reconnects.toLocaleString() : '—'}</dd>
                </dl>
              </div>
            );
          })}
        </div>
      </div>
      {visibleChains(info).length > 0 && (
        <div class="card hbs">
          <div class="ph">
            <div class="k">Hashboards</div>
          </div>
          <div class="htr">
            <span>Chain</span>
            <span>Chips</span>
            <span>Frequency</span>
            <span>Hashrate</span>
            <span>Chip temperatures</span>
            <span>Status</span>
          </div>
          {visibleChains(info).map((chain, _, chains) => {
            const st = chainStatus(chain.state);
            const present = chain.state === 'present';
            const dies = chain.chip_temps_c ?? [];
            // A board that lists no dies falls back to the hottest; one
            // chain is the whole machine, so it shows the machine's reading.
            const hottest = chains.length === 1 ? temperature?.chipMax : chain.hottest_chip_c;
            const temps = dies.some((die) => die != null)
              ? dies.map((die) => (die == null ? '–' : String(die))).join(' · ') + ' °C'
              : hottest != null
                ? hottest + ' °C'
                : '—';
            return (
              <div class={'hb ' + st.cls} key={chain.chain}>
                <span>{chain.chain}</span>
                <span>{present ? chain.chips : '—'}</span>
                <span>{present ? chain.frequency_khz / 1000 + ' MHz' : '—'}</span>
                <span>{present ? fmtHr(chain.hashrate) : '—'}</span>
                <span>{present ? temps : '—'}</span>
                <StatusDot text={st.text} dot={st.dot} />
              </div>
            );
          })}
        </div>
      )}

    </>
  );
}
