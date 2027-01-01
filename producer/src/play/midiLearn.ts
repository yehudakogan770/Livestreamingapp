// MIDI learn: a knob, slider, pad or button on any MIDI device (the
// keyboard's own, a pad controller) drives something on the screen: the
// mixer, Play live's voices, the FX pads, the section buttons, Start and
// Stop, the Sound Designer's macros.
//
// Right-click a control (or turn on Learn and click it), then move the
// device's control: the first Control Change, note or Program Change heard
// is mapped to it. Knobs take a CC, absolute (0–127) or from an endless
// encoder (three common ways of sending steps); buttons take a note, a CC
// (64 and up: pressed) or a Program Change, and work while held
// (momentary) or turn on and off with each press (toggle). With soft
// takeover a knob does nothing until it passes the value shown, so nothing
// jumps.
//
// Mappings are kept on this device (not in the project), each for the MIDI
// device it was learned from. The sustain pedal (CC 64) is never learned: it
// stays the sustain.

export type ControlKind = 'cc' | 'note' | 'pc';
/** How a knob's CC is read: 0–127, or steps from an endless encoder. */
export type KnobMode = 'absolute' | 'relative' | 'relative-offset' | 'relative-signed';
export type ButtonMode = 'momentary' | 'toggle';

export const KNOB_MODES: readonly KnobMode[] = ['absolute', 'relative', 'relative-offset', 'relative-signed'];
export const KNOB_MODE_NAMES: Record<KnobMode, string> = {
  absolute: 'Absolute',
  relative: 'Encoder (1 up, 127 down)',
  'relative-offset': 'Encoder (65 up, 63 down)',
  'relative-signed': 'Encoder (1 up, 65 down)',
};
export const BUTTON_MODE_NAMES: Record<ButtonMode, string> = { momentary: 'While held', toggle: 'Toggle' };

export interface Mapping {
  id: string;
  /** The MIDI input it was learned from (its name). */
  device: string;
  kind: ControlKind;
  /** 0-based channel. */
  channel: number;
  /** The controller, note or program number. */
  number: number;
  /** What it drives (play/learnTargets.ts). */
  target: string;
  mode?: KnobMode;
  button?: ButtonMode;
}

/**
 * What a control drives: a knob (0–1), a button that is on or off, or a
 * trigger (a press does it: a section, Start).
 */
export interface Target {
  kind: 'knob' | 'button' | 'trigger';
  name: string;
  /** The value now (0–1; a button: 1 on). None: soft takeover can't apply. */
  get?(): number;
  set(value: number): void;
  /** A button's default (FX pads while held, mutes toggle). */
  button?: ButtonMode;
}

/** A message read: what sent it, and its value (a CC's value; a note's velocity, 0 for its release; 127 for a program). */
export interface ControlMessage {
  kind: ControlKind;
  channel: number;
  number: number;
  value: number;
  /** A note released (or a note on with velocity 0). */
  release: boolean;
}

/** Read a message's bytes; null for anything that can't be mapped. */
export function readControl(data: ArrayLike<number>): ControlMessage | null {
  const status = data[0] ?? 0;
  if (status < 0x80 || status >= 0xf0) return null;
  const kind = status & 0xf0;
  const channel = status & 15;
  const a = (data[1] ?? 0) & 127;
  const b = (data[2] ?? 0) & 127;
  if (kind === 0xb0 && data.length >= 3) return { kind: 'cc', channel, number: a, value: b, release: false };
  if (kind === 0x90 && data.length >= 3) return { kind: 'note', channel, number: a, value: b, release: b === 0 };
  if (kind === 0x80 && data.length >= 2) return { kind: 'note', channel, number: a, value: 0, release: true };
  if (kind === 0xc0 && data.length >= 2) return { kind: 'pc', channel, number: a, value: 127, release: false };
  return null;
}

/** Steps an encoder sent (+ up, − down). */
export function encoderSteps(value: number, mode: KnobMode): number {
  const v = value & 127;
  switch (mode) {
    case 'relative':
      return v === 0 ? 0 : v < 64 ? v : v - 128;
    case 'relative-offset':
      return v - 64;
    case 'relative-signed':
      return v === 0 || v === 64 ? 0 : v < 64 ? v : -(v - 64);
    default:
      return 0;
  }
}

/** One encoder step moves a knob this much (128 steps end to end). */
export const ENCODER_STEP = 1 / 128;
/** Soft takeover: a knob this close to the value shown picks it up. */
const PICKUP = 3 / 127;

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** "CC 21", "Note C3" (Yamaha's octave names: middle C is C3), "Program 5"; with the channel. */
export function controlName(m: Pick<Mapping, 'kind' | 'channel' | 'number'>): string {
  const what =
    m.kind === 'cc' ? `CC ${m.number}` : m.kind === 'note' ? `Note ${NOTE_NAMES[m.number % 12]}${Math.floor(m.number / 12) - 2}` : `Program ${m.number + 1}`;
  return `${what}, ch. ${m.channel + 1}`;
}

export interface MapSettings {
  mappings: Mapping[];
  /** Soft takeover for absolute knobs. */
  takeover: boolean;
}

export interface MidiMapOptions {
  /** What a target id drives now (null: nothing, e.g. its screen is closed). */
  target(id: string): Target | null;
  load?(): MapSettings;
  save?(s: MapSettings): void;
  newId?(): string;
}

const KEY = 'lumora.producer.midiMap';

function loadSettings(): MapSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<MapSettings> | null;
    const mappings = Array.isArray(raw?.mappings) ? raw.mappings.filter(validMapping) : [];
    return { mappings, takeover: raw?.takeover !== false };
  } catch {
    return { mappings: [], takeover: true };
  }
}

function validMapping(x: unknown): x is Mapping {
  if (!x || typeof x !== 'object') return false;
  const m = x as Record<string, unknown>;
  return (
    typeof m.id === 'string' &&
    typeof m.device === 'string' &&
    (m.kind === 'cc' || m.kind === 'note' || m.kind === 'pc') &&
    typeof m.channel === 'number' &&
    typeof m.number === 'number' &&
    typeof m.target === 'string' &&
    (m.mode === undefined || KNOB_MODES.includes(m.mode as KnobMode)) &&
    (m.button === undefined || m.button === 'momentary' || m.button === 'toggle')
  );
}

function saveSettings(s: MapSettings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Not kept (private browsing): the mappings work until the page closes.
  }
}

let counter = 0;

export class MidiMap {
  private settings: MapSettings;
  /** Learn is on: clicking a control chooses it. */
  learnMode = false;
  /** The target waiting for a control to be moved. */
  learning: string | null = null;
  /** The mappings removed last (Undo in the Mappings panel). */
  private removed: Mapping[] = [];
  /** Soft takeover, per mapping: picked up, the last value in, and the value it set. */
  private pickup = new Map<string, { engaged: boolean; lastIn?: number; lastOut?: number }>();
  private listeners = new Set<() => void>();
  private version = 0;

  constructor(private opts: MidiMapOptions) {
    this.settings = (opts.load ?? loadSettings)();
  }

  subscribe(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  /** Changes with every change (for useSyncExternalStore). */
  snapshot(): number {
    return this.version;
  }
  private emit() {
    this.version++;
    for (const l of this.listeners) l();
  }
  private store() {
    (this.opts.save ?? saveSettings)(this.settings);
  }

  mappings(): readonly Mapping[] {
    return this.settings.mappings;
  }
  takeover(): boolean {
    return this.settings.takeover;
  }
  setTakeover(on: boolean) {
    this.settings = { ...this.settings, takeover: on };
    this.pickup.clear();
    this.store();
    this.emit();
  }

  /** Turn Learn on or off (off stops waiting). */
  setLearnMode(on: boolean) {
    this.learnMode = on;
    if (!on) this.learning = null;
    this.emit();
  }

  /** Wait for a control for `target` (null: stop waiting). */
  learn(target: string | null) {
    this.learning = target;
    this.emit();
  }

  /** A target has a mapping. */
  mapped(target: string): boolean {
    return this.settings.mappings.some((m) => m.target === target);
  }

  update(id: string, patch: Partial<Pick<Mapping, 'mode' | 'button'>>) {
    this.settings = { ...this.settings, mappings: this.settings.mappings.map((m) => (m.id === id ? { ...m, ...patch } : m)) };
    this.pickup.delete(id);
    this.store();
    this.emit();
  }

  remove(id: string) {
    const gone = this.settings.mappings.filter((m) => m.id === id);
    if (!gone.length) return;
    this.removed = gone;
    this.settings = { ...this.settings, mappings: this.settings.mappings.filter((m) => m.id !== id) };
    this.store();
    this.emit();
  }

  /** Remove every mapping (of `device`, or all). */
  clear(device?: string) {
    const gone = this.settings.mappings.filter((m) => device === undefined || m.device === device);
    if (!gone.length) return;
    this.removed = gone;
    this.settings = { ...this.settings, mappings: this.settings.mappings.filter((m) => !gone.includes(m)) };
    this.store();
    this.emit();
  }

  /** Something was removed that Undo can bring back. */
  canRestore(): boolean {
    return this.removed.length > 0;
  }

  restore() {
    if (!this.removed.length) return;
    const back = this.removed.filter((r) => !this.settings.mappings.some((m) => sameControl(m, r)));
    this.settings = { ...this.settings, mappings: [...this.settings.mappings, ...back] };
    this.removed = [];
    this.store();
    this.emit();
  }

  /**
   * A message from `device`: learned (while waiting), or passed to what it is
   * mapped to. True when it was taken (it then plays nothing else).
   */
  handle(data: ArrayLike<number>, device: string): boolean {
    const msg = readControl(data);
    if (!msg) return false;
    // The sustain pedal stays the sustain.
    if (msg.kind === 'cc' && msg.number === 64) return false;
    if (this.learning) return this.learnFrom(msg, device);
    let taken = false;
    for (const m of this.settings.mappings) {
      if (m.device !== device || m.kind !== msg.kind || m.channel !== msg.channel || m.number !== msg.number) continue;
      taken = true;
      const t = this.opts.target(m.target);
      if (t) this.apply(m, t, msg);
    }
    return taken;
  }

  private learnFrom(msg: ControlMessage, device: string): boolean {
    const id = this.learning!;
    const t = this.opts.target(id);
    if (!t) {
      this.learning = null;
      this.emit();
      return false;
    }
    // A knob learns a CC; a button or trigger a press (a note or CC let go, or a CC below 64, is the release of one).
    if (t.kind === 'knob' && msg.kind !== 'cc') return true;
    if (t.kind !== 'knob' && (msg.release || (msg.kind === 'cc' && msg.value < 64))) return true;
    const m: Mapping = {
      id: this.opts.newId?.() ?? `map-${Date.now().toString(36)}-${(counter++).toString(36)}`,
      device,
      kind: msg.kind,
      channel: msg.channel,
      number: msg.number,
      target: id,
      ...(t.kind === 'knob' ? { mode: 'absolute' as const } : {}),
      ...(t.kind === 'button' ? { button: t.button ?? 'toggle' } : {}),
    };
    // One control does one thing: a control learned again moves to the new target.
    this.settings = { ...this.settings, mappings: [...this.settings.mappings.filter((x) => !sameControl(x, m)), m] };
    this.learning = null;
    this.store();
    this.emit();
    return true;
  }

  private apply(m: Mapping, t: Target, msg: ControlMessage) {
    if (t.kind === 'knob') {
      if (msg.kind !== 'cc') return;
      const mode = m.mode ?? 'absolute';
      if (mode !== 'absolute') {
        const cur = t.get?.() ?? 0.5;
        t.set(clamp01(cur + encoderSteps(msg.value, mode) * ENCODER_STEP));
        return;
      }
      const v = msg.value / 127;
      if (this.settings.takeover && t.get) {
        const cur = t.get();
        const p = this.pickup.get(m.id) ?? { engaged: false };
        // Moved elsewhere since (the mouse, a new style): pick it up again.
        if (p.engaged && p.lastOut !== undefined && Math.abs(cur - p.lastOut) > PICKUP) p.engaged = false;
        if (!p.engaged) {
          const crossed = p.lastIn !== undefined && (p.lastIn - cur) * (v - cur) <= 0;
          if (Math.abs(v - cur) <= PICKUP || crossed) p.engaged = true;
        }
        p.lastIn = v;
        if (p.engaged) {
          t.set(v);
          p.lastOut = v;
        }
        this.pickup.set(m.id, p);
        return;
      }
      t.set(v);
      return;
    }
    const press = !msg.release && !(msg.kind === 'cc' && msg.value < 64);
    if (t.kind === 'trigger') {
      if (press) t.set(1);
      return;
    }
    const mode = m.button ?? t.button ?? 'toggle';
    if (mode === 'momentary') {
      // A Program Change has no release: it toggles.
      if (msg.kind === 'pc') t.set((t.get?.() ?? 0) > 0.5 ? 0 : 1);
      else t.set(press ? 1 : 0);
      return;
    }
    if (press) t.set((t.get?.() ?? 0) > 0.5 ? 0 : 1);
  }
}

function sameControl(a: Mapping, b: Mapping): boolean {
  return a.device === b.device && a.kind === b.kind && a.channel === b.channel && a.number === b.number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
