// The keyboard over MIDI: which MIDI output, play the parts on the keyboard's
// own voices, and send the tempo (MIDI clock). For the More sheet. Nothing is
// shown where the browser has no Web MIDI (Safari, Firefox on some systems).

import { useEffect, useSyncExternalStore } from 'react';
import { midiOut, midiSupported } from '../play/midiOut';

const subscribe = (l: () => void) => midiOut.subscribe(l);
const snapshot = () => midiOut.state();

export function MidiOutSettings() {
  const supported = midiSupported();
  const st = useSyncExternalStore(subscribe, snapshot, snapshot);
  useEffect(() => {
    if (supported) void midiOut.connect();
  }, [supported]);
  if (!supported) return null;
  const { settings } = st;
  // The chosen output stays listed while it is unplugged, so the choice isn't lost.
  const names = settings.output && !st.outputs.includes(settings.output) ? [...st.outputs, settings.output] : st.outputs;
  const off = !st.connected;
  return (
    <section className="midiout" aria-label="Keyboard over MIDI">
      <label className="field">
        <span>Keyboard over MIDI</span>
        <select className="input" value={settings.output} disabled={!st.ready} onChange={(e) => midiOut.choose(e.target.value)}>
          <option value="">Not connected</option>
          {names.map((n) => (
            <option key={n} value={n}>
              {n}
              {n === settings.output && !st.outputs.includes(n) ? ' (unplugged)' : ''}
            </option>
          ))}
        </select>
      </label>
      {st.denied && <p className="midiout__note">MIDI was not allowed for this site. Allow it in the browser's site settings, then open this again.</p>}
      {st.ready && !st.outputs.length && <p className="midiout__note">No MIDI device found. Connect the keyboard's USB TO HOST port to this device with a USB cable.</p>}
      <label className="midiout__check">
        <input type="checkbox" checked={settings.playThrough} disabled={off} onChange={(e) => midiOut.update({ playThrough: e.target.checked })} />
        <span>Play through the keyboard</span>
      </label>
      <label className="midiout__check">
        <input type="checkbox" checked={settings.alsoLocal} disabled={off} onChange={(e) => midiOut.update({ alsoLocal: e.target.checked })} />
        <span>Lumora's sound as well</span>
      </label>
      <label className="midiout__check">
        <input type="checkbox" checked={settings.sendClock} disabled={off} onChange={(e) => midiOut.update({ sendClock: e.target.checked })} />
        <span>Send the tempo (MIDI clock, Start and Stop)</span>
      </label>
      <p className="midiout__note">
        Parts play on channels 9 to 16, as in the saved style, with the keyboard's own voices. Parts set to a voice from "On my keyboard" always play there when it is
        connected.
      </p>
    </section>
  );
}
