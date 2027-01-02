# SerpentX changes to the Forge Axe firmware

This tree is a modified version of the Braiins `forge-micro` firmware
workspace (published on GitHub as `BraiinsForge/forge-micro`), branched
from commit `4432f6bb`, the source of the `forge-axe-v20261130` release.
It is distributed under the same licence, the GNU General Public License
version 3 or later; see `COPYING`. Every Braiins copyright notice is kept.
Files added here carry a SerpentX copyright notice under the same licence.

The changes were made in December 2026 and January 2027. None of them changes the main
configuration record, which keeps the upstream schema. Their settings sit under storage keys of their
own (0x40, 0x42, 0x43 and 0x44), so stock firmware can be flashed back over the web
UI or USB without losing pools, tuning or network settings. Stock firmware
ignores those keys, and so does its factory reset: a stock factory reset
leaves them stored, and they come back if this build is flashed again.
This build's own factory reset clears them.

## What changed

1. **RGB ring control.** A Lighting tab under Configuration sets the 16-LED
   ARGB ring. The modes are off, solid, breathe, mining status and chip
   temperature. You can also set the colour, brightness, breathing period,
   the temperature gradient, and an optional white flash for each accepted
   share. The default matches stock: orange, breathing.
   - Code: `ubos/ubos-config/src/lighting.rs`, `ubos/ubos-led/src/lighting.rs`,
     `firmware/forge-axe/src/rgb.rs`, `/api/lighting`.
2. **Error rate on the dashboard.** The firmware compares valid shares with the
   work the chips should do at their clock (frequency x cores x chips) over a
   rolling ten-minute window. The dashboard shows the result next to the
   expected hashrate. The hashrate counts valid shares only, so it tracks the
   clock even while a chip returns garbage. The error rate shows that loss.
   The window holds only time at one steady clock with pool work, so the
   ramp after boot and a retune are left out.
   - Code: `ubos/ubos-api/src/error_rate.rs`, `/api/info`, `/api/system/info`.
   The dashboard sidebar was also reworked: hashrate against expected,
   efficiency in J/TH, every chip's temperature, and the PSU temperature,
   with `/api/info` adding `chip_temps_c` per chain, `psu_temp_c` and
   `pool_stats` (accepted and rejected submits, difficulty and reconnects
   per pool, shown in the Pools table).
3. **Error guard (off by default).** When the error rate stays over a limit for
   two full ten-minute windows in a row, the guard lowers the saved frequency
   of a fixed tuning by one step and records the step in the event log. It
   never goes below its floor, and never more than four steps below the value
   the operator saved. After six clean windows in a row (an hour at or under
   half the limit) it steps back up, never above the operator's value; a step
   up that has to come back down doubles that wait, up to eight hours. A rate
   of 20 % or more (or twice the limit, if that is higher) is read as a fault,
   such as a chip that stopped answering, and leaves the clock alone with one
   event-log entry. Where the guard stepped from is kept in its own record
   (key `0x43`), so a reboot does not take a lowered clock as the operator's
   value; any tuning change the operator saves clears it. Time without pool work is left out of the
   windows, so a pool outage never counts as error. A step does not reconnect
   the pools, is logged only once the config task has applied it, and never
   changes the voltage or a power tuning.
   - Code: `ubos/ubos-config/src/error_guard.rs`, `ubos/ubos-api/src/error_rate.rs`,
     `/api/error-guard`.

4. **Voltage cap raised to 1250 mV.** The board capped the core rail at
   1200 mV. The cap is now 1250 mV, the per-chip ceiling this firmware sets
   for the BM1370. That is a firmware limit, not a datasheet figure. With
   good cooling the chips run cold enough that 1200 mV limited the clock
   before heat did. The TPS53647 VOUT_MAX follows the same value, so the
   regulator still enforces the cap. The tuner also opens the cores at this
   voltage on boot, at the lowest clock, before it ramps to the saved
   setting.
   - Code: `ubos/ubos-asic/src/board.rs` (`FORGE_AXE_HASHBOARD`).
   - Item 5 adds the regulator protection that running above 1200 mV needs.
5. **Regulator protection.** Upstream never acted on the PSU (regulator)
   temperature or on a regulator fault: a regulator that latched its rail off
   left the miner at zero hashrate with no recovery. On the Forge Axe, judged
   against the TMP102 beside the TPS53647:
   - from 80 C the fan runs at 100 %, until the reading is back under 75 C;
   - at 90 C on two readings in a row, mining halts with the rail off, and
     resumes by itself once a fresh reading is at or under 75 C;
   - a fault the regulator raises (over-current, over-temperature, over- or
     under-voltage) halts mining for 60 s, then the rail comes back through a
     fresh bring-up, which clears the latched fault. A fault still there
     after the bring-up counts again. Three faults inside an hour keep it
     halted until the operator clears the halt. The regulator's own
     over-temperature warning (95 C) counts as a fault.
   The limits are fixed for the board, not stored, so the main record keeps
   the upstream schema.
   - Code: `ubos/ubos-thermal/src/psu_guard.rs`, `ubos/ubos-thermal/src/danger.rs`,
     `ubos/ubos-cooling/src/lib.rs`, `firmware/forge-axe/src/main.rs`.
6. **Regulator readings.** The TPS53647 is now also read for its input
   voltage and current, its output current and its own temperature. They are
   on `:8081/metrics` (`psu_voltage_volts{type="input"}`,
   `psu_current_amperes{type="input"|"output"}`, `vrm_temperature_celsius`),
   in `/api/info` (`psu_input_mv`, `psu_input_ma`, `psu_output_ma`,
   `vrm_temp_c`) and on the dashboard. The input voltage under load, against
   the supply's own voltage, shows the loss in the input connector.
   - Code: `ubos/ubos-psu/src/{psu,supply,tps53647,forge_axe,gated}.rs`.
7. **Mine up to four pools at once.** The Pools page starts with the
   question of how to use the pools: "One pool at a time" (failover, as
   stock), "Dual pool", "Three pools" or "Four pools". Each pool is a card
   with labelled fields and hints. A pool that mines in a split has a slider
   and a box to type its share in; moving one moves the others, so the shares
   always add up to 100 %, and none goes below 1 %. Other pools are backups,
   mined only while no pool with a share has work. Arrows change the order,
   a bar shows the split, and Save says what is missing before it sends
   anything. The dashboard has a card per pool, like the board's own stats:
   its hashrate, its part of the chip work over the last five minutes against
   its target, accepted and rejected shares, difficulty and reconnects. The
   hashrate chart draws a line per pool under the total. `/api/info` has a
   `work` counter per pool (the chip work it was given).
   Pool 4 is kept in a record of its own (storage key `0x44`) beside the stock
   list of three, and runs in the session slot a dev-fee build gives the fee
   pool, which this board does not run. Stock firmware resets the whole config
   when it meets a list longer than three, so the list itself never grows.
   `GET /api/config` serves pool 4 as `extra_pool` and `POST` takes it there.
   Upstream already ran a session per pool and a weighted scheduler, but on
   this board the split never reached the chips: the web UI never sent a
   weight, and the Forge Axe firmware never started the task that hands the
   saved weights to the chain's scheduler, so every pool list mined as plain
   failover. Both are fixed. Three scheduler
   changes make the split hold on this board:
   - A pool that is down no longer pulls the others toward an even split, and
     is not repaid with a burst of work when it comes back.
   - The credit clamp spans about 20 work ticks instead of under one, so a
     small share stays accurate at this board's 6 to 7.5 TH/s (90/10 was
     delivered as 89/11).
   - Weights are scaled to a sum of 1000, so any weight the config allows is
     safe.
   Saving a new share no longer reconnects the pools: a session restarts only
   when its host, port, worker, password or protocol changed.
   - Code: `ubos/ubos-mining/src/{scheduler,serial}.rs`,
     `ubos/ubos-config/src/pool.rs`, `ubos/ubos-config/src/tests/pool_endpoint.rs`
     (new), `ubos/ubos-config/src/extra_pool.rs` and its tests (new),
     `ubos/ubos-config/src/{lib,message,preview}.rs`,
     `ubos/ubos-api/src/rest.rs` (and its `GET /api/config` buffer, 3072 to
     3584 bytes), `ubos/ubos-firmware/src/stratum.rs`,
     `ubos/ubos-webui/web/lib/split.ts` (new),
     `ubos/ubos-webui/web/components/{Config,ConfigPools,Dashboard}.tsx`,
     `ubos/ubos-webui/web/lib/store.ts`, `firmware/forge-axe/src/main.rs`.

8. **Clearer dashboard and settings.** Each pool card says Mining, Connected,
   Standing by or Down, from the saved split and the pool's link, so it no
   longer flickers. A pool meant to be mining that goes down turns red, and a
   line above the cards names it. The cards and the chart read one
   five-minute share window; until it fills, they show each pool's part of
   the work since boot, so nothing reads blank after a page load. The pool
   cards sit above the hashboards table. The charts scale so the readings
   use most of the height, label gridlines between the ends, use larger axis
   text, and park the hover box on the far side of the cursor. On the Pools
   page, the split shows roughly what hashrate each pool gets, a share under
   5 % carries a warning, and changing mode keeps the split already set.
   The stock Temperature, Mining and System pages gained help text only: what
   the danger thresholds do, that a fixed fan does not react to heat, a
   caution and the default on voltage, and what a factory reset erases.
   "Cooldown threshold" reads "Resume mining below" and "PID follows" reads
   "Fan follows". A `.gitattributes` keeps text files LF.
   - Code: `ubos/ubos-webui/web/lib/{split,store}.ts`,
     `ubos/ubos-webui/web/components/{Chart,ConfigMining,ConfigPools,ConfigSystem,ConfigThermal,Dashboard}.tsx`,
     `ubos/ubos-webui/web/styles/index.css`, `.gitattributes` (new).

9. **Best share, last share and friendlier settings.** Each pool card shows
   its best share since boot (the highest difficulty any chip share for that
   pool reached, worked out over the whole range so a share past 4.29
   billion still counts) and how long ago the pool last accepted a share.
   `/api/info` carries both per pool as `best` and `last_share_s`, and its
   body buffer grew from 3072 to 3584 bytes. The Pools page has a save bar
   that says what saving will do ("Saving reconnects Pool 4", "Saving keeps
   every pool connected"), an Undo after removing a pool, a Show button on
   the password, and "Use as backup only" in place of "Make it a backup".
   The System page and the footer name the release (`web/lib/release.ts`).
   The Error guard page explains itself in three points, greyed fields on
   Error guard and Lighting say why they are greyed, and the Network page
   explains DHCP and what Apply does. The dashboard gzip budget is 40 KiB.
   - Code: `ubos/mining-protocol/src/hashing.rs` and its tests,
     `ubos/stratum-client/src/metrics.rs` and `src/tests/state.rs`,
     `ubos/ubos-mining/src/serial.rs`, `ubos/ubos-api/src/{rest,schema/info}.rs`,
     `ubos/ubos-api/src/tests/rest.rs`, `ubos/ubos-api/openapi.json`,
     `ubos/ubos-webui/web/lib/{split,types,api,release}.ts` (`release.ts` new),
     `ubos/ubos-webui/web/{app,components/ConfigPools,components/Dashboard,components/ConfigSystem,components/ConfigGuard,components/ConfigLighting,components/ConfigNetwork}.tsx`,
     `ubos/ubos-webui/src/tests/dashboard.rs`, `ubos/ubos-webui/dev/mock.ts`.

10. **Best share ever, and tidier pool saves.** The dashboard shows the best
    share the miner ever found, over every pool, kept through restarts and
    updates. It is stored under key 0x45, which stock firmware ignores, and
    only when it is beaten, so the flash sees a few tens of writes a year.
    The miner checks every 15 seconds, so a power cut can lose a record
    found in the last 15. A factory reset clears it. `/api/info` carries it
    as `best_ever`. A Pools save now stores pool 4 ahead of the other three
    and tells the sessions and the split once, so they read all four
    together, and boot loads pool 4 before anything reads the pool list. A
    stored pool 4 that cannot be read is logged, and a build whose fee pool
    holds the fourth seat no longer stores one.
   - Code: `ubos/ubos-config/src/best_share.rs` and its tests (new),
     `ubos/ubos-config/src/{lib,message,preview,extra_pool}.rs`,
     `ubos/ubos-config/src/tests/preview.rs`,
     `ubos/stratum-client/src/metrics.rs`,
     `ubos/ubos-api/src/{error_rate,rest,schema/info}.rs`,
     `ubos/ubos-webui/web/components/{Dashboard,ConfigSystem}.tsx`.
11. **Truer pool status.** The line over the pool cards says the work moved to
    another pool only when it did, names the backup being mined, and says so
    when no pool is mining. A backup that takes over from a whole split reads
    Mining. The Pools page refuses an address with a space in it, and moving
    or removing a pool hides a password that was shown.
   - Code: `ubos/ubos-webui/web/lib/split.ts`,
     `ubos/ubos-webui/web/components/{ConfigPools,Dashboard}.tsx`.

12. **Fixes taken from Braiins.** These are Braiins' own work, written by
    Martin Hrůza and Jan Krejčí for `forge-micro` after the release this
    tree branched from. They are copied here with their tests. Only small
    parts were adapted to fit this older base.
   - A reply to a `.local` name lookup no longer holds up the rest of the
     board, and the name is announced twice, as the standard asks
     (`89ae45d2`, `6672183a`).
   - The automatic fan control starts clean after the fan was held at a
     fixed speed (`5fd37e09`).
   - A regulator that fails to start has its power switched off, where it
     used to stay enabled (`148422fe`, `e3598382`, `8526d4bb`).
   - A dead temperature sensor is reported as a fault. It used to read as a
     cold board, with the fan at its minimum (`8ca417e1`, `3ea4b2c2`,
     `502f465e`, `7f3dea9f`, `5379ae65`).
   - Stratum V1 reads long subscribe replies in full, never sends a share cut
     short, and ends a session whose extranonce it cannot use (`b4a5030d`,
     `bc095fbc`, `1fc2fb8f`, `d96fcbaa`).
   - A lost IP address is logged and no longer shown as current
     (`09464325`).
   - Code: `ubos/ubos-mdns`, `ubos/ubos-cooling`, `ubos/ubos-psu/src/gated.rs`,
     `ubos/ubos-temperature`, `ubos/stratum-v1`,
     `ubos/mining-protocol/src/error.rs`, `ubos/ubos-net`.
13. **The .local name follows an address change.** When the board's IP
    address changed while it was running, its `.local` name kept pointing to
    the old address until a reboot. The board now checks its address every
    two seconds and announces the new one. This is a SerpentX change, also
    offered to Braiins as `forge-micro` pull request 3.
   - Code: `ubos/ubos-mdns/src/responder.rs` and its tests.

Per-chip clock trims were tried and removed before release. The reason given
at the time was that the four chips sit in four series voltage domains. That
was wrong: the board is one parallel domain (`num_voltage_domains: 1`), so
all four chips see the same voltage and a trim does not move voltage between
them. Trims may come back in a later version.

Modified upstream files: `README.md`, `Cargo.lock`, `firmware/forge-axe/Cargo.toml`,
`firmware/forge-axe/src/main.rs`, `firmware/forge-axe/src/rgb.rs`,
`nix/checks.nix` (adds the `ubos-led` host test row),
`ubos/ubos-api/openapi.json`, `ubos/ubos-api/src/schema/info.rs`,
`ubos/ubos-api/src/tests/rest.rs`, `ubos/ubos-asic/src/board.rs`,
`ubos/ubos-asic/src/tests/board.rs`, `ubos/ubos-machine/src/machine.rs`,
`ubos/ubos-machine/src/tests/machine.rs`, `ubos/ubos-psu/src/tests/tps53647.rs`, `ubos/ubos-api/src/{lib,rest,system}.rs`,
`ubos/ubos-api/src/schema/{info,system_info}.rs`,
`ubos/ubos-api/src/tests/{openapi,rest,system}.rs`,
`ubos/ubos-config/src/{lib,message,preview}.rs`, `ubos/ubos-led/src/lib.rs`,
`ubos/ubos-thermal/src/lib.rs` (per-chip and PSU readings, the regulator
guard), `ubos/ubos-thermal/src/danger.rs`, `ubos/ubos-thermal/Cargo.toml`,
`ubos/ubos-cooling/src/lib.rs`, `ubos/ubos-config/src/{error_guard,message,preview}.rs`,
`ubos/ubos-psu/src/{lib,psu,supply,tps53647,forge_axe,gated}.rs`,
`ubos/stratum-client/src/metrics.rs` (per-pool counters, best and last share),
`ubos/stratum-client/src/tests/state.rs`, `ubos/mining-protocol/src/hashing.rs`
and `src/tests/hashing.rs` (share difficulty), `ubos/ubos-webui/web/app.tsx`,
`ubos/ubos-webui/web/lib/api.ts`,
`ubos/ubos-webui/dev/mock.ts`, `ubos/ubos-webui/src/tests/dashboard.rs`
(gzip budget 28 KiB to 40 KiB),
`ubos/ubos-webui/web/components/{Chart,Config,ConfigMining,ConfigNetwork,ConfigPools,ConfigSystem,ConfigThermal,Dashboard}.tsx`,
`ubos/ubos-webui/web/lib/{types,store}.ts`, `ubos/ubos-webui/web/styles/index.css`,
`ubos/ubos-config/src/tests/{fee_slot,preview,validation}.rs`,
`ubos/ubos-mining/src/{scheduler,serial}.rs`,
`ubos/ubos-mining/src/tests/scheduler.rs`, `ubos/ubos-config/src/pool.rs`,
`ubos/ubos-firmware/src/stratum.rs`.

Also modified, for item 12: `docs/NET_ADDRESS_OWNERSHIP.md`,
`ubos/mining-protocol/src/error.rs`, `ubos/stratum-v1/src/{client,state}.rs`,
`ubos/stratum-v1/src/tests/client.rs`, `ubos/ubos-cooling/src/{lib,pid}.rs`,
`ubos/ubos-cooling/src/tests/pid.rs`, `ubos/ubos-mdns/Cargo.toml`,
`ubos/ubos-mdns/src/responder.rs`, `ubos/ubos-net/src/{lib,net}.rs`,
`ubos/ubos-psu/src/gated.rs`, `ubos/ubos-temperature/Cargo.toml`,
`ubos/ubos-temperature/src/{lib,lm75a,tmp102}.rs` and
`ubos/ubos-temperature/src/tests/{lib,lm75a,tmp102}.rs`. The new files
`ubos/ubos-net/src/tests/net.rs` and `ubos/ubos-psu/src/tests/gated.rs` are
Braiins' and keep their notice. Item 13 also changes
`ubos/ubos-mdns/src/tests/responder.rs`.

## Building

As upstream: `nix build .#forge-axe-image` for the web-UI update file and
`nix build .#forge-axe-uf2` for USB. See `docs/SETUP.md`.

## Going back to stock

Upload the official `forge-axe-v20261130` image under
Configuration > System > Firmware, or hold BOOT, tap RESET and copy the
official `.uf2` to the drive that appears. The RP2350 boot ROM cannot be
overwritten, so the USB path always works.

Stock firmware mines one pool at a time on this board: pool 1, with pools 2
and 3 as backups. The shares of pools 1 to 3 stay in the config unread, so
the split is back with this firmware, unless you save the stock Pools page,
which clears them. Stock never reads pool 4. Pool 4 stays stored while stock runs, and
comes back with this firmware. If only one pool has a share by then, the
board mines one pool at a time, in list order, with pool 4 last.

Stock firmware caps the rail at 1200 mV. A saved voltage above that is
clamped to 1200 mV on stock, so set the clock to one that is stable at
1200 mV before going back.
