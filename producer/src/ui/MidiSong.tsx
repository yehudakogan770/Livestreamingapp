// MIDI song to style (app/midiSong.ts): open a MIDI song, check which part
// each channel goes to and which section each stretch of the song becomes,
// then make the style (opened in Make, with the Song laid out like the
// MIDI song).

import { useRef, useState } from 'react';
import type { PartId, SectionId } from '../model';
import { PARTS, PART_COLOR, PART_NAMES } from '../model';
import { importMidi } from '../formats/midi';
import { SEGMENT_SECTIONS, barChords, planMidiSong, styleFromMidiSong, type ChannelTarget, type MidiSongPlan, type SongSegment } from '../app/midiSong';
import { noteName, pitchName } from '../theory/chords';
import { saveStyle } from '../store/library';
import { openStyle, toast } from '../store/state';
import { Dialog } from './Dialog';
import { sectionName } from './sectionNames';
import './midiSong.css';

export function MidiSong({ onClose }: { onClose: () => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const [plan, setPlan] = useState<MidiSongPlan | null>(null);
  const [targets, setTargets] = useState<Record<number, ChannelTarget>>({});
  const [segments, setSegments] = useState<SongSegment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);

  const read = async (f: File) => {
    setError(null);
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const m = importMidi(bytes);
      if (!m.tracks.some((t) => t.notes.length)) throw new Error('empty');
      const p = planMidiSong(m, f.name.replace(/\.[^.]+$/, ''));
      setPlan(p);
      setTargets(Object.fromEntries(p.channels.map((c) => [c.index, c.guess])));
      setSegments(p.segments.map((s) => ({ ...s })));
    } catch {
      setPlan(null);
      setError('This file could not be read as a MIDI song (.mid). Choose a Standard MIDI File with notes in it.');
    }
  };

  const make = async () => {
    if (!plan) return;
    const res = styleFromMidiSong(plan, targets, segments);
    try {
      await saveStyle(res.style);
    } catch {
      // It still opens; saving tries again with the next change.
    }
    openStyle(res.style);
    onClose();
    const took = res.fromSong.map(sectionName).join(', ');
    toast(`From the song: ${took}.${res.made.length ? ` ${res.made.length} more made from them.` : ''}`);
  };

  const used = (part: PartId) => Object.values(targets).filter((t) => t === part).length;

  return (
    <Dialog label="MIDI song to style" onClose={onClose} className="dialog midisong">
      <h2>MIDI song to style</h2>
      {!plan ? (
        <>
          <p>
            Open a MIDI song. Its drums, bass, chords, pads and phrases become the style's parts, its verse and chorus become Main A to D, and the bars into
            each become the fills, with the song's own intro and ending. Every part is moved to the source chord, so the style follows your left hand.
          </p>
          <div
            className="midisong__drop"
            data-drag={drag || undefined}
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              const f = e.dataTransfer.files[0];
              if (f) void read(f);
            }}
          >
            <button className="btn btn--primary" onClick={() => picker.current?.click()} autoFocus>
              Choose a MIDI song…
            </button>
            <span className="hint">or drop a .mid file here</span>
          </div>
          {error && <p className="midisong__error">{error}</p>}
          <input
            ref={picker}
            type="file"
            hidden
            accept=".mid,.midi,.kar"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void read(f);
            }}
          />
          <div className="dialog__foot">
            <button className="btn" onClick={onClose}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="midisong__sum">
            <b>{plan.name}</b>: {plan.tempo} BPM, {plan.beatsPerBar}/{plan.beatUnit}, {plan.bars} bars, {noteName(plan.key.root)}{' '}
            {plan.key.minor ? 'minor' : 'major'}
          </p>
          <h3 className="midisong__h">Channels</h3>
          <div className="midisong__chans" role="table" aria-label="Channels">
            <div className="midisong__row midisong__row--head" role="row">
              <span role="columnheader">Channel</span>
              <span role="columnheader">Notes</span>
              <span role="columnheader" className="midisong__why">
                Plays
              </span>
              <span role="columnheader">Part</span>
            </div>
            {plan.channels.map((c) => {
              const lo = Math.min(...c.notes.map((n) => n.pitch));
              const hi = Math.max(...c.notes.map((n) => n.pitch));
              const to = targets[c.index] ?? c.guess;
              return (
                <div key={c.index} className="midisong__row" role="row" data-skip={to === 'skip' || undefined}>
                  <span role="cell" className="midisong__name" title={c.name}>
                    <span className="midisong__dot" style={{ background: to === 'skip' ? 'transparent' : PART_COLOR[to] }} />
                    {c.name}
                    <span className="midisong__ch">{c.drums ? 'Drums' : `Ch ${c.channel + 1}`}</span>
                  </span>
                  <span role="cell" className="midisong__num">
                    {c.notes.length}
                    {!c.drums && (
                      <span className="midisong__range">
                        {' '}
                        {pitchName(lo)}–{pitchName(hi)}
                      </span>
                    )}
                  </span>
                  <span role="cell" className="midisong__why">
                    {c.why}
                  </span>
                  <span role="cell">
                    <select
                      className="input"
                      aria-label={`Part for ${c.name}`}
                      value={to}
                      onChange={(e) => setTargets({ ...targets, [c.index]: e.target.value as ChannelTarget })}
                    >
                      <option value="skip">Leave out</option>
                      {PARTS.map((p) => (
                        <option key={p} value={p}>
                          {PART_NAMES[p]}
                          {used(p) > (to === p ? 1 : 0) ? ' (shared)' : ''}
                        </option>
                      ))}
                    </select>
                  </span>
                </div>
              );
            })}
          </div>
          <h3 className="midisong__h">Sections</h3>
          <div className="midisong__segs" role="list" aria-label="Sections of the song">
            {segments.map((s, i) => (
              <div key={s.start} className="midisong__seg" role="listitem" style={{ flexGrow: s.bars }} data-role={s.section.slice(0, 4)}>
                <span className="midisong__bars">
                  Bars {s.start + 1}–{s.start + s.bars}
                  {s.name ? `: ${s.name}` : ''}
                </span>
                <select
                  className="input"
                  aria-label={`Section for bars ${s.start + 1} to ${s.start + s.bars}`}
                  value={s.section}
                  onChange={(e) => setSegments(segments.map((x, j) => (j === i ? { ...x, section: e.target.value as SectionId } : x)))}
                >
                  {SEGMENT_SECTIONS.map((id) => (
                    <option key={id} value={id}>
                      {sectionName(id)}
                    </option>
                  ))}
                </select>
                <span className="midisong__chords" title={barChords(plan, s.start, s.bars).join(' | ')}>
                  {[
                    ...new Set(
                      barChords(plan, s.start, Math.min(8, s.bars))
                        .flatMap((x) => x.split(' '))
                        .filter(Boolean),
                    ),
                  ]
                    .slice(0, 4)
                    .join(' ')}
                </span>
              </div>
            ))}
          </div>
          <p className="hint">
            Each Main is a loop from its section of the song; the bar before a new Main becomes its fill. Intros, endings, fills and Mains the song has no part
            for are made from these.
          </p>
          <div className="dialog__foot">
            <button className="btn" onClick={() => setPlan(null)}>
              Another file
            </button>
            <button className="btn btn--primary" onClick={() => void make()} disabled={!Object.values(targets).some((t) => t !== 'skip')}>
              Make the style
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}
