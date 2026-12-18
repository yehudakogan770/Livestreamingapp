// "Resample": a part or the whole mix, of a section or the whole song, drawn
// to sound in one click and put on a new audio track (at the bar it plays
// from) or opened in the Sampler, with its effects baked in or dry
// (app/resample.ts).

import { useState } from 'react';
import type { SectionId } from '../model';
import { PART_COLOR, SECTIONS } from '../model';
import { useApp, toast } from '../store/state';
import { Dialog } from './Dialog';
import { OpenSampler } from './SamplerLazy';
import { sectionName } from './sectionNames';
import { addResampledTrack, renderResample, resampleName, sectionBar, samplerClip, type ResampleFx, type Resampled } from '../app/resample';
import { audioTracksOf, MAX_AUDIO_TRACKS } from '../app/audioTracks';
import type { Clip } from '../audio/sampling/clip';

export interface ResampleProps {
  onClose: () => void;
  /** The part chosen to start with (null or left out: the whole mix). */
  track?: string | null;
  /** The section chosen to start with, or the whole song (left out: the one open). */
  section?: SectionId | 'song';
}

type Dest = 'track' | 'sampler';

export function Resample({ onClose, track = null, section }: ResampleProps) {
  const { style, ui } = useApp();
  const sections = style ? SECTIONS.filter((s) => style.sections[s]) : [];
  const [what, setWhat] = useState<string>(track ?? 'mix');
  const [range, setRange] = useState<string>(() => {
    const s = section ?? ui.section;
    if (s === 'song') return 'song';
    return sections.includes(s) ? s : (sections[0] ?? 'song');
  });
  const [fx, setFx] = useState<ResampleFx>('baked');
  const [dest, setDest] = useState<Dest>('track');
  const [mute, setMute] = useState(true);
  const [busy, setBusy] = useState(false);
  const [sampler, setSampler] = useState<{ clip: Clip; name: string } | null>(null);
  if (!style) return null;
  if (sampler) return <OpenSampler recording={sampler} onClose={onClose} />;

  const req = {
    what: what === 'mix' ? ({ kind: 'mix' } as const) : ({ kind: 'part', track: what } as const),
    range: range === 'song' ? ({ kind: 'song' } as const) : ({ kind: 'section', section: range as SectionId } as const),
    fx,
  };
  const full = audioTracksOf(style).length >= MAX_AUDIO_TRACKS;
  const muteOffered = dest === 'track' && range === 'song';

  const go = async () => {
    setBusy(true);
    let sound: Resampled | null;
    try {
      sound = await renderResample(style, req);
    } catch (e) {
      setBusy(false);
      toast(e instanceof Error && e.name === 'AbortError' ? 'Canceled.' : e instanceof Error ? e.message : 'That could not be resampled.');
      return;
    }
    if (!sound) {
      setBusy(false);
      toast('There is nothing to hear there: that part is silent in that place.');
      return;
    }
    if (dest === 'sampler') {
      setSampler({ clip: samplerClip(sound), name: sound.name });
      return;
    }
    try {
      const bar = req.range.kind === 'section' ? sectionBar(style, req.range.section) : 0;
      await addResampledTrack(style, sound, bar, muteOffered && mute ? req.what : null);
      toast(`“${sound.name}” is on a new audio track in the song${bar ? `, at bar ${bar + 1}` : ''}.`);
      onClose();
    } catch (e) {
      setBusy(false);
      toast(e instanceof Error ? e.message : 'The sound could not be kept on this device.');
    }
  };

  return (
    <Dialog label="Resample" onClose={onClose} className="dialog buildup resample">
      <h2>Resample</h2>
      <p>Turns notes and effects into audio in one go: a new sound to chop, reverse, pitch or layer.</p>
      <div className="buildup__grid">
        <label className="field">
          <span>What</span>
          <select className="input" value={what} onChange={(e) => setWhat(e.target.value)}>
            <option value="mix">The whole mix</option>
            {style.tracks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>From</span>
          <select className="input" value={range} onChange={(e) => setRange(e.target.value)}>
            {sections.map((s) => (
              <option key={s} value={s}>
                {sectionName(s)}
              </option>
            ))}
            <option value="song">The whole song</option>
          </select>
        </label>
      </div>
      <div className="resample__row">
        <span className="resample__label">Effects</span>
        <div className="seg" role="radiogroup" aria-label="Effects">
          <button
            className="seg__btn"
            role="radio"
            aria-checked={fx === 'baked'}
            onClick={() => setFx('baked')}
            title="As heard in the mix: inserts, pump, reverb, delay, automation and the master EQ and glue"
          >
            Baked in
          </button>
          <button className="seg__btn" role="radio" aria-checked={fx === 'dry'} onClick={() => setFx('dry')} title="Only the sounds, at their volume and pan">
            Dry
          </button>
        </div>
      </div>
      <div className="resample__row">
        <span className="resample__label">To</span>
        <div className="seg" role="radiogroup" aria-label="Put it">
          <button className="seg__btn" role="radio" aria-checked={dest === 'track'} onClick={() => setDest('track')}>
            New audio track
          </button>
          <button className="seg__btn" role="radio" aria-checked={dest === 'sampler'} onClick={() => setDest('sampler')}>
            Sampler
          </button>
        </div>
      </div>
      {muteOffered && (
        <label className="bar__group">
          <input type="checkbox" checked={mute} onChange={(e) => setMute(e.target.checked)} />
          {what === 'mix' ? 'Mute the parts and other audio tracks, so it isn’t heard twice' : 'Mute the part, so it isn’t heard twice'}
        </label>
      )}
      <p className="resample__name">
        {what !== 'mix' && <span className="buildup__color" style={{ background: PART_COLOR[style.tracks.find((t) => t.id === what)?.part ?? 'rhythm1'] }} />}
        {resampleName(style, req)}
        {dest === 'track' && req.range.kind === 'section' ? ` · placed at bar ${sectionBar(style, req.range.section) + 1} of the song` : ''}
      </p>
      {dest === 'track' && full && <p className="hint">The song has {MAX_AUDIO_TRACKS} audio tracks already: remove one first, or send it to the Sampler.</p>}
      <div className="dialog__foot">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn--primary" disabled={busy || !sections.length || (dest === 'track' && full)} onClick={() => void go()}>
          {busy ? 'Resampling…' : 'Resample'}
        </button>
      </div>
    </Dialog>
  );
}
