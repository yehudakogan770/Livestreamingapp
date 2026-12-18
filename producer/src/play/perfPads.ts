// The FX pads (Play live and Make): each pad turns a performance effect on
// the master on while held (momentary) or until pressed again (Latch), in
// time with the beat: beat repeat 1/4–1/32, low-pass and high-pass sweeps,
// tape stop, gate, reverb throw and echo throw (play/perfFx.ts). With
// "Write to automation" on, a filter sweep or reverb throw played while a
// section loops is also written into its parts' lanes (app/perfAutomation.ts).

import { PPQ, type SectionId } from '../model';
import { perfFx, nextOnGrid, LOWPASS_TO, HIGHPASS_TO } from './perfFx';
import { transport } from './transport';
import { writeGesture, type WritableFx } from '../app/perfAutomation';
import { change, getState, toast } from '../store/state';
import { sectionName } from '../ui/sectionNames';

export type PerfPadId = 'rep4' | 'rep8' | 'rep16' | 'rep32' | 'gate' | 'lowpass' | 'highpass' | 'tape' | 'reverb' | 'echo';

export interface PerfPad {
  id: PerfPadId;
  name: string;
  /** Needs the audio thread (AudioWorklet). */
  worklet: boolean;
}

export const PERF_PADS: readonly PerfPad[] = [
  { id: 'rep4', name: 'Repeat 1/4', worklet: true },
  { id: 'rep8', name: 'Repeat 1/8', worklet: true },
  { id: 'rep16', name: 'Repeat 1/16', worklet: true },
  { id: 'rep32', name: 'Repeat 1/32', worklet: true },
  { id: 'gate', name: 'Gate', worklet: true },
  { id: 'lowpass', name: 'Low-pass sweep', worklet: false },
  { id: 'highpass', name: 'High-pass sweep', worklet: false },
  { id: 'tape', name: 'Tape stop', worklet: true },
  { id: 'reverb', name: 'Reverb throw', worklet: false },
  { id: 'echo', name: 'Echo throw', worklet: false },
];

const REPEAT_NOTE: Partial<Record<PerfPadId, number>> = { rep4: 4, rep8: 8, rep16: 16, rep32: 32 };
const isRepeat = (id: PerfPadId) => id in REPEAT_NOTE;

export interface PerfSettings {
  /** Pads stay on until pressed again. */
  latch: boolean;
  /** Beats a filter sweep takes. */
  sweepBeats: number;
  /** The gate's step (8: eighths, 16, 32). */
  gateRate: number;
  /** Beats a tape stop takes. */
  tapeBeats: number;
  /** The echo's time in beats (0.75: a dotted eighth). */
  echoBeats: number;
  /** Filter sweeps and reverb throws played while a section loops are written as automation. */
  write: boolean;
}

const KEY = 'lumora-producer-perf';
const DEFAULTS: PerfSettings = { latch: false, sweepBeats: 4, gateRate: 16, tapeBeats: 2, echoBeats: 0.75, write: false };
const pick = (v: unknown, allowed: readonly number[], d: number) => (typeof v === 'number' && allowed.includes(v) ? v : d);

export const SWEEP_BEATS = [1, 2, 4, 8] as const;
export const GATE_RATES = [8, 16, 32] as const;
export const TAPE_BEATS = [1, 2, 4] as const;
export const ECHO_BEATS = [1, 0.75, 0.5, 0.25] as const;

function load(): PerfSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<PerfSettings>;
    return {
      latch: raw.latch === true,
      sweepBeats: pick(raw.sweepBeats, SWEEP_BEATS, DEFAULTS.sweepBeats),
      gateRate: pick(raw.gateRate, GATE_RATES, DEFAULTS.gateRate),
      tapeBeats: pick(raw.tapeBeats, TAPE_BEATS, DEFAULTS.tapeBeats),
      echoBeats: pick(raw.echoBeats, ECHO_BEATS, DEFAULTS.echoBeats),
      write: raw.write === true,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

/** Where a pad that writes automation was pressed: the section looping and its tick. */
interface Pressed {
  section: SectionId;
  tick: number;
}

class PerfPads {
  settings: PerfSettings = load();
  private on = new Set<PerfPadId>();
  private pressed = new Map<PerfPadId, Pressed>();
  private listeners = new Set<() => void>();

  setSettings(patch: Partial<PerfSettings>) {
    this.settings = { ...this.settings, ...patch };
    try {
      localStorage.setItem(KEY, JSON.stringify(this.settings));
    } catch {
      // Not kept (a private window): the settings last this visit.
    }
    // Latch turned off lets go of the pads it held.
    if (patch.latch === false) this.allOff();
    this.emit();
  }

  active(id: PerfPadId): boolean {
    return this.on.has(id);
  }

  anyOn(): boolean {
    return this.on.size > 0;
  }

  /** A pad pressed (a finger, a click, a key). */
  down(id: PerfPadId) {
    if (this.settings.latch && this.on.has(id)) {
      this.off(id);
      return;
    }
    // On at once on the screen; the sound follows as soon as the audio is ready.
    this.on.add(id);
    if (isRepeat(id)) for (const other of [...this.on]) if (other !== id && isRepeat(other)) this.on.delete(other);
    this.emit();
    void this.start(id);
  }

  /** A pad let go: off unless latched. */
  up(id: PerfPadId) {
    if (!this.settings.latch) this.off(id);
  }

  /** Every pad off. */
  allOff() {
    const was = [...this.on];
    for (const id of was) this.off(id);
    if (perfFx.attached) perfFx.reset();
  }

  private beat() {
    const style = getState().style;
    const unit = style?.beatUnit ?? 4;
    const clock = transport.arpClock();
    const tickSec = clock?.tickSec ?? transport.styleTickSec();
    const now = transport.ctx?.currentTime ?? 0;
    return { tickSec, origin: clock?.origin ?? now, now, beatSec: ((PPQ * 4) / unit) * tickSec };
  }

  private async start(id: PerfPadId) {
    await transport.start();
    const pad = PERF_PADS.find((p) => p.id === id)!;
    if (pad.worklet && !(await perfFx.ready)) {
      this.on.delete(id);
      this.emit();
      toast('This browser can’t play that pad. Use Chrome, Edge or Safari, or the desktop app.');
      return;
    }
    if (!this.on.has(id)) return;
    const b = this.beat();
    const rate = perfFx.sampleRate;
    const frame = (t: number) => Math.round(t * rate);
    const s = this.settings;
    const note = REPEAT_NOTE[id];
    if (note) {
      const step = (PPQ * 4 * b.tickSec) / note;
      // In time: from the next 1/16 (or the repeat's own step, when shorter).
      const at = nextOnGrid(b.now + 0.01, b.origin, Math.min(step, PPQ * b.tickSec * 0.25));
      perfFx.send({ type: 'repeat', on: true, at: frame(at), len: frame(step) });
    } else if (id === 'tape') {
      perfFx.send({ type: 'tape', on: true, at: frame(b.now + 0.01), len: frame(s.tapeBeats * b.beatSec) });
    } else if (id === 'gate') {
      const period = (PPQ * 4 * b.tickSec) / s.gateRate;
      perfFx.send({ type: 'gate', on: true, origin: frame(b.origin), period: frame(period), duty: 0.5 });
    } else if (id === 'lowpass' || id === 'highpass') {
      perfFx.sweep(id, b.now, s.sweepBeats * b.beatSec);
    } else if (id === 'reverb') {
      perfFx.throwSend('reverb', 1);
    } else if (id === 'echo') {
      perfFx.throwSend('echo', 1, s.echoBeats * b.beatSec);
    }
    if (id === 'lowpass' || id === 'highpass' || id === 'reverb') this.notePress(id);
  }

  private off(id: PerfPadId) {
    if (!this.on.delete(id)) return;
    this.emit();
    if (!perfFx.attached) return;
    if (isRepeat(id)) {
      if (![...this.on].some(isRepeat)) perfFx.send({ type: 'repeat', on: false });
    } else if (id === 'tape') perfFx.send({ type: 'tape', on: false });
    else if (id === 'gate') perfFx.send({ type: 'gate', on: false });
    else if (id === 'lowpass' || id === 'highpass') perfFx.open(id, 0.2);
    else if (id === 'reverb') perfFx.throwSend('reverb', 0);
    else if (id === 'echo') perfFx.throwSend('echo', 0);
    if (id === 'lowpass' || id === 'highpass' || id === 'reverb') this.write(id);
  }

  // ---- Writing to automation --------------------------------------------------------

  /** Where a section loops now (Make), or null: playing the song or stopped writes nothing. */
  private looping(): Pressed | null {
    if (!this.settings.write || transport.isSong()) return null;
    const pos = transport.position();
    if (pos.state !== 'playing' || !pos.section || !getState().style?.sections[pos.section]) return null;
    return { section: pos.section, tick: pos.tick };
  }

  private notePress(id: WritableFx) {
    const at = this.looping();
    if (at) this.pressed.set(id, at);
  }

  private write(id: WritableFx) {
    const from = this.pressed.get(id);
    this.pressed.delete(id);
    const now = this.looping();
    const style = getState().style;
    if (!from || !now || !style) return;
    const beatT = (PPQ * 4) / style.beatUnit;
    // Let go in a later pass (or another section): the gesture runs to the end of the section.
    const to = now.section === from.section && now.tick >= from.tick ? now.tick : Infinity;
    change((s) =>
      writeGesture(s, {
        kind: id,
        section: from.section,
        from: from.tick,
        to,
        sweep: this.settings.sweepBeats * beatT,
        back: beatT / 2,
        lowpassTo: LOWPASS_TO,
        highpassTo: HIGHPASS_TO,
        resonance: 0.48,
      }),
    );
    const what = id === 'reverb' ? 'Reverb throw' : id === 'lowpass' ? 'Low-pass sweep' : 'High-pass sweep';
    toast(`${what} written to every part’s automation in ${sectionName(from.section)}. Undo takes it back.`);
  }

  subscribe(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private emit() {
    for (const l of this.listeners) l();
  }
}

/** The page's FX pads. */
export const perfPads = new PerfPads();

// Stopping lets go of every pad (a repeat or a gate never outlasts the music).
let wasPlaying = false;
transport.subscribe(() => {
  const playing = transport.isPlaying();
  if (wasPlaying && !playing && perfPads.anyOn()) perfPads.allOff();
  wasPlaying = playing;
});
