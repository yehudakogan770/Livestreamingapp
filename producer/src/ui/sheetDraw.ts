// Draws a sheet (theory/sheet.ts) as SVG: systems of bars spaced by their
// notes and justified to the width, with clefs, key and time signatures,
// noteheads, stems, flags, beams, ties, dots, rests, accidentals, ledger
// lines, chord symbols and section marks. The same drawing is shown on the
// screen and printed (in pages), so what is seen is what prints.

import { PPQ } from '../model';
import { VALUE_TICKS, keySteps, type Bar, type Clef, type Ev, type Head, type Sheet, type Voice } from '../theory/sheet';
import { BASS_CLEF, FLAG_UP, FLAT, NATURAL, QUARTER_REST, REST_HOOK, SHARP, TREBLE_CLEF, bracePath } from './sheetGlyphs';

const INK = '#111';
const SERIF = "'Times New Roman', Times, 'Liberation Serif', serif";
const SANS = "'Inter Variable', Inter, 'Segoe UI', Arial, sans-serif";

export interface DrawOptions {
  /** Width to fill (px). */
  width: number;
  /** One staff space (px): 10 tenths of every glyph. */
  space: number;
  title?: string;
  subtitle?: string;
  tempo?: number;
}

/** Where a bar is drawn: its edges and the x of each moment (ticks from its start) it spaces. */
export interface BarBox {
  index: number;
  x0: number;
  x1: number;
  ticks: number[];
  xs: number[];
}

export interface SystemBox {
  /** The system's place on the drawing (px from its top). */
  top: number;
  height: number;
  /** The first staff's top line and the last staff's bottom line (from the system's top). */
  staffTop: number;
  staffBottom: number;
  bars: BarBox[];
}

export interface Drawn {
  width: number;
  height: number;
  /** The SVG markup (a whole <svg> element). */
  svg: string;
  systems: SystemBox[];
}

// ---- Small SVG helpers ----------------------------------------------------------------

const f = (n: number) => (Math.round(n * 100) / 100).toString();
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

class Ink {
  parts: string[] = [];
  minY = Infinity;
  maxY = -Infinity;
  y(...ys: number[]) {
    for (const v of ys) {
      if (v < this.minY) this.minY = v;
      if (v > this.maxY) this.maxY = v;
    }
  }
  line(x1: number, y1: number, x2: number, y2: number, w: number) {
    this.y(y1, y2);
    this.parts.push(`<line x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}" stroke="${INK}" stroke-width="${f(w)}"/>`);
  }
  rect(x: number, y: number, w: number, h: number) {
    this.y(y, y + h);
    this.parts.push(`<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}"/>`);
  }
  path(d: string, extra = '') {
    this.parts.push(`<path d="${d}"${extra}/>`);
  }
  /** A glyph path (tenths of a space) placed at x, y, scaled by `g` (negative flips it). */
  glyph(d: string, x: number, y: number, g: number, gy = g, extent?: [number, number]) {
    if (extent) this.y(y + extent[0] * Math.abs(gy), y + extent[1] * Math.abs(gy));
    this.parts.push(`<path transform="translate(${f(x)} ${f(y)}) scale(${f(g)} ${f(gy)})" d="${d}"/>`);
  }
  text(x: number, y: number, t: string, size: number, attrs = '') {
    this.y(y - size * 0.8, y + size * 0.25);
    this.parts.push(`<text x="${f(x)}" y="${f(y)}" font-size="${f(size)}" ${attrs}>${esc(t)}</text>`);
  }
}

/** A text's width (px) at `size`, roughly (for spacing chord symbols). */
function textWidth(t: string, size: number): number {
  let w = 0;
  for (const ch of t) w += /[mwMW]/.test(ch) ? 0.85 : /[il1()|]/.test(ch) ? 0.32 : /[A-Z#]/.test(ch) ? 0.68 : 0.56;
  return w * size;
}

// ---- Staff geometry -----------------------------------------------------------------------

/** The diatonic step (C4 = 0) of each clef's middle line. */
const MIDDLE: Record<Clef, number> = { treble: 6, bass: -6, percussion: 6 };

/** Sharps and flats of the key signature, by staff position, for each clef. */
function keyPositions(clef: Clef, fifths: number): number[] {
  if (clef === 'percussion' || fifths === 0) return [];
  const sharpPos = [10, 7, 11, 8, 5, 9, 6];
  const flatPos = [6, 9, 5, 8, 4, 7, 3];
  const n = keySteps(fifths).length;
  const list = (fifths > 0 ? sharpPos : flatPos).slice(0, n);
  return clef === 'bass' ? list.map((p) => p - 14) : list;
}

// ---- Spacing --------------------------------------------------------------------------------

interface BarPlan {
  bar: Bar;
  ticks: number[];
  /** Minimal width of each segment (from each tick to the next, or the bar's end). */
  seg: number[];
  /** Fixed room before the first moment and after the last. */
  lead: number;
  tail: number;
}

function voices(bar: Bar): { staff: number; voice: Voice }[] {
  return bar.staves.flatMap((st, staff) => st.voices.map((voice) => ({ staff, voice })));
}

function planBar(bar: Bar, S: number, chordSize: number): BarPlan {
  const set = new Set<number>([0]);
  const acc = new Map<number, number>();
  const dots = new Set<number>();
  for (const { voice } of voices(bar))
    for (const e of voice.events) {
      if (e.measureRest) continue;
      set.add(e.start);
      const n = e.heads.filter((h) => h.accidental).length;
      if (n) acc.set(e.start, Math.max(acc.get(e.start) ?? 0, Math.min(3, n)));
      if (e.dots) dots.add(e.start);
    }
  for (const c of bar.chords) set.add(c.at);
  const ticks = [...set].filter((t) => t < bar.length).sort((a, b) => a - b);
  const seg = ticks.map((t, i) => {
    const next = ticks[i + 1] ?? bar.length;
    let w = S * (1.35 + 1.75 * Math.sqrt((next - t) / PPQ));
    if (dots.has(t)) w += S * 0.5;
    // Room for the next moment's accidentals.
    w += (acc.get(next) ?? 0) * S * 1.05;
    const chord = bar.chords.find((c) => c.at === t);
    if (chord) w = Math.max(w, textWidth(chord.name, chordSize) + S * 0.8);
    return w;
  });
  const lead = S * 1.1 + (acc.get(0) ?? 0) * S * 1.05;
  const tail = S * 0.7;
  return { bar, ticks, seg, lead, tail };
}

function minWidth(p: BarPlan) {
  return p.lead + p.tail + p.seg.reduce((a, b) => a + b, 0);
}

// ---- Drawing ----------------------------------------------------------------------------------

interface Placed {
  sys: number;
  x: number;
  headX: (h: Head) => number;
  y: (h: Head) => number;
  up: boolean;
  ev: Ev;
}

/** Draws the sheet as one long page `opts.width` wide (systems one under another). */
export function drawSheet(sheet: Sheet, opts: DrawOptions): Drawn {
  const { systems, frags, heights } = layout(sheet, opts);
  const S = opts.space;
  const out = new Ink();
  let y = 0;
  if (opts.title) {
    y += S * 3;
    out.text(opts.width / 2, y, opts.title, S * 2.4, `text-anchor="middle" font-weight="700" font-family="${SERIF}"`);
    if (opts.subtitle) {
      y += S * 2;
      out.text(opts.width / 2, y, opts.subtitle, S * 1.35, `text-anchor="middle" font-family="${SANS}" fill="#333"`);
    }
    y += S * 1.2;
  }
  if (opts.tempo) {
    y += S * 1.6;
    tempoMark(out, S * 0.4, y, opts.tempo, S);
    y += S * 0.4;
  }
  const placed: SystemBox[] = [];
  systems.forEach((s, i) => {
    out.parts.push(`<g transform="translate(0 ${f(y)})">${frags[i]}</g>`);
    placed.push({ ...s, top: y });
    y += heights[i]!;
  });
  const height = Math.ceil(y + S);
  return { width: opts.width, height, svg: svgWrap(opts.width, height, out.parts.join('')), systems: placed };
}

/** The sheet as printed pages (each a whole <svg>), `opts.width` wide and `pageHeight` tall. */
export function drawPages(sheet: Sheet, opts: DrawOptions & { pageHeight: number }): string[] {
  const { systems, frags, heights } = layout(sheet, opts);
  const S = opts.space;
  const pages: string[] = [];
  let ink = new Ink();
  let y = 0;
  const head = () => {
    if (pages.length > 0 || !opts.title) return;
    y += S * 3;
    ink.text(opts.width / 2, y, opts.title, S * 2.6, `text-anchor="middle" font-weight="700" font-family="${SERIF}"`);
    if (opts.subtitle) {
      y += S * 2.1;
      ink.text(opts.width / 2, y, opts.subtitle, S * 1.4, `text-anchor="middle" font-family="${SANS}" fill="#333"`);
    }
    y += S * 1.4;
    if (opts.tempo) {
      y += S * 1.6;
      tempoMark(ink, S * 0.4, y, opts.tempo, S);
      y += S * 0.4;
    }
  };
  const flush = (last: boolean) => {
    const n = pages.length + 1;
    ink.text(opts.width / 2, opts.pageHeight - S * 0.6, `${n}`, S * 1.2, `text-anchor="middle" font-family="${SANS}" fill="#555"`);
    pages.push(svgWrap(opts.width, opts.pageHeight, ink.parts.join('')));
    if (!last) {
      ink = new Ink();
      y = 0;
    }
  };
  head();
  systems.forEach((_, i) => {
    if (y + heights[i]! > opts.pageHeight - S * 2.5 && y > S * 6) flush(false);
    ink.parts.push(`<g transform="translate(0 ${f(y)})">${frags[i]}</g>`);
    y += heights[i]!;
  });
  flush(true);
  return pages;
}

function svgWrap(w: number, h: number, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" fill="${INK}" stroke="${INK}" stroke-linecap="butt"><g stroke="none">${body}</g></svg>`;
}

/** "♩ = 120", drawn (a small quarter note, then the number). */
function tempoMark(ink: Ink, x: number, y: number, bpm: number, S: number) {
  const s = S * 0.8;
  ink.parts.push(`<ellipse cx="${f(x + s * 0.6)}" cy="${f(y - s * 0.4)}" rx="${f(s * 0.6)}" ry="${f(s * 0.42)}" transform="rotate(-20 ${f(x + s * 0.6)} ${f(y - s * 0.4)})"/>`);
  ink.parts.push(`<line x1="${f(x + s * 1.13)}" y1="${f(y - s * 0.45)}" x2="${f(x + s * 1.13)}" y2="${f(y - s * 3.4)}" stroke="${INK}" stroke-width="${f(s * 0.13)}"/>`);
  ink.text(x + s * 1.8, y, `= ${Math.round(bpm)}`, S * 1.35, `font-family="${SANS}" font-weight="600"`);
}

interface Layout {
  systems: Omit<SystemBox, 'top'>[];
  frags: string[];
  heights: number[];
}

function layout(sheet: Sheet, opts: DrawOptions): Layout {
  const S = opts.space;
  const g = S / 10;
  const chordSize = S * 1.55;
  const staves = sheet.clefs.length;
  const grand = staves === 2;
  const left = grand ? S * 2.2 : S * 0.3;
  const right = opts.width - S * 0.4;
  const plans = sheet.bars.map((b) => planBar(b, S, chordSize));
  const headerW = (first: boolean) => {
    const clefW = Math.max(...sheet.clefs.map((c) => (c === 'treble' ? TREBLE_CLEF.width : c === 'bass' ? BASS_CLEF.width : 14))) * g + S * 1.0;
    const keyW = sheet.clefs[0] === 'percussion' ? 0 : Math.abs(sheet.key.fifths) * S * 1.0 + (sheet.key.fifths ? S * 0.5 : 0);
    const timeW = first ? S * 2.8 : 0;
    return S * 0.6 + clefW + keyW + timeW;
  };

  // Bars into systems.
  const rows: BarPlan[][] = [];
  let row: BarPlan[] = [];
  let used = 0;
  for (const p of plans) {
    const avail = right - left - headerW(rows.length === 0);
    const w = minWidth(p);
    if (row.length && used + w > avail) {
      rows.push(row);
      row = [];
      used = 0;
    }
    row.push(p);
    used += w;
  }
  if (row.length) rows.push(row);

  const staffGap = S * 4 + (grand ? S * 6.5 : 0);
  const systems: Omit<SystemBox, 'top'>[] = [];
  const inks: Ink[] = [];
  const placed = new Map<Ev, Placed>();

  rows.forEach((r, si) => {
    const ink = new Ink();
    const first = si === 0;
    const staffTops = sheet.clefs.map((_, i) => i * staffGap);
    const bottom = staffTops[staffTops.length - 1]! + S * 4;
    const x0 = left;
    // The system's opening line and brace.
    ink.line(x0, 0, x0, bottom, S * 0.12);
    if (grand) ink.glyph(bracePath(10 * (bottom / g) / 10), x0 - S * 0.4, 0, g, g);
    // Clef, key, time.
    let x = x0 + S * 0.6;
    sheet.clefs.forEach((c, i) => drawClef(ink, c, x, staffTops[i]!, S));
    x += Math.max(...sheet.clefs.map((c) => (c === 'treble' ? TREBLE_CLEF.width : c === 'bass' ? BASS_CLEF.width : 14))) * g + S * 1.0;
    const keyX = x;
    sheet.clefs.forEach((c, i) => {
      keyPositions(c, sheet.key.fifths).forEach((pos, k) => drawAccidental(ink, sheet.key.fifths > 0 ? 'sharp' : 'flat', keyX + k * S * 1.0, posY(staffTops[i]!, c, pos, S), g));
    });
    if (sheet.clefs[0] !== 'percussion' && sheet.key.fifths) x += Math.abs(sheet.key.fifths) * S * 1.0 + S * 0.5;
    if (first) {
      sheet.clefs.forEach((_, i) => {
        const top = staffTops[i]!;
        const attrs = `text-anchor="middle" font-weight="700" font-family="${SERIF}"`;
        ink.text(x + S * 1.1, top + S * 1.95, `${sheet.beatsPerBar}`, S * 2.85, attrs);
        ink.text(x + S * 1.1, top + S * 3.95, `${sheet.beatUnit}`, S * 2.85, attrs);
      });
      x += S * 2.8;
    }
    // Justify: the bars' elastic room grows to fill the line (not a short last line).
    const fixed = r.reduce((a, p) => a + p.lead + p.tail, 0);
    const elastic = r.reduce((a, p) => a + p.seg.reduce((m, n) => m + n, 0), 0);
    const avail = right - x;
    const last = si === rows.length - 1;
    let scale = (avail - fixed) / Math.max(1, elastic);
    if (last && scale > 1.6) scale = 1;
    const bars: BarBox[] = [];
    for (const p of r) {
      const bx0 = x;
      const xs: number[] = [];
      let cx = x + p.lead;
      p.seg.forEach((w, i) => {
        xs.push(cx);
        void i;
        cx += w * scale;
      });
      const bx1 = cx + p.tail;
      bars.push({ index: p.bar.index, x0: bx0, x1: bx1, ticks: p.ticks, xs });
      drawBar(ink, p, { x0: bx0, x1: bx1, xs }, staffTops, sheet, S, si, placed);
      // Bar line (a final double line at the end of the piece).
      const isEnd = p.bar.index === sheet.bars.length - 1;
      if (isEnd) {
        ink.line(bx1 - S * 0.75, 0, bx1 - S * 0.75, bottom, S * 0.12);
        ink.rect(bx1 - S * 0.45, 0, S * 0.45, bottom);
      } else ink.line(bx1, 0, bx1, bottom, S * 0.12);
      x = bx1;
    }
    // Staff lines, to the last bar line.
    for (const top of staffTops) for (let l = 0; l < 5; l++) ink.line(x0, top + l * S, x, top + l * S, S * 0.1);
    // Bar number at the start of every system after the first.
    if (!first) ink.text(x0, -S * 1.2, `${r[0]!.bar.index + 1}`, S * 1.1, `font-family="${SERIF}" font-style="italic" fill="#444"`);
    systems.push({ height: 0, staffTop: 0, staffBottom: bottom, bars });
    inks.push(ink);
  });

  // Ties, now that every note has its place.
  drawTies(sheet, placed, inks, systems, S);

  // Chord symbols and marks above the top staff, clear of the notes.
  sheet.bars.forEach((bar) => {
    const si = systems.findIndex((s) => s.bars.some((b) => b.index === bar.index));
    const box = systems[si]?.bars.find((b) => b.index === bar.index);
    if (!box) return;
    const ink = inks[si]!;
    for (const c of bar.chords) {
      const i = box.ticks.indexOf(c.at);
      const cx = i >= 0 ? box.xs[i]! : box.x0 + S;
      ink.parts.push(`<text x="${f(cx)}" y="0" font-size="${f(chordSize)}" font-family="${SANS}" font-weight="600" data-chord="1">${esc(c.name)}</text>`);
    }
    if (bar.mark) ink.parts.push(`<text x="${f(box.x0 + S * 0.8)}" y="0" font-size="${f(S * 1.25)}" font-family="${SANS}" font-weight="700" data-mark="1">${esc(bar.mark)}</text>`);
  });

  const frags: string[] = [];
  const heights: number[] = [];
  systems.forEach((s, i) => {
    const ink = inks[i]!;
    // Lift the chord symbols and marks above whatever sits highest (notes, ledger lines).
    let noteTop = Math.min(-S * 1.2, ink.minY);
    const chordY = Math.min(-S * 1.8, noteTop - S * 0.7);
    const hasMark = ink.parts.some((p) => p.includes('data-mark'));
    const markY = chordY - chordSize * 1.25;
    const parts = ink.parts.map((p) => {
      if (p.includes('data-chord')) return p.replace(/ y="[^"]*"/, ` y="${f(chordY)}"`);
      if (p.includes('data-mark')) {
        const m = /x="([^"]*)"/.exec(p);
        const t = />([^<]*)</.exec(p)?.[1] ?? '';
        const w = textWidth(t, S * 1.25) + S * 0.8;
        const bx = Number(m?.[1] ?? 0) - S * 0.4;
        return `<rect x="${f(bx)}" y="${f(markY - S * 1.25)}" width="${f(w)}" height="${f(S * 1.75)}" fill="none" stroke="${INK}" stroke-width="${f(S * 0.1)}"/>${p.replace(/ y="[^"]*"/, ` y="${f(markY)}"`)}`;
      }
      return p;
    });
    noteTop = Math.min(noteTop, chordY - chordSize, hasMark ? markY - S * 1.5 : 0);
    const top = -noteTop + S * 0.6;
    const bottomY = Math.max(ink.maxY, s.staffBottom) + S * 2.2;
    frags.push(`<g transform="translate(0 ${f(top)})">${parts.join('')}</g>`);
    heights.push(top + bottomY);
    s.staffTop = top;
    s.staffBottom = top + s.staffBottom;
    s.height = top + bottomY;
  });
  return { systems, frags, heights };
}

function posY(staffTop: number, clef: Clef, diatonic: number, S: number) {
  return staffTop + S * 2 - (diatonic - MIDDLE[clef]) * (S / 2);
}

function drawClef(ink: Ink, clef: Clef, x: number, top: number, S: number) {
  const g = S / 10;
  if (clef === 'treble') {
    ink.y(top - S * 1.2, top + S * 5.6);
    ink.parts.push(
      `<g transform="translate(${f(x)} ${f(top)}) scale(${f(g)})"><path d="${TREBLE_CLEF.thick}" fill="none" stroke="${INK}" stroke-width="2.3" stroke-linecap="round"/><path d="${TREBLE_CLEF.thin}" fill="none" stroke="${INK}" stroke-width="1.5" stroke-linecap="round"/><circle cx="${TREBLE_CLEF.ball.cx}" cy="${TREBLE_CLEF.ball.cy}" r="${TREBLE_CLEF.ball.r}"/></g>`,
    );
  } else if (clef === 'bass') {
    ink.parts.push(
      `<g transform="translate(${f(x)} ${f(top)}) scale(${f(g)})"><path d="${BASS_CLEF.body}"/><circle cx="${BASS_CLEF.ball.cx}" cy="${BASS_CLEF.ball.cy}" r="${BASS_CLEF.ball.r}"/>${BASS_CLEF.dots.map((d) => `<circle cx="${d.cx}" cy="${d.cy}" r="${d.r}"/>`).join('')}</g>`,
    );
  } else {
    ink.rect(x + S * 0.3, top + S, S * 0.38, S * 2);
    ink.rect(x + S * 1.0, top + S, S * 0.38, S * 2);
  }
}

function drawAccidental(ink: Ink, kind: Head['accidental'], x: number, y: number, g: number) {
  if (kind === 'sharp' || kind === 'double-sharp') {
    for (const [x1, y1, x2, y2] of SHARP.lines) ink.line(x + x1! * g, y + y1! * g, x + x2! * g, y + y2! * g, 0.9 * g);
    for (const b of SHARP.bars) ink.glyph(b, x, y, g);
  } else if (kind === 'flat' || kind === 'double-flat') {
    const [x1, y1, x2, y2] = FLAT.stem;
    ink.line(x + x1! * g, y + y1! * g, x + x2! * g, y + y2! * g, 1.0 * g);
    ink.glyph(FLAT.bowl, x, y, g);
  } else if (kind === 'natural') {
    for (const [x1, y1, x2, y2] of NATURAL.lines) ink.line(x + x1! * g, y + y1! * g, x + x2! * g, y + y2! * g, 0.9 * g);
    for (const b of NATURAL.bars) ink.glyph(b, x, y, g);
  }
}

function accidentalWidth(kind: Head['accidental']) {
  return kind === 'flat' || kind === 'double-flat' ? FLAT.width : kind === 'natural' ? NATURAL.width : SHARP.width;
}

/** A notehead: filled, open (half), whole, an x (drums) or a slash. */
function drawHead(ink: Ink, h: Head, ev: Ev, x: number, y: number, S: number) {
  const w = S * 1.18;
  ink.y(y - S * 0.6, y + S * 0.6);
  if (h.slash) {
    ink.path(`M${f(x + S * 0.1)} ${f(y + S)}L${f(x + S * 0.55)} ${f(y + S)}L${f(x + S * 1.5)} ${f(y - S)}L${f(x + S * 1.05)} ${f(y - S)}Z`);
    return;
  }
  if (h.x) {
    const r = S * 0.5;
    const cx = x + w / 2;
    ink.line(cx - r, y - r, cx + r, y + r, S * 0.16);
    ink.line(cx - r, y + r, cx + r, y - r, S * 0.16);
    if (h.open) ink.parts.push(`<circle cx="${f(cx)}" cy="${f(y - S * 1.6)}" r="${f(S * 0.38)}" fill="none" stroke="${INK}" stroke-width="${f(S * 0.11)}"/>`);
    return;
  }
  const whole = ev.value === 'whole';
  const open = whole || ev.value === 'half';
  const rx = whole ? S * 0.74 : S * 0.6;
  const ry = whole ? S * 0.46 : S * 0.43;
  const cx = x + (whole ? rx : w / 2);
  const rot = whole ? 0 : -20;
  const outer = ellipsePath(cx, y, rx, ry, rot);
  if (!open) {
    ink.path(outer);
    return;
  }
  const inner = whole ? ellipsePath(cx, y, rx * 0.5, ry * 0.62, 55) : ellipsePath(cx, y, rx * 0.86, ry * 0.42, -32);
  ink.path(outer + inner, ' fill-rule="evenodd"');
}

/** A rotated ellipse as a closed path (sampled; for even-odd open noteheads). */
function ellipsePath(cx: number, cy: number, rx: number, ry: number, rotDeg: number): string {
  const r = (rotDeg * Math.PI) / 180;
  const pts: string[] = [];
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2;
    const ex = Math.cos(a) * rx;
    const ey = Math.sin(a) * ry;
    pts.push(`${f(cx + ex * Math.cos(r) - ey * Math.sin(r))} ${f(cy + ex * Math.sin(r) + ey * Math.cos(r))}`);
  }
  return `M${pts.join('L')}Z`;
}

const FLAGS: Record<string, number> = { eighth: 1, '16th': 2, '32nd': 3 };

function drawRest(ink: Ink, ev: Ev, x: number, top: number, S: number, dy: number, barBox: { x0: number; x1: number }) {
  const g = S / 10;
  const mid = top + S * 2 + dy;
  if (ev.measureRest || ev.value === 'whole') {
    const rx = ev.measureRest ? (barBox.x0 + barBox.x1) / 2 - S * 0.6 : x;
    ink.rect(rx, top + S + dy, S * 1.2, S * 0.52);
    return;
  }
  if (ev.value === 'half') {
    ink.rect(x, mid - S * 0.52, S * 1.2, S * 0.52);
  } else if (ev.value === 'quarter') {
    ink.glyph(QUARTER_REST, x, mid, g, g, [-14.5, 11.5]);
  } else {
    const n = FLAGS[ev.value] ?? 1;
    // Hooks one space apart, the lowest in the third space; a slanted stem joins them.
    const hooks = Array.from({ length: n }, (_, i) => mid - S * 0.5 - i * S + (n === 3 ? S : 0));
    for (const hy of hooks) ink.glyph(REST_HOOK, x + S * 0.15, hy, g, g, [-2, 3]);
    const topY = Math.min(...hooks) - S * 0.15;
    const botY = Math.max(...hooks) + S * 1.55;
    ink.line(x + S * 0.95, topY, x + S * 0.95 - (botY - topY) * 0.22, botY, S * 0.14);
  }
  if (ev.dots) ink.parts.push(`<circle cx="${f(x + S * 1.6)}" cy="${f(mid - S * 0.5)}" r="${f(S * 0.18)}"/>`);
}

function drawBar(
  ink: Ink,
  p: BarPlan,
  box: { x0: number; x1: number; xs: number[] },
  staffTops: number[],
  sheet: Sheet,
  S: number,
  sys: number,
  placed: Map<Ev, Placed>,
) {
  const g = S / 10;
  const w = S * 1.18;
  const xAt = (t: number) => {
    const i = p.ticks.indexOf(t);
    return i >= 0 ? box.xs[i]! : box.x0 + p.lead;
  };
  p.bar.staves.forEach((st, si) => {
    const top = staffTops[si]!;
    const clef = st.clef;
    const mid = MIDDLE[clef];
    const two = st.voices.length > 1;
    for (const voice of st.voices) {
      const restDy = two ? (voice.n === 1 ? -S * 2 : S * 2) : 0;
      // Stem directions: beam groups share one.
      const dirs = new Map<Ev, boolean>();
      const groups: Ev[][] = [];
      let cur: Ev[] = [];
      for (const e of voice.events) {
        if (e.beam === 'begin') cur = [e];
        else if (e.beam === 'continue') cur.push(e);
        else if (e.beam === 'end') {
          cur.push(e);
          groups.push(cur);
          cur = [];
        }
      }
      const upOf = (evs: Ev[]) => {
        if (voice.stem !== 'auto') return voice.stem === 'up';
        let sum = 0;
        for (const e of evs) for (const h of e.heads) sum += h.diatonic - mid;
        return sum < 0;
      };
      for (const gr of groups) {
        const up = upOf(gr);
        for (const e of gr) dirs.set(e, up);
      }
      for (const e of voice.events) {
        const x = xAt(e.start);
        if (!e.heads.length) {
          drawRest(ink, e, x, top, S, restDy, box);
          continue;
        }
        const up = dirs.get(e) ?? upOf([e]);
        dirs.set(e, up);
        const heads = [...e.heads].sort((a, b) => a.diatonic - b.diatonic);
        // Seconds: one head of the pair goes to the other side of the stem.
        const side = new Map<Head, number>();
        const order = up ? heads : [...heads].reverse();
        let prev = null as Head | null;
        let prevMoved = false;
        for (const h of order) {
          const moved: boolean = !!prev && !prevMoved && Math.abs(h.diatonic - prev.diatonic) === 1;
          side.set(h, moved ? (up ? 1 : -1) : 0);
          prev = h;
          prevMoved = moved;
        }
        const hx = (h: Head) => x + (side.get(h) ?? 0) * (w - S * 0.1);
        const hy = (h: Head) => posY(top, clef, h.diatonic, S);
        // Ledger lines.
        for (const h of heads) {
          const rel = h.diatonic - mid;
          if (Math.abs(rel) < 6 || h.slash) continue;
          const dir = rel > 0 ? 1 : -1;
          for (let d = 6; d <= Math.abs(rel); d += 2) {
            const ly = posY(top, clef, mid + d * dir, S);
            ink.line(hx(h) - S * 0.35, ly, hx(h) + w + S * 0.35, ly, S * 0.16);
          }
        }
        // Accidentals, in columns so they never touch.
        const cols: Head[][] = [];
        for (const h of [...heads].reverse()) {
          if (!h.accidental) continue;
          let c = 0;
          while (cols[c]?.some((o) => Math.abs(o.diatonic - h.diatonic) < 6)) c++;
          (cols[c] ??= []).push(h);
          const minX = Math.min(...heads.map(hx));
          drawAccidental(ink, h.accidental, minX - S * 0.25 - accidentalWidth(h.accidental) * g - c * S * 1.0, hy(h), g);
        }
        for (const h of heads) drawHead(ink, h, e, hx(h), hy(h), S);
        // Dots, in a space.
        if (e.dots) {
          const dx = Math.max(...heads.map(hx)) + w + S * 0.4;
          for (const h of heads) {
            const onLine = (h.diatonic - mid) % 2 === 0;
            ink.parts.push(`<circle cx="${f(dx)}" cy="${f(hy(h) - (onLine ? S * 0.5 : 0))}" r="${f(S * 0.19)}"/>`);
          }
        }
        placed.set(e, { sys, x, headX: hx, y: hy, up, ev: e });
        // Stems and flags (beamed notes get their stems with the beam).
        const stemmed = e.value !== 'whole' && !heads[0]!.slash;
        if (!stemmed || e.beam) continue;
        const lo = hy(heads[0]!);
        const hi = hy(heads[heads.length - 1]!);
        const flags = FLAGS[e.value] ?? 0;
        const len = S * 3.5 + Math.max(0, flags - 1) * S * 0.75;
        const sx = up ? x + w - S * 0.06 : x + S * 0.06;
        const end = up ? Math.min(hi - len, posY(top, clef, mid, S)) : Math.max(lo + len, posY(top, clef, mid, S));
        ink.line(sx, up ? lo : hi, sx, end, S * 0.12);
        for (let k = 0; k < flags; k++) {
          const fy = up ? end + k * S * 0.8 : end - k * S * 0.8;
          ink.glyph(FLAG_UP, sx - S * 0.06, fy, g, up ? g : -g, up ? [0, 20] : [-20, 0]);
        }
      }
      for (const gr of groups) drawBeam(ink, gr, dirs.get(gr[0]!)!, xAt, (h) => posY(top, clef, h.diatonic, S), S, posY(top, clef, mid, S));
    }
  });
}

function drawBeam(ink: Ink, group: Ev[], up: boolean, xAt: (t: number) => number, hy: (h: Head) => number, S: number, midY: number) {
  const w = S * 1.18;
  const sx = (e: Ev) => (up ? xAt(e.start) + w - S * 0.06 : xAt(e.start) + S * 0.06);
  const tip = (e: Ev) => {
    const ys = e.heads.map(hy);
    return up ? Math.min(...ys) : Math.max(...ys);
  };
  const root = (e: Ev) => {
    const ys = e.heads.map(hy);
    return up ? Math.max(...ys) : Math.min(...ys);
  };
  const levels = (e: Ev) => FLAGS[e.value] ?? 1;
  const maxLevels = Math.max(...group.map(levels));
  const len = S * 3.5 + (maxLevels - 1) * S * 0.5;
  const firstX = sx(group[0]!);
  const lastX = sx(group[group.length - 1]!);
  const ideal0 = up ? tip(group[0]!) - len : tip(group[0]!) + len;
  const ideal1 = up ? tip(group[group.length - 1]!) - len : tip(group[group.length - 1]!) + len;
  // A gentle slope: at most a space over the group.
  let slope = lastX > firstX ? (ideal1 - ideal0) / (lastX - firstX) : 0;
  const maxSlope = S / Math.max(S, lastX - firstX);
  slope = Math.max(-maxSlope, Math.min(maxSlope, slope));
  let base = ideal0;
  const yAt = (x: number) => base + slope * (x - firstX);
  // Every stem at least 2.75 spaces long, and the beam reaching the middle line.
  const minStem = S * 2.75 + (maxLevels - 1) * S * 0.5;
  for (const e of group) {
    const need = up ? tip(e) - minStem : tip(e) + minStem;
    const at = yAt(sx(e));
    if (up ? at > need : at < need) base += need - at;
  }
  if (up && yAt(firstX) > midY && yAt(lastX) > midY) base -= Math.min(yAt(firstX), yAt(lastX)) - midY;
  if (!up && yAt(firstX) < midY && yAt(lastX) < midY) base += midY - Math.max(yAt(firstX), yAt(lastX));
  const thick = S * 0.48;
  const gap = S * 0.78;
  for (const e of group) ink.line(sx(e), root(e), sx(e), yAt(sx(e)), S * 0.12);
  const beamAt = (xa: number, xb: number, level: number) => {
    const off = (up ? 1 : -1) * level * gap;
    const ya = yAt(xa) + off;
    const yb = yAt(xb) + off;
    const t = up ? thick : -thick;
    ink.y(ya, yb, ya + t, yb + t);
    ink.path(`M${f(xa)} ${f(ya)}L${f(xb)} ${f(yb)}L${f(xb)} ${f(yb + t)}L${f(xa)} ${f(ya + t)}Z`);
  };
  beamAt(firstX - S * 0.06, lastX + S * 0.06, 0);
  // Secondary beams: across neighbors that both have them, else a short stub.
  for (let level = 1; level < maxLevels; level++) {
    let i = 0;
    while (i < group.length) {
      if (levels(group[i]!) <= level) {
        i++;
        continue;
      }
      let j = i;
      while (j + 1 < group.length && levels(group[j + 1]!) > level) j++;
      if (j > i) beamAt(sx(group[i]!) - S * 0.06, sx(group[j]!) + S * 0.06, level);
      else {
        const x = sx(group[i]!);
        const toLeft = i === group.length - 1 || (i > 0 && group[i]!.dots === 0 && group[i - 1]!.dots === 1);
        beamAt(toLeft ? x - S * 1.1 : x, toLeft ? x : x + S * 1.1, level);
      }
      i = j + 1;
    }
  }
}

function drawTies(sheet: Sheet, placed: Map<Ev, Placed>, inks: Ink[], systems: Omit<SystemBox, 'top'>[], S: number) {
  const w = S * 1.18;
  // Each staff's voices, event after event through the piece.
  const chains = new Map<string, Ev[]>();
  for (const bar of sheet.bars)
    bar.staves.forEach((st, si) =>
      st.voices.forEach((v) => {
        const k = `${si}:${v.n}`;
        const list = chains.get(k) ?? [];
        list.push(...v.events);
        chains.set(k, list);
      }),
    );
  const curve = (ink: Ink, x1: number, x2: number, y: number, under: boolean) => {
    if (x2 - x1 < S * 0.6) x2 = x1 + S * 0.6;
    const h = (under ? 1 : -1) * Math.min(S * 1.1, S * 0.55 + (x2 - x1) * 0.04);
    const y0 = y + (under ? S * 0.55 : -S * 0.55);
    const a = x1 + (x2 - x1) * 0.25;
    const b = x2 - (x2 - x1) * 0.25;
    ink.y(y0, y0 + h);
    ink.path(`M${f(x1)} ${f(y0)}C${f(a)} ${f(y0 + h)} ${f(b)} ${f(y0 + h)} ${f(x2)} ${f(y0)}C${f(b)} ${f(y0 + h * 0.7)} ${f(a)} ${f(y0 + h * 0.7)} ${f(x1)} ${f(y0)}Z`);
  };
  for (const list of chains.values()) {
    for (let i = 0; i < list.length - 1; i++) {
      const a = placed.get(list[i]!);
      const b = placed.get(list[i + 1]!);
      if (!a || !b) continue;
      for (const h of a.ev.heads) {
        if (!h.tie) continue;
        const nh = b.ev.heads.find((x) => x.pitch === h.pitch);
        if (!nh) continue;
        const under = a.up;
        const x1 = a.headX(h) + w + S * 0.1;
        if (a.sys === b.sys) curve(inks[a.sys]!, x1, b.headX(nh) - S * 0.1, a.y(h), under);
        else {
          const endA = systems[a.sys]!.bars[systems[a.sys]!.bars.length - 1]!.x1;
          curve(inks[a.sys]!, x1, endA - S * 0.2, a.y(h), under);
          const startB = systems[b.sys]!.bars[0]!.x0;
          curve(inks[b.sys]!, startB + S * 0.2, b.headX(nh) - S * 0.1, b.y(nh), under);
        }
      }
    }
  }
}

/** Where the music is at `tick` (from the sheet's start): the system and x of a cursor, or null past the end. */
export function cursorAt(drawn: Drawn, tick: number, barTicks: number): { system: SystemBox; x: number } | null {
  const bar = Math.floor(tick / barTicks);
  const within = tick - bar * barTicks;
  for (const s of drawn.systems) {
    const b = s.bars.find((x) => x.index === bar);
    if (!b) continue;
    // Between the moments around `within` (the bar's end after the last).
    let x = b.xs[0] ?? b.x0;
    for (let i = 0; i < b.ticks.length; i++) {
      const t0 = b.ticks[i]!;
      const t1 = b.ticks[i + 1] ?? barTicks;
      const x0 = b.xs[i]!;
      const x1 = b.xs[i + 1] ?? b.x1 - (b.x1 - b.x0) * 0.04;
      if (within >= t0 && within < t1) {
        x = x0 + ((within - t0) / Math.max(1, t1 - t0)) * (x1 - x0);
        break;
      }
    }
    return { system: s, x };
  }
  return null;
}

/** For checks: a note value's ticks. */
export const valueTicks = VALUE_TICKS;
