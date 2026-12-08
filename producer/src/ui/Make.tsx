// Making a style: the sections (left), the eight parts of the section shown,
// each in its own color (middle), and below them the editor and the
// instruments to play on the screen.

import { useRef, useState } from 'react';
import type { SectionId, Style, Track } from '../model';
import { PART_COLOR, SECTIONS, SECTION_LABELS, sectionTicks } from '../model';
import { addSection, removeSection, setBars, setTrack, setUi, useApp, change } from '../store/state';
import { transport } from '../play/transport';
import { context, useCanvasSize, useFrames } from './canvas';
import { usePosition, stopAll } from './TopBar';
import { PianoRoll } from './PianoRoll';
import { KeysPanel, PadsPanel, GuitarPanel, ChordsPanel } from './PlayPanels';
import { SoundPicker, useSoundName } from './SoundPicker';
import { Generate } from './Generate';
import * as I from './icons';
import { usePhone } from './layout';
import { RecordOptions } from './RecordOptions';

const GROUPS: { title: string; ids: SectionId[]; cols?: 4 }[] = [
  { title: 'Intro', ids: ['introA', 'introB', 'introC'] },
  { title: 'Main', ids: ['mainA', 'mainB', 'mainC', 'mainD'], cols: 4 },
  { title: 'Fill in', ids: ['fillA', 'fillB', 'fillC', 'fillD'], cols: 4 },
  { title: 'Break and ending', ids: ['break', 'endingA', 'endingB', 'endingC'], cols: 4 },
];

const DEFAULT_BARS: Partial<Record<SectionId, number>> = { fillA: 1, fillB: 1, fillC: 1, fillD: 1, break: 1 };

export function Make() {
  const { style, ui } = useApp();
  if (!style) return null;
  return (
    <div className="make">
      <Sections style={style} current={ui.section} />
      <div className="work">
        <SectionHead style={style} id={ui.section} />
        <Tracks style={style} />
        <Lower />
      </div>
    </div>
  );
}

function Sections({ style, current }: { style: Style; current: SectionId }) {
  const pos = usePosition();
  return (
    <nav className="side" aria-label="Sections">
      {GROUPS.map((g) => (
        <div key={g.title}>
          <h3>{g.title}</h3>
          <div className={`secs${g.cols === 4 ? ' secs--4' : ''}`}>
            {g.ids.map((id) => (
              <button
                key={id}
                className="sec"
                aria-current={id === current}
                data-empty={!style.sections[id]}
                data-playing={pos.state !== 'stopped' && pos.section === id}
                title={style.sections[id] ? `${SECTION_LABELS[id]}: ${style.sections[id]!.bars} bars` : `${SECTION_LABELS[id]} (empty)`}
                onClick={() => {
                  setUi({ section: id });
                  if (transport.isPlaying() && style.sections[id]) transport.queue(id);
                }}
              >
                {SECTION_LABELS[id].replace(/^(Intro|Main|Fill|Ending) /, '')}
              </button>
            ))}
          </div>
        </div>
      ))}
      <p className="hint">Each section loops while you make it. Choose an empty one to start it.</p>
    </nav>
  );
}

function SectionHead({ style, id }: { style: Style; id: SectionId }) {
  const sec = style.sections[id];
  const [gen, setGen] = useState(false);
  if (!sec) {
    const others = SECTIONS.filter((s) => style.sections[s]);
    return (
      <div className="work__head">
        <span className="work__title">{SECTION_LABELS[id]}</span>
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
                {SECTION_LABELS[o]}
              </option>
            ))}
          </select>
        )}
      </div>
    );
  }
  return (
    <div className="work__head">
      <span className="work__title">{SECTION_LABELS[id]}</span>
      <label className="bar__group">
        <span className="bar__label">Bars</span>
        <select className="input" value={sec.bars} onChange={(e) => setBars(id, Number(e.target.value))}>
          {[1, 2, 3, 4, 6, 8, 12, 16].map((b) => (
            <option key={b}>{b}</option>
          ))}
        </select>
      </label>
      <button className="btn btn--small" onClick={() => setGen(true)}>
        Make parts for me…
      </button>
      <span className="bar__grow" />
      <button
        className="btn btn--small btn--ghost"
        onClick={() => {
          if (confirm(`Remove ${SECTION_LABELS[id]} and its notes? (Undo brings it back.)`)) {
            stopAll();
            removeSection(id);
          }
        }}
      >
        <I.Trash />
        <span className="hide-phone">Remove section</span>
      </button>
      {gen && <Generate section={id} onClose={() => setGen(false)} />}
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

function TrackRow({ style, track, selected, recording }: { style: Style; track: Track; selected: boolean; recording: boolean }) {
  const [picking, setPicking] = useState(false);
  const sound = useSoundName(track.voice);
  return (
    <div className="trk" role="option" aria-selected={selected}>
      <div className="trk__head" onClick={() => setUi({ track: track.id })}>
        <span className="trk__color" style={{ background: PART_COLOR[track.part] }} />
        <span className="trk__name">
          <strong>{track.name}</strong>
          <span>
            <button
              className="btn btn--ghost btn--small"
              style={{ padding: 0, height: 'auto', color: 'inherit' }}
              title="Choose the sound"
              onClick={(e) => {
                e.stopPropagation();
                setPicking(true);
              }}
            >
              {sound} ▾
            </button>
          </span>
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
          <span className="ms" data-kind="r" aria-pressed={recording} aria-hidden="true" style={{ visibility: recording ? 'visible' : 'hidden' }}>
            ●
          </span>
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
  const [tab, setTab] = useState<'edit' | 'play' | 'mix'>('edit');
  const track = style?.tracks.find((t) => t.id === ui.track) ?? null;
  const drums = !!track?.part.startsWith('rhythm');
  const panels = [
    ['keys', 'Piano'],
    ['drums', 'Drums'],
    ['guitar', 'Guitar strum'],
    ['chords', 'Chords'],
  ] as const;
  return (
    <section className="lower" aria-label="Editor and instruments">
      <div className="tabs" role="tablist">
        <button className="tab" role="tab" aria-selected={tab === 'edit'} onClick={() => setTab('edit')}>
          {drums ? 'Drum editor' : 'Note editor'}
        </button>
        {panels.map(([id, label]) => (
          <button
            key={id}
            className="tab"
            role="tab"
            aria-selected={tab === 'play' && ui.panel === id}
            onClick={() => {
              setTab('play');
              setUi({ panel: id });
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
            <RecordOptions />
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
        <button className="btn btn--ghost btn--small mix__sound" title="Choose the sound" onClick={onPick}>
          {sound} ▾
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
