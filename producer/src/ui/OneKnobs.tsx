// One Knob effects on a part (Mix page, a part's One Knob tab): Punch,
// Warmth, Space, Pump, Air, Lo-fi, Crush and Squash, each one knob that moves
// several of the mixer's effects at once (audio/oneKnob.ts). They sit on top
// of the part's own settings, which stay as they are. Each knob can be
// MIDI-learned (right-click it, or MIDI learn on).

import type { Track } from '../model';
import { ONE_KNOBS, ONE_KNOB_INFO, knobsActive, knobsOf, setKnob } from '../audio/oneKnob';
import { setTrack } from '../store/state';
import { Knob, type KnobSpec } from './mixerControls';
import { openDialog } from './dialogs';
import './describeFx.css';

const SPEC: KnobSpec = { min: 0, max: 1, def: 0, fmt: (v) => `${Math.round(v * 100)}%` };

export function OneKnobPanel({ track, color }: { track: Track; color: string }) {
  const knobs = knobsOf(track.fx);
  const on = knobsActive(track.fx);
  return (
    <div className="mxr-fx mxr-oneknob">
      <div className="mxr-fx__side">
        <button
          className="btn btn--small"
          disabled={!on}
          title="Every One Knob back to 0 (the part’s own effects stay)"
          onClick={() => setTrack(track.id, { fx: ONE_KNOBS.reduce((fx, id) => setKnob(fx, id, 0), track.fx) })}
        >
          Reset
        </button>
        <button
          className="btn btn--small"
          title={`Type the sound you want (“wide shimmering reverb”, “crunchy lo-fi”) and get the effects on ${track.name}`}
          onClick={() => openDialog({ kind: 'fx-words', target: track.id })}
        >
          Describe…
        </button>
      </div>
      <p className="hint mxr-fx__about">Each knob moves several effects at once, over this part’s own settings. Right-click one to map it to a MIDI knob.</p>
      <div className="mxr-knobs">
        {[ONE_KNOBS.slice(0, 4), ONE_KNOBS.slice(4)].map((group, g) => (
          <div key={g} className="mxr-knobs__group" role="group" aria-label={g ? 'One Knob effects: tone' : 'One Knob effects: dynamics and space'}>
            {group.map((id) => (
              <div key={id} className="mxr-oneknob__knob" data-learn={`knob.${track.part}.${id}`} title={ONE_KNOB_INFO[id].about}>
                <Knob
                  label={ONE_KNOB_INFO[id].name}
                  value={knobs[id] ?? 0}
                  spec={SPEC}
                  color={color}
                  onChange={(v) => setTrack(track.id, { fx: setKnob(track.fx, id, v) }, `knob-${track.id}-${id}`)}
                />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
