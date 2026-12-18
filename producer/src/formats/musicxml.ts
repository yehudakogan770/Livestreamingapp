// MusicXML (4.0, partwise) from a sheet (theory/sheet.ts): the notation
// programs (MuseScore, Sibelius, Finale, Dorico, Logic) open it with the same
// notes, ties, beams, accidentals, chord symbols and section marks the sheet
// shows.

import { PPQ, type ChordType } from '../model';
import { NOTE_NAMES, mod12, parseChord } from '../theory/chords';
import type { Ev, Head, Sheet } from '../theory/sheet';

const KIND: Record<ChordType, string> = {
  maj: 'major',
  maj6: 'major-sixth',
  maj7: 'major-seventh',
  'maj7#11': 'major-seventh',
  add9: 'major',
  'maj7(9)': 'major-ninth',
  'maj6(9)': 'major-sixth',
  aug: 'augmented',
  min: 'minor',
  min6: 'minor-sixth',
  min7: 'minor-seventh',
  min7b5: 'half-diminished',
  'min(9)': 'minor',
  'min7(9)': 'minor-ninth',
  'min7(11)': 'minor-11th',
  minMaj7: 'major-minor',
  'minMaj7(9)': 'major-minor',
  dim: 'diminished',
  dim7: 'diminished-seventh',
  '7': 'dominant',
  '7sus4': 'suspended-fourth',
  '7b5': 'dominant',
  '7(9)': 'dominant-ninth',
  '7#11': 'dominant',
  '7(13)': 'dominant-13th',
  '7(b9)': 'dominant',
  '7(b13)': 'dominant',
  '7(#9)': 'dominant',
  maj7aug: 'augmented-seventh',
  '7aug': 'augmented-seventh',
  '1+8': 'none',
  '1+5': 'power',
  sus4: 'suspended-fourth',
  sus2: 'suspended-second',
};

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A root (pitch class) as MusicXML's step and alter, spelled as chord charts do. */
function rootXml(pc: number, tag: 'root' | 'bass'): string {
  const name = NOTE_NAMES[mod12(pc)]!;
  const alter = name.endsWith('#') ? 1 : name.endsWith('b') ? -1 : 0;
  return `<${tag}-step>${name[0]}</${tag}-step>${alter ? `<${tag}-alter>${alter}</${tag}-alter>` : ''}`;
}

function harmonyXml(name: string, offset: number): string {
  const c = parseChord(name);
  if (!c) return '';
  const suffix = name.slice(NOTE_NAMES[c.root]!.length).split('/')[0] ?? '';
  return (
    `<harmony print-frame="no"><root>${rootXml(c.root, 'root')}</root><kind text="${esc(suffix)}">${KIND[c.type]}</kind>` +
    `${c.bass !== undefined && mod12(c.bass) !== mod12(c.root) ? `<bass>${rootXml(c.bass, 'bass')}</bass>` : ''}${offset ? `<offset>${offset}</offset>` : ''}</harmony>`
  );
}

const ACC: Record<NonNullable<Head['accidental']>, string> = {
  sharp: 'sharp',
  flat: 'flat',
  natural: 'natural',
  'double-sharp': 'double-sharp',
  'double-flat': 'flat-flat',
};

/** The beam levels an event has (1 for an eighth, 2 a 16th, 3 a 32nd). */
function beamLevels(e: Ev): number {
  return e.value === 'eighth' ? 1 : e.value === '16th' ? 2 : e.value === '32nd' ? 3 : 0;
}

/** Each beamed event's <beam> values by level, as the drawing beams them. */
function beamsOf(events: readonly Ev[]): Map<Ev, string[]> {
  const out = new Map<Ev, string[]>();
  let group: Ev[] = [];
  const flush = () => {
    group.forEach((e, i) => {
      const values: string[] = [i === 0 ? 'begin' : i === group.length - 1 ? 'end' : 'continue'];
      for (let level = 2; level <= beamLevels(e); level++) {
        const prev = i > 0 && beamLevels(group[i - 1]!) >= level;
        const next = i < group.length - 1 && beamLevels(group[i + 1]!) >= level;
        values.push(prev && next ? 'continue' : prev ? 'end' : next ? 'begin' : i === group.length - 1 ? 'backward hook' : 'forward hook');
      }
      out.set(e, values);
    });
    group = [];
  };
  for (const e of events) {
    if (e.beam === 'begin') {
      flush();
      group = [e];
    } else if (e.beam === 'continue') group.push(e);
    else if (e.beam === 'end') {
      group.push(e);
      flush();
    }
  }
  flush();
  return out;
}

export interface MusicXmlMeta {
  title: string;
  part: string;
  tempo?: number;
}

/** The sheet as a MusicXML document. */
export function sheetToMusicXml(sheet: Sheet, meta: MusicXmlMeta): string {
  const div = PPQ;
  const staves = sheet.clefs.length;
  const drums = sheet.clefs[0] === 'percussion';
  const clefXml = sheet.clefs
    .map((c, i) => {
      const n = staves > 1 ? ` number="${i + 1}"` : '';
      return c === 'treble' ? `<clef${n}><sign>G</sign><line>2</line></clef>` : c === 'bass' ? `<clef${n}><sign>F</sign><line>4</line></clef>` : `<clef${n}><sign>percussion</sign></clef>`;
    })
    .join('');
  // Heads tied in from the event before, per staff and voice.
  const tiedIn = new Map<string, Set<number>>();
  const measures: string[] = [];
  for (const bar of sheet.bars) {
    let m = `<measure number="${bar.index + 1}">`;
    if (bar.index === 0) {
      m += `<attributes><divisions>${div}</divisions>`;
      if (!drums) m += `<key><fifths>${sheet.key.fifths}</fifths><mode>${sheet.key.minor ? 'minor' : 'major'}</mode></key>`;
      m += `<time><beats>${sheet.beatsPerBar}</beats><beat-type>${sheet.beatUnit}</beat-type></time>`;
      if (staves > 1) m += `<staves>${staves}</staves>`;
      m += `${clefXml}</attributes>`;
      if (meta.tempo)
        m += `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${Math.round(meta.tempo)}</per-minute></metronome></direction-type><sound tempo="${Math.round(meta.tempo)}"/></direction>`;
    }
    if (bar.mark) m += `<direction placement="above"><direction-type><rehearsal>${esc(bar.mark)}</rehearsal></direction-type></direction>`;
    for (const c of bar.chords) m += harmonyXml(c.name, c.at);
    let first = true;
    bar.staves.forEach((st, si) => {
      st.voices.forEach((v) => {
        if (!first) m += `<backup><duration>${bar.length}</duration></backup>`;
        first = false;
        const voiceNo = si * 4 + v.n;
        const key = `${si}:${v.n}`;
        const beams = beamsOf(v.events);
        for (const e of v.events) {
          const ins = tiedIn.get(key) ?? new Set<number>();
          const next = new Set<number>();
          if (!e.heads.length) {
            m += `<note>${e.measureRest ? '<rest measure="yes"/>' : '<rest/>'}<duration>${e.dur}</duration><voice>${voiceNo}</voice>`;
            if (!e.measureRest) m += `<type>${e.value}</type>${e.dots ? '<dot/>' : ''}`;
            if (staves > 1) m += `<staff>${si + 1}</staff>`;
            m += '</note>';
            tiedIn.set(key, next);
            continue;
          }
          const stem = v.stem === 'auto' ? '' : `<stem>${v.stem}</stem>`;
          e.heads.forEach((h, hi) => {
            const stop = ins.has(h.pitch);
            const start = h.tie;
            if (start) next.add(h.pitch);
            m += '<note>';
            if (hi > 0) m += '<chord/>';
            if (drums) m += `<unpitched><display-step>${h.step}</display-step><display-octave>${h.octave}</display-octave></unpitched>`;
            else m += `<pitch><step>${h.step}</step>${h.alter ? `<alter>${h.alter}</alter>` : ''}<octave>${h.octave}</octave></pitch>`;
            m += `<duration>${e.dur}</duration>`;
            if (stop) m += '<tie type="stop"/>';
            if (start) m += '<tie type="start"/>';
            m += `<voice>${voiceNo}</voice><type>${e.value}</type>${e.dots ? '<dot/>' : ''}`;
            if (h.accidental) m += `<accidental>${ACC[h.accidental]}</accidental>`;
            m += h.slash ? '<stem>none</stem><notehead>slash</notehead>' : `${stem}${h.x ? '<notehead>x</notehead>' : ''}`;
            if (staves > 1) m += `<staff>${si + 1}</staff>`;
            if (hi === 0) (beams.get(e) ?? []).forEach((b, i) => (m += `<beam number="${i + 1}">${b}</beam>`));
            const notations = `${stop ? '<tied type="stop"/>' : ''}${start ? '<tied type="start"/>' : ''}${h.open ? '<technical><open/></technical>' : ''}`;
            if (notations) m += `<notations>${notations}</notations>`;
            m += '</note>';
          });
          tiedIn.set(key, next);
        }
      });
    });
    if (bar.index === sheet.bars.length - 1) m += '<barline location="right"><bar-style>light-heavy</bar-style></barline>';
    m += '</measure>';
    measures.push(m);
  }
  const today = new Date().toISOString().slice(0, 10);
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n' +
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n' +
    `<score-partwise version="4.0"><work><work-title>${esc(meta.title)}</work-title></work>` +
    `<identification><encoding><software>Lumora Producer</software><encoding-date>${today}</encoding-date></encoding></identification>` +
    `<part-list><score-part id="P1"><part-name>${esc(meta.part)}</part-name></score-part></part-list>` +
    `<part id="P1">${measures.join('\n')}</part></score-partwise>\n`
  );
}
