// Making a style: the sections (left), the eight parts of the section shown,
// each in its own color (middle), and below them the editor and the
// instruments to play on the screen.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { SectionId, Style, Track } from '../model';
import { PART_COLOR, SECTIONS, sectionTicks } from '../model';
import { addSection, removeSection, setBars, setTrack, setUi, useApp, change, toast } from '../store/state';
import { transport } from '../play/transport';
import { context, useCanvasSize, useFrames } from './canvas';
import { usePosition, stopAll } from './TopBar';
import { PianoRoll } from './PianoRoll';
import { KeysPanel, PadsPanel, GuitarPanel, ChordsPanel } from './PlayPanels';
import { SoundPicker, useSoundName } from './SoundPicker';
import { Generate } from './Generate';
import { Humanize, MakeSections } from './MakeSections';
import { MADE_FROM, hasNotes } from '../app/variations';
import * as I from './icons';
import { useCompactParts, usePhone } from './layout';
import { SECTION_GROUPS, sectionKey, sectionName, sectionShort } from './sectionNames';
import { RecordOptions } from './RecordOptions';
import { StepEdit, onStepEditRequest, takeStepEditRequest } from './StepEdit';

const DEFAULT_BARS: Partial<Record<SectionId, number>> = { fillA: 1, fillB: 1, fillC: 1, fillD: 1, break: 1 };

export function Make() {
  const { style, ui } = useApp();
  const compact = useCompactParts();
  // The one-line part chooser always shows a part: choose the first when none is.
  const first = style?.tracks[0]?.id;
  useEffect(() => {
    if (compact && first && !style?.tracks.some((t) => t.id === ui.track)) setUi({ track: first });
  }, [compact, first, ui.track, style?.tracks]);
  if (!style) return null;
  return (
    <div className="make">
      <Sections style={style} current={ui.section} />
      <div className={compact ? 'work work--compact' : 'work'}>
        <SectionHead style={style} id={ui.section} parts={compact ? <PartBar style={style} /> : null} />
        {!compact && <Tracks style={style} />}
        <Lower />
      </div>
    </div>
  );
}

function Sections({ style, current }: { style: Style; current: SectionId }) {
  const pos = usePosition();
  return (
    <nav className="side" aria-label="Sections">
      {SECTION_GROUPS.map((g) => (
        <div key={g.title}>
          <h3>{g.title}</h3>
          <div className={`secs${g.ids.length === 4 ? ' secs--4' : ''}`}>
            {g.ids.map((id) => (
              <button
                key={id}
                className="sec"
                aria-current={id === current}
                data-empty={!style.sections[id]}
                data-playing={pos.state !== 'stopped' && pos.section === id}
                title={style.sections[id] ? `${sectionName(id)}: ${style.sections[id]!.bars} bars` : `${sectionName(id)} (empty)`}
                aria-label={sectionName(id)}
                onClick={() => {
                  setUi({ section: id });
                  if (transport.isPlaying() && style.sections[id]) transport.queue(id);
                }}
              >
                <span className="sec__key">{sectionKey(id)}</span>
                <span className="sec__short">{sectionShort(id)}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
      <p className="hint">Each section loops while you make it. Choose an empty one to start it.</p>
    </nav>
  );
}

function SectionHead({ style, id, parts }: { style: Style; id: SectionId; parts: ReactNode }) {
  const sec = style.sections[id];
  const [gen, setGen] = useState(false);
  const [sections, setSections] = useState(false);
  const [human, setHuman] = useState(false);
  const { ui } = useApp();
  const makeOwn = sections && <MakeSections style={style} initial={id} onClose={() => setSections(false)} />;
  if (!sec) {
    const others = SECTIONS.filter((s) => style.sections[s]);
    return (
      <div className="work__head">
        <span className="work__title">{sectionName(id)}</span>
        <span className="hint">This section is empty.</span>
        <button className="btn btn--primary btn--small" onClick={() => addSection(id, DEFAULT_BARS[id] ?? (id.startsWith('main') ? 4 : 2))}>
          <I.Plus />
          Start it empty
        </button>
        {others.length > 0 && (
          <select className="input" aria-label="Start as a copy of" value="" onChange={(e) => e.target.value && addSection(id, 4, e.target.value as SectionId)}>
            <option value="">Start as a copy of…</option>
            {others.map((o) => (
              <option key={o} value={o}>
                {sectionName(o)}
              </option>
            ))}
          </select>
        )}
        {MADE_FROM[id] && hasNotes(style, 'mainA') && (
          <button className="btn btn--small" onClick={() => setSections(true)}>
            Make it from Main A…
          </button>
        )}
        {makeOwn}
      </div>
    );
  }
  return (
    <div className="work__head">
      <span className="work__sec">
        <span className="work__title">{sectionName(id)}</span>
        <label className="bar__group">
          <span className="bar__label">Bars</span>
          <select className="input" value={sec.bars} onChange={(e) => setBars(id, Number(e.target.value))}>
            {[1, 2, 3, 4, 6, 8, 12, 16].map((b) => (
              <option key={b}>{b}</option>
            ))}
          </select>
        </label>
        <button className="btn btn--small" onClick={() => setGen(true)}>
          {parts ? 'Make parts…' : 'Make parts for me…'}
        </button>
        <button className="btn btn--small" onClick={() => setSections(true)} title="Main B to D, fills, break, intros and endings made from Main A">
          {parts ? 'Sections…' : 'Make sections…'}
        </button>
        <button className="btn btn--small" onClick={() => setHuman(true)}>
          Humanize…
        </button>
        <span className="bar__grow" />
        <button
          className={parts ? 'btn btn--ghost btn--icon' : 'btn btn--small btn--ghost'}
          aria-label={`Remove ${sectionName(id)}`}
          title={`Remove ${sectionName(id)} and its notes`}
          onClick={() => {
            stopAll();
            removeSection(id);
            toast(`${sectionName(id)} removed. Undo brings it back.`);
          }}
        >
          <I.Trash />
          {!parts && 'Remove section'}
        </button>
      </span>
      {parts}
      {gen && <Generate section={id} onClose={() => setGen(false)} />}
      {makeOwn}
      {human && <Humanize style={style} section={id} trackId={ui.track} onClose={() => setHuman(false)} />}
    </div>
  );
}

function Tracks({ style }: { style: Style }) {
  const { ui } = useApp();
  return (
    <div className="tracks" role="listbox" aria-label="Parts">
      {style.tracks.map((t) => (
        <TrackRow key={t.id} style={style} track={t} selected={ui.track === t.id} recording={ui.rec !== 'off' && ui.track === t.id} />
      ))}
    </div>
  );
}

/** On a small screen: the part being edited in one line, with its sound, mute and solo. */
function PartBar({ style }: { style: Style }) {
  const { ui } = useApp();
  const [picking, setPicking] = useState(false);
  const track = style.tracks.find((t) => t.id === ui.track) ?? style.tracks[0];
  const sound = useSoundName(track?.voice ?? '');
  if (!track) return null;
  const recording = ui.rec !== 'off' && ui.track === track.id;
  return (
    <div className="partbar" role="group" aria-label="Part" data-rec={recording}>
      <span className="partbar__pick">
        <span className="partbar__color" style={{ background: PART_COLOR[track.part] }} />
        <select className="input" aria-label="Part" value={track.id} onChange={(e) => setUi({ track: e.target.value })}>
          {style.tracks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
              {t.mute ? ' (muted)' : t.solo ? ' (solo)' : ''}
            </option>
          ))}
        </select>
      </span>
      <button className="btn partbar__sound" title={`${sound}: choose the sound`} onClick={() => setPicking(true)}>
        <span>{sound}</span> ▾
      </button>
      <button
        className="ms"
        data-kind="m"
        aria-pressed={track.mute}
        aria-label={`Mute ${track.name}`}
        title="Mute"
        onClick={() => setTrack(track.id, { mute: !track.mute })}
      >
        M
      </button>
      <button
        className="ms"
        data-kind="s"
        aria-pressed={track.solo}
        aria-label={`Solo ${track.name}`}
        title="Solo"
        onClick={() => setTrack(track.id, { solo: !track.solo })}
      >
        S
      </button>
      {picking && (
        <SoundPicker
          value={track.voice}
          drums={track.part.startsWith('rhythm')}
          onPick={(id) => change((s) => ({ ...s, tracks: s.tracks.map((t) => (t.id === track.id ? { ...t, voice: id } : t)) }))}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  );
}

function TrackRow({ style, track, selected, recording }: { style: Style; track: Track; selected: boolean; recording: boolean }) {
  const [picking, setPicking] = useState(false);
  const sound = useSoundName(track.voice);
  return (
    <div className="trk" role="option" aria-selected={selected} data-rec={recording}>
      <div className="trk__head" onClick={() => setUi({ track: track.id })}>
        <span className="trk__color" style={{ background: PART_COLOR[track.part] }} />
        <span className="trk__name">
          <strong title={recording ? `${track.name} (recording)` : track.name}>{track.name}</strong>
          <button
            className="trk__sound"
            title={`${sound}: choose the sound`}
            onClick={(e) => {
              e.stopPropagation();
              setPicking(true);
            }}
          >
            <span>{sound}</span> ▾
          </button>
        </span>
        <span className="trk__btns" onClick={(e) => e.stopPropagation()}>
          <button className="ms" data-kind="m" aria-pressed={track.mute} title="Mute" onClick={() => setTrack(track.id, { mute: !track.mute })}>
            M
          </button>
          <button className="ms" data-kind="s" aria-pressed={track.solo} title="Solo" onClick={() => setTrack(track.id, { solo: !track.solo })}>
            S
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={track.volume}
            aria-label={`${track.name} volume`}
            title="Volume"
            style={{ width: 56 }}
            onChange={(e) => setTrack(track.id, { volume: Number(e.target.value) }, `vol-${track.id}`)}
          />
        </span>
      </div>
      <Lane style={style} track={track} onPick={() => setUi({ track: track.id })} />
      {picking && (
        <SoundPicker
          value={track.voice}
          drums={track.part.startsWith('rhythm')}
          onPick={(id) => {
            change((s) => ({ ...s, tracks: s.tracks.map((t) => (t.id === track.id ? { ...t, voice: id } : t)) }));
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  );
}

/** The part's notes in the section shown, small, with the playhead. */
function Lane({ style, track, onPick }: { style: Style; track: Track; onPick: () => void }) {
  const { ui } = useApp();
  const ref = useRef<HTMLCanvasElement>(null);
  const { w, h } = useCanvasSize(ref);
  const pos = usePosition();
  const sec = style.sections[ui.section];
  useFrames(pos.state !== 'stopped', () => {
    const g = context(ref.current, w, h);
    if (!g) return;
    g.clearRect(0, 0, w, h);
    if (!sec) return;
    const len = sectionTicks(style, sec);
    const barW = w / sec.bars;
    g.fillStyle = '#2c2c32';
    for (let b = 0; b <= sec.bars; b++) g.fillRect(Math.round(b * barW), 0, 1, h);
    const notes = sec.notes[track.id] ?? [];
    if (notes.length) {
      let lo = 127;
      let hi = 0;
      for (const n of notes) {
        lo = Math.min(lo, n.pitch);
        hi = Math.max(hi, n.pitch);
      }
      const span = Math.max(12, hi - lo + 1);
      const mid = (lo + hi) / 2;
      g.fillStyle = PART_COLOR[track.part];
      g.globalAlpha = track.mute ? 0.35 : 0.9;
      for (const n of notes) {
        const x = (n.start / len) * w;
        const nw = Math.max(2, (n.length / len) * w);
        const y = h / 2 - ((n.pitch - mid) / span) * (h - 10) - 2;
        g.fillRect(x, y, nw, 3);
      }
      g.globalAlpha = 1;
    }
    const p = transport.position();
    if (p.state === 'playing' && p.section === ui.section) {
      g.fillStyle = '#ececef';
      g.fillRect(Math.round((p.tick / len) * w), 0, 1, h);
    }
  });
  return (
    <div className="trk__lane" onClick={onPick}>
      <canvas ref={ref} aria-label={`${track.name} notes`} />
    </div>
  );
}

function Lower() {
  const { style, ui } = useApp();
  const phone = usePhone();
  const [tab, setTab] = useState<'step' | 'edit' | 'play' | 'mix'>(() => (takeStepEditRequest() ? 'step' : 'edit'));
  // The Style Creator's StepEdit button: show Step edit.
  useEffect(
    () =>
      onStepEditRequest(() => {
        takeStepEditRequest();
        setTab('step');
      }),
    [],
  );
  const track = style?.tracks.find((t) => t.id === ui.track) ?? null;
  const drums = !!track?.part.startsWith('rhythm');
  const panels = [
    ['keys', 'Piano'],
    ['drums', 'Drums'],
    ['guitar', phone ? 'Guitar' : 'Guitar strum'],
    ['chords', 'Chords'],
  ] as const;
  return (
    <section className="lower" aria-label="Editor and instruments" data-play={tab === 'play'}>
      <div className="tabs" role="tablist">
        <button className="tab" role="tab" aria-selected={tab === 'edit'} onClick={() => setTab('edit')}>
          {phone ? 'Editor' : drums ? 'Drum editor' : 'Note editor'}
        </button>
        <button className="tab" role="tab" aria-selected={tab === 'step'} onClick={() => setTab('step')}>
          Step edit
        </button>
        {panels.map(([id, label]) => (
          <button
            key={id}
            className="tab"
            role="tab"
            aria-selected={tab === 'play' && ui.panel === id}
            onClick={() => {
              setTab('play');
              // The drum pads play a drum part: from any other part, go to Rhythm 1.
              const rhythm = style?.tracks.find((t) => t.part === 'rhythm1') ?? style?.tracks.find((t) => t.part.startsWith('rhythm'));
              if (id === 'drums' && !drums && rhythm) setUi({ panel: id, track: rhythm.id });
              else setUi({ panel: id });
            }}
          >
            {label}
          </button>
        ))}
        <button className="tab" role="tab" aria-selected={tab === 'mix'} onClick={() => setTab('mix')}>
          Mix
        </button>
        {!phone && (
          <>
            <span className="bar__grow" />
            <span className="bar__group lower__rec">
              <RecordOptions />
            </span>
          </>
        )}
      </div>
      <div className="lower__body">
        {tab === 'mix' && style ? (
          <Mixer style={style} />
        ) : !track || !style?.sections[ui.section] ? (
          <p className="hint" style={{ padding: 12 }}>
            Start the section, then choose a part to record into or draw in.
          </p>
        ) : tab === 'step' ? (
          <StepEdit track={track} />
        ) : tab === 'edit' ? (
          <PianoRoll key={`${ui.section}-${track.id}`} track={track} />
        ) : ui.panel === 'keys' ? (
          <KeysPanel track={track} />
        ) : ui.panel === 'drums' ? (
          <PadsPanel track={track} />
        ) : ui.panel === 'guitar' ? (
          <GuitarPanel track={track} />
        ) : (
          <ChordsPanel />
        )}
      </div>
    </section>
  );
}

/** Every part side by side: its sound, mute and solo, volume, left-right and reverb. */
function Mixer({ style }: { style: Style }) {
  const [picking, setPicking] = useState<Track | null>(null);
  return (
    <div className="mixer" role="group" aria-label="Mix">
      {style.tracks.map((t) => (
        <MixStrip key={t.id} track={t} onPick={() => setPicking(t)} />
      ))}
      {picking && (
        <SoundPicker
          value={picking.voice}
          drums={picking.part.startsWith('rhythm')}
          onPick={(id) => change((s) => ({ ...s, tracks: s.tracks.map((t) => (t.id === picking.id ? { ...t, voice: id } : t)) }))}
          onClose={() => setPicking(null)}
        />
      )}
    </div>
  );
}

function MixStrip({ track, onPick }: { track: Track; onPick: () => void }) {
  const sound = useSoundName(track.voice);
  const slider = (label: string, key: 'volume' | 'pan' | 'reverb', min: number, max: number, shown: string) => (
    <label className="mix__row">
      <span>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={0.01}
        value={track[key]}
        aria-label={`${track.name} ${label.toLowerCase()}`}
        onChange={(e) => setTrack(track.id, { [key]: Number(e.target.value) }, `${key}-${track.id}`)}
        onDoubleClick={() => key === 'pan' && setTrack(track.id, { pan: 0 })}
      />
      <output>{shown}</output>
    </label>
  );
  const pan = Math.round(track.pan * 50);
  return (
    <div className="mix" data-muted={track.mute}>
      <span className="mix__color" style={{ background: PART_COLOR[track.part] }} />
      <div className="mix__head">
        <strong>{track.name}</strong>
        <button className="btn btn--ghost btn--small mix__sound" title={`${sound}: choose the sound`} onClick={onPick}>
          <span>{sound}</span> ▾
        </button>
        <span className="trk__btns">
          <button className="ms" data-kind="m" aria-pressed={track.mute} title="Mute" onClick={() => setTrack(track.id, { mute: !track.mute })}>
            M
          </button>
          <button className="ms" data-kind="s" aria-pressed={track.solo} title="Solo" onClick={() => setTrack(track.id, { solo: !track.solo })}>
            S
          </button>
        </span>
      </div>
      {slider('Volume', 'volume', 0, 1, `${Math.round(track.volume * 100)}`)}
      {slider('Left–right', 'pan', -1, 1, pan === 0 ? 'C' : pan < 0 ? `L${-pan}` : `R${pan}`)}
      {slider('Reverb', 'reverb', 0, 1, `${Math.round(track.reverb * 100)}`)}
    </div>
  );
}
