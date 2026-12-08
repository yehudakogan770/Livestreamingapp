// "On my keyboard": voices of the keyboard itself (Expansion voices too) by
// their bank and voice numbers, named and kept in a list. A part set to one
// plays on the keyboard over MIDI and is saved into the style with those
// numbers. Learn fills the numbers from the voice chosen on the keyboard.

import { useEffect, useRef, useState } from 'react';
import { VOICE_KINDS, keyboardVoiceNumbers, parseKeyboardVoice, type KeyboardVoiceRef } from '../audio/keyboardVoice';
import type { SoundCategory } from '../audio/types';
import { removeKeyboardVoice, saveKeyboardVoice, useKeyboardVoices } from '../play/keyboardVoices';
import { learnVoice, midiSupported } from '../play/midiOut';
import { Dialog } from './Dialog';

const num = (v: string, lo: number, hi: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : lo;
};

/**
 * The list of keyboard voices and the form to add one. With `onPick`, each
 * voice has a Use button (for choosing a part's sound); `current` marks the
 * one in use.
 */
export function KeyboardVoices({ onPick, current }: { onPick?: (id: string) => void; current?: string }) {
  const list = useKeyboardVoices();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<SoundCategory>('Strings');
  const [msb, setMsb] = useState('0');
  const [lsb, setLsb] = useState('0');
  const [voice, setVoice] = useState('1');
  const [learning, setLearning] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const stopLearn = useRef<(() => void) | null>(null);

  useEffect(() => () => stopLearn.current?.(), []);

  const ref = (): KeyboardVoiceRef => ({ msb: num(msb, 0, 127), lsb: num(lsb, 0, 127), program: num(voice, 1, 128) - 1, kind });

  const learn = async () => {
    if (learning) {
      stopLearn.current?.();
      stopLearn.current = null;
      setLearning(false);
      setNote(null);
      return;
    }
    setNote(null);
    const stop = await learnVoice((v) => {
      setMsb(String(v.msb));
      setLsb(String(v.lsb));
      setVoice(String(v.program + 1));
      setNote(`Got ${keyboardVoiceNumbers({ ...v, kind })}.`);
      stopLearn.current?.();
      stopLearn.current = null;
      setLearning(false);
    });
    if (!stop) {
      setNote('MIDI is not available. Connect the keyboard with a USB cable and allow MIDI for this site.');
      return;
    }
    stopLearn.current = stop;
    setLearning(true);
  };

  const save = () => {
    const id = saveKeyboardVoice(ref(), name || `${kind} ${num(voice, 1, 128)}`);
    setName('');
    setNote(null);
    onPick?.(id);
  };

  return (
    <div className="kvoices">
      {list.length > 0 && (
        <ul className="kvoices__list">
          {list.map((e) => {
            const v = parseKeyboardVoice(e.id)!;
            return (
              <li key={e.id} className="kvoices__item" aria-current={e.id === current ? 'true' : undefined}>
                <span className="kvoices__name">{e.name || v.kind}</span>
                <span className="kvoices__nums">
                  {v.kind} · {keyboardVoiceNumbers(v)}
                </span>
                {onPick && (
                  <button className="btn btn--small" onClick={() => onPick(e.id)} disabled={e.id === current}>
                    {e.id === current ? 'In use' : 'Use'}
                  </button>
                )}
                <button className="btn btn--small btn--ghost" aria-label={`Remove ${e.name || v.kind}`} onClick={() => removeKeyboardVoice(e.id)}>
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="kvoices__form">
        <label className="field kvoices__wide">
          <span>Name</span>
          <input className="input" value={name} maxLength={60} placeholder="Expansion strings" onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span>Kind of sound</span>
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value as SoundCategory)}>
            {VOICE_KINDS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Bank MSB</span>
          <input className="input input--num" type="number" inputMode="numeric" min={0} max={127} value={msb} onChange={(e) => setMsb(e.target.value)} />
        </label>
        <label className="field">
          <span>Bank LSB</span>
          <input className="input input--num" type="number" inputMode="numeric" min={0} max={127} value={lsb} onChange={(e) => setLsb(e.target.value)} />
        </label>
        <label className="field">
          <span>Voice (1–128)</span>
          <input className="input input--num" type="number" inputMode="numeric" min={1} max={128} value={voice} onChange={(e) => setVoice(e.target.value)} />
        </label>
      </div>
      {note && (
        <p className="kvoices__note" role="status">
          {note}
        </p>
      )}
      {learning && (
        <p className="kvoices__note" role="status">
          Choose the voice on the keyboard now. The keyboard sends it when its MIDI transmit is on for the Right 1 part.
        </p>
      )}
      <p className="kvoices__note">When no keyboard is connected, the part plays Lumora's nearest {kind.toLowerCase()} sound.</p>
      <div className="kvoices__foot">
        {midiSupported() && (
          <button className="btn" aria-pressed={learning} onClick={() => void learn()}>
            {learning ? 'Stop learning' : 'Learn from the keyboard'}
          </button>
        )}
        <button className="btn btn--primary" onClick={save}>
          {onPick ? 'Save and use' : 'Save voice'}
        </button>
      </div>
    </div>
  );
}

/** KeyboardVoices in a dialog. */
export function KeyboardVoicesDialog({ onClose, onPick, current }: { onClose: () => void; onPick?: (id: string) => void; current?: string }) {
  return (
    <Dialog label="Voices on my keyboard" onClose={onClose}>
      <div className="sheet__head">
        <h2>Voices on my keyboard</h2>
        <button className="btn btn--small btn--ghost" onClick={onClose}>
          Done
        </button>
      </div>
      <KeyboardVoices
        current={current}
        onPick={
          onPick &&
          ((id) => {
            onPick(id);
            onClose();
          })
        }
      />
    </Dialog>
  );
}
