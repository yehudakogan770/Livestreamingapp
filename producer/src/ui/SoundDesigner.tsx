// The Sound Designer: make a synth sound from scratch or from any preset, laid
// out like a pro synth on the keyboard display's look. Oscillators (classic
// waves or wavetables, unison, FM, warps), a filter with its response curve,
// three envelopes and three LFOs (drawn shapes too), a modulation matrix (drag
// a source onto any knob), an effects rack, four macros, an output scope and
// meter, and a keyboard to play while editing (on screen, the computer's keys
// or a keyboard plugged in by USB). Knob changes are heard on held notes where
// the engine can (play.ts applyLive), else from the next note.
//
// "Save" keeps the sound in My sounds (a "p-" sound of the bank), where every
// part, song, Live voice and export can use it.

import { provide } from '../play/actions';
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { GROUPS, type Group } from '../audio/synth/archetypes';
import { applyChainLive, FX_NAMES, FX_PARAMS, FX_PRESETS, fxUnit, onChainTap } from '../audio/synth/fxchain';
import { DEFAULT_POINTS, modTargets, ringAmount, SOURCE_INFO, targetInfo } from '../audio/synth/mod';
import { applyLive, controllerValue, setController, type LiveChange } from '../audio/synth/play';
import { adsr, FX_KINDS, MOD_SOURCES, osc as newOsc, WAVES, type FxUnit, type FxUnitKind, type Lfo, type ModSource, type Patch } from '../audio/synth/patch';
import { SYNTH_PRESETS } from '../audio/synth/presets';
import { DRAFT_ID, saveUserPatch, setDraft, userPatches, onUserPatchesChange } from '../audio/synth/userPatches';
import { WARP_NAMES, WARPS, wavetables } from '../audio/synth/wavetables';
import type { Adsr } from '../audio/voice';
import { download } from '../app/files';
import { makeSamplePack } from '../app/samplePack';
import {
  docFrom,
  emptyHistory,
  forEditing,
  initPatch,
  newDoc,
  newGrain,
  rackUnits,
  randomize,
  record,
  redoStep,
  specOf,
  toUserPatch,
  undoStep,
  valueAt,
  type DesignDoc,
  type History,
} from '../app/soundDesigner';
import { computerKey, computerOctave, connectMidi, connectMidiIfAllowed, midi, onKeys, setNoteSink } from '../play/input';
import { transport } from '../play/transport';
import { toast } from '../store/state';
import * as I from './icons';
import { createPortal } from 'react-dom';
import { useDialog } from './Dialog';
import { Choice, Knob, Panel, Switch, Tabs, type KnobRange } from './sdControls';
import { EnvView, FilterView, GrainView, LfoView, OscView, OutputView, type OutputTaps } from './sdViews';
import { GRAIN_PRESETS } from '../audio/synth/grainPresets';
import {
  grainSource,
  grainSourceState,
  keepGrainSamples,
  keepGrainSource,
  loadGrainSource,
  MAX_SOURCE_SECONDS,
  onGrainSources,
} from '../audio/synth/grainSources';
import { canRecord, Recorder, recordError } from '../audio/sampling/input';
import { encodeWav } from '../formats/wav';
import { GRAIN_SOURCES, grainSourceName } from '../app/grainSourceList';
import { GRAIN_MODES, GRAIN_SHAPES, GRAIN_SNAPS } from '../audio/synth/patch';
import type { GrainParamName } from '../audio/synth/grainWorklet';
import { audioIds } from '../app/audioTracks';
import { AUDIO_ACCEPT, audioStore, audioType, newAudioId } from '../store/audioStore';
import { decodeAudio, keepLoaded } from '../play/audioBuffers';
import { getState } from '../store/state';
import './soundDesigner.css';

const TRACK = '__designer';

const FILTER_NAMES: Record<string, string> = { lp: 'Low pass', hp: 'High pass', bp: 'Band pass', notch: 'Notch', comb: 'Comb', formant: 'Formant', off: 'Off' };
const SHAPE_NAMES: Record<string, string> = {
  sine: 'Sine',
  triangle: 'Triangle',
  saw: 'Saw up',
  ramp: 'Saw down',
  square: 'Square',
  custom: 'Drawn',
  random: 'Random steps',
};
const WAVE_NAMES: Record<string, string> = {
  sine: 'Sine',
  triangle: 'Triangle',
  saw: 'Saw',
  square: 'Square',
  pulse25: 'Pulse 25%',
  pulse12: 'Pulse 12%',
  softsaw: 'Soft saw',
  hollow: 'Hollow',
  organ: 'Organ',
  reed: 'Reed',
  'vowel-a': 'Vowel A',
  'vowel-o': 'Vowel O',
  glass: 'Glass',
  digital: 'Digital',
  noise: 'Noise',
};
const SYNC_BEATS = [0, 0.125, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 8, 16];
const SYNC_NAMES = ['Free', '1/32', '1/16', '1/8', '1/8D', '1/4', '1/4D', '1/2', '3/4', '1 bar', '2 bars', '4 bars'];

/** The live change a knob at `path` makes on held notes (undefined: from the next note). */
function liveFor(path: string, v: number): LiveChange | undefined {
  if (path === 'filter.cutoff' || path === 'filter.res' || path === 'filter.keytrack' || path === 'filter.vel') return { path, value: v };
  if (path === 'gain' || path === 'volume' || path === 'pan' || path === 'sub.level' || path === 'noise.level') return { path, value: v };
  let m = /^osc\.(\d+)\.level$/.exec(path);
  if (m) return { path: 'osc.level', index: Number(m[1]), value: v };
  m = /^lfo\.(\d+)\.rate$/.exec(path);
  if (m) return { path: 'lfo.rate', index: Number(m[1]), value: v };
  m = /^mod\.(\d+)\.amount$/.exec(path);
  if (m) return { path: 'mod.amount', index: Number(m[1]), value: v };
  m = /^macros\.(\d+)\.value$/.exec(path);
  if (m) return { path: 'macro', index: Number(m[1]), value: v };
  m = /^grain\.(position|scan|spray|size|density|pitchSpray|spread|reverse|level|semi)$/.exec(path);
  if (m) return m[1] === 'semi' ? { path: 'grain', key: 'detune', value: v * 100 } : { path: 'grain', key: m[1] as GrainParamName, value: v };
  return undefined;
}

type OscTab = number | 'sub' | 'noise' | 'grain';

const GRAIN_SHAPE_NAMES: Record<string, string> = { smooth: 'Smooth', sharp: 'Sharp' };
const GRAIN_MODE_NAMES: Record<string, string> = { key: 'Follow key', formant: 'Keep formants', fixed: 'Fixed pitch' };
const GRAIN_SNAP_NAMES: Record<string, string> = {
  off: 'Off',
  semi: 'Semitones',
  oct: 'Octaves',
  fifth: 'Fifths',
  major: 'Major scale',
  minor: 'Minor scale',
  penta: 'Pentatonic',
};
/** The granular knobs MIDI learn can take (grain.<key>), with their names. */
const GRAIN_LEARN: [string, string][] = [
  ['position', 'Position'],
  ['scan', 'Scan'],
  ['spray', 'Spray'],
  ['size', 'Size'],
  ['density', 'Density'],
  ['semi', 'Transpose'],
  ['pitchSpray', 'Pitch spray'],
  ['spread', 'Spread'],
  ['reverse', 'Reverse'],
  ['level', 'Level'],
];
type ModTab = 'env1' | 'env2' | 'env3' | 'lfo0' | 'lfo1' | 'lfo2';

export interface SoundDesignerProps {
  /** A preset or My sounds id to start from (a preset is copied); none: a new sound. */
  start?: string;
  onClose: () => void;
  /** Told the id each time the sound is saved. */
  onSaved?: (id: string) => void;
}

export function SoundDesigner({ start, onClose, onSaved }: SoundDesignerProps) {
  const first = useMemo(() => (start ? docFrom(start) : undefined) ?? newDoc(), [start]);
  const [doc, setDocState] = useState<DesignDoc>(first);
  const [saved, setSaved] = useState<string>(() => JSON.stringify(first));
  const [hist, setHist] = useState<History>(emptyHistory);
  const [ab, setAb] = useState<{ side: 'A' | 'B'; other: Patch | null }>({ side: 'A', other: null });
  const [oscTab, setOscTab] = useState<OscTab>(first.patch.grain && first.patch.osc.length === 0 ? 'grain' : 0);
  const [modTab, setModTab] = useState<ModTab>('env1');
  const [fxSel, setFxSel] = useState(0);
  const [outMode, setOutMode] = useState<'scope' | 'spectrum'>('scope');
  const [randAmt, setRandAmt] = useState(0.3);
  const [hold, setHold] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [pack, setPack] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [taps, setTaps] = useState<OutputTaps | null>(null);
  const [dragging, setDragging] = useState<{ source: ModSource; x: number; y: number } | null>(null);
  const [selRoute, setSelRoute] = useState<number | null>(null);
  const docRef = useRef(doc);
  docRef.current = doc;
  const p = doc.patch;
  const dirty = JSON.stringify(doc) !== saved;

  // ---- The sound being played ---------------------------------------------------------
  const pushDraft = (d: DesignDoc) => setDraft({ id: DRAFT_ID, name: d.name, group: d.group, patch: d.patch, created: 0, updated: 0 });
  useEffect(() => {
    pushDraft(docRef.current);
    return () => setDraft(null);
  }, []);

  const setDoc = useCallback((d: DesignDoc) => {
    docRef.current = d;
    pushDraft(d);
    setDocState(d);
  }, []);

  /** Change the patch: one undo step per `key` run (a knob's drag), the change heard live where it can be. */
  const commit = useCallback(
    (next: Patch, key: string | null, final: boolean, live?: LiveChange, quiet = false) => {
      const before = docRef.current.patch;
      setHist((h) => {
        const r = record(h, before, key);
        return final ? { ...r, lastKey: null } : r;
      });
      setDoc({ ...docRef.current, patch: next });
      const ctx = transport.ctx;
      if (live && ctx) applyLive(ctx, DRAFT_ID, live);
      else if (!quiet) replayRef.current();
    },
    [setDoc],
  );

  const setPath = useCallback(
    (path: string, value: unknown, final = true) => {
      const keys = path.split('.');
      const next = JSON.parse(JSON.stringify(docRef.current.patch)) as Record<string, unknown>;
      let x: Record<string, unknown> = next;
      for (let i = 0; i < keys.length - 1; i++) {
        const k = keys[i]!;
        if (x[k] === null || typeof x[k] !== 'object') x[k] = /^\d+$/.test(keys[i + 1]!) ? [] : {};
        x = x[k] as Record<string, unknown>;
      }
      x[keys[keys.length - 1]!] = value;
      commit(next as unknown as Patch, path, final, typeof value === 'number' ? liveFor(path, value) : undefined);
    },
    [commit],
  );

  // MIDI learn: a learned knob turns macros 1–4 while the Sound Designer is open (one undo step a turn).
  const setPathRef = useRef(setPath);
  setPathRef.current = setPath;
  useEffect(() => {
    const offs = [0, 1, 2, 3].map((i) =>
      provide(
        `macro.${i + 1}`,
        (v) => {
          if (docRef.current.patch.macros?.[i]) setPathRef.current(`macros.${i}.value`, v, false);
        },
        () => docRef.current.patch.macros?.[i]?.value ?? 0,
      ),
    );
    // The granular knobs and Freeze (while the sound has grains).
    for (const [key] of GRAIN_LEARN) {
      const path = `grain.${key}`;
      const s = specOf(path)!;
      const lo = s.min ?? 0;
      const hi = s.max ?? 1;
      offs.push(
        provide(
          path,
          (v) => {
            if (!docRef.current.patch.grain) return;
            const x = lo + (hi - lo) * v;
            setPathRef.current(path, s.type === 'int' ? Math.round(x) : x, false);
          },
          () => {
            const g = docRef.current.patch.grain as unknown as Record<string, number> | undefined;
            return g ? ((g[key] ?? lo) - lo) / (hi - lo) : 0;
          },
        ),
      );
    }
    offs.push(
      provide(
        'grain.freeze',
        (v) => {
          const g = docRef.current.patch.grain;
          if (g && !!g.freeze !== v > 0.5) setPathRef.current('grain.freeze', v > 0.5 || undefined);
        },
        () => (docRef.current.patch.grain?.freeze ? 1 : 0),
      ),
    );
    return () => offs.forEach((off) => off());
  }, []);

  const setChain = useCallback(
    (units: FxUnit[], key: string | null, final = true) => {
      const next = { ...docRef.current.patch, chain: units };
      delete next.fx;
      commit(next, key, final, undefined, true);
      if (!applyChainLive(DRAFT_ID, units)) replayRef.current();
    },
    [commit],
  );

  const undo = () => {
    const r = undoStep(hist, docRef.current.patch);
    if (!r) return;
    setHist(r.h);
    setDoc({ ...docRef.current, patch: r.patch });
    replayRef.current();
  };
  const redo = () => {
    const r = redoStep(hist, docRef.current.patch);
    if (!r) return;
    setHist(r.h);
    setDoc({ ...docRef.current, patch: r.patch });
    replayRef.current();
  };

  // ---- Notes -------------------------------------------------------------------------
  const held = useRef(new Map<number, { stop(at: number): void }>());
  const [lit, setLit] = useState<Set<number>>(new Set());
  const holdRef = useRef(hold);
  holdRef.current = hold;
  const noteOn = useCallback(async (pitch: number, velocity: number) => {
    const engine = await transport.start();
    const ctx = transport.ctx!;
    engine.mix(TRACK, { volume: 0.85, pan: 0, reverb: 0, mute: false });
    held.current.get(pitch)?.stop(ctx.currentTime);
    held.current.set(pitch, engine.noteOn(TRACK, DRAFT_ID, pitch, velocity, ctx.currentTime + 0.005));
    vels.current.set(pitch, velocity);
    setLit((s) => new Set(s).add(pitch));
  }, []);
  // A change that can't reach the notes already sounding (a new wave, a route,
  // the effects' order): the held notes start again with it, a moment later.
  const vels = useRef(new Map<number, number>());
  const replayTimer = useRef(0);
  const replayRef = useRef(() => {});
  replayRef.current = () => {
    if (held.current.size === 0) return;
    window.clearTimeout(replayTimer.current);
    replayTimer.current = window.setTimeout(() => {
      for (const k of [...held.current.keys()]) void noteOn(k, vels.current.get(k) ?? 100);
    }, 60);
  };
  const noteOff = useCallback((pitch: number, force = false) => {
    if (holdRef.current && !force) return;
    const h = held.current.get(pitch);
    held.current.delete(pitch);
    h?.stop(transport.ctx?.currentTime ?? 0);
    setLit((s) => {
      const n = new Set(s);
      n.delete(pitch);
      return n;
    });
  }, []);
  const allOff = useCallback(() => {
    for (const k of [...held.current.keys()]) noteOff(k, true);
  }, [noteOff]);
  useEffect(() => {
    if (!hold) allOff();
  }, [hold, allOff]);

  // Keys from any keyboard come here while the designer is open.
  useEffect(() => {
    setNoteSink({
      down: (pitch, vel) => void noteOn(pitch, vel),
      up: (pitch) => noteOff(pitch),
      control: (kind, v) => {
        setController(kind, v);
        if (kind === 'modwheel') setWheel(v);
      },
    });
    void connectMidiIfAllowed();
    const key = (e: KeyboardEvent, down: boolean) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
      if (down && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) redoRef.current();
        else undoRef.current();
        return;
      }
      if (down && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        e.stopPropagation();
        redoRef.current();
        return;
      }
      if (e.code === 'Space') {
        e.stopPropagation();
        return;
      }
      if (computerKey(e, down)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    const kd = (e: KeyboardEvent) => key(e, true);
    const ku = (e: KeyboardEvent) => key(e, false);
    window.addEventListener('keydown', kd, true);
    window.addEventListener('keyup', ku, true);
    return () => {
      setNoteSink(null);
      window.removeEventListener('keydown', kd, true);
      window.removeEventListener('keyup', ku, true);
      for (const h of held.current.values()) h.stop(transport.ctx?.currentTime ?? 0);
      held.current.clear();
      setController('modwheel', 0);
      setController('bend', 0);
    };
  }, [noteOn, noteOff]);
  const undoRef = useRef(undo);
  undoRef.current = undo;
  const redoRef = useRef(redo);
  redoRef.current = redo;
  const [wheel, setWheel] = useState(controllerValue('modwheel'));
  const [, bump] = useState(0);
  useEffect(() => onKeys(() => bump((x) => x + 1)), []);

  // The output's meters listen at the end of the sound's effects chain.
  useEffect(() => {
    let made: OutputTaps | null = null;
    const ensure = (ctx: BaseAudioContext) => {
      if (made && made.left.context === ctx) return made;
      const split = ctx.createChannelSplitter(2);
      const left = ctx.createAnalyser();
      const right = ctx.createAnalyser();
      left.fftSize = right.fftSize = 2048;
      left.smoothingTimeConstant = 0.6;
      split.connect(left, 0);
      split.connect(right, 1);
      made = { left, right };
      (made as OutputTaps & { split?: ChannelSplitterNode }).split = split;
      setTaps(made);
      return made;
    };
    return onChainTap(DRAFT_ID, (ctx, node) => {
      if (ctx !== transport.ctx) return;
      const t = ensure(ctx) as OutputTaps & { split?: ChannelSplitterNode };
      node.connect(t.split!);
    });
  }, []);

  // ---- Modulation: drag a source onto a knob -------------------------------------------------
  const addRoute = (source: ModSource, target: string, amount = 0.3) => {
    const mod = [...(docRef.current.patch.mod ?? [])];
    const at = mod.findIndex((r) => r.source === source && r.target === target);
    if (at >= 0) {
      setSelRoute(at);
      return;
    }
    mod.push({ source, target, amount });
    commit({ ...docRef.current.patch, mod }, null, true);
    setSelRoute(mod.length - 1);
  };
  const startDrag = (source: ModSource, e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const x0 = e.clientX;
    const y0 = e.clientY;
    let on = false;
    const move = (ev: PointerEvent) => {
      if (!on && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      on = true;
      setDragging({ source, x: ev.clientX, y: ev.clientY });
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDragging(null);
      if (!on) return;
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-mod-target]');
      const target = el?.dataset.modTarget;
      if (target && targetInfo(target)) addRoute(source, target);
      else if (target) toast('This knob cannot be modulated.');
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // ---- A knob for a parameter path --------------------------------------------------------------
  const knob = (path: string, label?: string, extra: Partial<KnobRange> = {}, size: 'small' | 'normal' = 'small', learn?: string) => {
    const s = specOf(path);
    if (!s) return null;
    const range: KnobRange = {
      min: s.min ?? 0,
      max: s.max ?? 1,
      default: typeof s.default === 'number' ? s.default : 0,
      unit: s.unit,
      log: s.log,
      type: s.type === 'int' ? 'int' : 'number',
      ...extra,
    };
    const t = targetInfo(path) ? path : undefined;
    return (
      <Knob
        key={path}
        label={label ?? s.label}
        path={path}
        value={valueAt(p, path)}
        range={range}
        size={size}
        target={t}
        ring={t ? ringAmount(p, path) : undefined}
        learn={learn}
        onChange={(v, final) => setPath(path, v, final)}
      />
    );
  };

  // ---- Saving -------------------------------------------------------------------------------
  const save = async (asNew: boolean) => {
    try {
      const u = toUserPatch(docRef.current, asNew || !docRef.current.id);
      const kept = await saveUserPatch(u);
      const d: DesignDoc = { ...docRef.current, id: kept.id, name: kept.name };
      setDoc(d);
      setSaved(JSON.stringify(d));
      toast(`Saved “${kept.name}” to My sounds`);
      onSaved?.(kept.id);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'This sound could not be saved.');
    }
  };
  const revert = () => {
    const d = JSON.parse(saved) as DesignDoc;
    setHist((h) => record(h, docRef.current.patch, null));
    setDoc(d);
    replayRef.current();
  };
  const close = () => {
    if (dirty && !closing) {
      setClosing(true);
      return;
    }
    allOff();
    onClose();
  };
  // Escape closes the preset browser, else the designer (asking first when not saved).
  const root = useRef<HTMLDivElement>(null);
  const escape = useRef(close);
  escape.current = () => (browsing ? setBrowsing(false) : close());
  useDialog(root, () => escape.current());
  const load = (id: string) => {
    const d = docFrom(id);
    if (!d) return;
    allOff();
    setHist(emptyHistory());
    setAb({ side: 'A', other: null });
    setDoc(d);
    setSaved(JSON.stringify(d));
    setOscTab(d.patch.grain && d.patch.osc.length === 0 ? 'grain' : 0);
    setBrowsing(false);
  };
  const flipAb = (side: 'A' | 'B') => {
    if (side === ab.side) return;
    const other = ab.other ?? JSON.parse(JSON.stringify(docRef.current.patch));
    setAb({ side, other: docRef.current.patch });
    setDoc({ ...docRef.current, patch: other });
    replayRef.current();
  };
  const makePack = async () => {
    if (pack) return;
    setPack('0%');
    try {
      const blob = await makeSamplePack(DRAFT_ID, docRef.current.name, [36, 96], (pr) => setPack(`${Math.round((pr.done / pr.total) * 100)}%`));
      download(blob, `${docRef.current.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'My Sound'} - keyboard samples.zip`, 'application/zip');
      toast('Sample pack made: open it in Yamaha Expansion Manager');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The sample pack could not be made.');
    } finally {
      setPack(null);
    }
  };

  // ---- Panels ---------------------------------------------------------------------------------
  const oscCount = p.osc.length;
  const curOsc = typeof oscTab === 'number' ? p.osc[Math.min(oscTab, oscCount - 1)] : undefined;
  const oi = typeof oscTab === 'number' ? Math.min(oscTab, oscCount - 1) : -1;

  // ---- The granular engine ----------------------------------------------------------------------
  const g = p.grain;
  const [, grainBump] = useState(0);
  useEffect(() => onGrainSources(() => grainBump((x) => x + 1)), []);
  useEffect(() => {
    if (g?.source) void loadGrainSource(g.source);
  }, [g?.source]);
  const [songAudio, setSongAudio] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    if (oscTab !== 'grain') return;
    const style = getState().style;
    const ids = style ? audioIds(style) : [];
    let live = true;
    void Promise.all(
      ids.map(async (id) => ({
        id,
        name:
          (
            await audioStore()
              .get(id)
              .catch(() => undefined)
          )?.name ?? 'Audio',
      })),
    ).then((list) => {
      if (live) setSongAudio(list.slice(0, 60));
    });
    return () => {
      live = false;
    };
  }, [oscTab]);
  const fileInput = useRef<HTMLInputElement>(null);
  const loadFile = async (file: File) => {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const buffer = await decodeAudio(bytes);
      const id = newAudioId();
      await audioStore().put({ id, name: file.name.slice(0, 120), type: audioType(file.name, file.type), bytes, created: Date.now() });
      keepLoaded(id, buffer);
      keepGrainSource(id, buffer);
      const name = file.name.replace(/\.[^.]+$/, '').slice(0, 60);
      commit({ ...docRef.current.patch, grain: { ...(docRef.current.patch.grain ?? newGrain()), source: id, name } }, null, true);
    } catch {
      toast(`“${file.name}” could not be read as audio (WAV, MP3, OGG and FLAC files open).`);
    }
  };
  // Record a sound for the grains (a microphone or line input), up to MAX_SOURCE_SECONDS.
  const [rec, setRec] = useState<{ r: Recorder; sec: number } | null>(null);
  const recRef = useRef(rec);
  recRef.current = rec;
  const stopRecording = useCallback(async () => {
    const cur = recRef.current;
    if (!cur) return;
    recRef.current = null;
    setRec(null);
    const clip = cur.r.stop();
    cur.r.close();
    const n = clip.channels[0]?.length ?? 0;
    if (n < clip.rate * 0.1) {
      toast('The recording was too short.');
      return;
    }
    const id = newAudioId();
    const name = `Grain recording ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    try {
      await audioStore().put({ id, name: `${name}.wav`, type: 'audio/wav', bytes: encodeWav(clip.channels, clip.rate, 16), created: Date.now() });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The recording could not be kept on this device.');
      return;
    }
    keepGrainSamples(id, clip.channels, clip.rate);
    commit({ ...docRef.current.patch, grain: { ...(docRef.current.patch.grain ?? newGrain()), source: id, name } }, null, true);
  }, [commit]);
  const startRecording = async () => {
    try {
      await transport.start();
      const ctx = transport.ctx!;
      const r = await Recorder.open(ctx);
      r.start();
      setRec({ r, sec: 0 });
    } catch (e) {
      toast(recordError(e));
    }
  };
  useEffect(() => {
    if (!rec) return;
    const t = window.setInterval(() => {
      const sec = rec.r.seconds();
      if (sec >= MAX_SOURCE_SECONDS) void stopRecording();
      else setRec((x) => (x ? { ...x, sec } : x));
    }, 200);
    return () => window.clearInterval(t);
  }, [rec?.r, stopRecording]);
  useEffect(() => () => recRef.current?.r.close(), []);

  const setSource = (id: string) => {
    if (!g) return;
    const song = songAudio.find((a) => a.id === id);
    const next = { ...g, source: id };
    if (song) next.name = song.name.replace(/\.[^.]+$/, '').slice(0, 60);
    else delete next.name;
    commit({ ...docRef.current.patch, grain: next }, null, true);
  };
  const gsrc = g ? grainSource(g.source) : undefined;
  const gstate = g ? grainSourceState(g.source) : 'none';
  const gknob = (key: string, label: string) => knob(`grain.${key}`, label, {}, 'small', `grain.${key}`);
  const sourceOptions =
    g && !GRAIN_SOURCES.some((x) => x.id === g.source) && !songAudio.some((a) => a.id === g.source)
      ? [{ id: g.source, name: grainSourceName(g.source, g.name) }]
      : [];
  const grainBody = (
    <div className="sd-osc__body">
      <div className="sd-row">
        <Switch
          label="Grains on"
          on={!!g}
          title="Play a recorded sound as grains, beside the oscillators"
          onChange={(on) => setPath('grain', on ? newGrain() : undefined)}
        />
        {g && (
          <label className="sd-choice sd-grain__source">
            <span className="sd-choice__label">Sound</span>
            <select className="input sd-choice__select" aria-label="Grain sound" value={g.source} onChange={(e) => setSource(e.target.value)}>
              {sourceOptions.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
              {['Pads and voices', 'Plucks and bells', 'Textures and risers', 'Recorded sounds'].map((grp) => (
                <optgroup key={grp} label={grp}>
                  {GRAIN_SOURCES.filter((x) => x.group === grp).map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </optgroup>
              ))}
              {songAudio.length > 0 && (
                <optgroup label="This song's audio (clips, recordings, stems)">
                  {songAudio.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
        )}
        {g && (
          <button className="btn btn--small" onClick={() => fileInput.current?.click()} title="Use a sound file of your own (WAV, MP3, OGG, FLAC)">
            Load file
          </button>
        )}
        {g && canRecord() && (
          <button
            className="btn btn--small"
            aria-pressed={!!rec}
            onClick={() => void (rec ? stopRecording() : startRecording())}
            title={`Record a sound from a microphone or line input (up to ${MAX_SOURCE_SECONDS} seconds)`}
          >
            {rec ? `Stop ${Math.floor(rec.sec)} s` : 'Record'}
          </button>
        )}
        <input
          ref={fileInput}
          type="file"
          accept={AUDIO_ACCEPT}
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void loadFile(file);
          }}
        />
      </div>
      {g && (
        <div className="sd-row sd-grain__opts">
          <Choice label="Shape" value={g.shape} options={GRAIN_SHAPES} names={GRAIN_SHAPE_NAMES} onChange={(v) => setPath('grain.shape', v)} />
          <Choice label="Pitch" value={g.mode} options={GRAIN_MODES} names={GRAIN_MODE_NAMES} onChange={(v) => setPath('grain.mode', v)} />
          <Choice label="Snap" value={g.snap} options={GRAIN_SNAPS} names={GRAIN_SNAP_NAMES} onChange={(v) => setPath('grain.snap', v)} />
          <span data-learn="grain.freeze">
            <Switch label="Freeze" on={!!g.freeze} title="Hold the play position where it is" onChange={(on) => setPath('grain.freeze', on || undefined)} />
          </span>
        </div>
      )}
      {g && (
        <GrainView
          peaks={gsrc?.peaks ?? null}
          position={g.position}
          spray={g.spray}
          label={gstate === 'missing' ? 'This sound is not on this device' : grainSourceName(g.source, g.name)}
          onPosition={(v, final) => setPath('grain.position', v, final)}
        />
      )}
      {g && gstate === 'missing' && <p className="sd-empty">This sound is not on this device. Pick another, or load the file again.</p>}
      {g && (
        <div className="sd-knobs">
          {gknob('level', 'Level')}
          {gknob('position', 'Position')}
          {gknob('scan', 'Scan')}
          {gknob('spray', 'Spray')}
          {gknob('size', 'Size')}
          {gknob('density', 'Density')}
          {gknob('semi', 'Transpose')}
          {gknob('pitchSpray', 'Pitch rnd')}
          {gknob('spread', 'Spread')}
          {gknob('reverse', 'Reverse')}
        </div>
      )}
    </div>
  );

  const oscPanel = (
    <Panel
      className="sd-osc"
      title="Oscillators"
      tools={
        <>
          <button
            className="btn btn--small"
            disabled={oscCount >= 4}
            onClick={() => {
              commit({ ...p, osc: [...p.osc, newOsc('saw', { level: 0.7 })] }, null, true);
              setOscTab(oscCount);
            }}
            title="Add an oscillator"
          >
            <I.Plus />
            Osc
          </button>
          {curOsc && oscCount > 1 && (
            <button
              className="btn btn--small btn--ghost btn--icon"
              aria-label={`Remove oscillator ${oi + 1}`}
              title="Remove this oscillator"
              onClick={() => {
                commit({ ...p, osc: p.osc.filter((_o, i) => i !== oi), mod: (p.mod ?? []).filter((r) => !r.target.startsWith(`osc.${oi}.`)) }, null, true);
                setOscTab(Math.max(0, oi - 1));
              }}
            >
              <I.Trash />
            </button>
          )}
        </>
      }
    >
      <Tabs<string>
        label="Oscillators"
        value={String(oscTab === 'sub' || oscTab === 'noise' || oscTab === 'grain' ? oscTab : oi)}
        items={[
          ...p.osc.map((o, i) => ({ id: String(i), label: `Osc ${i + 1}${o.level <= 0 ? ' (off)' : ''}` })),
          { id: 'sub', label: 'Sub' },
          { id: 'noise', label: 'Noise' },
          { id: 'grain', label: p.grain ? 'Grains' : 'Grains (off)' },
        ]}
        onChange={(v) => setOscTab(v === 'sub' || v === 'noise' || v === 'grain' ? v : Number(v))}
      />
      {curOsc && (
        <div className="sd-osc__body">
          <div className="sd-row">
            <Choice
              label="Source"
              value={curOsc.table ? 'table' : 'wave'}
              options={['wave', 'table'] as const}
              names={{ wave: 'Classic wave', table: 'Wavetable' }}
              onChange={(v) => setPath(`osc.${oi}.table`, v === 'table' ? (curOsc.table ?? 'basic') : undefined)}
            />
            {curOsc.table ? (
              <Choice
                label="Table"
                value={curOsc.table}
                options={wavetables().map((w) => w.id)}
                names={Object.fromEntries(wavetables().map((w) => [w.id, w.name]))}
                onChange={(v) => setPath(`osc.${oi}.table`, v)}
              />
            ) : (
              <Choice label="Wave" value={curOsc.wave} options={WAVES} names={WAVE_NAMES} onChange={(v) => setPath(`osc.${oi}.wave`, v)} />
            )}
            <Choice
              label="Warp"
              value={curOsc.warp ?? 'none'}
              options={WARPS}
              names={WARP_NAMES}
              onChange={(v) => setPath(`osc.${oi}.warp`, v === 'none' ? undefined : v)}
            />
            <Switch
              label="FM"
              on={!!curOsc.fm}
              title="Two-operator FM: a sine modulator on this oscillator"
              onChange={(on) => setPath(`osc.${oi}.fm`, on ? { ratio: 2, index: 1.5, sustain: 0.6, decay: 0.6 } : undefined)}
            />
          </div>
          <OscView osc={curOsc} />
          <div className="sd-knobs">
            {knob(`osc.${oi}.level`, 'Level')}
            {knob(`osc.${oi}.semi`, 'Transpose')}
            {knob(`osc.${oi}.cents`, 'Fine')}
            {knob(`osc.${oi}.pan`, 'Pan')}
            {curOsc.table && knob(`osc.${oi}.pos`, 'Position')}
            {curOsc.warp && curOsc.warp !== 'none' && knob(`osc.${oi}.warpAmt`, curOsc.warp === 'fm' ? 'FM amount' : 'Warp')}
            {knob(`osc.${oi}.unison`, 'Unison')}
            {knob(`osc.${oi}.detune`, 'Detune')}
            {knob(`osc.${oi}.blend`, 'Blend')}
            {knob(`osc.${oi}.spread`, 'Spread')}
            {knob(`osc.${oi}.drift`, 'Drift')}
            {curOsc.fm && (
              <>
                {knob(`osc.${oi}.fm.ratio`, 'FM ratio')}
                {knob(`osc.${oi}.fm.index`, 'FM amount')}
                {knob(`osc.${oi}.fm.decay`, 'FM decay')}
                {knob(`osc.${oi}.fm.sustain`, 'FM sustain')}
              </>
            )}
          </div>
        </div>
      )}
      {oscTab === 'sub' && (
        <div className="sd-osc__body">
          <div className="sd-row">
            <Switch label="Sub on" on={!!p.sub} onChange={(on) => setPath('sub', on ? { wave: 'sine', level: 0.5, octave: 1 } : undefined)} />
            {p.sub && (
              <Choice
                label="Wave"
                value={p.sub.wave}
                options={['sine', 'triangle', 'square'] as const}
                names={WAVE_NAMES}
                onChange={(v) => setPath('sub.wave', v)}
              />
            )}
            {p.sub && (
              <Choice
                label="Octave"
                value={p.sub.octave}
                options={[1, 2] as const}
                names={{ 1: '1 down', 2: '2 down' }}
                onChange={(v) => setPath('sub.octave', v)}
              />
            )}
          </div>
          {p.sub && <OscView osc={newOsc(p.sub.wave)} />}
          <div className="sd-knobs">{p.sub && knob('sub.level', 'Level')}</div>
        </div>
      )}
      {oscTab === 'grain' && grainBody}
      {oscTab === 'noise' && (
        <div className="sd-osc__body">
          <div className="sd-row">
            <Switch label="Noise on" on={!!p.noise} onChange={(on) => setPath('noise', on ? { level: 0.2, decay: 0 } : undefined)} />
          </div>
          {p.noise && <OscView osc={newOsc('noise')} />}
          <div className="sd-knobs">
            {p.noise && knob('noise.level', 'Level')}
            {p.noise && knob('noise.decay', 'Decay')}
          </div>
        </div>
      )}
    </Panel>
  );

  const f = p.filter;
  const filterPanel = (
    <Panel className="sd-filter" title="Filter">
      <div className="sd-row">
        <Choice
          label="Type"
          value={f.type}
          options={['lp', 'hp', 'bp', 'notch', 'comb', 'formant', 'off'] as const}
          names={FILTER_NAMES}
          onChange={(v) => setPath('filter.type', v)}
        />
        <Choice label="Slope" value={f.slope} options={[12, 24] as const} names={{ 12: '12 dB', 24: '24 dB' }} onChange={(v) => setPath('filter.slope', v)} />
      </div>
      <FilterView
        filter={f}
        onDrag={(c, r, final) => {
          const next = { ...docRef.current.patch, filter: { ...docRef.current.patch.filter, cutoff: c, res: r } };
          commit(next, 'filter.drag', final, { path: 'filter.cutoff', value: c });
          const ctx = transport.ctx;
          if (ctx) applyLive(ctx, DRAFT_ID, { path: 'filter.res', value: r });
        }}
      />
      <div className="sd-knobs">
        {knob('filter.cutoff', 'Cutoff', {}, 'normal')}
        {knob('filter.res', 'Resonance', {}, 'normal')}
        {knob('filter.drive', 'Drive')}
        {knob('filter.env', 'Env 2')}
        {knob('filter.keytrack', 'Key track')}
        {knob('filter.vel', 'Velocity')}
        {f.type === 'formant' && knob('filter.vowel', 'Vowel')}
      </div>
    </Panel>
  );

  const voicePanel = (
    <Panel className="sd-voice" title="Voice">
      <div className="sd-row">
        <Switch label="Mono" on={p.mono} onChange={(on) => setPath('mono', on)} />
        <Switch
          label="Legato"
          on={!!p.legato}
          title="Mono: a note played while another is held carries on from it"
          onChange={(on) => setPath('legato', on || undefined)}
        />
      </div>
      <div className="sd-knobs">
        {knob('glide', 'Glide')}
        {knob('voices', 'Voices', { names: undefined })}
        {knob('pitch.semis', 'Pitch env')}
        {knob('pitch.time', 'Pitch time')}
        {knob('volume', 'Volume')}
        {knob('pan', 'Pan')}
      </div>
    </Panel>
  );

  // ---- FX rack -----------------------------------------------------------------------------------
  const units = rackUnits(p);
  const sel = units[Math.min(fxSel, units.length - 1)];
  const selIdx = Math.min(fxSel, units.length - 1);
  const rackRows = useRef<HTMLDivElement>(null);
  const [fxDrag, setFxDrag] = useState<{ from: number; to: number } | null>(null);
  const moveUnit = (from: number, to: number) => {
    if (from === to || to < 0 || to >= units.length) return;
    const next = [...units];
    const [u] = next.splice(from, 1);
    next.splice(to, 0, u!);
    setChain(next, null);
    setFxSel(to);
  };
  const startFxDrag = (i: number, e: ReactPointerEvent) => {
    e.preventDefault();
    const rows = [...(rackRows.current?.querySelectorAll<HTMLElement>('.sd-fx__row') ?? [])];
    const at = (y: number) => {
      let to = rows.length - 1;
      for (let j = 0; j < rows.length; j++) {
        const r = rows[j]!.getBoundingClientRect();
        if (y < r.top + r.height / 2) {
          to = j;
          break;
        }
      }
      return to;
    };
    setFxDrag({ from: i, to: i });
    const move = (ev: PointerEvent) => setFxDrag({ from: i, to: at(ev.clientY) });
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setFxDrag(null);
      moveUnit(i, at(ev.clientY));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const setUnit = (i: number, u: FxUnit, key: string | null, final = true) =>
    setChain(
      units.map((x, j) => (j === i ? u : x)),
      key,
      final,
    );
  const fxPanel = (
    <Panel
      className="sd-fx"
      title="Effects"
      tools={
        <select
          className="input sd-fx__add"
          aria-label="Add an effect"
          value=""
          onChange={(e) => {
            const kind = e.target.value as FxUnitKind;
            if (!kind) return;
            setChain([...units, fxUnit(kind)], null);
            setFxSel(units.length);
          }}
        >
          <option value="">Add effect</option>
          {FX_KINDS.map((k) => (
            <option key={k} value={k}>
              {FX_NAMES[k]}
            </option>
          ))}
        </select>
      }
    >
      <div className="sd-fx__rows" ref={rackRows} role="list" aria-label="Effects in order">
        {units.length === 0 && <p className="sd-empty">No effects. Add one above.</p>}
        {units.map((u, i) => (
          <div
            key={i}
            role="listitem"
            className="sd-fx__row"
            aria-current={i === selIdx || undefined}
            data-drop={fxDrag && fxDrag.to === i && fxDrag.from !== i ? (fxDrag.to > fxDrag.from ? 'after' : 'before') : undefined}
            data-kind={u.kind}
          >
            <span className="sd-fx__grip" onPointerDown={(e) => startFxDrag(i, e)} title="Drag to change the order" aria-hidden="true">
              ⋮⋮
            </span>
            <button className="sd-fx__name" onClick={() => setFxSel(i)}>
              {i + 1}. {FX_NAMES[u.kind]}
            </button>
            <Switch label={u.on ? 'On' : 'Off'} on={u.on} title="Bypass" onChange={(on) => setUnit(i, { ...u, on }, null)} />
            <span className="sd-fx__mix">
              <Knob
                label="Mix"
                size="small"
                value={u.mix}
                range={{ min: 0, max: 1, default: 1, unit: '%' }}
                onChange={(v, final) => setUnit(i, { ...u, mix: v }, `fx.${i}.mix`, final)}
              />
            </span>
            <span className="sd-fx__order">
              <button
                className="btn btn--small btn--ghost btn--icon"
                aria-label={`Move ${FX_NAMES[u.kind]} up`}
                disabled={i === 0}
                onClick={() => moveUnit(i, i - 1)}
              >
                <I.ChevronLeft />
              </button>
              <button
                className="btn btn--small btn--ghost btn--icon"
                aria-label={`Move ${FX_NAMES[u.kind]} down`}
                disabled={i === units.length - 1}
                onClick={() => moveUnit(i, i + 1)}
              >
                <I.ChevronRight />
              </button>
              <button
                className="btn btn--small btn--ghost btn--icon"
                aria-label={`Remove ${FX_NAMES[u.kind]}`}
                onClick={() =>
                  setChain(
                    units.filter((_x, j) => j !== i),
                    null,
                  )
                }
              >
                <I.Trash />
              </button>
            </span>
          </div>
        ))}
      </div>
      {sel && (
        <div className="sd-knobs sd-fx__params" aria-label={`${FX_NAMES[sel.kind]} settings`}>
          {FX_PRESETS[sel.kind] && (
            <select
              className="input sd-fx__preset"
              aria-label={`${FX_NAMES[sel.kind]} preset`}
              value=""
              onChange={(e) => {
                const pr = FX_PRESETS[sel.kind]?.find((x) => x.id === e.target.value);
                if (pr) setUnit(selIdx, { ...sel, on: true, params: { ...pr.params } }, null);
              }}
            >
              <option value="">Preset…</option>
              {FX_PRESETS[sel.kind]!.map((pr) => (
                <option key={pr.id} value={pr.id} title={pr.about}>
                  {pr.name}
                </option>
              ))}
            </select>
          )}
          {FX_PARAMS[sel.kind].map((s) => (
            <Knob
              key={`${selIdx}.${s.key}`}
              label={s.label}
              size="small"
              path={`fx.${selIdx}.${s.key}`}
              value={sel.params[s.key] ?? s.default}
              range={{ min: s.min, max: s.max, default: s.default, unit: s.unit, log: s.log, names: s.names, type: s.names ? 'int' : 'number' }}
              onChange={(v, final) => setUnit(selIdx, { ...sel, params: { ...sel.params, [s.key]: v } }, `fx.${selIdx}.${s.key}`, final)}
            />
          ))}
        </div>
      )}
    </Panel>
  );

  // ---- Envelopes and LFOs -----------------------------------------------------------------------
  const envPath = modTab === 'env1' ? 'amp' : modTab === 'env2' ? 'fenv' : 'menv';
  const env: Adsr = (modTab.startsWith('env') ? (p[envPath as 'amp' | 'fenv' | 'menv'] ?? adsr(0.005, 0.5, 0, 0.3)) : p.amp) as Adsr;
  const li = modTab.startsWith('lfo') ? Number(modTab.slice(3)) : -1;
  const lfo: Lfo | undefined = li >= 0 ? p.lfo[li] : undefined;
  const sourceChip = (s: ModSource, label?: string) => (
    <button
      key={s}
      className="sd-src"
      data-mod-source={s}
      onPointerDown={(e) => startDrag(s, e)}
      title={`${SOURCE_INFO[s].label}: drag onto a knob to modulate it`}
    >
      <span className="sd-src__grip" aria-hidden="true" />
      {label ?? SOURCE_INFO[s].short}
    </button>
  );
  const modPanel = (
    <Panel className="sd-mods" title="Envelopes and LFOs">
      <Tabs<ModTab>
        label="Envelopes and LFOs"
        value={modTab}
        items={[
          { id: 'env1', label: 'Env 1 Amp' },
          { id: 'env2', label: 'Env 2 Filter' },
          { id: 'env3', label: 'Env 3' },
          { id: 'lfo0', label: 'LFO 1' },
          { id: 'lfo1', label: 'LFO 2' },
          { id: 'lfo2', label: 'LFO 3' },
        ]}
        onChange={setModTab}
      />
      {modTab.startsWith('env') ? (
        <div className="sd-mods__body">
          <EnvView env={env} onChange={(e, final) => commit({ ...docRef.current.patch, [envPath]: e }, `${envPath}.drag`, final)} />
          <div className="sd-knobs">
            {knob(`${envPath}.a`, 'Attack')}
            {knob(`${envPath}.d`, 'Decay')}
            {knob(`${envPath}.s`, 'Sustain')}
            {knob(`${envPath}.r`, 'Release')}
            {sourceChip(modTab as ModSource, 'Drag to modulate')}
          </div>
        </div>
      ) : (
        lfo && (
          <div className="sd-mods__body">
            <div className="sd-row">
              <Choice
                label="Shape"
                value={lfo.shape}
                options={['sine', 'triangle', 'saw', 'ramp', 'square', 'random', 'custom'] as const}
                names={SHAPE_NAMES}
                onChange={(v) => setPath(`lfo.${li}`, { ...lfo, shape: v, ...(v === 'custom' && !lfo.points ? { points: [...DEFAULT_POINTS] } : {}) })}
              />
              {lfo.shape === 'custom' && (
                <Choice
                  label="Points"
                  value={lfo.points?.length ?? 8}
                  options={[4, 8, 16, 32] as const}
                  onChange={(n) => {
                    const old = lfo.points ?? DEFAULT_POINTS;
                    setPath(
                      `lfo.${li}.points`,
                      Array.from({ length: n }, (_x, i) => old[Math.floor((i / n) * old.length)] ?? 0),
                    );
                  }}
                />
              )}
              {lfo.shape === 'custom' && <Switch label="Steps" on={!!lfo.steps} onChange={(on) => setPath(`lfo.${li}.steps`, on || undefined)} />}
              <Switch
                label="Free"
                title="Keeps running across notes instead of starting with each"
                on={!!lfo.free}
                onChange={(on) => setPath(`lfo.${li}.free`, on || undefined)}
              />
              <Choice
                label="Direct to"
                value={lfo.route === 'none' ? 'none' : lfo.target}
                options={['none', 'pitch', 'filter', 'amp', 'pan'] as const}
                names={{ none: 'Matrix only', pitch: 'Pitch (cents)', filter: 'Cutoff (octaves)', amp: 'Level', pan: 'Pan' }}
                onChange={(v) =>
                  setPath(
                    `lfo.${li}`,
                    v === 'none'
                      ? { ...lfo, route: 'none' }
                      : { ...lfo, target: v, route: undefined, depth: lfo.depth || (v === 'pitch' ? 20 : v === 'filter' ? 1 : 0.5) },
                  )
                }
              />
            </div>
            <LfoView lfo={lfo} onPoints={(pts, final) => setPath(`lfo.${li}.points`, pts, final)} />
            <div className="sd-knobs">
              {lfo.beats ? (
                <Knob
                  label="Rate (sync)"
                  size="small"
                  value={Math.max(0, SYNC_BEATS.indexOf(lfo.beats))}
                  range={{ min: 0, max: SYNC_BEATS.length - 1, default: 5, unit: '', names: SYNC_NAMES }}
                  onChange={(v, final) => setPath(`lfo.${li}.beats`, SYNC_BEATS[Math.round(v)] || undefined, final)}
                />
              ) : (
                knob(`lfo.${li}.rate`, 'Rate')
              )}
              <Switch label="Sync" on={!!lfo.beats} title="Follow the tempo" onChange={(on) => setPath(`lfo.${li}.beats`, on ? 1 : undefined)} />
              {knob(`lfo.${li}.delay`, 'Delay')}
              {lfo.route !== 'none' &&
                knob(
                  `lfo.${li}.depth`,
                  'Depth',
                  lfo.target === 'pitch' ? { max: 1200, unit: 'cents' } : lfo.target === 'filter' ? { max: 6, unit: 'octaves' } : { max: 1, unit: '%' },
                )}
              {sourceChip(`lfo${li + 1}` as ModSource, 'Drag to modulate')}
            </div>
          </div>
        )
      )}
    </Panel>
  );

  // ---- Matrix ---------------------------------------------------------------------------------------
  const targets = modTargets(p);
  const routes = p.mod ?? [];
  const setRoute = (i: number, r: Partial<NonNullable<Patch['mod']>[number]>, key: string | null, final = true, live?: LiveChange) => {
    const mod = routes.map((x, j) => (j === i ? { ...x, ...r } : x));
    commit({ ...docRef.current.patch, mod }, key, final, live);
  };
  const matrixPanel = (
    <Panel
      className="sd-matrix"
      title="Modulation"
      tools={
        <button className="btn btn--small" onClick={() => addRoute('lfo1', 'filter.cutoff', 0.2)} title="Add a route (or drag a source onto a knob)">
          <I.Plus />
          Route
        </button>
      }
    >
      <div className="sd-sources" aria-label="Sources: drag one onto a knob">
        {MOD_SOURCES.map((s) => sourceChip(s))}
      </div>
      <div className="sd-matrix__list" role="list" aria-label="Routes">
        {routes.length === 0 && <p className="sd-empty">Drag a source above onto any knob with a ring, or add a route.</p>}
        {routes.map((r, i) => (
          <div key={i} className="sd-route" role="listitem" aria-current={selRoute === i || undefined} data-off={r.off || undefined}>
            <Switch label="" on={!r.off} title={r.off ? 'Off' : 'On'} onChange={(on) => setRoute(i, { off: on ? undefined : true }, null)} />
            <select
              className="input sd-route__src"
              aria-label="Source"
              value={r.source}
              onChange={(e) => setRoute(i, { source: e.target.value as ModSource }, null)}
            >
              {MOD_SOURCES.map((s) => (
                <option key={s} value={s}>
                  {SOURCE_INFO[s].short}
                </option>
              ))}
            </select>
            <span className="sd-route__arrow" aria-hidden="true">
              to
            </span>
            <select className="input sd-route__dst" aria-label="Target" value={r.target} onChange={(e) => setRoute(i, { target: e.target.value }, null)}>
              {(targets.some((t) => t.key === r.target) ? targets : [targetInfo(r.target)!, ...targets]).filter(Boolean).map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                </option>
              ))}
            </select>
            <input
              className="sd-route__amt"
              type="range"
              min={-1}
              max={1}
              step={0.01}
              aria-label="Amount"
              value={r.amount}
              onChange={(e) =>
                setRoute(i, { amount: Number(e.target.value) }, `mod.${i}.amount`, false, { path: 'mod.amount', index: i, value: Number(e.target.value) })
              }
              onPointerUp={() => setHist((h) => ({ ...h, lastKey: null }))}
              onDoubleClick={() => setRoute(i, { amount: 0 }, null)}
            />
            <span className="sd-route__val">{`${r.amount > 0 ? '+' : ''}${Math.round(r.amount * 100)}%`}</span>
            <button
              className="btn btn--small btn--ghost btn--icon"
              aria-label="Remove route"
              onClick={() => commit({ ...docRef.current.patch, mod: routes.filter((_x, j) => j !== i) }, null, true)}
            >
              <I.Trash />
            </button>
          </div>
        ))}
      </div>
    </Panel>
  );

  // ---- Macros and output ---------------------------------------------------------------------------
  const macros = p.macros ?? [];
  const macroPanel = (
    <Panel
      className="sd-macros"
      title="Macros and output"
      tools={
        <Tabs<'scope' | 'spectrum'>
          label="Output view"
          value={outMode}
          items={[
            { id: 'scope', label: 'Scope' },
            { id: 'spectrum', label: 'Spectrum' },
          ]}
          onChange={setOutMode}
        />
      }
    >
      <div className="sd-macros__row">
        {macros.map((m, i) => (
          <div className="sd-macro" key={i} data-learn={`macro.${i + 1}`}>
            <Knob
              label=""
              name={m.name || `Macro ${i + 1}`}
              path={`macros.${i}.value`}
              value={m.value}
              range={{ min: 0, max: 1, default: 0, unit: '%' }}
              onChange={(v, final) => setPath(`macros.${i}.value`, v, final)}
            />
            <input
              className="sd-macro__name"
              aria-label={`Macro ${i + 1} name`}
              value={m.name}
              maxLength={24}
              onChange={(e) => setPath(`macros.${i}.name`, e.target.value)}
            />
            {sourceChip(`macro${i + 1}` as ModSource, 'Drag')}
          </div>
        ))}
      </div>
      <OutputView taps={taps} mode={outMode} />
    </Panel>
  );

  // ---- Keyboard ---------------------------------------------------------------------------------------
  const [octave, setOctave] = useState(4);
  const keyRange = useMemo(() => Array.from({ length: 37 }, (_x, i) => octave * 12 + i), [octave]);
  const pointerNotes = useRef(new Map<number, number>());
  const m = midi();
  const keyboard = (
    <div className="sd-keys">
      <div className="sd-keys__side">
        <div className="arrows" role="group" aria-label="Octave">
          <button aria-label="Octave down" disabled={octave <= 1} onClick={() => setOctave(octave - 1)}>
            <I.ArrowLeft />
          </button>
          <button aria-label="Octave up" disabled={octave >= 7} onClick={() => setOctave(octave + 1)}>
            <I.ArrowRight />
          </button>
        </div>
        <Switch label="Hold" on={hold} title="Keep notes sounding after the key is let go (tap again to stop them)" onChange={setHold} />
        <label className="sd-wheel" title="Mod wheel">
          <span>Mod</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={wheel}
            aria-label="Mod wheel"
            onChange={(e) => {
              setWheel(Number(e.target.value));
              setController('modwheel', Number(e.target.value));
            }}
          />
        </label>
        {m.status === 'on' ? (
          <span className="sd-midi" title={m.names.join(', ')}>
            {m.names.length ? 'USB keyboard on' : 'No USB keyboard'}
          </span>
        ) : m.status !== 'unsupported' ? (
          <button className="btn btn--small" onClick={() => void connectMidi()}>
            Use my keyboard (USB)
          </button>
        ) : null}
        <span className="sd-keys__hint">Keys A-K, Z/X octave {computerOctave()}</span>
      </div>
      <p className="sd-keys__turn">Turn your phone sideways to play the keys.</p>
      <div className="sd-piano" role="group" aria-label="Keyboard">
        {keyRange.map((k) => {
          const black = [1, 3, 6, 8, 10].includes(k % 12);
          const whitesBefore = keyRange.filter((x) => x < k && ![1, 3, 6, 8, 10].includes(x % 12)).length;
          return (
            <button
              key={k}
              className={black ? 'sd-key sd-key--black' : 'sd-key'}
              data-note={k}
              aria-pressed={lit.has(k)}
              aria-label={`Key ${k}`}
              style={black ? { left: `calc(${whitesBefore} * var(--wk) - var(--bk) / 2)` } : undefined}
              onPointerDown={(e) => {
                e.preventDefault();
                (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
                const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                const vel = Math.round(50 + 77 * Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)));
                if (hold && held.current.has(k)) {
                  noteOff(k, true);
                  return;
                }
                pointerNotes.current.set(e.pointerId, k);
                void noteOn(k, vel);
              }}
              onPointerEnter={(e) => {
                if (e.buttons !== 1 || !pointerNotes.current.has(e.pointerId)) return;
                const was = pointerNotes.current.get(e.pointerId)!;
                if (was === k) return;
                noteOff(was);
                pointerNotes.current.set(e.pointerId, k);
                void noteOn(k, 96);
              }}
              onPointerUp={(e) => {
                const was = pointerNotes.current.get(e.pointerId);
                pointerNotes.current.delete(e.pointerId);
                if (was !== undefined) noteOff(was);
              }}
            />
          );
        })}
      </div>
    </div>
  );

  // ---- Top bar ---------------------------------------------------------------------------------------
  const top = (
    <header className="sd-top">
      <input
        className="input sd-top__name"
        aria-label="Sound name"
        value={doc.name}
        maxLength={40}
        onChange={(e) => setDoc({ ...docRef.current, name: e.target.value })}
      />
      <select
        className="input sd-top__group"
        aria-label="Category"
        value={doc.group}
        onChange={(e) => setDoc({ ...docRef.current, group: e.target.value as Group })}
      >
        {GROUPS.map((g) => (
          <option key={g} value={g}>
            {g}
          </option>
        ))}
      </select>
      <button className="btn btn--primary" onClick={() => void save(false)} title={doc.id ? 'Save the changes to this sound' : 'Save to My sounds'}>
        Save
      </button>
      <button className="btn" onClick={() => void save(true)} title="Save as a new sound in My sounds">
        Save as
      </button>
      <button className="btn" disabled={!dirty} onClick={revert} title="Back to the last save">
        Revert
      </button>
      <span className="sd-top__sep" />
      <button className="btn" onClick={() => commit(initPatch(), null, true)} title="Start from one plain saw">
        Init
      </button>
      <span className="sd-top__rand">
        <button
          className="btn"
          onClick={() => commit(forEditing(randomize(docRef.current.patch, randAmt)), null, true)}
          title="Move every shaping knob by the amount"
        >
          Randomize
        </button>
        <Knob
          label=""
          name="Randomize amount"
          size="small"
          value={randAmt}
          range={{ min: 0.02, max: 1, default: 0.3, unit: '%' }}
          onChange={(v) => setRandAmt(v)}
          title="How far Randomize moves the knobs"
        />
      </span>
      <button className="btn btn--ghost btn--icon" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={hist.past.length === 0} onClick={undo}>
        <I.Undo />
      </button>
      <button className="btn btn--ghost btn--icon" aria-label="Redo" title="Redo (Ctrl+Y)" disabled={hist.future.length === 0} onClick={redo}>
        <I.Redo />
      </button>
      <span className="sd-ab" role="group" aria-label="Compare A and B">
        {(['A', 'B'] as const).map((s) => (
          <button
            key={s}
            className="sd-ab__btn"
            aria-pressed={ab.side === s}
            onClick={() => flipAb(s)}
            title={s === 'B' && !ab.other ? 'B starts as a copy of A' : `Hear and edit ${s}`}
          >
            {s}
          </button>
        ))}
      </span>
      <span className="sd-top__grow" />
      <button className="btn" onClick={() => setBrowsing(true)}>
        Presets
      </button>
      <button className="btn" onClick={() => void makePack()} disabled={!!pack} title="WAV files for Yamaha Expansion Manager, in a .zip">
        {pack ? `Making ${pack}` : 'Keyboard sample pack'}
      </button>
      <button className="btn btn--ghost btn--icon" aria-label="Close the Sound Designer" title="Close" onClick={close}>
        <I.Close />
      </button>
    </header>
  );

  return createPortal(
    <div ref={root} className="sd" role="dialog" aria-modal="true" aria-label="Sound Designer" tabIndex={-1}>
      {top}
      {closing && (
        <div className="sd-confirm" role="alertdialog" aria-label="Unsaved changes">
          <span>This sound has changes that are not saved.</span>
          <button className="btn btn--primary btn--small" onClick={() => void save(false).then(() => onClose())}>
            Save and close
          </button>
          <button className="btn btn--small" onClick={() => onClose()}>
            Close without saving
          </button>
          <button className="btn btn--small btn--ghost" onClick={() => setClosing(false)}>
            Keep editing
          </button>
        </div>
      )}
      <div className="sd-grid">
        {oscPanel}
        <div className="sd-col">
          {filterPanel}
          {voicePanel}
        </div>
        {fxPanel}
        {modPanel}
        {matrixPanel}
        {macroPanel}
      </div>
      {keyboard}
      {dragging && (
        <div className="sd-ghost" style={{ left: dragging.x + 12, top: dragging.y + 12 }} aria-hidden="true">
          {SOURCE_INFO[dragging.source].short}
        </div>
      )}
      {browsing && <PresetBrowser onPick={load} onClose={() => setBrowsing(false)} />}
    </div>,
    document.body,
  );
}

// ---- The preset browser ---------------------------------------------------------------------------------

function PresetBrowser({ onPick, onClose }: { onPick: (id: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [group, setGroup] = useState<'mine' | 'granular' | Group>('Synth Lead');
  const [, bump] = useState(0);
  useEffect(() => onUserPatchesChange(() => bump((x) => x + 1)), []);
  const words = q.trim().toLowerCase();
  const mine = userPatches();
  const list = useMemo(() => {
    const all = [
      ...mine.map((u) => ({ id: u.id, name: u.name, group: u.group, sub: 'My sounds' })),
      ...GRAIN_PRESETS.map((s) => ({ id: s.id, name: s.name, group: s.group, sub: s.sub })),
      ...SYNTH_PRESETS.map((s) => ({ id: s.id, name: s.name, group: s.group, sub: s.sub })),
    ];
    if (words) return all.filter((s) => `${s.name} ${s.group} ${s.sub}`.toLowerCase().includes(words)).slice(0, 400);
    if (group === 'mine') return all.filter((s) => s.id.startsWith('p-'));
    if (group === 'granular') return all.filter((s) => s.id.startsWith('g-'));
    return all.filter((s) => s.group === group && !s.id.startsWith('p-') && !s.id.startsWith('g-'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [words, group, mine.length]);
  return (
    <div className="sd-browser" role="dialog" aria-label="Presets">
      <div className="sd-browser__box">
        <header className="sd-panel__head">
          <h3>Presets</h3>
          <input
            className="input"
            type="search"
            placeholder="Search presets"
            aria-label="Search presets"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            autoFocus
          />
          <button className="btn btn--ghost btn--icon" aria-label="Close" onClick={onClose}>
            <I.Close />
          </button>
        </header>
        <div className="sd-browser__body">
          <div className="sd-browser__groups" role="tablist" aria-label="Groups">
            <button role="tab" className="sd-tab" aria-selected={!words && group === 'mine'} onClick={() => setGroup('mine')}>
              My sounds ({mine.length})
            </button>
            <button role="tab" className="sd-tab" aria-selected={!words && group === 'granular'} onClick={() => setGroup('granular')}>
              Granular
            </button>
            {GROUPS.map((g) => (
              <button key={g} role="tab" className="sd-tab" aria-selected={!words && group === g} onClick={() => setGroup(g)}>
                {g}
              </button>
            ))}
          </div>
          <div className="sd-browser__list" role="listbox" aria-label="Presets">
            {list.length === 0 && <p className="sd-empty">{group === 'mine' ? 'Sounds you save appear here.' : 'No preset matches.'}</p>}
            {list.map((s) => (
              <button key={s.id} role="option" aria-selected={false} className="sd-browser__item" onClick={() => onPick(s.id)}>
                <span>{s.name}</span>
                <span className="sd-browser__sub">{s.sub}</span>
              </button>
            ))}
          </div>
        </div>
        <p className="sd-browser__note">Opening a preset makes a copy to edit: the preset itself stays as it is.</p>
      </div>
    </div>
  );
}
