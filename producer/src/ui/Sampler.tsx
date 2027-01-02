// The Sampler: sample your own sounds and slice recordings, like an MPC,
// Ableton's Simpler or FL Studio's Slicex. Get sound in (record from a
// microphone or line input with a level meter and a count-in, open a WAV, AIFF,
// MP3, Ogg or FLAC file, or drop one on it), edit it in the waveform (zoom,
// trim, fades, gain, normalize, reverse; the root key found by ear), then
// keep it as
//   - an Instrument: one sample across the keyboard from its root key, looped
//     with a crossfade, with an envelope and a filter;
//   - a Kit: its slices (found by their hits, equal parts, a beat grid, or
//     markers by hand) each on a drum key, named;
// played meanwhile on the on-screen keys or pads, the computer's keys, or a
// keyboard plugged in by USB.
//
// What it makes goes to My sounds on this device (app/samplerSounds.ts) and
// plays in every part, song, drum key and export, like an imported sound.
// Nothing is uploaded.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { docSlices, layoutKeys, renderInstrument, renderSlice, sliceKeys, sliceName, drumKeyLabel, type KeyLayout } from '../audio/sampling/build';
import { clipFrames, clipSeconds, findLoop, renderEdit, reverseClip, soundBounds, type Clip } from '../audio/sampling/clip';
import { AUDIO_ACCEPT, canRecord, clipFromBytes, countIn, inputDevices, recordError, Recorder, type InputDevice } from '../audio/sampling/input';
import { hearSlices, kitFromHeard } from '../audio/sampling/hear';
import { detectPitch } from '../audio/sampling/pitch';
import { loadSounds } from '../brain/sounds/hearInstrument';
import { shapeSamplerNote } from '../audio/sampling/shape';
import { detectTransients, equalMarkers, gridMarkers, MAX_SLICES, markersIn, removeMarker } from '../audio/sampling/slice';
import { Voice } from '../audio/voice';
import { defaultDoc, SAMPLER_FILTERS, type SamplerDoc, type SliceMethod } from '../formats/sounds/samplerDoc';
import { noteName } from '../formats/sounds/noteNames';
import { PSR_CATEGORIES, type PsrCategory } from '../formats/sounds/types';
import { download } from '../app/files';
import { editedWav, makeSamplerPack, openInSampler, saveSamplerSound } from '../app/samplerSounds';
import { computerKey, computerOctave, connectMidi, connectMidiIfAllowed, midi, onKeys, setNoteSink } from '../play/input';
import { getState, toast } from '../store/state';
import { FIT_BARS, barsSeconds, fitToBars, nearestBars } from '../audio/sampling/fit';
import { WARP_MODES, WARP_MODE_HINTS, WARP_MODE_NAMES } from '../app/warp';
import type { WarpMode } from '../model';
import { useDialog } from './Dialog';
import { OpenLoopLibrary } from './LoopLibraryLazy';
import * as I from './icons';
import { Choice, Knob, Panel, Switch, Tabs } from './sdControls';
import { EnvView, FilterView } from './sdViews';
import { clampView, SamplerWave, type Playhead, type View } from './SamplerWave';
import './soundDesigner.css';
import './sampler.css';
import { SplitStems } from './SplitStems';

export interface SamplerProps {
  onClose: () => void;
  /** A sound of My sounds to open (one made here is changed when saved; any other starts a new sound). */
  start?: string;
  /** Start on a kit (opened from a drum part). */
  kit?: boolean;
  /** Told the id each time the sound is saved. */
  onSaved?: (id: string) => void;
  /** A recording to start on (resampled sound: app/resample.ts). */
  recording?: { clip: Clip; name: string };
}

// ---- Sound out ----------------------------------------------------------------------------------------

let audio: { ctx: AudioContext; out: GainNode } | null = null;

function audioOut(): { ctx: AudioContext; out: GainNode } | null {
  if (!audio) {
    const AC = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
    if (!AC) return null;
    try {
      const ctx = new AC({ latencyHint: 'interactive' });
      const out = ctx.createGain();
      out.gain.value = 0.8;
      out.connect(ctx.destination);
      audio = { ctx, out };
    } catch {
      return null;
    }
  }
  if (audio.ctx.state === 'suspended') void audio.ctx.resume();
  return audio;
}

function toBuffer(ctx: BaseAudioContext, c: Clip): AudioBuffer {
  const n = Math.max(1, clipFrames(c));
  const b = ctx.createBuffer(c.channels.length, n, c.rate);
  c.channels.forEach((ch, i) => b.getChannelData(i).set(ch.subarray(0, n)));
  return b;
}

// ---- Pads -------------------------------------------------------------------------------------------------

/** The computer keys of the 16 pads, bottom row first (as on an MPC: pad 1 bottom left). */
const PAD_KEYS = ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyQ', 'KeyW', 'KeyE', 'KeyR', 'Digit1', 'Digit2', 'Digit3', 'Digit4'];
const PAD_LABELS = ['Z', 'X', 'C', 'V', 'A', 'S', 'D', 'F', 'Q', 'W', 'E', 'R', '1', '2', '3', '4'];
const BANKS = ['A', 'B', 'C', 'D'];

const METHOD_NAMES: Record<SliceMethod, string> = { transients: 'Transients', equal: 'Equal', grid: 'Beat grid', manual: 'By hand' };
const STEP_NAMES = ['1/32', '1/16', '1/8', '1/4', '1/2', '1 bar'];
const STEP_BEATS = [0.125, 0.25, 0.5, 1, 2, 4];
const FILTER_NAMES: Record<string, string> = { off: 'Off', lowpass: 'Low pass', highpass: 'High pass', bandpass: 'Band pass' };
const FADE_NAMES: Record<string, string> = { linear: 'Linear', smooth: 'Smooth', exp: 'Exponential' };

const keyLabel = (k: number) => noteName(k, 'yamaha');
const msOf = (frames: number, rate: number) => (frames / rate) * 1000;
/** Beats in a bar of the open style (4 with none). */
const songBeats = () => getState().style?.beatsPerBar ?? 4;

const time = (frames: number, rate: number) => {
  const s = frames / rate;
  return s < 10 ? `${s.toFixed(3)} s` : `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
};

/** The doc's markers made again by its slice method (kept as they are when placed by hand). */
export function reslice(src: Clip, d: SamplerDoc): SamplerDoc {
  const { start, end } = d.edit;
  const s = d.slice;
  let markers: number[];
  if (s.method === 'transients') markers = detectTransients(src, start, end, s.sensitivity);
  else if (s.method === 'equal') markers = equalMarkers(start, end, s.divisions);
  else if (s.method === 'grid') markers = gridMarkers(start, end, src.rate, s.bpm, s.step);
  else return d;
  return { ...d, markers };
}

interface State {
  src: Clip | null;
  doc: SamplerDoc;
}

type Rec = { state: 'off' } | { state: 'opening' } | { state: 'armed' | 'counting' | 'recording'; rec: Recorder };

export function Sampler({ onClose, start, kit: startKit, onSaved, recording: handedIn }: SamplerProps) {
  const [st, setSt] = useState<State>(() => {
    const doc = defaultDoc(0, 44100);
    if (startKit) {
      doc.mode = 'kit';
      doc.category = 'Perc & Drum';
    }
    return { src: null, doc };
  });
  const stRef = useRef(st);
  stRef.current = st;
  const [past, setPast] = useState<State[]>([]);
  const [future, setFuture] = useState<State[]>([]);
  const pending = useRef(false);
  const [savedAs, setSavedAs] = useState<string | undefined>(undefined);
  const [savedDoc, setSavedDoc] = useState<string>('');
  const [loading, setLoading] = useState(!!start);
  const [error, setError] = useState<string | null>(null);
  const [hearing, setHearing] = useState(false);
  const [view, setView] = useState<View>({ from: 0, to: 1 });
  const [snap, setSnap] = useState(true);
  const [chosen, setChosen] = useState(0);
  const [bank, setBank] = useState(0);
  const [lit, setLit] = useState<Set<number>>(new Set());
  const [playing, setPlaying] = useState(false);
  const [found, setFound] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stemsOpen, setStemsOpen] = useState(false);
  const [loopsOpen, setLoopsOpen] = useState(false);
  const [dropping, setDropping] = useState(false);
  /** Fit to bars: open, its bar count, tempo and mode, and whether it is stretching. */
  const [fit, setFit] = useState<{ bars: number; bpm: number; mode: WarpMode; working: boolean } | null>(null);
  const { src, doc } = st;
  const kit = doc.mode === 'kit';
  const dirty = !!src && JSON.stringify(doc) !== savedDoc;

  /** Change the sound: one undo step per `final` run (a knob's drag is one step). */
  const set = useCallback((next: State, final = true) => {
    if (!pending.current) {
      const was = stRef.current;
      setPast((p) => [...p.slice(-49), was]);
      setFuture([]);
    }
    pending.current = !final;
    stRef.current = next;
    setSt(next);
  }, []);
  const setDoc = useCallback((d: SamplerDoc, final = true) => set({ src: stRef.current.src, doc: d }, final), [set]);
  /** A doc change that may move what slices are made (method, its settings, the kept part). */
  const setDocSliced = useCallback(
    (d: SamplerDoc, final = true) => {
      const s = stRef.current.src;
      setDoc(s && d.mode === 'kit' ? reslice(s, d) : d, final);
    },
    [setDoc],
  );
  const undo = () => {
    const prev = past[past.length - 1];
    if (!prev) return;
    pending.current = false;
    const was = stRef.current;
    setFuture((f) => [was, ...f]);
    setPast((p) => p.slice(0, -1));
    stRef.current = prev;
    setSt(prev);
  };
  const redo = () => {
    const next = future[0];
    if (!next) return;
    pending.current = false;
    const was = stRef.current;
    setPast((p) => [...p, was]);
    setFuture((f) => f.slice(1));
    stRef.current = next;
    setSt(next);
  };

  /** A new recording in the editor (the slices and loop made fresh for it). */
  const load = useCallback((clip: Clip, name: string, trim: boolean) => {
    const prev = stRef.current.doc;
    const d = defaultDoc(clipFrames(clip), clip.rate, name);
    d.mode = prev.mode;
    d.category = prev.mode === 'kit' ? 'Perc & Drum' : prev.category;
    d.play = { ...prev.play };
    d.slice = { ...prev.slice };
    if (trim) {
      const [a, b] = soundBounds(clip);
      if (b - a > clip.rate * 0.02) {
        d.edit.start = a;
        d.edit.end = b;
      }
    }
    const len = d.edit.end - d.edit.start;
    d.loopStart = d.edit.start + Math.round(len * 0.4);
    d.loopEnd = d.edit.start + Math.round(len * 0.9);
    const p = detectPitch(clip, d.edit.start, d.edit.end);
    if (p && p.clarity > 0.8) {
      d.root = p.key;
      d.fine = p.cents;
    }
    // A new sound starts a new undo list.
    const next = { src: clip, doc: d.mode === 'kit' ? reslice(clip, d) : d };
    pending.current = false;
    stRef.current = next;
    setSt(next);
    setPast([]);
    setFuture([]);
    setView({ from: 0, to: clipFrames(clip) });
    setChosen(0);
    setSavedAs(undefined);
    setSavedDoc('');
    setError(null);
    setFound(p && p.clarity > 0.8 ? `Root key found: ${keyLabel(p.key)}${p.cents ? ` ${p.cents > 0 ? '+' : ''}${p.cents} ct` : ''}` : null);
  }, []);

  // Start on a recording handed in (resampled sound), once.
  const handed = useRef(false);
  useEffect(() => {
    if (!handedIn || handed.current) return;
    handed.current = true;
    load(handedIn.clip, handedIn.name, true);
  }, [handedIn, load]);

  // Open a sound of My sounds.
  useEffect(() => {
    if (!start) return;
    let live = true;
    openInSampler(start).then(
      ({ src: s, doc: d, id }) => {
        if (!live) return;
        setSt({ src: s, doc: d });
        stRef.current = { src: s, doc: d };
        setView({ from: 0, to: clipFrames(s) });
        setSavedAs(id);
        setSavedDoc(id ? JSON.stringify(d) : '');
        setLoading(false);
      },
      (e: unknown) => {
        if (!live) return;
        setError(e instanceof Error ? e.message : 'This sound could not be opened.');
        setLoading(false);
      },
    );
    return () => {
      live = false;
    };
  }, [start]);

  // ---- Files --------------------------------------------------------------------------------------
  const fileInput = useRef<HTMLInputElement>(null);
  const openFile = async (f: File) => {
    const a = audioOut();
    setBusy(true);
    setError(null);
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const clip = await clipFromBytes(bytes, (b) => {
        if (!a) throw new Error('This browser cannot play sound.');
        return a.ctx.decodeAudioData(b);
      });
      if (clipFrames(clip) < clip.rate * 0.005) throw new Error('This file has no sound in it.');
      load(clip, f.name.replace(/\.[^.]+$/, '').slice(0, 60) || 'My sample', false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'This file could not be opened.');
    } finally {
      setBusy(false);
    }
  };

  // ---- Recording ---------------------------------------------------------------------------------
  const [rec, setRec] = useState<Rec>({ state: 'off' });
  const recRef = useRef(rec);
  recRef.current = rec;
  const [devices, setDevices] = useState<InputDevice[]>([]);
  const [device, setDevice] = useState('');
  const [countInOn, setCountInOn] = useState(true);
  const [recBpm, setRecBpm] = useState(120);
  const [level, setLevel] = useState({ now: 0, hold: 0, clip: false, secs: 0 });
  const closeRec = useCallback(() => {
    const r = recRef.current;
    if ('rec' in r) r.rec.close();
    setRec({ state: 'off' });
  }, []);
  const openRec = async (id = device) => {
    const a = audioOut();
    if (!a) return setError('This browser cannot record sound.');
    if ('rec' in recRef.current) recRef.current.rec.close();
    setRec({ state: 'opening' });
    setError(null);
    try {
      const r = await Recorder.open(a.ctx, id || undefined);
      setRec({ state: 'armed', rec: r });
      setDevices(await inputDevices());
    } catch (e) {
      setRec({ state: 'off' });
      setError(recordError(e));
    }
  };
  const recStart = () => {
    const r = recRef.current;
    const a = audioOut();
    if (!('rec' in r) || !a) return;
    const at = countInOn ? countIn(a.ctx, a.out, recBpm, 4) : a.ctx.currentTime;
    r.rec.start(at);
    setRec({ state: countInOn ? 'counting' : 'recording', rec: r.rec });
  };
  const recStop = () => {
    const r = recRef.current;
    if (!('rec' in r)) return;
    if (r.state === 'armed') return closeRec();
    const clip = r.rec.stop();
    setRec({ state: 'armed', rec: r.rec });
    if (clipFrames(clip) < clip.rate * 0.05) {
      setError('Nothing was recorded.');
      return;
    }
    load(clip, `Recording ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`, true);
    closeRec();
  };
  // The meter (and the count-in turning into recording).
  useEffect(() => {
    if (!('rec' in rec)) return;
    let raf = 0;
    const tick = () => {
      const r = recRef.current;
      if ('rec' in r) {
        const now = r.rec.level();
        if (r.state === 'counting' && r.rec.seconds() > 0) setRec({ state: 'recording', rec: r.rec });
        setLevel({ now, hold: r.rec.peakHold(), clip: r.rec.clipped, secs: r.rec.recording ? r.rec.seconds() : 0 });
        // Ten minutes at most.
        if (r.state === 'recording' && r.rec.seconds() > 600) recStopRef.current();
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [rec]);
  const recStopRef = useRef(recStop);
  recStopRef.current = recStop;
  useEffect(() => () => closeRec(), [closeRec]);

  // ---- Playing ---------------------------------------------------------------------------------------
  const instKey = src
    ? `${doc.edit.start}|${doc.edit.end}|${doc.edit.fadeIn}|${doc.edit.fadeOut}|${doc.edit.fadeShape}|${doc.edit.gainDb}|${doc.edit.normalize}`
    : '';
  const instBuf = useMemo(() => {
    const a = audioOut();
    if (!src || !a) return null;
    const { clip, loop } = renderInstrument(src, doc);
    return { buffer: toBuffer(a.ctx, clip), loop: loop ? ([loop[0] / clip.rate, loop[1] / clip.rate] as [number, number]) : undefined };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, instKey, doc.loop, doc.loopStart, doc.loopEnd, doc.crossfade]);
  const slices = useMemo(() => (src ? docSlices(doc) : []), [src, doc]);
  const keys = useMemo(() => sliceKeys(doc, slices.length), [doc, slices.length]);
  const sliceBufs = useRef(new Map<string, AudioBuffer>());
  const sliceBuffer = (i: number): AudioBuffer | null => {
    const a = audioOut();
    const s = slices[i];
    if (!a || !src || !s) return null;
    const k = `${instKey}|${s.start}|${s.end}`;
    let b = sliceBufs.current.get(k);
    if (!b) {
      if (sliceBufs.current.size > 128) sliceBufs.current.clear();
      b = toBuffer(a.ctx, renderSlice(src, doc, s));
      sliceBufs.current.set(k, b);
    }
    return b;
  };

  // What is playing for the playhead: a whole-sample play, a slice, or a note.
  const head = useRef<{ t0: number; from: number; to: number; rate: number; loop?: [number, number] } | null>(null);
  const audition = useRef<AudioBufferSourceNode | null>(null);
  const playhead: Playhead = useMemo(
    () => ({
      current: () => {
        const h = head.current;
        const a = audio;
        if (!h || !a) return null;
        let f = h.from + (a.ctx.currentTime - h.t0) * h.rate;
        if (h.loop && f >= h.loop[1]) f = h.loop[0] + ((f - h.loop[0]) % (h.loop[1] - h.loop[0]));
        return f < h.to ? f : null;
      },
    }),
    [],
  );
  const playTimer = useRef(0);
  const markPlaying = (seconds: number) => {
    setPlaying(true);
    window.clearTimeout(playTimer.current);
    playTimer.current = window.setTimeout(
      () => {
        head.current = null;
        setPlaying(false);
      },
      seconds * 1000 + 60,
    );
  };
  const stopAudition = () => {
    try {
      audition.current?.stop();
    } catch {
      // Ended.
    }
    audition.current = null;
    head.current = null;
    setPlaying(false);
  };
  /** Play the kept part as it sounds, from frame `at`. */
  const playFrom = (at: number) => {
    const a = audioOut();
    if (!a || !src) return;
    stopAudition();
    const clip = renderEdit(src, doc.edit);
    const from = Math.max(0, at - doc.edit.start);
    const s = a.ctx.createBufferSource();
    s.buffer = toBuffer(a.ctx, clip);
    s.connect(a.out);
    const t0 = a.ctx.currentTime + 0.01;
    s.start(t0, from / clip.rate);
    audition.current = s;
    head.current = { t0, from: doc.edit.start + from, to: doc.edit.end, rate: src.rate };
    markPlaying((clipFrames(clip) - from) / clip.rate);
  };
  const playSlice = (i: number, vel = 110) => {
    const a = audioOut();
    const b = sliceBuffer(i);
    const s = slices[i];
    if (!a || !b || !s) return;
    const t0 = a.ctx.currentTime + 0.005;
    const g = a.ctx.createGain();
    g.gain.value = Math.pow(vel / 127, 1.5);
    g.connect(a.out);
    const n = a.ctx.createBufferSource();
    n.buffer = b;
    n.connect(g);
    n.start(t0);
    n.onended = () => g.disconnect();
    head.current = { t0, from: s.start, to: s.end, rate: src!.rate };
    markPlaying(b.duration);
    flash(keys[i] ?? -1);
  };
  const flash = (k: number) => {
    setLit((x) => new Set(x).add(k));
    window.setTimeout(
      () =>
        setLit((x) => {
          const n = new Set(x);
          n.delete(k);
          return n;
        }),
      140,
    );
  };

  // Notes of the instrument: the same shaping as the engine's (shapeSamplerNote).
  const held = useRef(new Map<number, Voice>());
  const docRef = useRef(doc);
  docRef.current = doc;
  const instRef = useRef(instBuf);
  instRef.current = instBuf;
  const noteOn = useCallback((pitch: number, vel: number) => {
    const a = audioOut();
    const d = docRef.current;
    const ib = instRef.current;
    const s = stRef.current.src;
    if (!a || !s) return;
    if (d.mode === 'kit') {
      const i = sliceKeys(d, docSlices(d).length).indexOf(pitch);
      if (i >= 0) {
        playSliceRef.current(i, vel);
        setChosen(i);
      }
      return;
    }
    if (!ib || pitch < Math.min(d.lo, d.hi) || pitch > Math.max(d.lo, d.hi)) return;
    const t = a.ctx.currentTime + 0.005;
    held.current.get(pitch)?.stopAt(t);
    const g = a.ctx.createGain();
    g.gain.value = Math.pow(vel / 127, 1.5);
    g.connect(a.out);
    const v = new Voice(a.ctx, g, t);
    const rate = Math.pow(2, (pitch - (d.root + d.fine / 100)) / 12);
    const node = v.buffer(ib.buffer, rate, t);
    if (ib.loop) {
      node.loop = true;
      node.loopStart = ib.loop[0];
      node.loopEnd = ib.loop[1];
    }
    shapeSamplerNote(v, node, d.play, vel / 127);
    v.onDone(() => g.disconnect());
    held.current.set(pitch, v);
    head.current = {
      t0: t,
      from: d.edit.start,
      to: ib.loop ? Infinity : d.edit.end,
      rate: s.rate * rate,
      ...(ib.loop ? { loop: [d.edit.start + ib.loop[0] * s.rate, d.edit.start + ib.loop[1] * s.rate] as [number, number] } : {}),
    };
    setPlaying(true);
    setLit((x) => new Set(x).add(pitch));
  }, []);
  const noteOff = useCallback((pitch: number) => {
    const a = audio;
    const v = held.current.get(pitch);
    held.current.delete(pitch);
    if (a && v) {
      const end = v.release(Math.max(a.ctx.currentTime, v.minRelease));
      v.stopAt(end);
      if (held.current.size === 0) markPlaying(end - a.ctx.currentTime);
    }
    setLit((x) => {
      const n = new Set(x);
      n.delete(pitch);
      return n;
    });
  }, []);
  const playSliceRef = useRef(playSlice);
  playSliceRef.current = playSlice;

  // Keys from any keyboard come here while the Sampler is open; the pads' computer keys on a kit.
  const kitRef = useRef(kit);
  kitRef.current = kit;
  const bankRef = useRef(bank);
  bankRef.current = bank;
  const keyActions = useRef({ undo, redo, play: () => {} });
  keyActions.current = {
    undo,
    redo,
    play: () => {
      if (playing) stopAudition();
      else if (stRef.current.src) playFrom(stRef.current.doc.edit.start);
    },
  };
  useEffect(() => {
    setNoteSink({ down: (p, v) => noteOn(p, v), up: (p) => noteOff(p) });
    void connectMidiIfAllowed();
    const padsDown = new Map<string, number>();
    const key = (e: KeyboardEvent, down: boolean) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
      if (down && (e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) {
        e.preventDefault();
        e.stopPropagation();
        if (e.key.toLowerCase() === 'y' || e.shiftKey) keyActions.current.redo();
        else keyActions.current.undo();
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        e.stopPropagation();
        if (down && !e.repeat) keyActions.current.play();
        return;
      }
      if (kitRef.current) {
        const n = PAD_KEYS.indexOf(e.code);
        if (n < 0 || e.ctrlKey || e.metaKey || e.altKey) return;
        e.preventDefault();
        e.stopPropagation();
        if (!down) return void padsDown.delete(e.code);
        if (e.repeat || padsDown.has(e.code)) return;
        const i = bankRef.current * 16 + n;
        padsDown.set(e.code, i);
        const d = docRef.current;
        if (i < docSlices(d).length) {
          playSliceRef.current(i, 110);
          setChosen(i);
        }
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
      for (const v of held.current.values()) v.stopAt(audio?.ctx.currentTime ?? 0);
      held.current.clear();
    };
  }, [noteOn, noteOff]);
  const [, bump] = useState(0);
  useEffect(() => onKeys(() => bump((x) => x + 1)), []);
  useEffect(
    () => () => {
      try {
        audition.current?.stop();
      } catch {
        // Ended.
      }
      window.clearTimeout(playTimer.current);
    },
    [],
  );

  // ---- Saving and closing -----------------------------------------------------------------------------
  const save = async (asNew: boolean): Promise<boolean> => {
    if (!src) return false;
    setBusy(true);
    try {
      const d = { ...doc, name: doc.name.trim() || 'My sample' };
      const meta = await saveSamplerSound(src, d, asNew ? undefined : savedAs);
      setSavedAs(meta.id);
      setSavedDoc(JSON.stringify(d));
      toast(`Saved “${meta.name}” to My sounds${kit ? ' as a kit' : ''}`);
      onSaved?.(meta.id);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The sound could not be saved.');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    if (dirty && !closing) return setClosing(true);
    closeRec();
    onClose();
  };
  const root = useRef<HTMLDivElement>(null);
  const escape = useRef(close);
  escape.current = close;
  useDialog(root, () => escape.current());
  const fileName = (doc.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'My sample').slice(0, 60);

  // ---- The parts of the screen -------------------------------------------------------------------------
  const frames = src ? clipFrames(src) : 0;
  const rate = src?.rate ?? 44100;
  const e = doc.edit;
  const editLen = e.end - e.start;
  const knobMs = (label: string, frames: number, max: number, set: (f: number, final: boolean) => void, title?: string) => (
    <Knob
      label={label}
      value={msOf(frames, rate) / 1000}
      range={{ min: 0, max: Math.max(0.001, max / rate), default: 0, unit: 's', log: true }}
      onChange={(v, final) => set(Math.round(v * rate), final)}
      {...(title ? { title } : {})}
    />
  );

  const top = (
    <header className="sd-top sp-top">
      <input
        className="input sd-top__name"
        aria-label="Sound name"
        value={doc.name}
        maxLength={60}
        onChange={(ev) => setDoc({ ...doc, name: ev.target.value })}
      />
      <div className="sp-mode" role="tablist" aria-label="What to make">
        <button
          role="tab"
          aria-selected={!kit}
          className="sd-tab"
          title="One sample played across the keyboard"
          onClick={() => kit && setDoc({ ...doc, mode: 'instrument', category: doc.category === 'Perc & Drum' ? 'Synth' : doc.category })}
        >
          Instrument
        </button>
        <button
          role="tab"
          aria-selected={kit}
          className="sd-tab"
          title="Slices on drum keys and pads"
          onClick={() => !kit && setDocSliced({ ...doc, mode: 'kit' })}
        >
          Kit (slices)
        </button>
      </div>
      {!kit && (
        <select
          className="input sd-top__group"
          aria-label="Category"
          value={doc.category}
          onChange={(ev) => setDoc({ ...doc, category: ev.target.value as PsrCategory })}
        >
          {PSR_CATEGORIES.filter((c) => c !== 'Perc & Drum').map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      )}
      <button
        className="btn btn--primary"
        disabled={!src || busy}
        onClick={() => void save(false)}
        title={savedAs ? 'Save the changes to this sound' : 'Save to My sounds'}
      >
        Save
      </button>
      {savedAs && (
        <button className="btn" disabled={!src || busy} onClick={() => void save(true)} title="Save as a new sound in My sounds">
          Save as new
        </button>
      )}
      <button className="btn btn--ghost btn--icon" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={past.length === 0} onClick={undo}>
        <I.Undo />
      </button>
      <button className="btn btn--ghost btn--icon" aria-label="Redo" title="Redo (Ctrl+Y)" disabled={future.length === 0} onClick={redo}>
        <I.Redo />
      </button>
      <span className="sd-top__grow" />
      <button
        className="btn"
        disabled={!src}
        title="WAV files with root key, loop and key range for Yamaha Expansion Manager, in a .zip"
        onClick={() => src && download(makeSamplerPack(src, doc), `${fileName} - keyboard samples.zip`, 'application/zip')}
      >
        Keyboard sample pack
      </button>
      <button
        className="btn sp-top__wav"
        disabled={!src}
        title="The edited sample as a WAV file"
        onClick={() => src && download(editedWav(src, doc), `${fileName}.wav`, 'audio/wav')}
      >
        WAV
      </button>
      <button className="btn btn--ghost btn--icon" aria-label="Close the Sampler" title="Close" onClick={close}>
        <I.Close />
      </button>
    </header>
  );

  const meterDb = level.hold > 0 ? 20 * Math.log10(level.hold) : -Infinity;
  const meterPos = (x: number) => `${Math.max(0, Math.min(100, ((x > 0 ? 20 * Math.log10(x) : -60) + 60) / 0.6))}%`;
  const recording = rec.state === 'recording' || rec.state === 'counting';
  const source = (
    <Panel
      className="sp-source"
      title="Sound in"
      tools={
        <>
          <button
            className="btn btn--small"
            disabled={busy || recording}
            onClick={() => fileInput.current?.click()}
            title="Open a WAV, AIFF, MP3, Ogg or FLAC file (or drop one here)"
          >
            Open file
          </button>
          <button
            className="btn btn--small"
            disabled={busy}
            onClick={() => setStemsOpen(true)}
            aria-label="Split stems…"
            title="Split a song into drums, bass and everything else, and sample one"
          >
            Stems…
          </button>
          <button
            className="btn btn--small"
            disabled={busy || recording}
            onClick={() => setLoopsOpen(true)}
            aria-label="Audio loops and one-shots…"
            title="Sample an audio loop or one-shot of the library, at the song's tempo and key"
          >
            Loops…
          </button>
          {canRecord() && rec.state === 'off' && (
            <button className="btn btn--small" onClick={() => void openRec()} title="Record from a microphone or line input">
              <I.Rec /> Record
            </button>
          )}
        </>
      }
    >
      <input
        ref={fileInput}
        type="file"
        accept={AUDIO_ACCEPT}
        hidden
        onChange={(ev) => {
          const f = ev.target.files?.[0];
          ev.target.value = '';
          if (f) void openFile(f);
        }}
      />
      {rec.state !== 'off' ? (
        <div className="sp-rec">
          <div className="sp-rec__row">
            <select
              className="input sp-rec__device"
              aria-label="Input"
              value={device}
              disabled={recording}
              onChange={(ev) => {
                setDevice(ev.target.value);
                void openRec(ev.target.value);
              }}
            >
              <option value="">Default input</option>
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>
          <div
            className="sp-meter"
            role="meter"
            aria-label="Input level"
            aria-valuemin={-60}
            aria-valuemax={0}
            aria-valuenow={Number.isFinite(meterDb) ? Math.round(meterDb) : -60}
          >
            <div className="sp-meter__fill" style={{ width: meterPos(level.now) }} />
            <div className="sp-meter__hold" style={{ left: meterPos(level.hold) }} />
            <span className="sp-meter__clip" data-on={level.clip || undefined} title="Clipped: turn the input down">
              Clip
            </span>
          </div>
          <div className="sp-rec__row">
            <span className="sp-rec__db">{Number.isFinite(meterDb) ? `${meterDb.toFixed(1)} dB` : '-inf dB'}</span>
            <Switch label="Count-in" on={countInOn} onChange={setCountInOn} title="One bar of clicks before recording starts" />
            <label className="sp-field sp-field--num" title="The count-in's tempo">
              <span>BPM</span>
              <input
                className="input"
                type="number"
                min={30}
                max={300}
                value={recBpm}
                disabled={recording}
                onChange={(ev) => setRecBpm(Math.max(30, Math.min(300, Number(ev.target.value) || 120)))}
              />
            </label>
          </div>
          <div className="sp-rec__row">
            {rec.state === 'armed' && (
              <button className="btn sp-rec__go" onClick={recStart}>
                <I.Rec /> Start recording
              </button>
            )}
            {recording && (
              <button className="btn sp-rec__go" data-on="true" onClick={recStop}>
                <I.Stop /> {rec.state === 'counting' ? 'Counting in' : `Stop ${level.secs.toFixed(1)} s`}
              </button>
            )}
            {rec.state === 'opening' && <span className="sp-hint">Waiting for the input…</span>}
            {!recording && (
              <button className="btn btn--ghost btn--small" onClick={closeRec}>
                Cancel
              </button>
            )}
          </div>
        </div>
      ) : src ? (
        <dl className="sp-info">
          <dt>Length</dt>
          <dd>{time(frames, rate)}</dd>
          <dt>Kept</dt>
          <dd>{time(editLen, rate)}</dd>
          <dt>Format</dt>
          <dd>
            {(rate / 1000).toFixed(1)} kHz, {src.channels.length === 2 ? 'stereo' : 'mono'}
          </dd>
        </dl>
      ) : (
        <p className="sp-hint sp-source__hint">Record or open a sound to start.</p>
      )}
    </Panel>
  );

  const editPanel = src && (
    <Panel
      className="sp-edit"
      title="Sample"
      tools={
        <>
          <button
            className="btn btn--small"
            title="Play it backward"
            onClick={() => {
              const r = reverseClip(src);
              const n = frames;
              // The kept part, fades, loop and markers flip with it.
              const flip = (f: number) => n - f;
              const d: SamplerDoc = {
                ...doc,
                edit: { ...e, start: flip(e.end), end: flip(e.start), fadeIn: e.fadeOut, fadeOut: e.fadeIn },
                loopStart: flip(doc.loopEnd),
                loopEnd: flip(doc.loopStart),
                markers: doc.markers.map(flip).sort((a, b) => a - b),
              };
              set({ src: r, doc: d });
            }}
          >
            Reverse
          </button>
          <button
            className="btn btn--small"
            title="Keep only the part with sound"
            onClick={() => {
              const [a, b] = soundBounds(src);
              setDocSliced({ ...doc, edit: { ...e, start: a, end: b, fadeIn: Math.min(e.fadeIn, b - a), fadeOut: Math.min(e.fadeOut, b - a) } });
            }}
          >
            Trim silence
          </button>
          <button className="btn btn--small" title="Keep all of the recording" onClick={() => setDocSliced({ ...doc, edit: { ...e, start: 0, end: frames } })}>
            All
          </button>
        </>
      }
    >
      <div className="sd-knobs">
        {knobMs('Fade in', e.fadeIn, editLen, (f, final) => setDoc({ ...doc, edit: { ...e, fadeIn: Math.min(f, editLen - e.fadeOut) } }, final))}
        {knobMs('Fade out', e.fadeOut, editLen, (f, final) => setDoc({ ...doc, edit: { ...e, fadeOut: Math.min(f, editLen - e.fadeIn) } }, final))}
        <Knob
          label="Gain"
          value={e.gainDb}
          range={{ min: -24, max: 24, default: 0, unit: 'dB' }}
          onChange={(v, final) => setDoc({ ...doc, edit: { ...e, gainDb: v } }, final)}
        />
      </div>
      <div className="sd-row">
        <Choice
          label="Fade shape"
          value={e.fadeShape}
          options={['linear', 'smooth', 'exp'] as const}
          names={FADE_NAMES}
          onChange={(v) => setDoc({ ...doc, edit: { ...e, fadeShape: v } })}
        />
        <Switch
          label="Normalize"
          on={e.normalize}
          title="Bring the loudest point of the kept part to -0.3 dB"
          onChange={(on) => setDoc({ ...doc, edit: { ...e, normalize: on } })}
        />
            <button
              className="btn btn--small"
              aria-pressed={!!fit}
              title="Stretch the kept part to a number of bars at the song’s tempo (its pitch stays)"
              onClick={() => {
                if (fit) return setFit(null);
                const bpm = getState().style?.tempo ?? 120;
                setFit({ bars: nearestBars(editLen / rate, bpm, songBeats()), bpm, mode: kit ? 'beats' : 'complex', working: false });
              }}
            >
              Fit to bars
            </button>
      </div>
      {fit && (
        <div className="sd-row sp-fit">
          <label className="sp-field">
            <span>Bars</span>
            <select className="input" value={fit.bars} disabled={fit.working} onChange={(ev) => setFit({ ...fit, bars: Number(ev.target.value) })}>
              {FIT_BARS.map((b) => (
                <option key={b} value={b}>
                  {b === 0.25 ? '1 beat' : b === 0.5 ? 'Half a bar' : `${b} ${b === 1 ? 'bar' : 'bars'}`}
                </option>
              ))}
            </select>
          </label>
          <label className="sp-field sp-field--num" title="The song’s tempo (change it to fit another)">
            <span>BPM</span>
            <input
              className="input"
              type="number"
              min={30}
              max={300}
              step={0.1}
              value={fit.bpm}
              disabled={fit.working}
              onChange={(ev) => {
                const v = Number(ev.target.value);
                if (v >= 30 && v <= 300) setFit({ ...fit, bpm: v });
              }}
            />
          </label>
          <label className="sp-field" title={WARP_MODE_HINTS[fit.mode]}>
            <span>Mode</span>
            <select className="input" value={fit.mode} disabled={fit.working} onChange={(ev) => setFit({ ...fit, mode: ev.target.value as WarpMode })}>
              {WARP_MODES.map((m) => (
                <option key={m} value={m} title={WARP_MODE_HINTS[m]}>
                  {WARP_MODE_NAMES[m]}
                </option>
              ))}
            </select>
          </label>
          <button
            className="btn btn--small"
            disabled={fit.working || editLen < 2}
            onClick={async () => {
              const f = fit;
              setFit({ ...f, working: true });
              try {
                const out = await fitToBars(src, doc, f.bars, f.bpm, f.mode, songBeats());
                set({ src: out.src, doc: out.doc });
                setView({ from: 0, to: clipFrames(out.src) });
                setFit(null);
              } catch {
                toast('The sample could not be stretched.');
                setFit({ ...f, working: false });
              }
            }}
          >
            {fit.working ? 'Stretching…' : 'Stretch'}
          </button>
          <span className="sp-hint">
            {time(editLen, rate)} to {barsSeconds(fit.bars, fit.bpm, songBeats()).toFixed(3)} s
          </span>
        </div>
      )}
    </Panel>
  );

  const rootOptions = useMemo(() => Array.from({ length: 128 }, (_, k) => k), []);
  const pitchPanel = src && !kit && (
    <Panel
      className="sp-pitch"
      title="Pitch and keys"
      tools={
        <button
          className="btn btn--small"
          title="Find the root key by its pitch"
          onClick={() => {
            const p = detectPitch(src, e.start, e.end);
            if (!p) return setFound('No clear pitch in this sound: set its root key by ear.');
            setDoc({ ...doc, root: p.key, fine: p.cents });
            setFound(`Root key found: ${keyLabel(p.key)}${p.cents ? ` ${p.cents > 0 ? '+' : ''}${p.cents} ct` : ''} (${p.hz.toFixed(1)} Hz)`);
          }}
        >
          Detect
        </button>
      }
    >
      <div className="sd-row">
        <label className="sp-field">
          <span>Root key</span>
          <select className="input" value={doc.root} onChange={(ev) => setDoc({ ...doc, root: Number(ev.target.value) })}>
            {rootOptions.map((k) => (
              <option key={k} value={k}>
                {keyLabel(k)}
              </option>
            ))}
          </select>
        </label>
        <Knob
          label="Fine"
          size="small"
          value={doc.fine}
          range={{ min: -50, max: 50, default: 0, unit: 'cents' }}
          onChange={(v, final) => setDoc({ ...doc, fine: Math.round(v) }, final)}
          title="How far the sample is from its root key"
        />
        <label className="sp-field">
          <span>Lowest key</span>
          <select className="input" value={doc.lo} onChange={(ev) => setDoc({ ...doc, lo: Number(ev.target.value) })}>
            {rootOptions.map((k) => (
              <option key={k} value={k}>
                {keyLabel(k)}
              </option>
            ))}
          </select>
        </label>
        <label className="sp-field">
          <span>Highest key</span>
          <select className="input" value={doc.hi} onChange={(ev) => setDoc({ ...doc, hi: Number(ev.target.value) })}>
            {rootOptions.map((k) => (
              <option key={k} value={k}>
                {keyLabel(k)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {found && <p className="sp-hint">{found}</p>}
    </Panel>
  );

  const loopLen = doc.loopEnd - doc.loopStart;
  const loopPanel = src && !kit && (
    <Panel
      className="sp-loop"
      title="Loop"
      tools={
        <>
          <Switch
            label="Loop"
            on={doc.loop}
            title="Hold notes by looping the sample"
            onChange={(on) => {
              const inside = doc.loopStart >= e.start && doc.loopEnd <= e.end && doc.loopEnd > doc.loopStart;
              setDoc({ ...doc, loop: on, ...(inside ? {} : { loopStart: e.start + Math.round(editLen * 0.4), loopEnd: e.start + Math.round(editLen * 0.9) }) });
            }}
          />
          <button
            className="btn btn--small"
            disabled={!doc.loop}
            title="Move the loop points to where the loop is smoothest"
            onClick={() => {
              const [a, b] = findLoop(src, doc.loopStart, doc.loopEnd);
              setDoc({ ...doc, loopStart: Math.max(e.start, a), loopEnd: Math.min(e.end, b) });
            }}
          >
            Find loop
          </button>
        </>
      }
    >
      <div className="sd-knobs">
        {knobMs(
          'Crossfade',
          doc.crossfade,
          Math.max(1, Math.min(loopLen, doc.loopStart)),
          (f, final) => setDoc({ ...doc, crossfade: f }, final),
          'Blends the loop’s end into its start',
        )}
      </div>
      <p className="sp-hint">
        {doc.loop
          ? `${time(doc.loopStart - e.start, rate)} to ${time(doc.loopEnd - e.start, rate)} (${time(loopLen, rate)}). Drag the L markers.`
          : 'Off: notes play the sample once.'}
      </p>
    </Panel>
  );

  const pl = doc.play;
  const setPlay = (p: Partial<SamplerDoc['play']>, final: boolean) => setDoc({ ...doc, play: { ...pl, ...p } }, final);
  const ampPanel = src && !kit && (
    <Panel className="sp-amp" title="Envelope">
      <EnvView env={{ a: pl.a, d: pl.d, s: pl.s, r: pl.r }} onChange={(en, f) => setPlay({ a: en.a, d: en.d, s: en.s, r: en.r }, f)} />
      <div className="sd-knobs">
        <Knob label="Attack" value={pl.a} range={{ min: 0.001, max: 5, default: 0.002, unit: 's', log: true }} onChange={(v, f) => setPlay({ a: v }, f)} />
        <Knob label="Decay" value={pl.d} range={{ min: 0.001, max: 10, default: 0.3, unit: 's', log: true }} onChange={(v, f) => setPlay({ d: v }, f)} />
        <Knob label="Sustain" value={pl.s} range={{ min: 0, max: 1, default: 1, unit: '%' }} onChange={(v, f) => setPlay({ s: v }, f)} />
        <Knob label="Release" value={pl.r} range={{ min: 0.005, max: 10, default: 0.25, unit: 's', log: true }} onChange={(v, f) => setPlay({ r: v }, f)} />
      </div>
    </Panel>
  );
  const filterPanel = src && !kit && (
    <Panel className="sp-filter" title="Filter">
      <FilterView
        filter={{
          type: pl.filter === 'lowpass' ? 'lp' : pl.filter === 'highpass' ? 'hp' : pl.filter === 'bandpass' ? 'bp' : 'off',
          slope: 12,
          cutoff: pl.cutoff,
          res: pl.res,
          drive: 0,
          keytrack: 0,
          env: 0,
          vel: 0,
        }}
        onDrag={(cutoff, res, f) => pl.filter !== 'off' && setPlay({ cutoff, res }, f)}
      />
      <div className="sd-row">
        <Choice label="Type" value={pl.filter} options={SAMPLER_FILTERS} names={FILTER_NAMES} onChange={(v) => setPlay({ filter: v }, true)} />
      </div>
      <div className="sd-knobs">
        <Knob
          label="Cutoff"
          value={pl.cutoff}
          disabled={pl.filter === 'off'}
          range={{ min: 20, max: 20000, default: 18000, unit: 'Hz', log: true }}
          onChange={(v, f) => setPlay({ cutoff: v }, f)}
        />
        <Knob
          label="Resonance"
          value={pl.res}
          disabled={pl.filter === 'off'}
          range={{ min: 0, max: 1, default: 0.1, unit: '%' }}
          onChange={(v, f) => setPlay({ res: v }, f)}
        />
        <Knob
          label="Velocity"
          value={pl.velFilter}
          disabled={pl.filter === 'off'}
          range={{ min: 0, max: 1, default: 0, unit: '%' }}
          onChange={(v, f) => setPlay({ velFilter: v }, f)}
          title="Soft notes darker"
        />
      </div>
    </Panel>
  );

  // ---- Kit ---------------------------------------------------------------------------------------------
  const sl = doc.slice;
  const setSlice = (p: Partial<SamplerDoc['slice']>, final = true) => setDocSliced({ ...doc, slice: { ...sl, ...p } }, final);
  const stepIndex = Math.max(0, STEP_BEATS.indexOf(sl.step));
  const nameBySound = async () => {
    if (!src) return;
    setHearing(true);
    try {
      const m = await loadSounds();
      const now = stRef.current;
      if (!m || !now.src) {
        setError('The sound model could not be loaded, so the slices were not named.');
        return;
      }
      const heard = hearSlices(m, now.src, now.doc);
      if (!heard.some((h) => h)) return;
      setDoc({ ...now.doc, ...kitFromHeard(heard, now.doc.names, sliceKeys(now.doc, heard.length)) });
    } finally {
      setHearing(false);
    }
  };
  const slicePanel = src && kit && (
    <Panel
      className="sp-slice"
      title={`Slices (${slices.length})`}
      tools={
        <Tabs
          label="How to slice"
          value={sl.method}
          items={(['transients', 'equal', 'grid', 'manual'] as const).map((m) => ({ id: m, label: METHOD_NAMES[m] }))}
          onChange={(m) => setSlice({ method: m })}
        />
      }
    >
      <div className="sd-row sp-slice__set">
        {sl.method === 'transients' && (
          <Knob
            label="Sensitivity"
            value={sl.sensitivity}
            range={{ min: 0, max: 1, default: 0.5, unit: '%' }}
            onChange={(v, f) => setSlice({ sensitivity: v }, f)}
          />
        )}
        {sl.method === 'equal' && (
          <Knob
            label="Slices"
            value={sl.divisions}
            range={{ min: 2, max: 32, default: 8, unit: '', type: 'int' }}
            onChange={(v, f) => setSlice({ divisions: Math.round(v) }, f)}
          />
        )}
        {sl.method === 'grid' && (
          <>
            <label className="sp-field sp-field--num">
              <span>BPM</span>
              <input
                className="input"
                type="number"
                min={30}
                max={300}
                step={0.1}
                value={sl.bpm}
                onChange={(ev) => {
                  const v = Number(ev.target.value);
                  if (v >= 30 && v <= 300) setSlice({ bpm: v });
                }}
              />
            </label>
            <Knob
              label="Every"
              value={stepIndex}
              range={{ min: 0, max: STEP_NAMES.length - 1, default: 3, unit: '', type: 'int', names: STEP_NAMES }}
              onChange={(v, f) => setSlice({ step: STEP_BEATS[Math.round(v)] ?? 1 }, f)}
            />
            <button
              className="btn btn--small"
              title="The tempo that makes the kept part a whole number of bars"
              onClick={() => {
                const secs = editLen / rate;
                let bars = 1;
                while ((bars * 4 * 60) / secs < 70 && bars < 64) bars *= 2;
                setSlice({ bpm: Math.round(((bars * 4 * 60) / secs) * 10) / 10 });
              }}
            >
              Fit tempo
            </button>
          </>
        )}
        {sl.method === 'manual' && <p className="sp-hint">Double-click the waveform to add a marker; drag one to move it; Delete takes the chosen one away.</p>}
        <span className="bar__grow" />
        <button
          className="btn btn--small"
          disabled={hearing}
          title="Listen to each slice, name it (Kick, Snare, Hat...) and put it on the drum key a beat uses for it"
          onClick={() => void nameBySound()}
        >
          {hearing ? 'Listening…' : 'Name by sound'}
        </button>
        <label className="sp-field">
          <span>Keys</span>
          <select
            className="input"
            value=""
            onChange={(ev) => {
              const v = ev.target.value as KeyLayout;
              if (v) setDoc({ ...doc, keys: layoutKeys(slices.length, v) });
            }}
          >
            <option value="">Lay out…</option>
            <option value="pads">One after another from C1</option>
            <option value="drums">Drum keys (kick, snare, hats…)</option>
          </select>
        </label>
      </div>
      <div className="sp-slices" role="list">
        {slices.map((s, i) => (
          <div key={`${i}-${s.start}`} className="sp-slices__row" role="listitem" aria-current={i === chosen || undefined}>
            <button
              className="sp-slices__play"
              aria-label={`Play slice ${i + 1}`}
              onClick={() => {
                setChosen(i);
                playSlice(i);
              }}
            >
              <I.Play />
              {i + 1}
            </button>
            <input
              className="input sp-slices__name"
              aria-label={`Name of slice ${i + 1}`}
              placeholder={sliceName({ names: [] }, i)}
              value={doc.names[i] ?? ''}
              maxLength={40}
              onChange={(ev) => {
                const names = [...doc.names];
                while (names.length < i) names.push('');
                names[i] = ev.target.value;
                setDoc({ ...doc, names });
              }}
            />
            <select
              className="input sp-slices__key"
              aria-label={`Key of slice ${i + 1}`}
              value={keys[i]}
              onChange={(ev) => {
                const k = sliceKeys(doc, slices.length);
                const nk = Number(ev.target.value);
                // A key already in use moves to this slice's old key.
                const other = k.indexOf(nk);
                if (other >= 0) k[other] = k[i]!;
                k[i] = nk;
                setDoc({ ...doc, keys: k });
              }}
            >
              {Array.from({ length: 96 }, (_, n) => n + 13).map((k) => (
                <option key={k} value={k}>
                  {keyLabel(k)} {drumKeyLabel(k)}
                </option>
              ))}
            </select>
            <span className="sp-slices__len">{time(s.end - s.start, rate)}</span>
            <button
              className="btn btn--small"
              title="Make an instrument from this slice"
              onClick={() =>
                setDoc({
                  ...doc,
                  mode: 'instrument',
                  category: 'Synth',
                  edit: { ...e, start: s.start, end: s.end, fadeIn: 0, fadeOut: Math.min(e.fadeOut, s.end - s.start) },
                  loopStart: s.start + Math.round((s.end - s.start) * 0.4),
                  loopEnd: s.start + Math.round((s.end - s.start) * 0.9),
                })
              }
            >
              Instrument
            </button>
            <button
              className="btn btn--small"
              aria-label={`Join slice ${i + 1} to the one before`}
              title="Join to the slice before"
              disabled={i === 0}
              onClick={() => {
                const ms = markersIn(doc.markers, e.start, e.end);
                const at = doc.markers.indexOf(ms[i - 1]!);
                if (at >= 0) setDoc({ ...doc, markers: removeMarker(doc.markers, at), slice: { ...sl, method: 'manual' } });
              }}
            >
              Join
            </button>
          </div>
        ))}
      </div>
      {slices.length >= MAX_SLICES && <p className="sp-hint">A kit holds {MAX_SLICES} slices.</p>}
    </Panel>
  );

  const banks = Math.max(1, Math.min(4, Math.ceil(slices.length / 16)));
  const padsPanel = src && kit && (
    <Panel
      className="sp-pads"
      title="Pads"
      tools={
        banks > 1 ? (
          <div className="sd-tabs" role="tablist" aria-label="Pad bank">
            {BANKS.slice(0, banks).map((b, i) => (
              <button key={b} role="tab" className="sd-tab" aria-selected={i === bank} onClick={() => setBank(i)}>
                {b}
              </button>
            ))}
          </div>
        ) : undefined
      }
    >
      <div className="sp-pads__grid">
        {[12, 13, 14, 15, 8, 9, 10, 11, 4, 5, 6, 7, 0, 1, 2, 3].map((n) => {
          const i = Math.min(bank, banks - 1) * 16 + n;
          const has = i < slices.length;
          return (
            <button
              key={n}
              className="sp-pad"
              disabled={!has}
              aria-pressed={has && lit.has(keys[i]!)}
              data-chosen={has && i === chosen ? 'true' : undefined}
              aria-label={has ? `Pad ${i + 1}: ${sliceName(doc, i)}` : `Pad ${i + 1}`}
              onPointerDown={(ev) => {
                if (!has) return;
                ev.preventDefault();
                const r = ev.currentTarget.getBoundingClientRect();
                const vel = Math.round(60 + 67 * Math.max(0, Math.min(1, 1 - (ev.clientY - r.top) / r.height)));
                setChosen(i);
                playSlice(i, vel);
              }}
            >
              <span className="sp-pad__name">{has ? sliceName(doc, i) : ''}</span>
              <span className="sp-pad__key">{PAD_LABELS[n]}</span>
              <span className="sp-pad__num">{i + 1}</span>
            </button>
          );
        })}
      </div>
      <p className="sp-hint">Computer keys 1-4, Q-R, A-F, Z-V play the pads.</p>
    </Panel>
  );

  // ---- The keyboard (instrument) -------------------------------------------------------------------
  const [octave, setOctave] = useState(3);
  const keyRange = useMemo(() => Array.from({ length: 37 }, (_x, i) => octave * 12 + i), [octave]);
  const pointerNotes = useRef(new Map<number, number>());
  const m = midi();
  const keyboard = src && !kit && (
    <div className="sd-keys">
      <div className="sd-keys__side">
        <div className="arrows" role="group" aria-label="Octave">
          <button aria-label="Octave down" disabled={octave <= 0} onClick={() => setOctave(octave - 1)}>
            <I.ArrowLeft />
          </button>
          <button aria-label="Octave up" disabled={octave >= 7} onClick={() => setOctave(octave + 1)}>
            <I.ArrowRight />
          </button>
        </div>
        <span className="sp-hint">
          {keyLabel(keyRange[0]!)}-{keyLabel(keyRange[keyRange.length - 1]!)}
        </span>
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
          const out = k < Math.min(doc.lo, doc.hi) || k > Math.max(doc.lo, doc.hi);
          return (
            <button
              key={k}
              className={black ? 'sd-key sd-key--black' : 'sd-key'}
              data-root={k === doc.root || undefined}
              data-out={out || undefined}
              aria-pressed={lit.has(k)}
              aria-label={`Key ${keyLabel(k)}`}
              style={black ? { left: `calc(${whitesBefore} * var(--wk) - var(--bk) / 2)` } : undefined}
              onPointerDown={(ev) => {
                ev.preventDefault();
                (ev.currentTarget as HTMLElement).releasePointerCapture?.(ev.pointerId);
                const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
                const vel = Math.round(50 + 77 * Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height)));
                pointerNotes.current.set(ev.pointerId, k);
                noteOn(k, vel);
              }}
              onPointerEnter={(ev) => {
                if (ev.buttons !== 1 || !pointerNotes.current.has(ev.pointerId)) return;
                const was = pointerNotes.current.get(ev.pointerId)!;
                if (was === k) return;
                noteOff(was);
                pointerNotes.current.set(ev.pointerId, k);
                noteOn(k, 96);
              }}
              onPointerUp={(ev) => {
                const was = pointerNotes.current.get(ev.pointerId);
                pointerNotes.current.delete(ev.pointerId);
                if (was !== undefined) noteOff(was);
              }}
              onPointerCancel={(ev) => {
                const was = pointerNotes.current.get(ev.pointerId);
                pointerNotes.current.delete(ev.pointerId);
                if (was !== undefined) noteOff(was);
              }}
            />
          );
        })}
      </div>
    </div>
  );

  // ---- The waveform ----------------------------------------------------------------------------------
  const onView = useCallback((v: View) => setView(v), []);
  const zoom = (k: number) => {
    if (!src) return;
    const mid = (view.from + view.to) / 2;
    const sp = (view.to - view.from) * k;
    setView(clampView({ from: mid - sp / 2, to: mid + sp / 2 }, frames, rate));
  };
  const wave = src ? (
    <section className="sd-panel sp-wavepanel">
      <header className="sd-panel__head">
        <h3>{kit ? 'Waveform: click a slice to hear it' : 'Waveform: click to play from there'}</h3>
        <div className="sd-panel__tools">
          <button className="btn btn--small sp-play" aria-pressed={playing} onClick={() => keyActions.current.play()} title="Play the kept part (Space)">
            {playing ? <I.Stop /> : <I.Play />}
          </button>
          <Switch label="Snap" on={snap} onChange={setSnap} title="Move points onto zero crossings (no clicks)" />
          <button className="btn btn--small" aria-label="Zoom out" title="Zoom out" onClick={() => zoom(2)}>
            -
          </button>
          <button className="btn btn--small" aria-label="Zoom in" title="Zoom in (or the mouse wheel)" onClick={() => zoom(0.5)}>
            +
          </button>
          <button
            className="btn btn--small"
            title="Show the kept part"
            onClick={() => setView(clampView({ from: e.start - editLen * 0.02, to: e.end + editLen * 0.02 }, frames, rate))}
          >
            Fit
          </button>
          <button className="btn btn--small" title="Show the whole recording" onClick={() => setView({ from: 0, to: frames })}>
            All
          </button>
        </div>
      </header>
      <SamplerWave
        clip={src}
        doc={doc}
        view={view.to > frames || view.to <= view.from ? { from: 0, to: frames } : view}
        onView={onView}
        onChange={(d, final) => (d.mode === 'kit' && (d.edit.start !== e.start || d.edit.end !== e.end) ? setDocSliced(d, final) : setDoc(d, final))}
        snap={snap}
        chosen={chosen}
        onChoose={setChosen}
        onPlayFrom={playFrom}
        onPlaySlice={(i) => playSlice(i)}
        playhead={playhead}
        playing={playing}
      />
      <div className="sp-wave__foot">
        <span>Start {time(e.start, rate)}</span>
        <span>End {time(e.end, rate)}</span>
        <span>
          Fades {Math.round(msOf(e.fadeIn, rate))} / {Math.round(msOf(e.fadeOut, rate))} ms
        </span>
        <span className="sp-hint">
          Drag S and E to trim, the small squares to fade{kit ? ', the numbered markers to move slices' : doc.loop ? ', L to loop' : ''}. Wheel to zoom.
        </span>
      </div>
    </section>
  ) : (
    <section className="sd-panel sp-empty" data-drop={dropping || undefined}>
      <div className="sp-empty__box">
        <h3>{loading ? 'Opening the sound…' : 'Bring in a sound'}</h3>
        {!loading && (
          <>
            <p>Record from a microphone or line input, or open an audio file. You can also drop a file here.</p>
            <div className="sp-empty__btns">
              {canRecord() && (
                <button className="btn btn--primary" onClick={() => void openRec()}>
                  <I.Rec /> Record
                </button>
              )}
              <button className="btn" onClick={() => fileInput.current?.click()}>
                Open file
              </button>
            </div>
            <p className="sp-hint">WAV, AIFF, MP3, Ogg and FLAC. Your sounds stay on this device.</p>
          </>
        )}
      </div>
    </section>
  );

  let body: ReactNode;
  if (!src)
    body = (
      <div className="sp-body sp-body--start">
        {source}
        {wave}
      </div>
    );
  else
    body = (
      <div className="sp-body" data-kit={kit || undefined}>
        <div className="sp-side">
          {source}
          {editPanel}
          {pitchPanel}
          {loopPanel}
        </div>
        <div className="sp-main">
          {wave}
          <div className="sp-lower">
            {kit ? (
              <>
                {slicePanel}
                {padsPanel}
              </>
            ) : (
              <>
                {ampPanel}
                {filterPanel}
              </>
            )}
          </div>
        </div>
      </div>
    );

  return createPortal(
    <div
      ref={root}
      className="sd sp"
      role="dialog"
      aria-modal="true"
      aria-label="Sampler"
      tabIndex={-1}
      onDragOver={(ev) => {
        if (![...ev.dataTransfer.types].includes('Files')) return;
        ev.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(ev) => {
        if (ev.currentTarget === ev.target) setDropping(false);
      }}
      onDrop={(ev) => {
        ev.preventDefault();
        setDropping(false);
        const f = ev.dataTransfer.files?.[0];
        if (f) void openFile(f);
      }}
    >
      {top}
      {loopsOpen && (
        <OpenLoopLibrary
          tab="audio"
          onClose={() => setLoopsOpen(false)}
          onPickAudio={(clip, name) => {
            setLoopsOpen(false);
            load(clip, name, false);
          }}
        />
      )}
      {stemsOpen && (
        <SplitStems
          from="sampler"
          onClose={() => setStemsOpen(false)}
          onPick={(clip, name) => {
            setStemsOpen(false);
            load(clip, name, false);
          }}
        />
      )}
      {closing && (
        <div className="sd-confirm" role="alertdialog" aria-label="Unsaved changes">
          <span>This sound has changes that are not saved.</span>
          <button className="btn btn--primary btn--small" onClick={() => void save(false).then((ok) => ok && onClose())}>
            Save and close
          </button>
          <button
            className="btn btn--small"
            onClick={() => {
              closeRec();
              onClose();
            }}
          >
            Close without saving
          </button>
          <button className="btn btn--small btn--ghost" onClick={() => setClosing(false)}>
            Keep editing
          </button>
        </div>
      )}
      {error && (
        <div className="sp-error" role="alert">
          <span>{error}</span>
          <button className="btn btn--ghost btn--small" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}
      {busy && (
        <div className="sp-busy" aria-live="polite">
          Working…
        </div>
      )}
      {body}
      {keyboard}
      {dropping && src && <div className="sp-drop">Drop the file to open it</div>}
    </div>,
    document.body,
  );
}
