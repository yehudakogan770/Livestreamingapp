// MIDI learn on the screen (play/midiLearn.ts does the mapping):
// - Right-click any control that can be learned (marked data-learn="…"):
//   the next knob, slider, pad or button moved on a MIDI device drives it.
// - Learn (the bar along the top): every learnable control is outlined;
//   click one, then move the device's control. Mapped ones are outlined solid.
// - The Mappings panel lists every mapping by device, with how each reads
//   its control (absolute or an encoder; while held or toggle), soft
//   takeover, remove, clear and undo.

import { useEffect, useSyncExternalStore } from 'react';
import { midiMap, targetName, learnTarget } from '../play/learnTargets';
import { BUTTON_MODE_NAMES, KNOB_MODES, KNOB_MODE_NAMES, controlName, type ButtonMode, type KnobMode, type Mapping } from '../play/midiLearn';
import { connectMidi, midi } from '../play/input';
import { Dialog } from './Dialog';
import { openDialog } from './dialogs';
import { toast } from '../store/state';
import './midiLearn.css';

const sub = (l: () => void) => midiMap.subscribe(l);
const snap = () => midiMap.snapshot();

export function useMidiMap() {
  useSyncExternalStore(sub, snap, snap);
  return midiMap;
}

/** Start learning `target` (asking for MIDI first when it isn't connected yet). */
export function learnControl(target: string) {
  if (!learnTarget(target)) return;
  if (midi().status !== 'on') void connectMidi();
  midiMap.learn(target);
}

/** Turn Learn on or off. */
export function toggleLearnMode() {
  const on = !midiMap.learnMode;
  if (on && midi().status !== 'on') void connectMidi();
  midiMap.setLearnMode(on);
}

function learnIdOf(el: EventTarget | null): string | null {
  const hit = el instanceof Element ? el.closest<HTMLElement>('[data-learn]') : null;
  return hit?.dataset.learn ?? null;
}

/** Marks what is mapped, while Learn is on. */
function markMapped() {
  for (const el of document.querySelectorAll<HTMLElement>('[data-learn]')) {
    const id = el.dataset.learn!;
    el.toggleAttribute('data-learn-mapped', midiMap.mapped(id));
    el.toggleAttribute('data-learn-waiting', midiMap.learning === id);
  }
}

/** The Learn bar and the right-click that learns (mounted once, in App). */
export function MidiLearnLayer() {
  const map = useMidiMap();
  const on = map.learnMode || map.learning !== null;

  useEffect(() => {
    const context = (e: MouseEvent) => {
      const id = learnIdOf(e.target);
      if (!id || !learnTarget(id)) return;
      e.preventDefault();
      learnControl(id);
    };
    document.addEventListener('contextmenu', context, true);
    return () => document.removeEventListener('contextmenu', context, true);
  }, []);

  // While Learn is on, a click on a control chooses it instead of using it.
  useEffect(() => {
    if (!map.learnMode) return;
    const stop = (e: Event) => {
      const id = learnIdOf(e.target);
      if (!id) return;
      if (e instanceof PointerEvent && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.type === 'click') learnControl(id);
    };
    const kinds = ['pointerdown', 'mousedown', 'click', 'input', 'change'] as const;
    for (const k of kinds) document.addEventListener(k, stop, true);
    return () => {
      for (const k of kinds) document.removeEventListener(k, stop, true);
    };
  }, [map.learnMode]);

  useEffect(() => {
    document.body.classList.toggle('midi-learning', map.learnMode);
    if (!on) {
      for (const el of document.querySelectorAll('[data-learn-mapped], [data-learn-waiting]')) {
        el.removeAttribute('data-learn-mapped');
        el.removeAttribute('data-learn-waiting');
      }
      return;
    }
    markMapped();
    // Screens change under the bar (a tab opened): keep the marks up to date.
    const t = setInterval(markMapped, 400);
    return () => clearInterval(t);
  });
  useEffect(() => () => document.body.classList.remove('midi-learning'), []);

  // A control learned: say what it drives.
  useEffect(() => {
    let before = midiMap.mappings().length;
    return midiMap.subscribe(() => {
      const list = midiMap.mappings();
      if (list.length > before && !midiMap.learning) {
        const m = list[list.length - 1]!;
        toast(`${controlName(m)} now drives ${targetName(m.target)}.`);
      }
      before = list.length;
    });
  }, []);

  if (!on) return null;
  const waiting = map.learning ? targetName(map.learning) : null;
  const status = midi().status;
  return (
    <div className="mlearn" role="status">
      <strong>MIDI learn</strong>
      <span className="mlearn__text">
        {status !== 'on'
          ? 'Connect a MIDI device (and allow MIDI for this site) to learn its controls.'
          : waiting
            ? `${waiting}: move a knob, slider, pad or button on your MIDI device…`
            : 'Click a control outlined on the screen, then move a knob, slider, pad or button on your MIDI device. Right-click also learns.'}
      </span>
      {waiting && (
        <button className="btn btn--small" onClick={() => midiMap.learn(null)}>
          Cancel
        </button>
      )}
      <button className="btn btn--small" onClick={() => openDialog({ kind: 'midi-mappings' })}>
        Mappings ({map.mappings().length})
      </button>
      <button className="btn btn--small btn--primary" onClick={() => midiMap.setLearnMode(false)}>
        Done
      </button>
    </div>
  );
}

function MappingRow({ m }: { m: Mapping }) {
  const t = learnTarget(m.target);
  return (
    <tr>
      <td>{controlName(m)}</td>
      <td className="mmap__target">{targetName(m.target)}</td>
      <td>
        {m.mode !== undefined || t?.kind === 'knob' ? (
          <select
            className="input"
            aria-label={`How ${controlName(m)} is read`}
            value={m.mode ?? 'absolute'}
            onChange={(e) => midiMap.update(m.id, { mode: e.target.value as KnobMode })}
          >
            {KNOB_MODES.map((k) => (
              <option key={k} value={k}>
                {KNOB_MODE_NAMES[k]}
              </option>
            ))}
          </select>
        ) : m.button !== undefined ? (
          <select
            className="input"
            aria-label={`How ${controlName(m)} works`}
            value={m.button}
            onChange={(e) => midiMap.update(m.id, { button: e.target.value as ButtonMode })}
          >
            {(Object.keys(BUTTON_MODE_NAMES) as ButtonMode[]).map((k) => (
              <option key={k} value={k}>
                {BUTTON_MODE_NAMES[k]}
              </option>
            ))}
          </select>
        ) : (
          <span className="hint">Press</span>
        )}
      </td>
      <td>
        <button className="btn btn--small btn--ghost" aria-label={`Remove ${controlName(m)}`} onClick={() => midiMap.remove(m.id)}>
          Remove
        </button>
      </td>
    </tr>
  );
}

/** The Mappings panel. */
export function MidiMappings({ onClose }: { onClose: () => void }) {
  const map = useMidiMap();
  const list = map.mappings();
  const devices = [...new Set(list.map((m) => m.device))];
  return (
    <Dialog label="MIDI mappings" onClose={onClose} className="dialog mmap">
      <h2>MIDI mappings</h2>
      {list.length === 0 ? (
        <p>None yet. Turn on Learn, click a control (or right-click it), then move a knob, slider, pad or button on your MIDI device.</p>
      ) : (
        <div className="mmap__list">
          {devices.map((d) => (
            <section key={d} className="mmap__device" aria-label={d || 'MIDI device'}>
              <div className="mmap__head">
                <h3>{d || 'MIDI device'}</h3>
                <button className="btn btn--small btn--ghost" onClick={() => map.clear(d)}>
                  Clear
                </button>
              </div>
              <table className="mmap__table">
                <tbody>
                  {list
                    .filter((m) => m.device === d)
                    .map((m) => (
                      <MappingRow key={m.id} m={m} />
                    ))}
                </tbody>
              </table>
            </section>
          ))}
        </div>
      )}
      <label className="mmap__check">
        <input type="checkbox" checked={map.takeover()} onChange={(e) => map.setTakeover(e.target.checked)} />
        <span>Soft takeover: a knob takes over only once it reaches the value on the screen (nothing jumps)</span>
      </label>
      <div className="dialog__foot">
        <button className="btn" disabled={!map.canRestore()} onClick={() => map.restore()}>
          Undo remove
        </button>
        <button className="btn" disabled={!list.length} onClick={() => map.clear()}>
          Clear all
        </button>
        <button
          className="btn"
          aria-pressed={map.learnMode}
          onClick={() => {
            if (!map.learnMode) toggleLearnMode();
            onClose();
          }}
        >
          Learn
        </button>
        <button className="btn btn--primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Dialog>
  );
}
