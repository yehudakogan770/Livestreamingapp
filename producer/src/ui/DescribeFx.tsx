// "Describe an effect": type the sound ("wide shimmering reverb", "crunchy
// lo-fi", "tight punchy drums", "dark pumping pad") and the words become an
// effect chain on a part or the master (app/fxWords.ts), made of the Mix
// page's own effects. Listen puts it on while the section plays (changing the
// words changes what is heard); Apply keeps it as one undo step; Cancel puts
// everything back. Read on the device, no server.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Style, Track } from '../model';
import { PART_COLOR } from '../model';
import { change, getState, toast, undo, useApp } from '../store/state';
import { transport } from '../play/transport';
import { planForMaster, planForPart, masterLeavesOut, readFx, targetTrack } from '../app/fxWords';
import { Dialog } from './Dialog';
import * as I from './icons';
import './describeFx.css';

const EXAMPLES = [
  'wide shimmering reverb',
  'crunchy lo-fi',
  'tight punchy drums',
  'dark pumping pad',
  'warm tape',
  'old telephone',
  'huge and squashed',
  'dub delay',
];

const MASTER = 'master';

/** The style with the words' chain on `target` (a track id or the master), made over `from` (the style as it was). */
function withChain(from: Style, target: string, text: string): Style {
  if (target === MASTER) {
    const { master } = planForMaster(text, from.mixer?.master);
    return { ...from, mixer: { ...from.mixer, master } };
  }
  return {
    ...from,
    tracks: from.tracks.map((t) => {
      if (t.id !== target) return t;
      const p = planForPart(text, t);
      const out: Track = { ...t, reverb: p.reverb };
      if (p.fx) out.fx = p.fx;
      else delete out.fx;
      return out;
    }),
  };
}

export function DescribeFx({ target: asked, onClose }: { target?: string; onClose: () => void }) {
  const { style } = useApp();
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<string | null>(asked ?? null);
  /** While listening: the style before the chain, and the one made with it. */
  const listening = useRef<{ before: Style; made: Style } | null>(null);
  /** Listen started the section playing (Stop listening stops it again). */
  const started = useRef(false);
  const [isListening, setIsListening] = useState(false);

  const reading = useMemo(() => readFx(text), [text]);
  // The words name a part or the master: that is the target, unless one was chosen.
  const named = style ? (reading.target?.kind === 'master' ? MASTER : targetTrack(style, reading.target)?.id) : undefined;
  const fallback = style?.tracks.find((t) => t.id === getState().ui.track)?.id ?? style?.tracks[0]?.id ?? MASTER;
  const target = picked ?? named ?? fallback;
  const before = listening.current?.before ?? style;

  const plan = useMemo(() => {
    if (!before) return null;
    if (target === MASTER) return { ...planForMaster(text, before.mixer?.master), master: true as const };
    const t = before.tracks.find((x) => x.id === target);
    return t ? { ...planForPart(text, t), master: false as const } : null;
  }, [before, target, text]);
  // A vocoder asked for counts too (a part's insert: the master has none).
  const traitsFound = Object.keys(reading.traits).length > 0 || (!!reading.vocoder && target !== MASTER);
  const leavesOut = target === MASTER ? [...masterLeavesOut(reading.traits), ...(reading.vocoder ? ['vocoder'] : [])] : [];

  /** Take the listened chain off again (undo, if nothing changed the style since). */
  const stopListening = () => {
    const l = listening.current;
    listening.current = null;
    setIsListening(false);
    if (started.current) {
      started.current = false;
      transport.stop();
    }
    if (!l) return;
    if (getState().style === l.made) undo();
  };

  // While listening, changing the words or the target changes what is heard.
  useEffect(() => {
    const l = listening.current;
    if (!l) return;
    if (getState().style === l.made) undo();
    const base = getState().style;
    if (!base) return;
    change(() => withChain(base, target, text));
    listening.current = { before: base, made: getState().style! };
  }, [text, target]);

  const listen = () => {
    if (listening.current) {
      stopListening();
      return;
    }
    const base = getState().style;
    if (!base) return;
    change(() => withChain(base, target, text));
    listening.current = { before: base, made: getState().style! };
    setIsListening(true);
    if (!transport.isPlaying()) {
      const section = getState().ui.section;
      if (base.sections[section]) {
        transport.loopOne = true;
        started.current = true;
        void transport.play(section);
      }
    }
  };

  const apply = () => {
    const l = listening.current;
    listening.current = null;
    setIsListening(false);
    const base = getState().style;
    if (!base) return;
    // Listening already put it on (one undo step): keep it. Otherwise put it on now.
    if (!l || base !== l.made) change(() => withChain(base, target, text));
    toast(`Effect applied to ${target === MASTER ? 'the master' : (base.tracks.find((t) => t.id === target)?.name ?? 'the part')}. Undo takes it back.`);
    onClose();
  };

  const cancel = () => {
    stopListening();
    onClose();
  };

  // Closed some other way (Escape, a tap outside): nothing stays on that was only listened to.
  useEffect(() => () => void (listening.current && getState().style === listening.current.made && undo()), []);

  if (!style) return null;
  const canApply = traitsFound && !!plan && plan.lines.length > 0;
  return (
    <Dialog label="Describe an effect" onClose={cancel} className="dialog dfx">
      <div className="dfx__head">
        <h2>Describe an effect</h2>
        <button className="voices__close" aria-label="Close" title="Close" onClick={cancel}>
          <I.Close />
        </button>
      </div>
      <div className="dfx__row">
        <input
          className="input dfx__text"
          type="text"
          aria-label="The sound you want"
          placeholder="wide shimmering reverb, crunchy lo-fi, tight punchy drums…"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="done"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && canApply) {
              e.preventDefault();
              apply();
            }
          }}
        />
        <label className="dfx__on">
          <span>On</span>
          <select className="input" aria-label="Put it on" value={target} onChange={(e) => setPicked(e.target.value)}>
            {style.tracks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
            <option value={MASTER}>Master</option>
          </select>
        </label>
      </div>
      <div className="dfx__examples" role="group" aria-label="Examples">
        {EXAMPLES.map((x) => (
          <button key={x} className="btn btn--small btn--ghost" onClick={() => setText(x)}>
            {x}
          </button>
        ))}
      </div>
      <div className="dfx__result" aria-live="polite">
        {!text.trim() ? (
          <p className="hint">
            Words like reverb, wide, punchy, tight, warm, tape, lo-fi, telephone, crunchy, dark, bright, pumping, OTT, dub delay; “very”, “a bit” and “no” work
            too.
          </p>
        ) : (
          <>
            <p className="dfx__read">
              {reading.understood.length ? (
                <>
                  Understood: <strong>{reading.understood.join(', ')}</strong>
                </>
              ) : (
                'No effect words found yet.'
              )}
              {reading.unknown.length > 0 && <span className="dfx__unknown"> Not used: {reading.unknown.join(', ')}</span>}
            </p>
            {plan && plan.lines.length > 0 && (
              <ol className="dfx__chain" aria-label="Effect chain">
                {plan.lines.map((l) => (
                  <li key={l}>
                    <span
                      className="dfx__swatch"
                      style={{ background: target === MASTER ? '#c9c9d0' : PART_COLOR[style.tracks.find((t) => t.id === target)?.part ?? 'bass'] }}
                    />
                    {l}
                  </li>
                ))}
              </ol>
            )}
            {traitsFound && plan && plan.lines.length === 0 && <p className="hint">That is already how it is set.</p>}
            {leavesOut.length > 0 && <p className="hint">The master has no {leavesOut.join(', ')}: choose a part for those.</p>}
          </>
        )}
      </div>
      <p className="hint dfx__note">Effects the words don’t name stay as they are. It can all be changed afterward on the Mix page.</p>
      <div className="dialog__foot">
        <button className="btn" aria-pressed={isListening} disabled={!canApply && !isListening} onClick={listen} title="Hear it while the section plays">
          {isListening ? <I.Stop /> : <I.Play />}
          {isListening ? 'Stop listening' : 'Listen'}
        </button>
        <span className="bar__grow" />
        <button className="btn" onClick={cancel}>
          Cancel
        </button>
        <button className="btn btn--primary" disabled={!canApply} onClick={apply}>
          Apply
        </button>
      </div>
    </Dialog>
  );
}
