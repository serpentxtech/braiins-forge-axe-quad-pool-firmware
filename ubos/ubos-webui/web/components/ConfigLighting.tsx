import { useEffect, useState } from 'preact/hooks';
import type { TargetedEvent } from 'preact';
import { getJSON, postJSON } from '../lib/api';
import { errMsg, toast } from '../lib/toast';
import Checkbox from './Checkbox';
import Field from './Field';
import Section from './Section';

// The lighting of the ARGB ring, kept apart from /api/config. The board
// refuses a value out of range with a message, so the fields only bound
// what the browser offers.
type LightingMode = 'Off' | 'Solid' | 'Breathe' | 'Status' | 'Temperature';

interface Lighting {
  mode: LightingMode;
  color: { r: number; g: number; b: number };
  brightness: number;
  period_ds: number;
  share_flash: boolean;
  cool_c: number;
  hot_c: number;
}

const MODES: [LightingMode, string][] = [
  ['Off', 'Off'],
  ['Solid', 'Solid'],
  ['Breathe', 'Breathe'],
  ['Status', 'Status'],
  ['Temperature', 'Temperature'],
];

const MODE_HELP: Record<LightingMode, string> = {
  Off: 'The ring stays dark.',
  Solid: 'The colour, steady.',
  Breathe: 'The colour, rising and falling once per period. The default.',
  Status:
    'The colour, steady, while mining. Breathing blue while waiting for a pool, breathing amber while starting, red when stopped, blinking red at a danger limit. The period sets the breathing.',
  Temperature:
    'Green at the cool point, yellow halfway, red at the hot point, blinking red above it. Follows the hottest chip. Dim white until a chip reports.',
};

const hex = (n: number): string => n.toString(16).padStart(2, '0');
const toHex = ({ r, g, b }: Lighting['color']): string => '#' + hex(r) + hex(g) + hex(b);
const fromHex = (value: string): Lighting['color'] => ({
  r: parseInt(value.slice(1, 3), 16),
  g: parseInt(value.slice(3, 5), 16),
  b: parseInt(value.slice(5, 7), 16),
});

export default function ConfigLighting() {
  const [lighting, setLighting] = useState<Lighting | null>(null);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    getJSON<Lighting>('/api/lighting')
      .then(setLighting)
      .catch((error) => setLoadError('Load failed: ' + errMsg(error)));
  }, []);

  if (loadError) return <div class="msg" style={{ color: 'var(--red)' }}>{loadError}</div>;
  if (!lighting) return <div class="msg">Loading…</div>;

  const set = (patch: Partial<Lighting>) => setLighting({ ...lighting, ...patch });
  const usesColor = lighting.mode === 'Solid' || lighting.mode === 'Breathe' || lighting.mode === 'Status';
  const usesPeriod = lighting.mode === 'Breathe' || lighting.mode === 'Status';
  const usesGradient = lighting.mode === 'Temperature';
  const isOff = lighting.mode === 'Off';

  const save = async (event: TargetedEvent<HTMLFormElement, SubmitEvent>) => {
    event.preventDefault();
    try {
      await postJSON('/api/lighting', {
        ...lighting,
        brightness: Math.round(+lighting.brightness),
        period_ds: Math.round(+lighting.period_ds),
        cool_c: Math.round(+lighting.cool_c),
        hot_c: Math.round(+lighting.hot_c),
      });
      toast.ok('Lighting saved');
    } catch (error) {
      toast.err('Save failed', errMsg(error));
    }
  };

  return (
    <>
      <h2 class="cfgTitle">Lighting</h2>
      <form onSubmit={save}>
        <div class="fldRows">
          <div class="fld">
            <span class="fldText">
              <span class="fldLabel">Mode</span>
              <span class="fldDesc">{MODE_HELP[lighting.mode]}</span>
            </span>
            <span class="fldCtl">
              <div class="seg">
                {MODES.map(([mode, label]) => (
                  <button type="button" class={lighting.mode === mode ? 'active' : ''} onClick={() => set({ mode })}>
                    {label}
                  </button>
                ))}
              </div>
            </span>
          </div>
          <label class={'fld' + (usesColor ? '' : ' off')}>
            <span class="fldText">
              <span class="fldLabel">Colour</span>
              <span class="fldDesc">{toHex(lighting.color)}</span>
            </span>
            <span class="fldCtl">
              <input
                type="color"
                value={toHex(lighting.color)}
                onInput={(e) => set({ color: fromHex(e.currentTarget.value) })}
              />
            </span>
          </label>
          <Field
            label="Brightness"
            desc={isOff ? 'Not used while the mode is Off' : '0 to 100. The default, 38, is what the stock firmware shows.'}
            off={isOff}
            unit="%"
            type="number"
            step="1"
            min={0}
            max={100}
            value={lighting.brightness}
            onInput={(e) => set({ brightness: +e.currentTarget.value })}
          />
          <Field
            label="Breathing period"
            desc={usesPeriod ? '0.5 to 10 seconds per breath' : 'Used in Breathe and Status modes'}
            off={!usesPeriod}
            unit="s"
            type="number"
            step="0.1"
            min={0.5}
            max={10}
            value={lighting.period_ds / 10}
            onInput={(e) => set({ period_ds: Math.round(+e.currentTarget.value * 10) })}
          />
        </div>
        <Section title="Temperature gradient" sep>
          <Field
            label="Green at or below"
            desc={usesGradient ? '20 to 120' : 'Used in Temperature mode'}
            off={!usesGradient}
            unit="°C"
            type="number"
            step="1"
            min={20}
            max={120}
            value={lighting.cool_c}
            onInput={(e) => set({ cool_c: +e.currentTarget.value })}
          />
          <Field
            label="Red at"
            desc={usesGradient ? '20 to 120, above the green point' : 'Used in Temperature mode'}
            off={!usesGradient}
            unit="°C"
            type="number"
            step="1"
            min={20}
            max={120}
            value={lighting.hot_c}
            onInput={(e) => set({ hot_c: +e.currentTarget.value })}
          />
        </Section>
        <Section title="Shares" sep>
          <Checkbox
            label="Flash white on each accepted share"
            checked={lighting.share_flash}
            disabled={isOff}
            onInput={(e) => set({ share_flash: e.currentTarget.checked })}
          />
        </Section>
        <button type="submit">Save</button>
      </form>
    </>
  );
}
