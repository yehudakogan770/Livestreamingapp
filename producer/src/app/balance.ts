// "Balance my mix": an on-device mix assistant. Each part is heard on its own
// (a short, busy stretch of the style, drawn offline) and measured: its
// loudness (LUFS), its spectrum, its crest factor and how wide it is, and
// the low end (40–120 Hz) frame by frame. From that and a target balance
// for EDM (kick and bass leading, the focus part forward, pads under), it
// proposes per part: a volume, a pan, EQ moves where parts mask each other
// (a low cut on parts that aren't bass, a dip in the bass where the kick's
// low end sits, a presence dip on pads and chords under the lead) and the
// sidechain pump from the kick where the bass or pad clashes with it. Only
// the Mix page's own effects are used; locked and muted parts are never
// touched. The numbers are worked out here (no audio context: tests run it
// on plain signals); drawing the parts is balanceJob.ts.

import type { DuckFx, EqFx, PartId, SectionId, Style, Track } from '../model';
import { PART_NAMES, SECTIONS, sectionTicks, tickSeconds } from '../model';
import { FLAT_EQ, KICK_KEYS, KICK_SOURCE, eqActive, eqResponse } from '../audio/mixFx';
import { playedFx } from '../audio/oneKnob';
import { shaperActive } from '../audio/shaper/settings';
import { measure } from '../audio/mastering/mastering';
import { fft } from '../brain/sounds/fft';

// ---- Measuring one part ------------------------------------------------------------------------

/** Centers of the third-octave bands the spectrum is kept in (25 Hz … 16 kHz). */
export const BAND_HZ: readonly number[] = Array.from({ length: 29 }, (_, k) => 25 * 2 ** (k / 3));
/** The low end compared frame by frame for masking (Hz). */
export const LOW_FROM = 40;
export const LOW_TO = 120;
const FRAME = 4096;
const HOP = 2048;

/** What hearing one part on its own found. */
export interface PartMeasure {
  track: string;
  /** Integrated loudness (LUFS, gated); −Infinity: silent. */
  lufs: number;
  /** Highest sample (dBFS). */
  peak: number;
  /** Peak over RMS (dB): high for drums, low for pads. */
  crest: number;
  /** Side over mid+side energy: 0 mono … 1 all side. */
  width: number;
  /** Left-right correlation (1: mono). */
  correlation: number;
  /** Mean power in each band of BAND_HZ. */
  bands: number[];
  /** 40–120 Hz power, frame by frame (frames × lowBins, frame after frame). */
  low: Float32Array;
  lowBins: number;
  /** The strongest frequency between 40 and 120 Hz (Hz; 0: nothing there). */
  lowHz: number;
}

const db = (x: number) => (x > 0 ? 10 * Math.log10(x) : -Infinity);

/** Measure a part drawn on its own (`channels`: left and right at `rate`). */
export function measurePart(track: string, channels: readonly Float32Array[], rate: number): PartMeasure {
  const l = channels[0]!;
  const r = channels[1] ?? l;
  const n = l.length;
  let peak = 0;
  let ll = 0;
  let rr = 0;
  let lr = 0;
  for (let i = 0; i < n; i++) {
    const a = l[i]!;
    const b = r[i]!;
    const m = Math.max(Math.abs(a), Math.abs(b));
    if (m > peak) peak = m;
    ll += a * a;
    rr += b * b;
    lr += a * b;
  }
  const lufs = n ? measure([l, r], rate, false).integrated : -Infinity;
  const ms = (ll + rr) / 2 / Math.max(1, n);
  const mid = (ll + rr + 2 * lr) / 4;
  const side = (ll + rr - 2 * lr) / 4;
  // The spectrum of the mid signal, frame by frame.
  const df = rate / FRAME;
  const lo = Math.ceil(LOW_FROM / df);
  const hi = Math.floor(LOW_TO / df);
  const lowBins = Math.max(0, hi - lo + 1);
  const frames = n >= FRAME ? Math.floor((n - FRAME) / HOP) + 1 : 0;
  const low = new Float32Array(frames * lowBins);
  const avg = new Float64Array(FRAME / 2);
  const re = new Float64Array(FRAME);
  const im = new Float64Array(FRAME);
  const win = new Float64Array(FRAME);
  for (let i = 0; i < FRAME; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME);
  // Power of a full-scale sine comes out as 1 (Hann window's gain, both sides of the spectrum).
  const norm = 4 / (FRAME * 0.5) ** 2;
  for (let f = 0; f < frames; f++) {
    const at = f * HOP;
    for (let i = 0; i < FRAME; i++) {
      re[i] = ((l[at + i]! + r[at + i]!) / 2) * win[i]!;
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 1; k < FRAME / 2; k++) {
      const p = (re[k]! * re[k]! + im[k]! * im[k]!) * norm;
      avg[k]! += p;
      if (k >= lo && k <= hi) low[f * lowBins + k - lo] = p;
    }
  }
  const bands = BAND_HZ.map(() => 0);
  if (frames) {
    for (let k = 1; k < FRAME / 2; k++) {
      const hz = k * df;
      const b = Math.round(3 * Math.log2(hz / 25));
      if (b >= 0 && b < bands.length) bands[b]! += avg[k]! / frames;
    }
  }
  let best = -1;
  let bestP = 0;
  for (let k = lo; k <= hi; k++)
    if (avg[k]! > bestP) {
      bestP = avg[k]!;
      best = k;
    }
  let lowHz = 0;
  if (best > 0 && frames) {
    // Between the bins: a parabola through the three around the peak.
    const a = db(avg[best - 1]!);
    const b = db(avg[best]!);
    const c = db(avg[best + 1]!);
    const shift = Number.isFinite(a) && Number.isFinite(c) && a - 2 * b + c !== 0 ? (0.5 * (a - c)) / (a - 2 * b + c) : 0;
    lowHz = (best + Math.max(-0.5, Math.min(0.5, shift))) * df;
  }
  return {
    track,
    lufs,
    peak: 20 * Math.log10(Math.max(peak, 1e-9)),
    crest: peak > 0 && ms > 0 ? 20 * Math.log10(peak) - 10 * Math.log10(ms) : 0,
    width: mid + side > 0 ? side / (mid + side) : 0,
    correlation: ll > 0 && rr > 0 ? lr / Math.sqrt(ll * rr) : 1,
    bands,
    low,
    lowBins,
    lowHz,
  };
}

/**
 * How much part `b` sits on part `a`'s low end (40–120 Hz): `b`'s low-end
 * level at the moments and frequencies where `a` sounds, against `b`'s own
 * average there. 1: `b` is as loud under `a` as anywhere else (a bass that
 * holds through every kick); 0: it is silent wherever `a` sounds; more than
 * 1: it piles onto `a`. It doesn't depend on their levels: a dip where `a`
 * sits, or ducking out of its way, is what lowers it.
 */
export function masking(a: PartMeasure, b: PartMeasure): number {
  const bins = Math.min(a.lowBins, b.lowBins);
  const frames = Math.min(a.low.length / Math.max(1, a.lowBins), b.low.length / Math.max(1, b.lowBins));
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let f = 0; f < frames; f++)
    for (let k = 0; k < bins; k++) {
      const x = a.low[f * a.lowBins + k]!;
      const y = b.low[f * b.lowBins + k]!;
      ab += x * y;
      aa += x;
      bb += y;
    }
  const cells = frames * bins;
  return aa > 0 && bb > 0 ? ab / aa / (bb / cells) : 0;
}

/** The share (0–1) of a part's power in the bands between `from` and `to` Hz. */
export function bandShare(m: PartMeasure, from: number, to: number): number {
  let part = 0;
  let all = 0;
  BAND_HZ.forEach((hz, i) => {
    const p = m.bands[i]!;
    all += p;
    if (hz >= from && hz < to) part += p;
  });
  return all > 0 ? part / all : 0;
}

/** LUFS weighting (K), near enough for level changes: the high shelf and the low cut. */
const K_EQ: EqFx = { ...FLAT_EQ, lowCut: 38, highGain: 4, highFreq: 1681 };
const K_DB = eqResponse(K_EQ, BAND_HZ);

/** The loudness change (dB) going from EQ `from` to `to` on a part with this spectrum. */
export function eqLevelChange(m: PartMeasure, from: EqFx | undefined, to: EqFx | undefined): number {
  const a = from ? eqResponse(from, BAND_HZ) : BAND_HZ.map(() => 0);
  const b = to ? eqResponse(to, BAND_HZ) : BAND_HZ.map(() => 0);
  let before = 0;
  let after = 0;
  BAND_HZ.forEach((_, i) => {
    const p = m.bands[i]! * 10 ** (K_DB[i]! / 10);
    before += p;
    after += p * 10 ** ((b[i]! - a[i]!) / 10);
  });
  return before > 0 && after > 0 ? db(after / before) : 0;
}

// ---- The window heard ----------------------------------------------------------------------------

/** The stretch heard: the busiest Main section (most parts playing, then most notes), repeated to about `bars` bars (8). */
export function pickWindow(style: Style, want = 8): { section: SectionId; times: number; bars: number } | null {
  let best: { section: SectionId; score: number } | null = null;
  const heard = style.tracks.filter((t) => !t.mute);
  for (const id of SECTIONS) {
    const sec = style.sections[id];
    if (!sec) continue;
    const parts = heard.filter((t) => (sec.notes[t.id]?.length ?? 0) > 0);
    if (!parts.length) continue;
    const notes = parts.reduce((s, t) => s + sec.notes[t.id]!.length / Math.max(1, sec.bars), 0);
    // A Main section first: that is where the drop is; fills and endings only when nothing else plays.
    const score = (id.startsWith('main') ? 1e6 : 0) + parts.length * 1e4 + notes;
    if (!best || score > best.score) best = { section: id, score };
  }
  if (!best) return null;
  const bars = Math.max(1, style.sections[best.section]!.bars);
  const times = best.section.startsWith('main') ? Math.max(1, Math.min(Math.floor(Math.max(16, want) / bars), Math.round(want / bars))) : 1;
  return { section: best.section, times, bars: bars * times };
}

/** Seconds the window lasts. */
export function windowSeconds(style: Style, w: { section: SectionId; times: number }): number {
  const sec = style.sections[w.section];
  return sec ? sectionTicks(style, sec) * w.times * tickSeconds(style.tempo) : 0;
}

// ---- The target balance --------------------------------------------------------------------------

export type MixStyle = 'club' | 'radio' | 'chill';
export const MIX_STYLES: readonly { id: MixStyle; name: string; about: string }[] = [
  { id: 'club', name: 'Club', about: 'Kick and bass up front, a firm pump, pads well under' },
  { id: 'radio', name: 'Radio', about: 'The lead or vocal forward, the low end a little lower' },
  { id: 'chill', name: 'Chill', about: 'Softer low end, pads and chords closer, a gentle pump' },
];

export type Role = 'drums' | 'perc' | 'bass' | 'chords' | 'pad' | 'lead' | 'phrase';

export function roleOf(t: Pick<Track, 'part'>): Role {
  const p: PartId = t.part;
  if (p === 'rhythm1') return 'drums';
  if (p === 'rhythm2') return 'perc';
  if (p === 'bass') return 'bass';
  if (p === 'chord1' || p === 'chord2') return 'chords';
  if (p === 'pad') return 'pad';
  if (p === 'phrase1') return 'lead';
  return 'phrase';
}

/** Each role's loudness against the drums (dB), per style. */
export const TARGETS: Record<MixStyle, Record<Role, number>> = {
  club: { drums: 0, bass: -1, perc: -9, chords: -9, pad: -12, lead: -4, phrase: -7 },
  radio: { drums: 0, bass: -3, perc: -10, chords: -8, pad: -11, lead: -2, phrase: -6 },
  chill: { drums: 0, bass: -3, perc: -11, chords: -6, pad: -7, lead: -4, phrase: -7 },
};
/** Where the focus part sits against the drums (a melodic part; drums or bass as focus get 1 dB more). */
const FOCUS: Record<MixStyle, number> = { club: -2, radio: -0.5, chill: -2 };

/** The peak the balanced mix may reach before mastering (dBFS). */
export const HEADROOM = -6;

/** Each part's target against the drums (or the anchor part), with `focus` forward. */
export function targetsFor(tracks: readonly Track[], mix: MixStyle, focus: string | null): Map<string, number> {
  const out = new Map<string, number>();
  const focusTrack = tracks.find((t) => t.id === focus);
  const focusRole = focusTrack ? roleOf(focusTrack) : null;
  for (const t of tracks) {
    const role = roleOf(t);
    let v = TARGETS[mix][role];
    // A lead that isn't the focus sits with the other phrases.
    if (role === 'lead' && focusTrack && focusTrack.id !== t.id) v = TARGETS[mix].phrase;
    if (t.id === focus) v = role === 'drums' ? v : role === 'bass' ? v + 1 : Math.max(v, FOCUS[mix]);
    // With the drums as focus, everything else 1 dB further back.
    if (focusRole === 'drums' && role !== 'drums') v -= 1;
    // Other melodic parts a little under a melodic focus.
    if (focusRole && focusRole !== 'drums' && focusRole !== 'bass' && t.id !== focus && role !== 'drums' && role !== 'bass' && role !== 'perc') v -= 1;
    out.set(t.id, v);
  }
  return out;
}

// ---- Proposals ----------------------------------------------------------------------------------

export type ProposalKind = 'volume' | 'pan' | 'lowcut' | 'dip' | 'presence' | 'pump';

export interface Proposal {
  id: string;
  track: string;
  kind: ProposalKind;
  /** What it sets: the volume (0–1), the pan (−1…1), EQ values, the pump. */
  volume?: number;
  pan?: number;
  eq?: Partial<EqFx>;
  duck?: DuckFx;
  /** The change, short: "Volume −3.5 dB", "Low cut at 150 Hz". */
  text: string;
  /** Why, in a few words. */
  why: string;
}

export interface PartPlan {
  track: string;
  name: string;
  role: Role;
  locked: boolean;
  /** Loudness against the anchor now, the target and after (dB); null: not heard. */
  now: number | null;
  target: number;
  after: number | null;
}

export interface BalancePlan {
  /** The part the others are measured against (the drums, else the bass, else the loudest). */
  anchor: string | null;
  parts: PartPlan[];
  proposals: Proposal[];
  /** Things to know ("Bass is at full volume…"). */
  notes: string[];
  /** Kick–bass low-end overlap, 0–1, before (and after, once measured). */
  masking: { before: number; after: number | null } | null;
  /** Integrated loudness of the heard parts together, before and after (LUFS, power sum). */
  loudness: { before: number; after: number };
}

export interface PlanOptions {
  mix: MixStyle;
  /** The focus part's track id (null: the lead, else the first melodic part). */
  focus: string | null;
  /**
   * Each changed part's loudness measured again with its new pan, EQ and
   * pump (at its old volume), by shapeKey: the volumes then land exactly.
   * Left out: the EQ's change is worked out from the spectrum.
   */
  levels?: ReadonlyMap<string, number>;
  /** dB every part that isn't locked goes down by, for headroom (0 or less). */
  trim?: number;
  /** Proposal ids to leave out (the user unchecked them): the volumes make up for what stays. */
  without?: ReadonlySet<string>;
}

const fmt1 = (v: number) => `${v < -0.05 ? '−' : v > 0.05 ? '+' : ''}${Math.abs(v).toFixed(1)}`;
const fmtHz = (v: number) => (v >= 1000 ? `${Number((v / 1000).toFixed(1))} kHz` : `${Math.round(v)} Hz`);
const panText = (p: number) => (Math.abs(p) < 0.005 ? 'center' : `${p < 0 ? 'L' : 'R'}${Math.round(Math.abs(p) * 50)}`);
const volDb = (v: number) => 40 * Math.log10(Math.max(v, 1e-6));

/** The focus part asked for, else the lead, else the first melodic part heard. */
export function focusOf(style: Style, asked: string | null, heard?: ReadonlySet<string>): string | null {
  const ok = (t: Track) => !t.mute && (!heard || heard.has(t.id));
  if (asked && style.tracks.some((t) => t.id === asked && ok(t))) return asked;
  const order: Role[] = ['lead', 'phrase', 'chords', 'pad', 'bass', 'drums'];
  for (const r of order) {
    const t = style.tracks.find((x) => roleOf(x) === r && ok(x));
    if (t) return t.id;
  }
  return null;
}

/** True when a drum part plays a kick key in the section (what the pump's "kick" follows). */
function hasKick(style: Style, section: SectionId): boolean {
  const sec = style.sections[section];
  return style.tracks.some((t) => !t.mute && roleOf(t) === 'drums' && (sec?.notes[t.id] ?? []).some((n) => KICK_KEYS.has(n.pitch)));
}

/** The part's EQ proposals build on: its EQ when on; none when it is bypassed with settings of its own (left alone). */
function eqBase(t: Track): EqFx | null {
  const eq = t.fx?.eq;
  if (!eq) return { ...FLAT_EQ };
  if (eq.on) return eq;
  return eqActive({ ...eq, on: true }) ? null : { ...FLAT_EQ };
}

/** True when a part already pumps: its own sidechain pump, or a Shaper shaping its volume (a second pump would double it). */
function pumps(t: Track): boolean {
  const fx = playedFx(t);
  return !!fx?.duck?.on || (shaperActive(fx?.shaper) && fx.shaper.depth > 0);
}

/** The proposals that aren't volumes, for the parts not locked (the same every time for the same measures). */
function shapeProposals(style: Style, measures: ReadonlyMap<string, PartMeasure>, opts: PlanOptions, focus: string | null, section: SectionId): Proposal[] {
  const out: Proposal[] = [];
  const mix = opts.mix;
  const heard = style.tracks.filter((t) => measures.has(t.id));
  const drums = heard.find((t) => roleOf(t) === 'drums');
  const drumM = drums ? measures.get(drums.id)! : null;
  const focusT = heard.find((t) => t.id === focus);
  const kick = hasKick(style, section);
  const scale = mix === 'chill' ? 0.75 : 1;
  const cutAt: Partial<Record<Role, number>> = { perc: 120, chords: 150, pad: 150, lead: 180, phrase: 200 };
  for (const t of heard) {
    if (t.mixLock) continue;
    const m = measures.get(t.id)!;
    const role = roleOf(t);
    const name = t.name;
    // Pan: the low end and the focus in the middle; nothing pulled hard to one side; doubled chords spread.
    if (role === 'drums' || role === 'bass' || t.id === focus) {
      if (Math.abs(t.pan) > 0.04)
        out.push({
          id: `${t.id}:pan`,
          track: t.id,
          kind: 'pan',
          pan: 0,
          text: 'Pan to center',
          why: role === 'drums' || role === 'bass' ? 'The low end stays in the middle' : 'The focus part stays in the middle',
        });
    } else if (Math.abs(t.pan) > 0.6) {
      const p = Math.sign(t.pan) * 0.4;
      out.push({ id: `${t.id}:pan`, track: t.id, kind: 'pan', pan: p, text: `Pan ${panText(p)}`, why: 'Panned hard, it pulls the mix to one side' });
    } else if (role === 'chords') {
      const twin = heard.find((x) => x.id !== t.id && roleOf(x) === 'chords' && x.id !== focus);
      if (twin && Math.abs(t.pan) < 0.15 && Math.abs(twin.pan) < 0.15 && m.width < 0.3) {
        const first = heard.indexOf(t) < heard.indexOf(twin);
        const p = first ? -0.3 : 0.3;
        out.push({ id: `${t.id}:pan`, track: t.id, kind: 'pan', pan: p, text: `Pan ${panText(p)}`, why: `Spreads it from ${twin.name}` });
      }
    }
    const base = eqBase(t);
    // Low cut on parts that aren't drums or bass: their lows only muddy the kick and bass.
    const cut = cutAt[role];
    if (cut && base && t.id !== focus) {
      const f = Math.round(cut * scale);
      const share = bandShare(m, 20, f);
      if (base.lowCut < f * 0.8 && share > 0.03 && share < 0.4)
        out.push({
          id: `${t.id}:lowcut`,
          track: t.id,
          kind: 'lowcut',
          eq: { lowCut: f },
          text: `Low cut at ${fmtHz(f)}`,
          why: 'Clears the lows for the kick and bass',
        });
    } else if (cut && base && t.id === focus && role !== 'lead') {
      // The focus keeps its body: a gentler cut, only where it has real sub.
      const f = Math.round(80 * scale);
      if (base.lowCut < f * 0.8 && bandShare(m, 20, f) > 0.05 && bandShare(m, 20, f) < 0.4)
        out.push({
          id: `${t.id}:lowcut`,
          track: t.id,
          kind: 'lowcut',
          eq: { lowCut: f },
          text: `Low cut at ${fmtHz(f)}`,
          why: 'Clears the sub for the kick and bass',
        });
    }
    // The bass: a dip where the kick's low end sits, and the pump when they hit together.
    if (role === 'bass' && drumM && drumM.lowHz > 0) {
      const mask = masking(drumM, m);
      if (base && base.midGain === 0 && mask > 0.3) {
        const g = mix === 'club' ? -3 : mix === 'radio' ? -2.5 : -2;
        const f = Math.round(drumM.lowHz);
        out.push({
          id: `${t.id}:dip`,
          track: t.id,
          kind: 'dip',
          eq: { midGain: g, midFreq: f, midQ: 2.5 },
          text: `EQ dip ${fmt1(g)} dB at ${fmtHz(f)}`,
          why: `Makes room for the kick's low end (${fmtHz(f)})`,
        });
      }
      const pumpAt = mix === 'chill' ? 0.8 : 0.5;
      if (kick && !pumps(t) && mask > pumpAt) {
        const amount = mix === 'club' ? 0.6 : mix === 'radio' ? 0.45 : 0.35;
        out.push({
          id: `${t.id}:pump`,
          track: t.id,
          kind: 'pump',
          // Long enough to clear the kick's low end as it rings (about a fifth of a second).
          duck: { on: true, source: KICK_SOURCE, amount, attack: 2, hold: 30, release: 200, curve: 'smooth', sync: 'off' },
          text: `Pump from the kick, ${Math.round(amount * 100)}%`,
          why: 'Ducks under each kick so the two low ends don’t pile up',
        });
      }
    }
    // Pads under the kick: the classic pump when they clash in the lows.
    if (role === 'pad' && drumM && kick && !pumps(t) && t.id !== focus) {
      const clash = masking(drumM, m) > 0.5 || bandShare(m, 20, 250) > 0.1 || mix === 'club';
      if (clash) {
        const amount = mix === 'club' ? 0.6 : mix === 'radio' ? 0.4 : 0.3;
        out.push({
          id: `${t.id}:pump`,
          track: t.id,
          kind: 'pump',
          duck: { on: true, source: KICK_SOURCE, amount, attack: 4, hold: 20, release: 220, curve: 'smooth', sync: '1/4' },
          text: `Pump from the kick, ${Math.round(amount * 100)}%`,
          why: 'Moves out of the kick’s way on every beat',
        });
      }
    }
    // A presence dip on pads and chords under a melodic focus.
    if ((role === 'pad' || role === 'chords') && focusT && t.id !== focus && base && base.midGain === 0) {
      const fr = roleOf(focusT);
      const fm = measures.get(focusT.id)!;
      if (fr !== 'drums' && fr !== 'bass' && bandShare(fm, 2000, 5000) > 0.08 && bandShare(m, 2000, 5000) > 0.04) {
        const g = mix === 'radio' ? -3 : mix === 'club' ? -2.5 : -2;
        out.push({
          id: `${t.id}:presence`,
          track: t.id,
          kind: 'presence',
          eq: { midGain: g, midFreq: 3000, midQ: 1.2 },
          text: `EQ dip ${fmt1(g)} dB at 3 kHz`,
          why: `Leaves room for ${focusT.name}`,
        });
      }
    }
  }
  return out;
}

/** What a part's measured-again loudness is kept under: the part and the changes it was measured with. */
export function shapeKey(track: string, ps: readonly Proposal[]): string {
  return `${track}|${ps
    .filter((p) => p.track === track && p.kind !== 'volume')
    .map((p) => p.id)
    .sort()
    .join(',')}`;
}

/** `t` with the proposals' pan, EQ and pump (not the volume). */
function shaped(t: Track, ps: readonly Proposal[]): Track {
  let out = t;
  for (const p of ps) {
    if (p.track !== t.id) continue;
    if (p.pan !== undefined) out = { ...out, pan: p.pan };
    if (p.eq) {
      const base = eqBase(out) ?? { ...FLAT_EQ };
      out = { ...out, fx: { ...out.fx, eq: { ...base, ...p.eq, on: true } } };
    }
    if (p.duck) out = { ...out, fx: { ...out.fx, duck: p.duck } };
  }
  return out;
}

/** The style with `proposals` applied (locked and muted parts are never in them). */
export function applyProposals(style: Style, proposals: readonly Proposal[]): Style {
  if (!proposals.length) return style;
  return {
    ...style,
    tracks: style.tracks.map((t) => {
      const mine = proposals.filter((p) => p.track === t.id);
      if (!mine.length || t.mixLock || t.mute) return t;
      const out = shaped(t, mine);
      const v = mine.find((p) => p.kind === 'volume');
      return v?.volume !== undefined ? { ...out, volume: v.volume } : out;
    }),
  };
}

/** The style with only the pan, EQ and pump proposals (what is measured again before the volumes are set). */
export function applyShapes(style: Style, proposals: readonly Proposal[]): Style {
  return applyProposals(
    style,
    proposals.filter((p) => p.kind !== 'volume'),
  );
}

/**
 * The plan: the target for each part heard and the proposals that get it
 * there. `measures` are the parts heard on their own (muted parts left out).
 */
export function planBalance(style: Style, measures: readonly PartMeasure[], section: SectionId, opts: PlanOptions): BalancePlan {
  const byId = new Map(measures.filter((m) => Number.isFinite(m.lufs)).map((m) => [m.track, m]));
  const heard = style.tracks.filter((t) => byId.has(t.id) && !t.mute);
  const heardIds = new Set(heard.map((t) => t.id));
  const focus = focusOf(style, opts.focus, heardIds);
  const notes: string[] = [];
  const shapes = shapeProposals(style, byId, opts, focus, section).filter((p) => !opts.without?.has(p.id));
  const targets = targetsFor(heard, opts.mix, focus);
  // The anchor: the drums, else the bass, else the loudest part.
  const anchorT =
    heard.find((t) => roleOf(t) === 'drums') ??
    heard.find((t) => roleOf(t) === 'bass') ??
    [...heard].sort((a, b) => byId.get(b.id)!.lufs - byId.get(a.id)!.lufs)[0];
  const anchor = anchorT?.id ?? null;
  const anchorTarget = anchorT ? targets.get(anchorT.id)! : 0;
  const rel = (id: string) => targets.get(id)! - anchorTarget;
  // Each part's loudness with its new pan, EQ and pump, at its old volume.
  const level = new Map<string, number>();
  for (const t of heard) {
    const m = byId.get(t.id)!;
    const mine = shapes.filter((p) => p.track === t.id);
    const measured = opts.levels?.get(shapeKey(t.id, mine));
    if (mine.length && measured !== undefined && Number.isFinite(measured)) level.set(t.id, measured);
    else {
      const eqP = mine.filter((p) => p.eq);
      const after = eqP.length ? shaped(t, eqP).fx?.eq : t.fx?.eq;
      level.set(t.id, m.lufs + (eqP.length ? eqLevelChange(m, t.fx?.eq?.on ? t.fx.eq : undefined, after) : 0));
    }
  }
  // Where the balance sits: on the parts kept at their level (locked, or
  // their volume change unchecked), else the same loudness as now.
  const keep = (t: Track) => !!t.mixLock || !!opts.without?.has(`${t.id}:volume`);
  const locked = heard.filter(keep);
  const power = (xs: number[]) => 10 * Math.log10(xs.reduce((s, x) => s + 10 ** (x / 10), 0));
  let at: number;
  if (locked.length) at = locked.reduce((s, t) => s + level.get(t.id)! - rel(t.id), 0) / locked.length;
  else at = heard.length ? power(heard.map((t) => byId.get(t.id)!.lufs)) - power(heard.map((t) => rel(t.id))) : 0;
  const gainOf = (t: Track, a: number) => rel(t.id) + a - level.get(t.id)!;
  // No fader goes past full: with nothing locked, everything comes down together instead.
  const free = heard.filter((t) => !keep(t));
  if (!locked.length) {
    const over = Math.max(0, ...free.map((t) => volDb(t.volume) + gainOf(t, at)));
    at -= over;
  }
  at += Math.min(0, opts.trim ?? 0);
  const volumes: Proposal[] = [];
  const after = new Map<string, number>();
  for (const t of heard) {
    if (keep(t)) {
      after.set(t.id, level.get(t.id)!);
      continue;
    }
    let g = gainOf(t, at);
    let v = t.volume * 10 ** (g / 40);
    if (v > 1) {
      v = 1;
      g = -volDb(t.volume);
      notes.push(`${t.name} is at full volume and still under its target: turn its sound up, or unlock the parts it is balanced against.`);
    }
    v = Math.max(0.01, Math.round(v * 1000) / 1000);
    g = volDb(v) - volDb(t.volume);
    after.set(t.id, level.get(t.id)! + g);
    const id = `${t.id}:volume`;
    if (Math.abs(g) >= 0.5) {
      const towards = t.id === anchor ? 'The anchor the others are set against' : `To ${fmt1(rel(t.id))} dB against ${anchorT!.name}`;
      volumes.push({ id, track: t.id, kind: 'volume', volume: v, text: `Volume ${fmt1(g)} dB`, why: towards });
    }
  }
  const lockedNow = heard.filter((t) => t.mixLock);
  if (lockedNow.length && free.length)
    notes.push(`Set against the locked ${lockedNow.length === 1 ? 'part' : 'parts'} (${lockedNow.map((t) => t.name).join(', ')}).`);
  const muted = style.tracks.filter((t) => t.mute);
  if (muted.length) notes.push(`Muted parts are left out (${muted.map((t) => t.name).join(', ')}).`);
  const order: ProposalKind[] = ['volume', 'pan', 'lowcut', 'dip', 'presence', 'pump'];
  const trackIndex = new Map(style.tracks.map((t, i) => [t.id, i]));
  const proposals = [...volumes, ...shapes].sort(
    (a, b) => trackIndex.get(a.track)! - trackIndex.get(b.track)! || order.indexOf(a.kind) - order.indexOf(b.kind),
  );
  const anchorNow = anchor ? byId.get(anchor)!.lufs : 0;
  const anchorAfter = anchor ? after.get(anchor)! : 0;
  const parts: PartPlan[] = style.tracks.map((t) => {
    const m = byId.get(t.id);
    const heardNow = !!m && !t.mute;
    return {
      track: t.id,
      name: t.name || PART_NAMES[t.part],
      role: roleOf(t),
      locked: !!t.mixLock,
      now: heardNow ? m!.lufs - anchorNow : null,
      target: heardNow ? rel(t.id) : 0,
      after: heardNow ? after.get(t.id)! - anchorAfter : null,
    };
  });
  const drums = heard.find((t) => roleOf(t) === 'drums');
  const bass = heard.find((t) => roleOf(t) === 'bass');
  return {
    anchor,
    parts,
    proposals,
    notes,
    masking: drums && bass ? { before: masking(byId.get(drums.id)!, byId.get(bass.id)!), after: null } : null,
    loudness: {
      before: heard.length ? power(heard.map((t) => byId.get(t.id)!.lufs)) : -Infinity,
      after: heard.length ? power(heard.map((t) => after.get(t.id)!)) : -Infinity,
    },
  };
}
