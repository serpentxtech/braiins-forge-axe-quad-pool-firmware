# Braiins Forge Axe Quad Pool Firmware

Firmware for the Braiins Forge Axe that mines up to four pools at the
same time. You choose how much of the work each pool gets, and the
dashboard shows each pool's hashrate and shares as it runs.

> **Modified version.** This is the SerpentX fork of the Braiins
> `forge-micro` firmware, changed in December 2026. Every change is listed
> in [`SERPENTX.md`](SERPENTX.md).

## What it adds

- **Two, three or four pools at once.** Pick a mode on the Pools page, then
  set each pool's share with a slider or type a number. "One pool at a time"
  still works the stock way, with the other pools as backups.
- **A card for every pool on the dashboard:** its target and live share,
  hashrate, accepted and rejected shares, difficulty and reconnects, plus a
  line per pool on the hashrate chart.
- **Share changes without dropping connections.** Changing only the shares
  keeps every pool connected. Changing one pool's address reconnects only
  that pool.
- **RGB ring control**, an **error rate** on the dashboard, an opt-in
  **error guard** that steps the clock down when errors climb, a **1250 mV**
  voltage cap, and **voltage regulator protection** and readings.

On a Forge Axe at 875 MHz, every split tested landed within half a point of
its target, with no rejected shares and the same hashrate as one pool.

## Installing

Build the update file with `nix build .#forge-axe-image` (see
[`docs/SETUP.md`](docs/SETUP.md)). Then, on the miner's web page, open
Configuration > System > Firmware update, choose the `.bin` file and upload
it. The miner restarts on the new firmware and keeps its pools, tuning and
network settings.

To go back to the official firmware, upload the official image the same
way. Your settings carry over, except that stock firmware lowers a voltage
above 1200 mV to 1200 mV and does not use pool 4. See "Going back to stock"
in [`SERPENTX.md`](SERPENTX.md) before you do.

## The upstream workspace

The rest of this file is the upstream Braiins README.

Bare-metal Rust miner firmware. The product boards are the Braiins
Forge Miner x4 (`firmware/hashnode`), an RP2350B driving a 4-chip
BM1370 hashboard over Ethernet, and the Forge Axe
(`firmware/forge-axe`), an RP2350B driving the same
hashboard; alongside them the tree carries four evaluation
and adapter boards across three MCU parts — RP2040, RP2350, and
ESP32-S3 — which is what keeps the OS portable rather
than shaped to one part. Each board serves a small HTTP dashboard that
polls `/api/info` and renders uptime, DHCP-assigned IP, current
hashrate from the on-board BM13xx ASIC via the `ubos-mining` driver,
on-board temperature, fan speed and PWM duty, and UTC time via NTP.

### Naming

This repository has two names. On our GitLab instance it is `ubos-main`.
A push mirror publishes it on GitHub as `forge-micro`. Both names are
real, and both name this tree.

No other file names either one. Prose in this tree calls it the firmware
workspace, and calls the private repository that consumes it the internal
repository.

### Start here

Docs live in `docs/`:

- `docs/OVERVIEW.md` -- workspace map, board table, firmware architecture
- `docs/SETUP.md` -- probes, wiring, pinouts, building and flashing
- `docs/BOARDS.md` -- per-board pin assignments, size budget, OTA specifics
- `docs/MINING.md` -- BM1370 hashboard backend: chip serial, PSU, tuning
- `docs/METRICS.md` -- Prometheus exposition, CPU-busy ratio model
- `docs/DEVFEE.md` -- the fee slot: the build switch, the values, the API and the metrics
- `docs/TESTING.md` -- layered test architecture and coverage strategy
- `docs/DEBUGGING.md` -- probe-rs, binary size, stack analysis

## Third-party material

A few files in the tree are third-party material redistributed under
their own licenses, each kept next to its own license text: the IBM
Carbon icon set in `ubos/ubos-webui/web/icons.svg` (Apache-2.0, full
text in
[`ubos/ubos-webui/web/LICENSE-CARBON`](ubos/ubos-webui/web/LICENSE-CARBON)),
the probe-rs udev rules at `assets/69-probe-rs.rules` (GPL-2.0, full
text in [`assets/LICENSE-PROBE-RS`](assets/LICENSE-PROBE-RS)), and the
upstream sources the `patches/` series modify (see
[`patches/README.md`](patches/README.md)).

## License

This program is free software licensed under the terms of the GNU
General Public License, version 3 or (at your option) any later version.
See [`COPYING`](COPYING) for the full text.

One bundled file is licensed differently: `assets/69-probe-rs.rules`
is upstream probe-rs material under the GNU General Public License,
version 2.0 (full text in
[`assets/LICENSE-PROBE-RS`](assets/LICENSE-PROBE-RS)). It is a standalone
configuration file and is not combined with the GPL-3.0-or-later sources.

Braiins Systems s.r.o. reserves the right to license this program, or
any part thereof, under separate terms.

If you want to contribute, read [`CONTRIBUTING.md`](CONTRIBUTING.md)
first. It states what that reservation means for your contribution.
