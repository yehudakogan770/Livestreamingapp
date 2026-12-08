// The Style Creator, laid out like the keyboard in front of you: the style
// buttons on the left (intros, mains, break, endings, ACMP, sync start,
// start/stop), the screen in the middle with the creator's pages (Basic,
// Edit, Groove, Assembly, Parameter), and the keys along the bottom with the
// left-hand chord area marked. Everything works the same with a USB
// keyboard plugged in.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Follow, Note, SectionId, Style, Track } from '../model';
import { PART_COLOR, SECTIONS, SECTION_LABELS, barTicks, sectionTicks } from '../model';
import { addSection, change, getState, setBars, setNotes, setTrack, setUi, useApp, toast } from '../store/state';
import { listStyles, loadStyle, type StyleSummary } from '../store/library';
import { transport } from '../play/transport';
import { connectMidi, down, midi, noteDown, noteUp, onKeys } from '../play/input';
import { assemble, changeVelocity, clearBars, copyBars, groove, keysUsed, quantizeNotes, removeKey } from '../app/creator';
import { chordName } from '../theory/chords';
import { isBlack, useCanvasSize } from './canvas';
import { drumName } from './drums';
import { SoundPicker, useSoundName } from './SoundPicker';
import { startRecording, stopAll, useChordName, usePosition } from './TopBar';
import { usePhone } from './layout';

type Page = 'basic' | 'assembly' | 'groove' | 'edit' | 'parameter';

// The creator's pages, in the order the keyboard shows them.
const PAGES: [Page, string][] = [
  ['basic', 'Basic'],
  ['assembly', 'Assembly'],
  ['groove', 'Groove'],
  ['edit', 'Channel'],
  ['parameter', 'Parameter'],
];

type Look = 'lumora' | 'instrument';
const LOOK_KEY = 'lumora.producer.creatorLook';
function savedLook(): Look {
  try {
    return localStorage.getItem(LOOK_KEY) === 'lumora' ? 'lumora' : 'instrument';
  } catch {
    return 'instrument';
  }
}

const PANEL: { label: string; ids: [SectionId, string][] }[] = [
  {
    label: 'Intro',
    ids: [
      ['introA', '1'],
      ['introB', '2'],
      ['introC', '3'],
    ],
  },
  {
    label: 'Main / Fill in',
    ids: [
      ['mainA', 'A'],
      ['mainB', 'B'],
      ['mainC', 'C'],
      ['mainD', 'D'],
    ],
  },
  { label: 'Break', ids: [['break', 'Break']] },
  {
    label: 'Ending',
    ids: [
      ['endingA', '1'],
      ['endingB', '2'],
      ['endingC', '3'],
    ],
  },
];

const FOLLOWS: [Follow, string, string][] = [
  ['fixed', 'Bypass', 'Never moves (drums, effects)'],
  ['bass', 'Bass', 'Follows the root, or the bass of a slash chord'],
  ['chord', 'Chord', 'Each note moves to the nearest note of the chord'],
  ['melody', 'Melody', 'Moves with the root, notes bent to fit the chord'],
];

const GRIDS: [number, string][] = [
  [480, '1/4'],
  [240, '1/8'],
  [160, '1/8 triplet'],
  [120, '1/16'],
  [80, '1/16 triplet'],
  [60, '1/32'],
];

export function Creator() {
  const { style, ui } = useApp();
  const phone = usePhone();
  const [page, setPage] = useState<Page>('basic');
  const [look, setLookState] = useState<Look>(savedLook);
  const setLook = (l: Look) => {
    setLookState(l);
    try {
      localStorage.setItem(LOOK_KEY, l);
    } catch {
      // Private browsing: only for now.
    }
  };
  useEffect(() => {
    transport.loopOne = true;
    if (midi().status === 'off') void connectMidi();
  }, []);
  if (!style) return null;
  return (
    <div className="kb">
      <div className="kb__panel">
        {!phone && <StyleButtons style={style} />}
        <div className="kb__screen" role="region" aria-label="Style Creator" data-look={look}>
          <div className="kb__title">
            <strong>Style Creator</strong>
            <span>{style.name}</span>
            <span className="kb__titlesec">{SECTION_LABELS[ui.section]}</span>
            <button className="kb__look" title="The look of this screen" onClick={() => setLook(look === 'instrument' ? 'lumora' : 'instrument')}>
              {look === 'instrument' ? 'Keyboard screen' : 'Lumora look'}
            </button>
          </div>
          <div className="kb__pages" role="tablist">
            {PAGES.map(([id, label]) => (
              <button key={id} className="kb__page" role="tab" aria-selected={page === id} onClick={() => setPage(id)}>
                {label}
              </button>
            ))}
          </div>
          <div className="kb__body">
            {!style.sections[ui.section] ? (
              <EmptySection style={style} section={ui.section} />
            ) : page === 'basic' ? (
              <Basic style={style} />
            ) : page === 'edit' ? (
              <Edit style={style} />
            ) : page === 'groove' ? (
              <Groove style={style} />
            ) : page === 'assembly' ? (
              <Assembly style={style} />
            ) : (
              <Parameter style={style} />
            )}
          </div>
        </div>
        {phone && <StyleButtons style={style} />}
      </div>
      <KeyBed />
    </div>
  );
}

/** A button with a lamp, as on the panel. */
function Lamp({ on, color = 'green', blink = false }: { on: boolean; color?: 'green' | 'red' | 'amber'; blink?: boolean }) {
  return <span className="lamp" data-on={on} data-color={color} data-blink={blink} aria-hidden="true" />;
}

function StyleButtons({ style }: { style: Style }) {
  const { ui } = useApp();
  const pos = usePosition();
  const playing = pos.state !== 'stopped';
  const [sync, setSync] = useState(false);
  const has = (id: SectionId) => !!style.sections[id];

  // Sync start: the style starts with the first chord played in the left hand.
  useEffect(() => {
    if (!sync) return;
    return onKeys(() => {
      const s = getState();
      if (transport.isPlaying() || !s.ui.arranger) return;
      for (const p of down)
        if (p < s.ui.split) {
          setSync(false);
          transport.loopOne = false;
          void transport.play(s.ui.section);
          return;
        }
    });
  }, [sync]);

  const press = (id: SectionId) => {
    setUi({ section: id });
    if (!has(id)) return;
    if (playing) transport.queue(id);
  };

  const startStop = () => {
    if (playing) {
      stopAll();
      return;
    }
    if (!has(ui.section)) return;
    const s = getState();
    if (s.ui.track && s.ui.rec === 'armed') {
      void startRecording();
      return;
    }
    transport.loopOne = true;
    void transport.play(ui.section);
  };

  return (
    <div className="kb__style" role="group" aria-label="Style buttons">
      {PANEL.map((g) => (
        <div key={g.label} className="kb__group">
          <span className="kb__label">{g.label}</span>
          <div className="kb__row">
            {g.ids.map(([id, text]) => (
              <button key={id} className="kb__btn" data-empty={!has(id)} aria-pressed={ui.section === id} title={SECTION_LABELS[id]} onClick={() => press(id)}>
                <Lamp
                  on={(playing && pos.section === id) || (!playing && ui.section === id)}
                  color={pos.next === id ? 'amber' : 'green'}
                  blink={pos.next === id}
                />
                {text}
              </button>
            ))}
          </div>
        </div>
      ))}
      <div className="kb__group">
        <span className="kb__label">Style</span>
        <div className="kb__row">
          <button className="kb__btn" aria-pressed={ui.arranger} title="The left hand plays the chords" onClick={() => setUi({ arranger: !ui.arranger })}>
            <Lamp on={ui.arranger} />
            ACMP
          </button>
          <button className="kb__btn" aria-pressed={sync} title="Starts with the first chord in the left hand" onClick={() => setSync((v) => !v)}>
            <Lamp on={sync} blink={sync} />
            Sync start
          </button>
          <button className="kb__btn kb__btn--start" aria-pressed={playing} onClick={startStop}>
            <Lamp on={playing} color={ui.rec === 'on' ? 'red' : 'green'} blink={playing} />
            Start / Stop
          </button>
        </div>
      </div>
    </div>
  );
}

function EmptySection({ style, section }: { style: Style; section: SectionId }) {
  const others = SECTIONS.filter((s) => style.sections[s]);
  return (
    <div className="kb__empty">
      <p>{SECTION_LABELS[section]} is empty.</p>
      <div className="kb__line">
        <button
          className="btn btn--primary"
          onClick={() => addSection(section, section.startsWith('fill') || section === 'break' ? 1 : section.startsWith('main') ? 4 : 2)}
        >
          Start it empty
        </button>
        {others.length > 0 && (
          <select
            className="input"
            aria-label="Start as a copy of"
            value=""
            onChange={(e) => e.target.value && addSection(section, 4, e.target.value as SectionId)}
          >
            <option value="">Start as a copy of…</option>
            {others.map((o) => (
              <option key={o} value={o}>
                {SECTION_LABELS[o]}
              </option>
            ))}
          </select>
        )}
      </div>
    </div>
  );
}

/** Section, length, and the eight channels with their sound, record and on/off. */
function Basic({ style }: { style: Style }) {
  const { ui } = useApp();
  const sec = style.sections[ui.section]!;
  const pos = usePosition();
  const chord = useChordName();
  const bar = barTicks(style);
  const at = pos.state === 'playing' && pos.section === ui.section ? `${Math.floor(pos.tick / bar) + 1}` : '–';
  return (
    <>
      <div className="kb__line">
        <label className="kb__field">
          <span>Section</span>
          <select className="input" value={ui.section} onChange={(e) => setUi({ section: e.target.value as SectionId })}>
            {SECTIONS.map((s) => (
              <option key={s} value={s}>
                {SECTION_LABELS[s]}
                {style.sections[s] ? '' : ' (empty)'}
              </option>
            ))}
          </select>
        </label>
        <label className="kb__field">
          <span>Length</span>
          <select className="input" value={sec.bars} onChange={(e) => setBars(ui.section, Number(e.target.value))}>
            {[1, 2, 3, 4, 5, 6, 7, 8, 12, 16, 24, 32].map((b) => (
              <option key={b} value={b}>
                {b} {b === 1 ? 'bar' : 'bars'}
              </option>
            ))}
          </select>
        </label>
        <label className="kb__field">
          <span>Tempo</span>
          <input
            className="input input--num"
            type="number"
            inputMode="numeric"
            min={30}
            max={300}
            value={style.tempo}
            onChange={(e) => {
              const v = Math.round(Number(e.target.value));
              if (v >= 30 && v <= 300) change((s) => ({ ...s, tempo: v }), 'tempo');
            }}
          />
        </label>
        <div className="kb__readout" aria-label="Bar and chord">
          <span>Bar {at}</span>
          <strong>{chord}</strong>
        </div>
      </div>
      <div className="kb__channels" role="list">
        {style.tracks.map((t, i) => (
          <Channel key={t.id} n={i + 1} track={t} notes={sec.notes[t.id]?.length ?? 0} />
        ))}
      </div>
      <p className="kb__hint">
        Press Rec on a channel, then Start / Stop: it counts in and records while the section loops. Write over the chord shown on the Parameter page (
        {chordName(style.source)}); the style moves it to every chord you play.
      </p>
    </>
  );
}

function Channel({ n, track, notes }: { n: number; track: Track; notes: number }) {
  const { ui } = useApp();
  const [picking, setPicking] = useState(false);
  const sound = useSoundName(track.voice);
  const armed = ui.track === track.id && ui.rec !== 'off';
  return (
    <div className="kb__ch" role="listitem" aria-selected={ui.track === track.id} onClick={() => setUi({ track: track.id })}>
      <span className="kb__chn" style={{ background: PART_COLOR[track.part] }}>
        {n}
      </span>
      <span className="kb__chname">
        <strong>{track.name}</strong>
        <button
          className="kb__sound"
          onClick={(e) => {
            e.stopPropagation();
            setPicking(true);
          }}
        >
          {sound} ▾
        </button>
      </span>
      <span className="kb__count">{notes ? `${notes} notes` : 'Empty'}</span>
      <button
        className="kb__rec"
        aria-pressed={armed}
        aria-label={`Record ${track.name}`}
        onClick={(e) => {
          e.stopPropagation();
          if (armed) {
            stopAll();
            setUi({ rec: 'off' });
          } else {
            stopAll();
            setUi({ track: track.id, rec: 'armed' });
          }
        }}
      >
        Rec
      </button>
      <button
        className="kb__onoff"
        aria-pressed={!track.mute}
        aria-label={`${track.name} on or off`}
        onClick={(e) => {
          e.stopPropagation();
          setTrack(track.id, { mute: !track.mute });
        }}
      >
        {track.mute ? 'Off' : 'On'}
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

/** The channel the edit pages work on. */
function ChannelChoice({ style }: { style: Style }) {
  const { ui } = useApp();
  return (
    <label className="kb__field">
      <span>Channel</span>
      <select className="input" value={ui.track ?? ''} onChange={(e) => setUi({ track: e.target.value })}>
        {style.tracks.map((t, i) => (
          <option key={t.id} value={t.id}>
            {i + 1} {t.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function useChannel(style: Style) {
  const { ui } = useApp();
  const track = style.tracks.find((t) => t.id === ui.track) ?? style.tracks[0]!;
  const sec = style.sections[ui.section]!;
  const notes = sec.notes[track.id] ?? [];
  const edit = (fn: (ns: Note[]) => Note[], done: string) => {
    setNotes(getState().ui.section, track.id, fn);
    toast(done);
  };
  return { track, sec, notes, edit, bar: barTicks(style) };
}

function Bars({ value, onChange, max, label }: { value: number; onChange: (v: number) => void; max: number; label: string }) {
  return (
    <label className="kb__field kb__field--small">
      <span>{label}</span>
      <select className="input" value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {Array.from({ length: max }, (_, i) => i + 1).map((b) => (
          <option key={b} value={b}>
            {b}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Channel edit: quantize, velocity, bar copy, bar clear, remove a drum. */
function Edit({ style }: { style: Style }) {
  const { track, sec, notes, edit, bar } = useChannel(style);
  const [grid, setGrid] = useState(120);
  const [strength, setStrength] = useState(100);
  const [vel, setVel] = useState(10);
  const [from, setFrom] = useState(1);
  const [to, setTo] = useState(1);
  const [dest, setDest] = useState(Math.min(2, sec.bars));
  const [cf, setCf] = useState(1);
  const [ct, setCt] = useState(sec.bars);
  const drums = track.part.startsWith('rhythm');
  const used = keysUsed(notes);
  const [key, setKey] = useState<number | null>(null);
  const k = key !== null && used.includes(key) ? key : (used[0] ?? null);
  const range = `bars ${Math.min(from, to)}–${Math.max(from, to)}`;
  return (
    <div className="kb__tools">
      <div className="kb__line">
        <ChannelChoice style={style} />
        <span className="kb__hint">{notes.length} notes in this section</span>
      </div>
      <fieldset className="kb__tool">
        <legend>Quantize</legend>
        <label className="kb__field kb__field--small">
          <span>Size</span>
          <select className="input" value={grid} onChange={(e) => setGrid(Number(e.target.value))}>
            {GRIDS.map(([g, l]) => (
              <option key={g} value={g}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="kb__field kb__field--small">
          <span>Strength {strength}%</span>
          <input type="range" min={0} max={100} step={5} value={strength} onChange={(e) => setStrength(Number(e.target.value))} />
        </label>
        <button className="btn" disabled={!notes.length} onClick={() => edit((ns) => quantizeNotes(ns, grid, strength), `${track.name}: quantized`)}>
          Apply
        </button>
      </fieldset>
      <fieldset className="kb__tool">
        <legend>Velocity change</legend>
        <label className="kb__field kb__field--small">
          <span>
            {vel > 0 ? '+' : ''}
            {vel}%
          </span>
          <input type="range" min={-50} max={50} step={5} value={vel} onChange={(e) => setVel(Number(e.target.value))} />
        </label>
        <button
          className="btn"
          disabled={!notes.length || vel === 0}
          onClick={() => edit((ns) => changeVelocity(ns, vel), `${track.name}: ${vel > 0 ? 'louder' : 'softer'}`)}
        >
          Apply
        </button>
      </fieldset>
      <fieldset className="kb__tool">
        <legend>Bar copy</legend>
        <Bars label="From bar" value={from} onChange={setFrom} max={sec.bars} />
        <Bars label="To bar" value={to} onChange={setTo} max={sec.bars} />
        <Bars label="Copy to bar" value={dest} onChange={setDest} max={sec.bars} />
        <button
          className="btn"
          disabled={!notes.length}
          onClick={() => edit((ns) => copyBars(ns, { from, to }, dest, bar, sec.bars), `${track.name}: ${range} copied to bar ${dest}`)}
        >
          Apply
        </button>
      </fieldset>
      <fieldset className="kb__tool">
        <legend>Bar clear</legend>
        <Bars label="From bar" value={cf} onChange={setCf} max={sec.bars} />
        <Bars label="To bar" value={Math.min(ct, sec.bars)} onChange={setCt} max={sec.bars} />
        <button className="btn" disabled={!notes.length} onClick={() => edit((ns) => clearBars(ns, { from: cf, to: ct }, bar), `${track.name}: bars cleared`)}>
          Apply
        </button>
      </fieldset>
      {drums && (
        <fieldset className="kb__tool">
          <legend>Remove a drum</legend>
          <label className="kb__field kb__field--small">
            <span>Drum</span>
            <select className="input" value={k ?? ''} onChange={(e) => setKey(Number(e.target.value))} disabled={!used.length}>
              {used.map((p) => (
                <option key={p} value={p}>
                  {drumName(p)}
                </option>
              ))}
            </select>
          </label>
          <button className="btn" disabled={k === null} onClick={() => k !== null && edit((ns) => removeKey(ns, k), `${drumName(k)} removed`)}>
            Remove
          </button>
        </fieldset>
      )}
      <p className="kb__hint">Every edit can be undone (Ctrl+Z, or the arrow at the top).</p>
    </div>
  );
}

/** Groove: swing and a human feel, for one channel or the whole section. */
function Groove({ style }: { style: Style }) {
  const { ui } = useApp();
  const { track, notes, edit } = useChannel(style);
  const [grid, setGrid] = useState(240);
  const [swing, setSwing] = useState(50);
  const [feel, setFeel] = useState(20);
  const all = () => {
    change((s) => {
      const sec = s.sections[ui.section];
      if (!sec) return s;
      const out: Record<string, Note[]> = {};
      for (const [id, ns] of Object.entries(sec.notes)) out[id] = groove(ns, grid, swing, feel);
      return { ...s, sections: { ...s.sections, [ui.section]: { ...sec, notes: out } } };
    });
    toast(`${SECTION_LABELS[ui.section]}: groove applied to every channel`);
  };
  return (
    <div className="kb__tools">
      <div className="kb__line">
        <ChannelChoice style={style} />
      </div>
      <fieldset className="kb__tool">
        <legend>Swing and feel</legend>
        <label className="kb__field kb__field--small">
          <span>On</span>
          <select className="input" value={grid} onChange={(e) => setGrid(Number(e.target.value))}>
            <option value={240}>1/8 notes</option>
            <option value={120}>1/16 notes</option>
          </select>
        </label>
        <label className="kb__field kb__field--small">
          <span>Swing {swing}%</span>
          <input type="range" min={0} max={100} step={5} value={swing} onChange={(e) => setSwing(Number(e.target.value))} />
        </label>
        <label className="kb__field kb__field--small">
          <span>Human feel {feel}</span>
          <input type="range" min={0} max={100} step={5} value={feel} onChange={(e) => setFeel(Number(e.target.value))} />
        </label>
      </fieldset>
      <div className="kb__line">
        <button
          className="btn btn--primary"
          disabled={!notes.length}
          onClick={() => edit((ns) => groove(ns, grid, swing, feel), `${track.name}: groove applied`)}
        >
          Apply to {track.name}
        </button>
        <button className="btn" onClick={all}>
          Apply to every channel
        </button>
      </div>
      <p className="kb__hint">Swing 50% is a light shuffle, 66% a full triplet feel. Human feel moves notes and loudness a little, as a player does.</p>
    </div>
  );
}

/** Assembly: take a channel from another section, or from another style in the library. */
function Assembly({ style }: { style: Style }) {
  const { ui } = useApp();
  const { track, sec } = useChannel(style);
  const [styles, setStyles] = useState<StyleSummary[]>([]);
  const [fromStyle, setFromStyle] = useState<string>(style.id);
  const [other, setOther] = useState<Style | null>(null);
  const [fromSection, setFromSection] = useState<SectionId>(ui.section);
  const [fromTrack, setFromTrack] = useState<string>(track.id);
  useEffect(() => {
    void listStyles().then(setStyles);
  }, []);
  useEffect(() => {
    if (fromStyle === style.id) setOther(null);
    else void loadStyle(fromStyle).then(setOther);
  }, [fromStyle, style.id]);
  const src = fromStyle === style.id ? style : other;
  const srcSec = src?.sections[fromSection];
  const srcTrack = src?.tracks.find((t) => t.id === fromTrack) ?? src?.tracks.find((t) => t.part === track.part);
  const take = () => {
    if (!src || !srcSec || !srcTrack) return;
    const notes = assemble(srcSec.notes[srcTrack.id] ?? [], sectionTicks(src, srcSec), sectionTicks(style, sec));
    setNotes(ui.section, track.id, () => notes);
    toast(`${track.name} now plays ${srcTrack.name} from ${src === style ? '' : `${src.name}, `}${SECTION_LABELS[fromSection]}`);
  };
  return (
    <div className="kb__tools">
      <div className="kb__line">
        <ChannelChoice style={style} />
        <span className="kb__hint">is replaced by:</span>
      </div>
      <fieldset className="kb__tool">
        <legend>Copy from</legend>
        <label className="kb__field">
          <span>Style</span>
          <select className="input" value={fromStyle} onChange={(e) => setFromStyle(e.target.value)}>
            <option value={style.id}>This style</option>
            {styles
              .filter((s) => s.id !== style.id)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </select>
        </label>
        <label className="kb__field kb__field--small">
          <span>Section</span>
          <select className="input" value={fromSection} onChange={(e) => setFromSection(e.target.value as SectionId)}>
            {SECTIONS.filter((s) => src?.sections[s]).map((s) => (
              <option key={s} value={s}>
                {SECTION_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="kb__field kb__field--small">
          <span>Channel</span>
          <select className="input" value={srcTrack?.id ?? ''} onChange={(e) => setFromTrack(e.target.value)}>
            {src?.tracks.map((t, i) => (
              <option key={t.id} value={t.id}>
                {i + 1} {t.name}
              </option>
            ))}
          </select>
        </label>
        <button className="btn btn--primary" disabled={!srcSec || !srcTrack} onClick={take}>
          Copy
        </button>
      </fieldset>
      <p className="kb__hint">A shorter part repeats to fill this section; a longer one is cut at its end. The sound is not changed.</p>
    </div>
  );
}

/** Parameter: how each channel follows the chords, and the chord it is written over. */
function Parameter({ style }: { style: Style }) {
  return (
    <div className="kb__tools">
      <div className="kb__line">
        <span className="kb__field">
          <span>Source chord</span>
          <strong className="kb__big">{chordName(style.source)}</strong>
        </span>
        <span className="kb__hint">Record every channel over this chord. Yamaha styles use Cmaj7, so the keyboard reads them the same way.</span>
      </div>
      <div className="kb__params" role="table" aria-label="How each channel follows the chords">
        {style.tracks.map((t, i) => (
          <div key={t.id} className="kb__param" role="row">
            <span className="kb__chn" style={{ background: PART_COLOR[t.part] }}>
              {i + 1}
            </span>
            <strong>{t.name}</strong>
            <select className="input" aria-label={`${t.name} follows`} value={t.follow} onChange={(e) => setTrack(t.id, { follow: e.target.value as Follow })}>
              {FOLLOWS.map(([f, label]) => (
                <option key={f} value={f}>
                  {label}
                </option>
              ))}
            </select>
            <span className="kb__hint">{FOLLOWS.find(([f]) => f === t.follow)?.[2]}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** The keys: as many as fit (61 on a computer), the chord area marked, with octave buttons when they don't all fit. */
function KeyBed() {
  const { ui } = useApp();
  const box = useRef<HTMLDivElement>(null);
  const { w } = useCanvasSize(box);
  const [, force] = useState(0);
  useEffect(() => onKeys(() => force((n) => n + 1)), []);
  // About 22 px a white key at least; 61 keys (C1–C6) when they fit.
  const whitesFit = w === 0 ? 36 : Math.max(10, Math.floor(w / 22));
  const octaves = Math.max(1, Math.min(5, Math.floor((whitesFit - 1) / 7)));
  const span = octaves * 12 + 1;
  const [low, setLow] = useState(36);
  const start = Math.max(24, Math.min(96 - span + 1, octaves >= 5 ? 36 : low));
  const keys = useMemo(() => Array.from({ length: span }, (_, i) => start + i), [start, span]);
  const whites = keys.filter((p) => !isBlack(p));
  const pressed = useRef(new Map<number, number>());
  const press = (e: React.PointerEvent, p: number) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    pressed.current.set(e.pointerId, p);
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    noteDown(p, Math.round(60 + Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) * 60));
  };
  const release = (e: React.PointerEvent) => {
    const p = pressed.current.get(e.pointerId);
    if (p === undefined) return;
    pressed.current.delete(e.pointerId);
    noteUp(p);
  };
  const enter = (e: React.PointerEvent, p: number) => {
    if (!pressed.current.has(e.pointerId) || e.buttons === 0) return;
    release(e);
    press(e, p);
  };
  const left = (p: number) => ui.arranger && ui.rec === 'off' && p < ui.split;
  return (
    <div className="kb__keys">
      {octaves < 5 && (
        <button className="kb__oct" aria-label="Lower keys" onClick={() => setLow((l) => Math.max(24, l - 12))}>
          ‹
        </button>
      )}
      <div ref={box} className="kb__bed" onPointerUp={release} onPointerCancel={release} onPointerLeave={release}>
        {whites.map((p) => {
          const black = p + 1;
          const hasBlack = isBlack(black) && black <= start + span - 1;
          return (
            <div key={p} className="key" data-down={down.has(p)} data-left={left(p)} onPointerDown={(e) => press(e, p)} onPointerEnter={(e) => enter(e, p)}>
              {p % 12 === 0 && <span className="key__label">{`C${p / 12 - 1}`}</span>}
              {p === ui.split && ui.arranger && <span className="kb__split" title="Split point" />}
              {hasBlack && (
                <div
                  className="key key--black"
                  style={{ left: '62%', width: '76%' }}
                  data-down={down.has(black)}
                  data-left={left(black)}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    press(e, black);
                  }}
                  onPointerEnter={(e) => {
                    e.stopPropagation();
                    enter(e, black);
                  }}
                />
              )}
            </div>
          );
        })}
      </div>
      {octaves < 5 && (
        <button className="kb__oct" aria-label="Higher keys" onClick={() => setLow((l) => Math.min(96 - span + 1, l + 12))}>
          ›
        </button>
      )}
    </div>
  );
}
