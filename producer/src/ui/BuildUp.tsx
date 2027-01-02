// "Build-up and drop": writes an EDM build-up into the last bars of the
// section (app/buildup.ts) and the drop's helpers. One undo step.

import { useState } from 'react';
import type { SectionId } from '../model';
import { PART_COLOR, SECTIONS } from '../model';
import { change, toast, useApp } from '../store/state';
import { BUILD_SNARE_KEY, CLAP_KEY, SNARE_KEY, defaultBuildUp, makeBuildUp, type BuildUpOptions } from '../app/buildup';
import { Dialog } from './Dialog';
import { FX_LIST } from '../library/fx/fxSounds';
import { sectionName } from './sectionNames';

/** Riser choices: the kit's own riser key, or a synth riser played on that key. */
const RISERS = [
  { id: 'off', name: 'None' },
  { id: 'kit', name: 'The kit’s riser' },
  { id: 'y-white-noise-riser', name: 'White noise riser' },
  { id: 'y-tension-riser', name: 'Tension riser' },
  { id: 'y-sparkling-noise-riser', name: 'Sparkling noise riser' },
] as const;

/** EDM FX from the Loops & FX library that fit a build-up (made at the song's tempo, ending on the drop). */
const FX_RISERS = FX_LIST.filter((d) => d.kind === 'riser' || d.kind === 'build');
const FX_IMPACTS = FX_LIST.filter((d) => d.kind === 'impact' || d.kind === 'subdrop');

const ROLL_KEYS = [
  { key: SNARE_KEY, name: 'Snare' },
  { key: CLAP_KEY, name: 'Clap' },
  { key: BUILD_SNARE_KEY, name: 'Build-up snare' },
];

export function BuildUp({ section, onClose }: { section: SectionId; onClose: () => void }) {
  const { style } = useApp();
  const [o, setO] = useState<BuildUpOptions>(() => {
    const d = defaultBuildUp(style!, section);
    // The drop lands on the next Main, when there is one.
    const mains = SECTIONS.filter((s) => s.startsWith('main') && s !== section && style!.sections[s]);
    const after = mains.find((s) => SECTIONS.indexOf(s) > SECTIONS.indexOf(section)) ?? mains[0];
    const drum = style!.tracks.find((t) => t.part === 'rhythm1') ?? style!.tracks.find((t) => t.part.startsWith('rhythm'));
    return { ...d, impact: after && drum ? { section: after, track: drum.id } : null };
  });
  if (!style) return null;
  const sec = style.sections[section];
  if (!sec) return null;
  const drums = style.tracks.filter((t) => t.part.startsWith('rhythm'));
  const barChoices = [1, 2, 4, 8, 16].filter((b) => b <= sec.bars);
  if (!barChoices.includes(sec.bars)) barChoices.push(sec.bars);
  const others = SECTIONS.filter((s) => s !== section && style.sections[s]);
  const riser = typeof o.riser === 'object' ? o.riser.riserSoundId : o.riser;
  const set = (patch: Partial<BuildUpOptions>) => setO({ ...o, ...patch });
  const check = (on: boolean, label: string, flip: (on: boolean) => void, disabled = false) => (
    <label className="bar__group">
      <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => flip(e.target.checked)} />
      {label}
    </label>
  );

  return (
    <Dialog label="Build-up and drop" onClose={onClose} className="dialog buildup">
      <h2>Build-up and drop in {sectionName(section)}</h2>
      <p>Writes notes and automation into the last bars. Everything stays editable, and Undo takes it back.</p>
      <div className="buildup__grid">
        <label className="field">
          <span>Last bars</span>
          <select className="input" value={Math.min(o.bars, sec.bars)} onChange={(e) => set({ bars: Number(e.target.value) })}>
            {barChoices.map((b) => (
              <option key={b} value={b}>
                {b === sec.bars ? `${b} (the whole section)` : b}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>High-pass sweeps up to</span>
          <select className="input" value={o.sweepTo} onChange={(e) => set({ sweepTo: Number(e.target.value) })}>
            {[400, 800, 1200, 2000, 4000].map((f) => (
              <option key={f} value={f}>
                {f >= 1000 ? `${f / 1000} kHz` : `${f} Hz`}
              </option>
            ))}
          </select>
        </label>
      </div>

      <fieldset className="buildup__set">
        <legend>Sweep these parts</legend>
        <div className="buildup__parts">
          {style.tracks.map((t) => (
            <label key={t.id} className="bar__group">
              <input
                type="checkbox"
                checked={o.sweep.includes(t.id)}
                onChange={(e) => set({ sweep: e.target.checked ? [...o.sweep, t.id] : o.sweep.filter((x) => x !== t.id) })}
              />
              <span className="buildup__color" style={{ background: PART_COLOR[t.part] }} />
              {t.name}
            </label>
          ))}
        </div>
        {check(o.wash, 'Reverb wash on the swept parts', (wash) => set({ wash }))}
        {style.tracks.some((t) => o.sweep.includes(t.id) && t.fx?.shaper?.on) &&
          check(!!o.pump, 'Shaper pumps harder into the drop', (pump) => set({ pump }))}
      </fieldset>

      <fieldset className="buildup__set">
        <legend>Snare roll</legend>
        {drums.length === 0 ? (
          <p>This style has no drum part for a roll.</p>
        ) : (
          <>
            <div className="buildup__grid">
              <label className="field">
                <span>On</span>
                <select
                  className="input"
                  value={o.roll?.track ?? ''}
                  onChange={(e) =>
                    set({ roll: e.target.value ? { track: e.target.value, key: o.roll?.key ?? SNARE_KEY, replace: o.roll?.replace ?? true } : null })
                  }
                >
                  <option value="">No roll</option>
                  {drums.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Sound</span>
                <select
                  className="input"
                  disabled={!o.roll}
                  value={o.roll?.key ?? SNARE_KEY}
                  onChange={(e) => o.roll && set({ roll: { ...o.roll, key: Number(e.target.value) } })}
                >
                  {ROLL_KEYS.map((k) => (
                    <option key={k.key} value={k.key}>
                      {k.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Pitch rises</span>
                <select className="input" disabled={!o.roll} value={o.pitchRise} onChange={(e) => set({ pitchRise: Number(e.target.value) })}>
                  {[0, 3, 5, 7, 12].map((s) => (
                    <option key={s} value={s}>
                      {s === 0 ? 'No' : `${s} semitones`}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {check(!!o.roll?.replace, 'Replace that part’s notes in these bars', (replace) => o.roll && set({ roll: { ...o.roll, replace } }), !o.roll)}
            {check(o.swell, 'Volume swells', (swell) => set({ swell }), !o.roll)}
          </>
        )}
        <label className="field">
          <span>Riser</span>
          <select
            className="input"
            disabled={drums.length === 0}
            value={riser}
            onChange={(e) => {
              const v = e.target.value;
              set({ riser: v === 'off' || v === 'kit' ? v : { riserSoundId: v } });
            }}
          >
            {RISERS.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
            <optgroup label="EDM FX (end on the drop)">
              {FX_RISERS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
      </fieldset>

      <fieldset className="buildup__set">
        <legend>Drop</legend>
        {check(o.cutLastBeat, 'Silence on the last beat', (cutLastBeat) => set({ cutLastBeat }))}
        <label className="field">
          <span>Impact and crash on the 1 of</span>
          <select
            className="input"
            disabled={drums.length === 0}
            value={o.impact?.section ?? ''}
            onChange={(e) => {
              const drum = drums.find((t) => t.part === 'rhythm1') ?? drums[0];
              set({ impact: e.target.value && drum ? { section: e.target.value as SectionId, track: o.impact?.track ?? drum.id, soundId: o.impact?.soundId } : null });
            }}
          >
            <option value="">No impact</option>
            {others.map((s) => (
              <option key={s} value={s}>
                {sectionName(s)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Impact sound</span>
          <select
            className="input"
            disabled={!o.impact}
            value={o.impact?.soundId ?? ''}
            onChange={(e) => o.impact && set({ impact: { ...o.impact, soundId: e.target.value || undefined } })}
          >
            <option value="">The kit’s impact</option>
            <optgroup label="EDM FX">
              {FX_IMPACTS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
      </fieldset>

      <div className="dialog__foot">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn btn--primary"
          onClick={() => {
            change((s) => makeBuildUp(s, o));
            toast('Build-up made. Open the automation lane under the editor to fine-tune it.');
            onClose();
          }}
        >
          Make the build-up
        </button>
      </div>
    </Dialog>
  );
}
