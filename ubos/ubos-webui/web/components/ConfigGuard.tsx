import { useEffect, useState } from 'preact/hooks';
import type { TargetedEvent } from 'preact';
import { getJSON, postJSON } from '../lib/api';
import { errMsg, toast } from '../lib/toast';
import Checkbox from './Checkbox';
import Field from './Field';

// The error guard, kept apart from /api/config. Over a full ten-minute
// window above the limit, it lowers the saved frequency of a fixed
// tuning by one step, never below the floor, and writes the step to the
// event log. It never raises the frequency or touches the voltage.
interface ErrorGuard {
  enabled: boolean;
  limit_tenths: number;
  step_mhz: number;
  floor_mhz: number;
}

export default function ConfigGuard() {
  const [guard, setGuard] = useState<ErrorGuard | null>(null);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    getJSON<ErrorGuard>('/api/error-guard')
      .then(setGuard)
      .catch((error) => setLoadError('Load failed: ' + errMsg(error)));
  }, []);

  if (loadError) return <div class="msg" style={{ color: 'var(--red)' }}>{loadError}</div>;
  if (!guard) return <div class="msg">Loading…</div>;

  const set = (patch: Partial<ErrorGuard>) => setGuard({ ...guard, ...patch });

  const save = async (event: TargetedEvent<HTMLFormElement, SubmitEvent>) => {
    event.preventDefault();
    try {
      await postJSON('/api/error-guard', {
        enabled: guard.enabled,
        limit_tenths: Math.round(+guard.limit_tenths),
        step_mhz: Math.round(+guard.step_mhz),
        floor_mhz: Math.round(+guard.floor_mhz),
      });
      toast.ok('Error guard saved');
    } catch (error) {
      toast.err('Save failed', errMsg(error));
    }
  };

  return (
    <>
      <h2 class="cfgTitle">Error guard</h2>
      <div class="msg">
        <ul class="guardList">
          <li>
            <b>When:</b> the dashboard error rate stays over the limit for a full ten-minute window.
          </li>
          <li>
            <b>What it does:</b> lowers the saved frequency of a fixed tuning by one step and records it in the event
            log, then waits another full window before the next step.
          </li>
          <li>
            <b>What it never does:</b> go below the floor, raise the frequency back up, or change the voltage or a power
            tuning. To go back up, set the frequency yourself on the Mining page.
          </li>
        </ul>
      </div>
      <form onSubmit={save}>
        <div class="fldRows">
          <Checkbox
            label="Step the frequency down when the error rate is over the limit"
            checked={guard.enabled}
            onInput={(e) => set({ enabled: e.currentTarget.checked })}
          />
          <Field
            label="Error limit"
            desc={guard.enabled ? '1 to 50 % over ten minutes' : 'Turn the guard on to change this. 1 to 50 % over ten minutes'}
            off={!guard.enabled}
            unit="%"
            type="number"
            step="0.1"
            min={1}
            max={50}
            value={guard.limit_tenths / 10}
            onInput={(e) => set({ limit_tenths: Math.round(+e.currentTarget.value * 10) })}
          />
          <Field
            label="Step"
            desc={guard.enabled ? '5 to 100 MHz per step' : 'Turn the guard on to change this. 5 to 100 MHz per step'}
            off={!guard.enabled}
            unit="MHz"
            type="number"
            step="1"
            min={5}
            max={100}
            value={guard.step_mhz}
            onInput={(e) => set({ step_mhz: +e.currentTarget.value })}
          />
          <Field
            label="Floor"
            desc={
              guard.enabled
                ? '250 to 1000 MHz; the guard stops here'
                : 'Turn the guard on to change this. 250 to 1000 MHz; the guard stops here'
            }
            off={!guard.enabled}
            unit="MHz"
            type="number"
            step="1"
            min={250}
            max={1000}
            value={guard.floor_mhz}
            onInput={(e) => set({ floor_mhz: +e.currentTarget.value })}
          />
        </div>
        <button type="submit">Save</button>
      </form>
    </>
  );
}
