// The note editor: a piano roll for instruments, a grid of named rows for
// drums, with a velocity lane under it and a bar of editing tools over it.
//
// Mouse: click an empty spot to add a note (drag to make it longer), drag a
// note to move it (the chosen notes move together, on the grid), drag its
// right edge to change its length, double-click or right-click it to remove
// it (a drum hit: click it once). Shift-click adds a note to the chosen ones;
// Shift- or Ctrl-drag on an empty spot draws a box to choose notes (in Select
// mode a plain drag does). With notes chosen, a click on an empty spot only
// lets them go. Keys: Ctrl/Cmd + C, X, V, D, A; Delete; arrows up and down
// transpose (Shift: an octave), left and right nudge; Q quantizes; Esc lets go.
// The tool bar also arpeggiates the chosen notes, sets Scale lock (scale rows
// shaded, notes drawn or moved snapped to it) and the groove (ui/Helpers.tsx).
//
// Fingers: tap to add, tap a note to remove it, drag a note to move it, drag
// the names or keys on the left to scroll. Press and hold a note (or turn on
// Select) to choose notes: then taps choose, a drag on an empty spot draws a
// box, and the tools act on the chosen notes. On a narrow screen it shows a
// bar or two at a time.
//
// The velocity lane: a bar for each note; drag to set how hard it plays.
// Sweep across to draw over several; with notes chosen, only they change,
// and dragging one of several scales them all (their accents stay).
//
// The automation lane (AutomationLane.tsx) sits under it, over the same bars.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Note, Track } from '../model';
import { PART_COLOR, PPQ, newId, sectionTicks, barTicks, soundAt, tickSeconds } from '../model';
import { getState, setNotes, useApp } from '../store/state';
import { transport } from '../play/transport';
import { context, isBlack, pitchName, useCanvasSize, useFrames } from './canvas';
import { DRUM_KEYS } from './drums';
import { kitKeyName } from '../audio/kits/keyNames';
import { usePosition } from './TopBar';
import { useCompactParts, usePhone, useTouch } from './layout';
import * as I from './icons';
import * as E from './editIcons';
import {
  type Clip,
  copyNotes,
  deleteNotes,
  duplicateNotes,
  humanizeChosen,
  moveNotes,
  moveRows,
  notesInBox,
  pasteNotes,
  quantizeChosenTo,
  scaleVelocities,
  setVelocity,
  transposeNotes,
} from '../app/selection';
import { QUANTIZE_SIZES } from '../app/creator';
import { arpOf, arpeggiate } from '../theory/arp';
import { grooveFor } from '../theory/groove';
import { inScale, snapToScale } from '../theory/scales';
import { ArpIcon, ArpPanel, GrooveIcon, GroovePanel, ScaleIcon, ScalePanel } from './Helpers';
import { AutomationLane } from './AutomationLane';
import { GlidePanel, RollPanel, rollSettings } from './RollGlide';
import { KeySoundPicker } from './KeySoundPicker';
import { paintRoll, rollTicks } from '../theory/roll';
import { canGlide, glideChains, glideMs, glides } from '../app/glide';
import { layersOf, playKey } from '../app/layers';
import { registerCommands } from '../app/commands';
import { useRequest } from '../app/requests';
import type { Edited } from '../app/selection';
import { GhostIcon, GhostPanel, NoteToolsPanel, ToolsIcon, ghostTracks, noteTool, readGhosts, writeGhosts, type GhostSettings } from './NoteTools';
import { GenerateIcon, GeneratePanel, OrderIcon, StepOrderPanel } from './Generators';
import { playedNotes, reorders } from '../app/stepOrder';
import { nameKey, nameOfPitches, pitchesAt } from '../theory/chordLabel';

const KEYS_W = 64;
const DRUM_KEYS_W = 96;

/** The undo key of a note's drawing and sizing (one undo step together). */
export const noteMerge = (id: string) => `edit-${id}`;
const EDGE = 6;
/** How long a finger holds a note before it is chosen (ms). */
const HOLD_MS = 450;

type Drag =
  | { kind: 'move'; ids: Set<string>; fromTick: number; fromRow: number; orig: Note[]; key: string }
  | { kind: 'size'; id: string; orig: Note }
  | { kind: 'new'; id: string; start: number }
  | { kind: 'roll'; pitch: number; from: number; orig: Note[]; key: string }
  | { kind: 'box'; x0: number; y0: number; x1: number; y1: number; base: Set<string> };

/** Copied notes, shared by every part and section (paste a bass line into another section). */
let clipboard: Clip | null = null;

/** The quantize and humanize settings last used (kept while the page is open). */
const tools = { size: '', strength: 100, timingMs: 12, velocity: 12 };

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === '1';
  } catch {
    return fallback;
  }
}
function writeFlag(key: string, on: boolean) {
  try {
    localStorage.setItem(key, on ? '1' : '0');
  } catch {
    // Not kept (private window): it still works for this visit.
  }
}

/** The keyboard quantize size nearest the editor's grid. */
function sizeForGrid(grid: number): string {
  return ({ 480: '4', 240: '8', 160: '8t', 120: '16', 80: '16t', 60: '32' } as Record<number, string>)[grid] ?? '16';
}

export function PianoRoll({ track }: { track: Track }) {
  const { style, ui } = useApp();
  const ref = useRef<HTMLCanvasElement>(null);
  const velRef = useRef<HTMLCanvasElement>(null);
  const { w, h } = useCanvasSize(ref);
  const vel = useCanvasSize(velRef);
  const pos = usePosition();
  const drums = track.part.startsWith('rhythm');
  // Drum rows carry the key's name ("Low-mid tom", "Timbale high"): a wider column for it.
  const keysW = drums ? DRUM_KEYS_W : KEYS_W;
  const sec = style!.sections[ui.section]!;
  const notes = useMemo(() => sec.notes[track.id] ?? [], [sec, track.id]);
  const len = sectionTicks(style!, sec);
  const bar = barTicks(style!);
  const beat = bar / style!.beatsPerBar;
  const [sel, setSel] = useState<Set<string>>(new Set());
  const touch = useTouch();
  const phone = usePhone();
  // A phone, or any screen held on its side: the lane starts hidden, to leave the notes room.
  const small = useCompactParts();
  const [rowH, setRowH] = useState(drums ? (touch ? 28 : 20) : touch ? 20 : 12);
  const [lastLen, setLastLen] = useState(drums ? 60 : 240);
  const drag = useRef<Drag | null>(null);
  const [, repaint] = useState(0);
  const [selectMode, setSelectMode] = useState(false);
  const [velOpen, setVelOpenState] = useState(() => readFlag('producer.velocityLane', !small));
  const setVelOpen = (on: boolean) => {
    setVelOpenState(on);
    writeFlag('producer.velocityLane', on);
  };
  const [autoOpen, setAutoOpenState] = useState(() => readFlag('producer.automationLane', false));
  const setAutoOpen = (on: boolean) => {
    setAutoOpenState(on);
    writeFlag('producer.automationLane', on);
  };
  const [hasClip, setHasClip] = useState(!!clipboard);
  const [pop, setPop] = useState<
    'quantize' | 'humanize' | 'more' | 'arp' | 'scale' | 'groove' | 'roll' | 'glide' | 'tools' | 'ghosts' | 'generate' | 'order' | null
  >(null);
  // The generators' tab, and the notes they would write (outlined until written or closed).
  const [genTab, setGenTab] = useState<'rhythm' | 'shapes'>(drums ? 'rhythm' : 'shapes');
  const [genNotes, setGenNotes] = useState<Note[] | null>(null);
  // Ghost notes: other parts of the section shown faintly behind this one's (kept on this device).
  const [ghosts, setGhostsState] = useState<GhostSettings>(readGhosts);
  const setGhosts = (g: GhostSettings) => {
    setGhostsState(g);
    writeGhosts(g);
  };
  // Drums: a drag along a row paints a roll (the Roll panel's settings).
  const [painting, setPaintingState] = useState(false);
  // A drum key whose sound and layers are being chosen (right-click or double-click its name).
  const [keyPick, setKeyPick] = useState<number | null>(null);
  const [keyLayers, setKeyLayersFirst] = useState(false);
  const setPainting = (on: boolean) => {
    setPaintingState(on);
    if (on) setSelectMode(false);
  };
  // A part that glides: its slides, drawn between the notes.
  const gliding = !drums && canGlide(track) && glides(track, notes);
  const chains = useMemo(() => (gliding ? glideChains(notes, track.glide) : []), [gliding, notes, track.glide]);
  // Scale lock (not on drums): its rows shaded, and notes drawn or moved snapped to it.
  const lock = drums ? null : (style!.scale ?? null);
  const snapping = !!lock?.snap;
  const toScale = (p: number, prefer: 'down' | 'up' = 'down') => (lock && snapping ? snapToScale(p, lock.root, lock.scale, prefer) : p);
  /** The next scale note above (or below) `p`. */
  const scaleStep = (p: number, dir: 1 | -1) => {
    if (!lock) return p + dir;
    for (let q = p + dir; q >= 0 && q <= 127; q += dir) if (inScale(q, lock.root, lock.scale)) return q;
    return p;
  };
  // The chosen notes that still exist (an undo can take some away).
  const chosen = useMemo(() => new Set(notes.filter((n) => sel.has(n.id)).map((n) => n.id)), [notes, sel]);
  const count = chosen.size;

  // Rows: drums by name (the kit's keys plus any used), instruments by pitch (high at the top).
  const rows = useMemo(() => {
    if (!drums) return Array.from({ length: 88 }, (_, i) => 108 - i);
    const used = new Set(notes.map((n) => n.pitch));
    const list = DRUM_KEYS.map((k) => k.pitch);
    for (const p of used) if (!list.includes(p)) list.push(p);
    return list;
  }, [drums, notes]);
  const rowOf = (p: number) => rows.indexOf(p);
  const ghostList = ghostTracks(style!, track, ghosts);

  // Scroll to the notes (or around middle C) when opened.
  const [scroll, setScroll] = useState(() => {
    if (drums) return 0;
    const ps = notes.map((n) => n.pitch);
    const mid = ps.length ? Math.round((Math.min(...ps) + Math.max(...ps)) / 2) : 60;
    // The middle of the notes, a little above the center of the editor.
    return Math.max(0, (108 - mid) * rowH - 120);
  });

  const gridW = Math.max(1, w - keysW);
  // The bars shown: all of them when there is room, otherwise a page at a time; zooming in or out sets it.
  const fits = gridW / sec.bars >= 160 ? sec.bars : Math.max(1, Math.min(sec.bars, Math.floor(gridW / 200)));
  const [zoomBars, setZoomBars] = useState<number | null>(null);
  const shown = zoomBars === null ? fits : Math.max(1, Math.min(sec.bars, zoomBars));
  /** Fewer bars across (in), or more (out). */
  const zoom = (dir: 1 | -1) => {
    const next = dir > 0 ? Math.max(1, Math.floor(shown / 2)) : Math.min(sec.bars, shown * 2);
    setZoomBars(next === fits ? null : next);
  };
  const zoomRows = (dir: 1 | -1) => setRowH((v) => Math.max(8, Math.min(32, v + dir * 2)));
  const [page, setPage] = useState(0);
  const first = Math.min(page, Math.max(0, sec.bars - shown));
  const from = first * bar;
  const span = shown * bar;
  const x = (t: number) => keysW + ((t - from) / span) * gridW;
  const tAt = (px: number) => from + ((px - keysW) / gridW) * span;
  const y = (row: number) => row * rowH - scroll;
  const rowAt = (py: number) => Math.floor((py + scroll) / rowH);
  const snap = (t: number) => (ui.grid > 0 ? Math.round(t / ui.grid) * ui.grid : Math.round(t));
  const snapDown = (t: number) => (ui.grid > 0 ? Math.floor(t / ui.grid) * ui.grid : Math.round(t));
  const step = ui.grid > 0 ? ui.grid : PPQ / 4;

  const write = (fn: (ns: Note[]) => Note[], merge?: string) => setNotes(getState().ui.section, track.id, fn, merge);
  /** A note tool (NoteTools.tsx): one change; its notes chosen afterwards when notes were chosen (or `select`). */
  const applyTool = (fn: (ns: Note[]) => Edited, select = count > 0) => {
    let ids = new Set<string>();
    write((ns) => {
      const r = fn(ns);
      ids = r.ids;
      return r.notes;
    });
    setSel(select ? ids : new Set());
  };

  // ---- The tools (each one change, one undo step) ----------------------------

  const act = {
    copy() {
      const c = copyNotes(notes, chosen);
      if (!c) return;
      clipboard = c;
      setHasClip(true);
    },
    cut() {
      act.copy();
      if (!count) return;
      write((ns) => deleteNotes(ns, chosen));
      setSel(new Set());
    },
    paste() {
      if (!clipboard) return;
      const p = transport.position();
      // At the playhead while this section plays, else at the start of the bars shown.
      const at = p.state === 'playing' && p.section === ui.section ? snapDown(p.tick) : from;
      const clip = clipboard;
      let ids = new Set<string>();
      write((ns) => {
        const r = pasteNotes(ns, clip, at, len);
        ids = r.ids;
        return r.notes;
      });
      setSel(ids);
    },
    duplicate() {
      if (!count) return;
      let ids = new Set<string>();
      write((ns) => {
        const r = duplicateNotes(ns, chosen, len, beat);
        ids = r.ids;
        return r.notes;
      });
      setSel(ids);
    },
    remove() {
      if (!count) return;
      write((ns) => deleteNotes(ns, chosen));
      setSel(new Set());
    },
    transpose(by: number) {
      if (!count) return;
      if (drums) write((ns) => moveRows(ns, chosen, -Math.sign(by), rows));
      // Scale lock with snap: a step goes to the next note of the scale.
      else if (snapping && Math.abs(by) === 1) write((ns) => ns.map((n) => (chosen.has(n.id) ? { ...n, pitch: scaleStep(n.pitch, by > 0 ? 1 : -1) } : n)));
      else write((ns) => transposeNotes(ns, chosen, by));
    },
    arpeggiate() {
      if (!count) return;
      const arp = arpOf(track);
      let ids = new Set<string>();
      write((ns) => {
        const made = arpeggiate(
          ns.filter((n) => chosen.has(n.id)),
          arp,
          { end: len, seed: Date.now() % 100000 },
        );
        ids = new Set(made.map((n) => n.id));
        return [...ns.filter((n) => !chosen.has(n.id)), ...made];
      });
      setSel(ids);
    },
    fitScale() {
      if (!count || !lock) return;
      write((ns) => ns.map((n) => (chosen.has(n.id) ? { ...n, pitch: snapToScale(n.pitch, lock.root, lock.scale) } : n)));
    },
    nudge(by: number) {
      if (count) write((ns) => moveNotes(ns, chosen, by, 0, len));
    },
    quantize() {
      if (!tools.size) tools.size = sizeForGrid(ui.grid);
      if (count) write((ns) => quantizeChosenTo(ns, chosen, tools.size, tools.strength, len));
    },
    humanize() {
      if (!count) return;
      const ticks = Math.round((tools.timingMs * style!.tempo * PPQ) / 60000);
      write((ns) => humanizeChosen(ns, chosen, ticks, tools.velocity, len, Date.now() % 100000));
    },
    /** Each drum with chosen hits rolls from its first chosen hit to one step past its last. */
    rollChosen() {
      if (!count || !drums) return;
      const r = rollSettings();
      const step = rollTicks(r.rate);
      const picked = notes.filter((n) => chosen.has(n.id));
      const ids = new Set<string>();
      write((ns) => {
        let out = ns;
        for (const pitch of new Set(picked.map((n) => n.pitch))) {
          const hits = picked.filter((n) => n.pitch === pitch);
          const a = Math.min(...hits.map((n) => n.start));
          const b = Math.max(...hits.map((n) => n.start)) + Math.max(step, ui.grid || step);
          const made = paintRoll(out, pitch, a, b, r, len);
          out = made.notes;
          made.ids.forEach((id) => ids.add(id));
        }
        return out;
      });
      setSel(ids);
    },
    /** The chosen notes slide into the next note in `ms` (null: they don't). */
    slide(ms: number | null) {
      if (!count) return;
      write((ns) =>
        ns.map((n) => {
          if (!chosen.has(n.id)) return n;
          if (ms === null) {
            const { slide: _s, ...rest } = n;
            return rest;
          }
          return { ...n, slide: glideMs(ms) };
        }),
      );
    },
    all() {
      setSel(new Set(notes.map((n) => n.id)));
    },
    /** A note tool with its last settings, on the chosen notes (or all). */
    tool(id: Parameters<typeof noteTool>[0]) {
      if (!notes.length) return;
      const lock = style!.scale ? { root: style!.scale.root, scale: style!.scale.scale } : null;
      applyTool(noteTool(id, { ids: chosen, len, tempo: style!.tempo, scale: drums ? null : lock }));
    },
    none() {
      setSel(new Set());
      setSelectMode(false);
    },
  };

  // Asked for by the command search: the Roll and Glide panels, a drum key's layers (the chosen note's key, else the most played).
  useRequest('roll:roll', () => drums && setPop('roll'));
  useRequest('roll:glide', () => !drums && setPop('glide'));
  useRequest('roll:tools', () => setPop('tools'));
  useRequest('roll:ghosts', () => setPop('ghosts'));
  useRequest('roll:rhythm', () => {
    setGenTab('rhythm');
    setPop('generate');
  });
  useRequest('roll:shapes', () => {
    if (drums) return;
    setGenTab('shapes');
    setPop('generate');
  });
  useRequest('roll:order', () => setPop('order'));
  useRequest('roll:layers', () => {
    if (!drums) return;
    const counts = new Map<number, number>();
    for (const n of notes) counts.set(n.pitch, (counts.get(n.pitch) ?? 0) + 1);
    const picked = notes.find((n) => chosen.has(n.id))?.pitch;
    const most = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
    const p = picked ?? most ?? rows[0];
    if (p === undefined) return;
    setKeyLayersFirst(true);
    setKeyPick(p);
  });

  // The note editor's commands, for the command search and the shortcuts sheet (its own key handler below runs the keys).
  const live = useRef({ act, count, hasClip, zoom, zoomRows, shown, bars: sec.bars, notes: notes.length, step, drums });
  live.current = { act, count, hasClip, zoom, zoomRows, shown, bars: sec.bars, notes: notes.length, step, drums };
  useEffect(
    () =>
      registerCommands(() => {
        const r = live.current;
        const g = 'Note editor';
        const chosen = () => live.current.count > 0;
        return [
          {
            id: 'roll-all',
            title: 'Select all notes',
            group: g,
            keys: ['Mod+A'],
            bind: false,
            enabled: () => live.current.notes > 0,
            run: () => live.current.act.all(),
          },
          { id: 'roll-copy', title: 'Copy the chosen notes', group: g, keys: ['Mod+C'], bind: false, enabled: chosen, run: () => live.current.act.copy() },
          { id: 'roll-cut', title: 'Cut the chosen notes', group: g, keys: ['Mod+X'], bind: false, enabled: chosen, run: () => live.current.act.cut() },
          {
            id: 'roll-paste',
            title: 'Paste notes',
            group: g,
            keys: ['Mod+V'],
            bind: false,
            enabled: () => live.current.hasClip,
            run: () => live.current.act.paste(),
          },
          {
            id: 'roll-duplicate',
            title: 'Duplicate the chosen notes',
            group: g,
            words: 'copy repeat',
            keys: ['Mod+D'],
            bind: false,
            enabled: chosen,
            run: () => live.current.act.duplicate(),
          },
          {
            id: 'roll-delete',
            title: 'Delete the chosen notes',
            group: g,
            words: 'remove erase',
            keys: ['Delete', 'Backspace'],
            bind: false,
            enabled: chosen,
            run: () => live.current.act.remove(),
          },
          {
            id: 'roll-up',
            title: r.drums ? 'Move the chosen notes up a row' : 'Chosen notes up a semitone (Shift: an octave)',
            group: g,
            words: 'transpose pitch',
            keys: ['Up'],
            bind: false,
            enabled: chosen,
            run: () => live.current.act.transpose(1),
          },
          {
            id: 'roll-down',
            title: r.drums ? 'Move the chosen notes down a row' : 'Chosen notes down a semitone (Shift: an octave)',
            group: g,
            words: 'transpose pitch',
            keys: ['Down'],
            bind: false,
            enabled: chosen,
            run: () => live.current.act.transpose(-1),
          },
          {
            id: 'roll-earlier',
            title: 'Chosen notes earlier (Shift: a beat)',
            group: g,
            words: 'nudge move left',
            keys: ['Left'],
            bind: false,
            enabled: chosen,
            run: () => live.current.act.nudge(-live.current.step),
          },
          {
            id: 'roll-later',
            title: 'Chosen notes later (Shift: a beat)',
            group: g,
            words: 'nudge move right',
            keys: ['Right'],
            bind: false,
            enabled: chosen,
            run: () => live.current.act.nudge(live.current.step),
          },
          {
            id: 'roll-quantize',
            title: 'Quantize the chosen notes (last settings)',
            group: g,
            words: 'grid timing tidy',
            keys: ['Q'],
            bind: false,
            enabled: chosen,
            run: () => live.current.act.quantize(),
          },
          {
            id: 'roll-zoom-in',
            title: 'Zoom in (fewer bars)',
            group: g,
            words: 'zoom closer',
            keys: ['='],
            bind: false,
            enabled: () => live.current.shown > 1,
            run: () => live.current.zoom(1),
          },
          {
            id: 'roll-zoom-out',
            title: 'Zoom out (more bars)',
            group: g,
            words: 'zoom whole',
            keys: ['-'],
            bind: false,
            enabled: () => live.current.shown < live.current.bars,
            run: () => live.current.zoom(-1),
          },
          {
            id: 'roll-taller',
            title: 'Taller rows',
            group: g,
            words: 'zoom vertical height',
            keys: ['Shift+='],
            bind: false,
            run: () => live.current.zoomRows(1),
          },
          {
            id: 'roll-shorter',
            title: 'Shorter rows',
            group: g,
            words: 'zoom vertical height',
            keys: ['Shift+-'],
            bind: false,
            run: () => live.current.zoomRows(-1),
          },
          { id: 'roll-none', title: 'Stop choosing notes', group: g, keys: ['Esc'], bind: false, searchable: false },
          ...(
            [
              ['chop', 'Chop notes into steps', 'chop slice cut stutter split grid'],
              ['split', 'Split notes into equal parts', 'split halves cut divide'],
              ['flam', 'Flam: a grace note before each', 'flam grace double drag'],
              ['randomize', 'Randomize velocity and timing', 'random velocity timing loose vary humanize'],
              ['reverse', 'Reverse notes', 'reverse backwards retrograde flip'],
              ...(r.drums
                ? []
                : [
                    ['legato', 'Legato: each note to the next', 'legato connect tie sustain lengthen'],
                    ['strum', 'Strum chords', 'strum guitar spread arpeggio roll'],
                    ['invert', 'Invert notes (upside down)', 'invert flip mirror upside'],
                  ]),
            ] as [Parameters<typeof noteTool>[0], string, string][]
          ).map(([id, title, words]) => ({
            id: `roll-${id}`,
            title: `${title} (chosen, or all)`,
            group: g,
            words: `note tools ${words}`,
            enabled: () => live.current.notes > 0,
            run: () => live.current.act.tool(id),
          })),
        ];
      }),
    [],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (document.querySelector('.scrim')) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const run = (fn: () => void) => {
        e.preventDefault();
        fn();
      };
      if (mod && !e.altKey) {
        if (k === 'a') run(act.all);
        else if (k === 'c' && count) run(act.copy);
        else if (k === 'x' && count) run(act.cut);
        else if (k === 'v' && clipboard) run(act.paste);
        else if (k === 'd' && count) run(act.duplicate);
        return;
      }
      if (e.altKey) return;
      // Zoom: = and − across (bars), with Shift the rows' height.
      if (e.code === 'Equal' || e.code === 'NumpadAdd') return run(() => (e.shiftKey ? zoomRows(1) : zoom(1)));
      if (e.code === 'Minus' || e.code === 'NumpadSubtract') return run(() => (e.shiftKey ? zoomRows(-1) : zoom(-1)));
      if ((e.key === 'Delete' || e.key === 'Backspace') && count) run(act.remove);
      else if (e.key === 'Escape' && pop) run(() => setPop(null));
      else if (e.key === 'Escape' && (count || selectMode)) run(act.none);
      else if (e.key === 'ArrowUp' && count) run(() => act.transpose(e.shiftKey ? 12 : 1));
      else if (e.key === 'ArrowDown' && count) run(() => act.transpose(e.shiftKey ? -12 : -1));
      else if (e.key === 'ArrowLeft' && count) run(() => act.nudge(-(e.shiftKey ? beat : step)));
      else if (e.key === 'ArrowRight' && count) run(() => act.nudge(e.shiftKey ? beat : step));
      else if (k === 'q' && count && !e.shiftKey) run(act.quantize);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---- Drawing --------------------------------------------------------------

  useFrames(pos.state !== 'stopped' || drag.current !== null, () => {
    drawVelocity();
    const g = context(ref.current, w, h);
    if (!g) return;
    g.fillStyle = '#1d1d21';
    g.fillRect(0, 0, w, h);
    const firstRow = Math.max(0, Math.floor(scroll / rowH));
    const last = Math.min(rows.length - 1, Math.ceil((scroll + h) / rowH));
    // Rows.
    for (let r = firstRow; r <= last; r++) {
      const p = rows[r]!;
      const ry = y(r);
      g.fillStyle = !drums && isBlack(p) ? '#1a1a1d' : r % 2 && drums ? '#212126' : '#232328';
      // Scale lock: the scale's rows lighter, the others darker, the key's root a shade warmer.
      if (lock) g.fillStyle = inScale(p, lock.root, lock.scale) ? ((p - lock.root) % 12 === 0 ? '#2e2a31' : '#27272d') : '#18181b';
      g.fillRect(keysW, ry, gridW, rowH);
      g.fillStyle = '#2b2b31';
      g.fillRect(keysW, ry + rowH - 1, gridW, 1);
      // Keys / names.
      g.fillStyle = drums ? '#2a2a2f' : isBlack(p) ? '#2a2a2f' : '#d9d9dc';
      g.fillRect(0, ry, keysW - 1, rowH - 1);
      if (drums || p % 12 === 0 || rowH >= 16) {
        g.fillStyle = drums || isBlack(p) ? '#c9c9cf' : '#38383e';
        g.font = '11px "Inter Variable", system-ui';
        g.textBaseline = 'middle';
        // A key set to another kit's sound (an FX from the library, the 808's kick) is named for that sound.
        const own = drums ? soundAt(track, p) : null;
        const layers = drums ? layersOf(track, p).length : 0;
        g.fillText(own ? `${kitKeyName(own.voice, own.pitch)}${layers ? ` +${layers}` : ''}` : pitchName(p), 6, ry + rowH / 2, keysW - 10);
      }
    }
    gridLines(g, h);
    // Ghost notes: the other parts chosen, faint, behind this part's.
    for (const gt of ghostList) {
      g.fillStyle = PART_COLOR[gt.part];
      g.globalAlpha = 0.24;
      for (const n of sec.notes[gt.id] ?? []) {
        const r = rowOf(n.pitch);
        if (r < 0 || r < firstRow - 1 || r > last + 1 || n.start + n.length < from || n.start > from + span) continue;
        const nx = x(n.start);
        g.fillRect(nx, y(r) + 2, Math.max(3, x(n.start + n.length) - nx) - 1, rowH - 5);
      }
    }
    g.globalAlpha = 1;
    // Notes.
    const color = PART_COLOR[track.part];
    for (const n of notes) {
      const r = rowOf(n.pitch);
      if (r < firstRow - 1 || r > last + 1 || n.start + n.length < from || n.start > from + span) continue;
      const nx = x(n.start);
      const nw = Math.max(3, x(n.start + n.length) - nx);
      const ny = y(r) + 1;
      g.globalAlpha = 0.45 + (n.velocity / 127) * 0.55;
      g.fillStyle = color;
      g.fillRect(nx, ny, nw - 1, rowH - 3);
      g.globalAlpha = 1;
      if (chosen.has(n.id)) {
        g.strokeStyle = '#ffffff';
        g.lineWidth = 1.5;
        g.strokeRect(nx + 0.75, ny + 0.75, nw - 2.5, rowH - 4.5);
      }
    }
    // A generator's notes, or where the notes play in the step order: outlined over the grid.
    const outline = pop === 'order' ? (reorders(track.order) ? playedNotes(style!, track, notes) : null) : genNotes;
    if (outline) {
      g.strokeStyle = '#ececef';
      g.lineWidth = 1;
      g.setLineDash([3, 2]);
      for (const n of outline) {
        const r = rowOf(n.pitch);
        if (r < 0 || r < firstRow - 1 || r > last + 1 || n.start + n.length < from || n.start > from + span) continue;
        const nx = x(n.start);
        const nw = Math.max(4, x(n.start + n.length) - nx);
        g.strokeRect(Math.round(nx) + 0.5, Math.round(y(r)) + 1.5, Math.max(3, Math.round(nw) - 2), rowH - 4);
      }
      g.setLineDash([]);
    }
    // Glides: a line from each note into the note it slides to, over the slide's time.
    if (chains.length) {
      const msTicks = (ms: number) => ms / 1000 / tickSeconds(style!.tempo);
      g.strokeStyle = 'rgba(236, 236, 239, 0.75)';
      g.lineWidth = 1.5;
      for (const c of chains) {
        if (!c.steps) continue;
        let prev = c.pitch;
        for (const st of c.steps) {
          const r0 = rowOf(prev);
          const r1 = rowOf(st.pitch);
          prev = st.pitch;
          if (r0 < 0 || r1 < 0 || st.start + msTicks(st.ms) < from || st.start > from + span) continue;
          const x0 = x(st.start);
          const x1 = Math.max(x0 + 3, x(st.start + msTicks(st.ms)));
          g.beginPath();
          g.moveTo(x0, y(r0) + rowH / 2);
          g.lineTo(x1, y(r1) + rowH / 2);
          g.stroke();
        }
      }
    }
    const d = drag.current;
    if (d?.kind === 'box') {
      g.fillStyle = 'rgba(222, 106, 168, 0.08)';
      g.fillRect(Math.min(d.x0, d.x1), Math.min(d.y0, d.y1), Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0));
      g.strokeStyle = '#de6aa8';
      g.lineWidth = 1;
      g.strokeRect(Math.min(d.x0, d.x1) + 0.5, Math.min(d.y0, d.y1) + 0.5, Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0));
    }
    // More rows than fit: a scroll bar on the right shows where the view is.
    const total = rows.length * rowH;
    if (total > h + 4) {
      const thumb = Math.max(24, (h / total) * h);
      const top = (scroll / Math.max(1, total - h)) * (h - thumb);
      g.fillStyle = 'rgba(236, 236, 239, 0.28)';
      g.fillRect(w - 5, Math.min(h - thumb, Math.max(0, top)), 4, thumb);
    }
    // Playhead.
    const p = transport.position();
    if (p.state === 'playing' && p.section === ui.section) {
      // A page at a time: turn the page with the music (not while editing).
      if (shown < sec.bars && !drag.current) {
        const playing = Math.floor(p.tick / bar);
        if (playing < first || playing >= first + shown) setPage(Math.min(playing, sec.bars - shown));
      }
      if (p.tick >= from && p.tick <= from + span) {
        g.fillStyle = '#ececef';
        g.fillRect(Math.round(x(p.tick)), 0, 1, h);
      }
    }
  });

  function gridLines(g: CanvasRenderingContext2D, height: number) {
    const stepT = ui.grid > 0 && (ui.grid / span) * gridW > 6 ? ui.grid : beat;
    for (let t = from; t <= from + span + 1; t += stepT) {
      g.fillStyle = t % bar === 0 ? '#4a4a52' : t % beat === 0 ? '#34343b' : '#2a2a30';
      g.fillRect(Math.round(x(t)), 0, 1, height);
    }
  }

  /** Room for the velocity bars: the lane's height less a little padding. */
  const velTop = 6;
  const velRange = Math.max(1, vel.h - velTop - 4);
  const velY = (v: number) => vel.h - 4 - (v / 127) * velRange;
  const velAt = (py: number) => Math.max(1, Math.min(127, Math.round(((vel.h - 4 - py) / velRange) * 127)));
  const velShown = useRef<number | null>(null);

  function drawVelocity() {
    const g = context(velRef.current, vel.w, vel.h);
    if (!g) return;
    g.fillStyle = '#1d1d21';
    g.fillRect(0, 0, vel.w, vel.h);
    g.fillStyle = '#26262b';
    g.fillRect(0, 0, keysW - 1, vel.h);
    g.fillStyle = '#c9c9cf';
    g.font = '11px "Inter Variable", system-ui';
    g.textBaseline = 'middle';
    g.fillText('Velocity', 6, 12, keysW - 10);
    if (velShown.current !== null) {
      g.font = '600 13px "Inter Variable", system-ui';
      g.fillStyle = '#ececef';
      g.fillText(String(velShown.current), 6, 30, keysW - 10);
    }
    gridLines(g, vel.h);
    // Half and full: faint guides.
    g.fillStyle = '#2b2b31';
    g.fillRect(keysW, Math.round(velY(64)), vel.w - keysW, 1);
    g.fillRect(keysW, Math.round(velY(127)), vel.w - keysW, 1);
    const color = PART_COLOR[track.part];
    const barW = touch ? 6 : 4;
    // Chosen notes last, so they show over the others on the same tick.
    const order = [...notes].sort((a, b) => Number(chosen.has(a.id)) - Number(chosen.has(b.id)));
    for (const n of order) {
      if (n.start < from || n.start > from + span) continue;
      const nx = Math.round(x(n.start));
      const top = velY(n.velocity);
      const on = chosen.has(n.id);
      g.globalAlpha = count && !on ? 0.4 : 1;
      g.fillStyle = color;
      g.fillRect(nx, top, barW, vel.h - 4 - top);
      g.fillStyle = on ? '#ffffff' : color;
      g.fillRect(nx - 1, top - 1, barW + 2, 3);
    }
    g.globalAlpha = 1;
  }

  // ---- The editor's pointer -------------------------------------------------

  const hitNote = (px: number, py: number): { note: Note; edge: boolean } | null => {
    const r = rowAt(py);
    for (let i = notes.length - 1; i >= 0; i--) {
      const n = notes[i]!;
      if (rowOf(n.pitch) !== r) continue;
      const nx = x(n.start);
      // A drum hit counts as its whole grid square (it is drawn short, as it sounds).
      const nx2 = Math.max(nx + 3, x(n.start + (drums ? Math.max(n.length, ui.grid || 120) : n.length)), drums ? nx + 14 : 0);
      if (px >= nx && px <= nx2) return { note: n, edge: !drums && px >= nx2 - EDGE };
    }
    return null;
  };

  const local = (e: React.PointerEvent | React.MouseEvent, el: HTMLElement | null = ref.current) => {
    const r = el!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };

  const preview = (pitch: number, velocity: number) => {
    void transport.start().then((engine) => {
      const ctx = transport.ctx!;
      // A drum key with its own sound and layers is heard as it plays.
      playKey(engine, track, pitch, velocity, ctx.currentTime, 0.25);
    });
  };

  // A finger on the names or keys: scroll when it moves, play the row when it taps.
  const scrolling = useRef<{ y: number; from: number; moved: boolean } | null>(null);
  // A tap on a note: removes it (or, choosing notes, chooses it or lets it go).
  const tapped = useRef<{ id: string; x: number; y: number; toggle: boolean } | null>(null);
  // A tap on an empty spot while choosing notes: lets them go.
  const tappedEmpty = useRef<{ x: number; y: number } | null>(null);
  const hold = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const maxScroll = Math.max(0, rows.length * rowH - h + 4);

  const startBox = (px: number, py: number, base: Set<string>) => {
    drag.current = { kind: 'box', x0: px, y0: py, x1: px, y1: py, base };
  };

  const onDown = (e: React.PointerEvent) => {
    if (e.button === 2) return;
    const [px, py] = local(e);
    ref.current!.setPointerCapture(e.pointerId);
    const finger = e.pointerType !== 'mouse';
    setPop(null);
    if (px < keysW) {
      if (finger) {
        scrolling.current = { y: py, from: scroll, moved: false };
        return;
      }
      const p = rows[rowAt(py)];
      if (p !== undefined) preview(p, 100);
      return;
    }
    tapped.current = null;
    tappedEmpty.current = null;
    clearTimeout(hold.current);
    if (drums && painting && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      // Painting a roll: from this step of the row, as far as the drag goes.
      const pitch = rows[rowAt(py)];
      if (pitch === undefined) return;
      const start = snapDown(Math.max(0, Math.min(len - 1, tAt(px))));
      const key = `roll-${newId()}`;
      const orig = notes;
      drag.current = { kind: 'roll', pitch, from: start, orig, key };
      const r = paintRoll(orig, pitch, start, start + rollTicks(rollSettings().rate), rollSettings(), len);
      write(() => r.notes, key);
      setSel(new Set());
      preview(pitch, r.notes.find((n) => n.id === r.ids[0])?.velocity ?? 100);
      return;
    }
    const choosing = selectMode;
    const hit = hitNote(px, py);
    if (hit) {
      if (choosing && !hit.edge) {
        // Choosing: a tap chooses the note or lets it go; a drag moves the chosen notes (this one too).
        tapped.current = { id: hit.note.id, x: px, y: py, toggle: true };
        const ids = new Set(chosen);
        ids.add(hit.note.id);
        drag.current = { kind: 'move', ids, fromTick: tAt(px), fromRow: rowAt(py), orig: notes.filter((n) => ids.has(n.id)), key: `move-${newId()}` };
        repaint((n) => n + 1);
        return;
      }
      // A tap (or, for drums, a click) on a note that does not move removes it.
      if (!hit.edge && (finger || drums) && !e.shiftKey) tapped.current = { id: hit.note.id, x: px, y: py, toggle: false };
      if (hit.edge) {
        drag.current = { kind: 'size', id: hit.note.id, orig: hit.note };
        setSel(new Set([hit.note.id]));
      } else {
        let ids: Set<string>;
        if (e.shiftKey) {
          ids = new Set(chosen);
          if (ids.has(hit.note.id)) ids.delete(hit.note.id);
          else ids.add(hit.note.id);
        } else ids = chosen.has(hit.note.id) ? new Set(chosen) : new Set([hit.note.id]);
        setSel(ids);
        drag.current = { kind: 'move', ids, fromTick: tAt(px), fromRow: rowAt(py), orig: notes.filter((n) => ids.has(n.id)), key: `move-${newId()}` };
        preview(hit.note.pitch, hit.note.velocity);
        if (finger) {
          // Press and hold: choose this note and start choosing.
          const id = hit.note.id;
          hold.current = setTimeout(() => {
            if (tapped.current?.id !== id) return;
            tapped.current = null;
            drag.current = null;
            setSelectMode(true);
            setSel(new Set([...(count > 1 ? chosen : []), id]));
            navigator.vibrate?.(15);
          }, HOLD_MS);
        }
      }
      repaint((n) => n + 1);
      return;
    }
    if (choosing || e.shiftKey || e.ctrlKey || e.metaKey) {
      if (choosing && !e.shiftKey) tappedEmpty.current = { x: px, y: py };
      startBox(px, py, e.shiftKey ? new Set(chosen) : new Set());
      return;
    }
    // Several notes chosen: a click on an empty spot only lets them go.
    if (count > 1) {
      setSel(new Set());
      return;
    }
    const row = rows[rowAt(py)];
    if (row === undefined) return;
    const pitch = drums ? row : toScale(row);
    const start = snapDown(Math.max(0, Math.min(len - 1, tAt(px))));
    // Never two drum hits on the same spot.
    if (drums && notes.some((n) => n.pitch === pitch && n.start === start)) return;
    const note: Note = { id: newId('n'), pitch, start, length: Math.min(lastLen, len - start), velocity: 100 };
    // The new note and the drag that sizes it are one undo step.
    write((ns) => [...ns, note], noteMerge(note.id));
    setSel(new Set([note.id]));
    drag.current = { kind: 'new', id: note.id, start };
    preview(pitch, 100);
  };

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    const [px, py] = local(e);
    const sc = scrolling.current;
    if (sc) {
      if (Math.abs(py - sc.y) > 6) sc.moved = true;
      if (sc.moved) setScroll(Math.max(0, Math.min(maxScroll, sc.from - (py - sc.y))));
      return;
    }
    const tp = tapped.current ?? tappedEmpty.current;
    if (tp && Math.hypot(px - tp.x, py - tp.y) < 8) return;
    tapped.current = null;
    tappedEmpty.current = null;
    clearTimeout(hold.current);
    if (!d) {
      const hit = px > keysW ? hitNote(px, py) : null;
      ref.current!.style.cursor = drums && painting && px > keysW ? 'crosshair' : hit?.edge ? 'ew-resize' : hit ? 'grab' : selectMode ? 'crosshair' : 'default';
      return;
    }
    if (d.kind === 'box') {
      d.x1 = px;
      d.y1 = py;
      // Rows run high to low: the box's top row is its highest pitch (drums: by row).
      const r0 = Math.max(0, rowAt(Math.min(d.y0, d.y1)));
      const r1 = Math.min(rows.length - 1, rowAt(Math.max(d.y0, d.y1)));
      const inRows = new Set(rows.slice(r0, r1 + 1));
      const boxed = notesInBox(
        notes.filter((n) => inRows.has(n.pitch)),
        tAt(d.x0),
        tAt(d.x1),
        0,
        127,
      );
      setSel(new Set([...d.base, ...boxed]));
      return;
    }
    if (d.kind === 'roll') {
      const r = rollSettings();
      const step = rollTicks(r.rate);
      const t = tAt(px);
      // Right: up to the step the pointer is in; left: back from the first step.
      const a = t < d.from ? d.from - Math.ceil((d.from - t) / step) * step : d.from;
      const b = t < d.from ? d.from + step : d.from + Math.max(1, Math.ceil((t - d.from) / step)) * step;
      const made = paintRoll(d.orig, d.pitch, a, b, r, len);
      write(() => made.notes, d.key);
      return;
    }
    if (d.kind === 'new' || d.kind === 'size') {
      const start = d.kind === 'new' ? d.start : d.orig.start;
      const id = d.kind === 'new' ? d.id : d.orig.id;
      const end = Math.max(start + Math.max(1, ui.grid || 30), snap(tAt(px)));
      const length = Math.min(len - start, end - start);
      setLastLen(length);
      write((ns) => ns.map((n) => (n.id === id ? { ...n, length } : n)), noteMerge(id));
      return;
    }
    // Move the chosen notes as a block, on the grid, from where they were when the drag began.
    if (!sel.size || [...d.ids].some((id) => !sel.has(id))) setSel(new Set(d.ids));
    const dt = snap(tAt(px) - d.fromTick);
    const dr = rowAt(py) - d.fromRow;
    const orig = new Map(d.orig.map((n) => [n.id, n]));
    write((ns) => {
      const base = ns.map((n) => orig.get(n.id) ?? n);
      const moved = moveNotes(base, d.ids, dt, drums ? 0 : -dr, len);
      if (drums) return moveRows(moved, d.ids, dr, rows);
      // Scale lock with snap: moved notes land on the scale (up or down the way they went).
      return snapping && dr !== 0 ? moved.map((n) => (d.ids.has(n.id) ? { ...n, pitch: toScale(n.pitch, dr < 0 ? 'up' : 'down') } : n)) : moved;
    }, d.key);
  };

  const onUp = (e: React.PointerEvent) => {
    clearTimeout(hold.current);
    const sc = scrolling.current;
    scrolling.current = null;
    if (sc && !sc.moved && e.type === 'pointerup') {
      const p = rows[rowAt(sc.y)];
      if (p !== undefined) preview(p, 100);
    }
    const tp = tapped.current;
    tapped.current = null;
    if (tp && e.type === 'pointerup') {
      if (tp.toggle) {
        const ids = new Set(chosen);
        if (ids.has(tp.id)) ids.delete(tp.id);
        else ids.add(tp.id);
        setSel(ids);
      } else {
        write((ns) => ns.filter((n) => n.id !== tp.id));
        setSel(new Set());
      }
    }
    const te = tappedEmpty.current;
    tappedEmpty.current = null;
    if (te && e.type === 'pointerup') setSel(new Set());
    drag.current = null;
    repaint((n) => n + 1);
  };

  const remove = (e: React.MouseEvent) => {
    e.preventDefault();
    const [px, py] = local(e);
    if (px < keysW) {
      // A drum's name: its sound and layers.
      const p = rows[rowAt(py)];
      if (drums && p !== undefined) {
        setKeyLayersFirst(false);
        setKeyPick(p);
      }
      return;
    }
    const hit = hitNote(px, py);
    if (hit) write((ns) => ns.filter((n) => n.id !== hit.note.id));
  };

  // ---- The velocity lane's pointer ----------------------------------------------

  const velDrag = useRef<{ key: string; lastX: number; scale?: { orig: Note[]; v0: number } } | null>(null);

  /** The notes whose bars are under ticks `t0`–`t1` (or, when none, the nearest within a finger's reach). */
  const velTargets = (px0: number, px1: number): Note[] => {
    const lo = Math.min(px0, px1);
    const hi = Math.max(px0, px1);
    const reach = touch ? 10 : 5;
    const pool = notes.filter((n) => (count ? chosen.has(n.id) : true) && n.start >= from && n.start <= from + span);
    const under = pool.filter((n) => {
      const nx = x(n.start);
      return nx >= lo - reach && nx <= hi + reach;
    });
    if (under.length || lo !== hi) return under;
    let best: Note | null = null;
    let bestD = touch ? 24 : 14;
    for (const n of pool) {
      const dist = Math.abs(x(n.start) - lo);
      if (dist < bestD) {
        best = n;
        bestD = dist;
      }
    }
    return best ? pool.filter((n) => n.start === best!.start) : [];
  };

  const onVelDown = (e: React.PointerEvent) => {
    if (e.button === 2) return;
    const [px, py] = local(e, velRef.current);
    if (px < keysW) return;
    velRef.current!.setPointerCapture(e.pointerId);
    setPop(null);
    const v = velAt(py);
    const targets = velTargets(px, px);
    const key = `vel-${newId()}`;
    const grabbed = targets.find((n) => chosen.has(n.id));
    if (grabbed && count > 1) {
      // One of several chosen notes: scale them all from where they were.
      velDrag.current = { key, lastX: px, scale: { orig: notes.filter((n) => chosen.has(n.id)), v0: grabbed.velocity } };
      write((ns) => scaleVelocities(ns, velDrag.current!.scale!.orig, chosen, v / grabbed.velocity), key);
    } else {
      velDrag.current = { key, lastX: px };
      if (targets.length) write((ns) => setVelocity(ns, new Set(targets.map((n) => n.id)), v), key);
    }
    velShown.current = v;
    repaint((n) => n + 1);
  };

  const onVelMove = (e: React.PointerEvent) => {
    const d = velDrag.current;
    if (!d) return;
    const [px, py] = local(e, velRef.current);
    const v = velAt(py);
    velShown.current = v;
    if (d.scale) {
      const { orig, v0 } = d.scale;
      write((ns) => scaleVelocities(ns, orig, chosen, v / v0), d.key);
    } else {
      // Sweeping across: every bar passed takes the velocity under the pointer.
      const targets = velTargets(d.lastX, px);
      if (targets.length) write((ns) => setVelocity(ns, new Set(targets.map((n) => n.id)), v), d.key);
    }
    d.lastX = px;
    repaint((n) => n + 1);
  };

  const onVelUp = () => {
    velDrag.current = null;
    velShown.current = null;
    repaint((n) => n + 1);
  };

  // ---- The tool bar ---------------------------------------------------------------

  const tool = (label: string, icon: React.ReactNode, onClick: () => void, enabled = true, keys?: string) => (
    <button className="btn rbar__btn" aria-label={label} title={keys ? `${label} (${keys})` : label} disabled={!enabled} onClick={onClick}>
      {icon}
    </button>
  );
  const mod = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? 'Cmd' : 'Ctrl';
  const editTools = (
    <>
      {tool('Copy', <E.Copy />, act.copy, count > 0, `${mod}+C`)}
      {tool('Cut', <E.Cut />, act.cut, count > 0, `${mod}+X`)}
      {!phone && tool('Paste', <E.Paste />, act.paste, hasClip, `${mod}+V`)}
      {tool('Duplicate', <E.Duplicate />, act.duplicate, count > 0, `${mod}+D`)}
      {tool('Delete', <I.Trash />, act.remove, count > 0, 'Delete')}
      <span className="rbar__sep" />
      {tool(drums ? 'Move up a row' : 'Up a semitone', <E.Up />, () => act.transpose(1), count > 0, drums ? 'Up' : 'Up; Shift+Up: an octave')}
      {tool(drums ? 'Move down a row' : 'Down a semitone', <E.Down />, () => act.transpose(-1), count > 0, drums ? 'Down' : 'Down; Shift+Down: an octave')}
      {tool('Earlier', <E.Left />, () => act.nudge(-step), count > 0, 'Left')}
      {tool('Later', <E.Right />, () => act.nudge(step), count > 0, 'Right')}
    </>
  );

  const pages =
    shown < sec.bars ? (
      <span className="rbar__pages">
        <button className="btn rbar__btn" aria-label="Earlier bars" disabled={first === 0} onClick={() => setPage(Math.max(0, first - shown))}>
          <I.ChevronLeft />
        </button>
        <span>{shown === 1 ? `Bar ${first + 1}/${sec.bars}` : `Bars ${first + 1}–${first + shown}/${sec.bars}`}</span>
        <button
          className="btn rbar__btn"
          aria-label="Later bars"
          disabled={first + shown >= sec.bars}
          onClick={() => setPage(Math.min(sec.bars - shown, first + shown))}
        >
          <I.ChevronRight />
        </button>
      </span>
    ) : null;

  // The chord of the chosen notes, or (playing this section) of what sounds under the playhead, spelled in Scale lock's key.
  let chord: { name: string; what: string } | null = null;
  if (!drums) {
    const key = nameKey(style!.scale ? { root: style!.scale.root, scale: style!.scale.scale } : null);
    if (count >= 2) {
      const name = nameOfPitches(
        notes.filter((n) => chosen.has(n.id)).map((n) => n.pitch),
        key,
      );
      if (name) chord = { name, what: 'The chord of the chosen notes' };
    } else if (pos.state === 'playing' && pos.section === ui.section) {
      const at = pos.tick;
      const own = nameOfPitches(pitchesAt(playedNotes(style!, track, notes), at), key);
      const solo = style!.tracks.some((t) => t.solo);
      const heard = style!.tracks.filter((t) => !t.part.startsWith('rhythm') && !t.mute && (!solo || t.solo));
      const all =
        own ??
        nameOfPitches(
          heard.flatMap((t) => pitchesAt(playedNotes(style!, t, sec.notes[t.id] ?? []), at)),
          key,
        );
      if (all) chord = { name: all, what: own ? 'The chord this part plays under the playhead' : 'The chord the parts play under the playhead' };
    }
  }
  const chordLabel = chord ? (
    <span className="rbar__chord" title={`${chord.what} (as written)`} aria-label={`Chord: ${chord.name}`}>
      {chord.name}
    </span>
  ) : null;

  const choosingBar = phone && (count > 0 || selectMode);
  const rollGlide = (
    <>
      {drums && (
        <button
          className="btn rbar__btn"
          aria-pressed={painting}
          aria-label="Drum roll"
          title={painting ? 'Painting rolls: drag along a drum’s row' : 'Drum roll: 1/8 to 1/32, straight or triplet, with a velocity ramp'}
          onClick={() => setPop(pop === 'roll' ? null : 'roll')}
        >
          <E.Roll />
        </button>
      )}
      {!drums && (
        <button
          className="btn rbar__btn"
          aria-pressed={gliding}
          aria-label="Glide"
          title="Glide: notes slide into the next (808 slides)"
          onClick={() => setPop(pop === 'glide' ? null : 'glide')}
        >
          <E.Glide />
        </button>
      )}
    </>
  );

  // The toolbar's panels (tools, roll, glide, helpers) fit the room under the
  // toolbar, or open above it when there is more room there (a tablet's short editor).
  const rbarRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = rbarRef.current;
    if (!el) return;
    const fit = () => {
      const r = el.getBoundingClientRect();
      const below = window.innerHeight - r.bottom - 8;
      const above = r.top - 8;
      const up = below < 320 && above > below;
      el.dataset.up = up ? 'true' : 'false';
      el.style.setProperty('--room', `${Math.max(160, up ? above : below)}px`);
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  });

  return (
    <div
      className="roll"
      onWheel={(e) => {
        if (e.ctrlKey) {
          setRowH((v) => Math.max(8, Math.min(32, v + (e.deltaY < 0 ? 2 : -2))));
          return;
        }
        if (shown < sec.bars && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
          if (Math.abs(e.deltaX) > 20) setPage(Math.max(0, Math.min(sec.bars - shown, first + Math.sign(e.deltaX))));
          return;
        }
        setScroll((s) => Math.max(0, Math.min(maxScroll, s + e.deltaY)));
      }}
    >
      <div className="rbar" ref={rbarRef} role="toolbar" aria-label="Edit notes" data-choosing={choosingBar}>
        {choosingBar ? (
          <>
            <button className="btn rbar__btn" aria-label="Stop choosing" title="Stop choosing (Esc)" onClick={act.none}>
              <E.Close />
            </button>
            <span className="rbar__count">{count}</span>
            {chordLabel}
            {editTools}
            {tool('More', <I.More />, () => setPop(pop === 'more' ? null : 'more'))}
          </>
        ) : (
          <>
            {pages}
            {!phone && (
              <span className="rbar__zoom">
                <button className="btn rbar__btn" aria-label="Zoom out" title="Zoom out: more bars (−)" disabled={shown >= sec.bars} onClick={() => zoom(-1)}>
                  <E.ZoomOut />
                </button>
                <button className="btn rbar__btn" aria-label="Zoom in" title="Zoom in: fewer bars (=)" disabled={shown <= 1} onClick={() => zoom(1)}>
                  <E.ZoomIn />
                </button>
              </span>
            )}
            <button
              className="btn rbar__btn"
              aria-pressed={selectMode}
              aria-label="Select"
              title="Select: taps choose notes, a drag draws a box (Shift- or Ctrl-drag does it anytime)"
              onClick={() => {
                setSelectMode(!selectMode);
                setPaintingState(false);
              }}
            >
              <E.Select />
            </button>
            {phone ? (
              <>
                {tool('Paste', <E.Paste />, act.paste, hasClip)}
                {rollGlide}
                {tool(
                  'Select all',
                  <E.SelectAll />,
                  () => {
                    act.all();
                    setSelectMode(true);
                  },
                  notes.length > 0,
                )}
              </>
            ) : (
              <>
                {tool('Select all', <E.SelectAll />, act.all, notes.length > 0, `${mod}+A`)}
                <span className="rbar__sep" />
                {editTools}
                <span className="rbar__sep" />
                {tool('Quantize', <E.Quantize />, () => setPop(pop === 'quantize' ? null : 'quantize'), count > 0, 'Q applies the last settings')}
                {tool('Humanize', <E.Humanize />, () => setPop(pop === 'humanize' ? null : 'humanize'), count > 0)}
                <span className="rbar__sep" />
                {rollGlide}
                {!drums && tool('Arpeggiate', <ArpIcon />, () => setPop(pop === 'arp' ? null : 'arp'), count > 0)}
                {!drums && (
                  <button
                    className="btn rbar__btn"
                    aria-pressed={!!lock}
                    aria-label="Scale lock"
                    title={lock ? 'Scale lock is on: key and scale' : 'Scale lock: a key and scale for the editor and the piano'}
                    onClick={() => setPop(pop === 'scale' ? null : 'scale')}
                  >
                    <ScaleIcon />
                  </button>
                )}
                <button
                  className="btn rbar__btn"
                  aria-pressed={grooveFor(style!, track) !== null}
                  aria-label="Groove"
                  title="Groove and swing"
                  onClick={() => setPop(pop === 'groove' ? null : 'groove')}
                >
                  <GrooveIcon />
                </button>
                <span className="rbar__sep" />
                {tool(
                  'Note tools: chop, legato, strum, flam, randomize, scale run, invert, reverse',
                  <ToolsIcon />,
                  () => setPop(pop === 'tools' ? null : 'tools'),
                  notes.length > 0 || !drums,
                )}
                <button
                  className="btn rbar__btn"
                  aria-pressed={ghosts.on}
                  aria-label="Ghost notes"
                  title={ghosts.on ? 'Ghost notes are on: other parts show faintly' : 'Ghost notes: show other parts faintly'}
                  onClick={() => setPop(pop === 'ghosts' ? null : 'ghosts')}
                >
                  <GhostIcon />
                </button>
                <button
                  className="btn rbar__btn"
                  aria-pressed={pop === 'generate'}
                  aria-label="Generate"
                  title={drums ? 'Generate a Euclidean rhythm on a drum' : 'Generate: Euclidean rhythms and chord shapes'}
                  onClick={() => setPop(pop === 'generate' ? null : 'generate')}
                >
                  <GenerateIcon />
                </button>
                <button
                  className="btn rbar__btn"
                  aria-pressed={reorders(track.order)}
                  aria-label="Step order"
                  title={reorders(track.order) ? 'Step order is on: the steps play out of order' : 'Step order: reverse, ping-pong, shuffle, wander, random'}
                  onClick={() => setPop(pop === 'order' ? null : 'order')}
                >
                  <OrderIcon />
                </button>
                {count > 0 && <span className="rbar__count">{count} chosen</span>}
                {chordLabel}
              </>
            )}
            <span className="bar__grow" />
            <button
              className="btn rbar__btn"
              aria-pressed={velOpen}
              aria-label="Velocity lane"
              title={velOpen ? 'Hide the velocity lane' : 'Show the velocity lane'}
              onClick={() => setVelOpen(!velOpen)}
            >
              <E.Velocity />
            </button>
            <button
              className="btn rbar__btn"
              aria-pressed={autoOpen}
              aria-label="Automation lane"
              title={autoOpen ? 'Hide the automation lane' : 'Show the automation lane (volume, pan, filters, reverb, macros, effects)'}
              onClick={() => setAutoOpen(!autoOpen)}
            >
              <E.Automation />
            </button>
          </>
        )}
        {pop === 'more' && (
          <div className="menu rbar__menu" role="menu">
            <button
              role="menuitem"
              disabled={!hasClip}
              onClick={() => {
                setPop(null);
                act.paste();
              }}
            >
              Paste
            </button>
            {!drums && (
              <>
                <button
                  role="menuitem"
                  disabled={!count}
                  onClick={() => {
                    setPop(null);
                    act.transpose(12);
                  }}
                >
                  Up an octave
                </button>
                <button
                  role="menuitem"
                  disabled={!count}
                  onClick={() => {
                    setPop(null);
                    act.transpose(-12);
                  }}
                >
                  Down an octave
                </button>
              </>
            )}
            <button role="menuitem" disabled={!count} onClick={() => setPop('quantize')}>
              Quantize…
            </button>
            <button role="menuitem" disabled={!count} onClick={() => setPop('humanize')}>
              Humanize…
            </button>
            {drums ? (
              <button role="menuitem" onClick={() => setPop('roll')}>
                Drum roll…
              </button>
            ) : (
              <button role="menuitem" onClick={() => setPop('glide')}>
                Glide…
              </button>
            )}
            {!drums && (
              <button role="menuitem" disabled={!count} onClick={() => setPop('arp')}>
                Arpeggiate…
              </button>
            )}
            {!drums && (
              <button role="menuitem" onClick={() => setPop('scale')}>
                Scale lock…
              </button>
            )}
            <button role="menuitem" onClick={() => setPop('groove')}>
              Groove…
            </button>
            <button role="menuitem" onClick={() => setPop('tools')}>
              Note tools…
            </button>
            <button role="menuitem" onClick={() => setPop('ghosts')}>
              Ghost notes…
            </button>
            <button role="menuitem" onClick={() => setPop('generate')}>
              {drums ? 'Rhythm generator…' : 'Generate rhythm or chords…'}
            </button>
            <button role="menuitem" onClick={() => setPop('order')}>
              Step order…
            </button>
            <button
              role="menuitem"
              onClick={() => {
                setPop(null);
                act.all();
              }}
            >
              Select all
            </button>
            <button
              role="menuitem"
              onClick={() => {
                setPop(null);
                setVelOpen(!velOpen);
              }}
            >
              {velOpen ? 'Hide velocity' : 'Show velocity'}
            </button>
            <button
              role="menuitem"
              onClick={() => {
                setPop(null);
                setAutoOpen(!autoOpen);
              }}
            >
              {autoOpen ? 'Hide automation' : 'Show automation'}
            </button>
          </div>
        )}
        {pop === 'arp' && !drums && (
          <ArpPanel
            track={track}
            count={count}
            onClose={() => setPop(null)}
            onApply={() => {
              act.arpeggiate();
              setPop(null);
            }}
          />
        )}
        {pop === 'scale' && !drums && <ScalePanel style={style!} count={count} onFit={act.fitScale} onClose={() => setPop(null)} />}
        {pop === 'groove' && <GroovePanel style={style!} track={track} onClose={() => setPop(null)} />}
        {pop === 'tools' && (
          <NoteToolsPanel
            style={style!}
            drums={drums}
            notes={notes}
            chosen={chosen}
            len={len}
            view={{ from, to: Math.min(len, from + span) }}
            scale={lock ? { root: lock.root, scale: lock.scale } : null}
            apply={applyTool}
            onClose={() => setPop(null)}
          />
        )}
        {pop === 'generate' && (
          <GeneratePanel
            style={style!}
            section={ui.section}
            track={track}
            drums={drums}
            notes={notes}
            chosen={chosen}
            len={len}
            view={{ from, to: Math.min(len, from + span) }}
            rows={rows}
            onPreview={setGenNotes}
            apply={applyTool}
            onClose={() => setPop(null)}
            tab={genTab}
            setTab={setGenTab}
          />
        )}
        {pop === 'order' && <StepOrderPanel track={track} onClose={() => setPop(null)} />}
        {pop === 'ghosts' && <GhostPanel style={style!} track={track} ghosts={ghosts} setGhosts={setGhosts} onClose={() => setPop(null)} />}
        {pop === 'roll' && drums && (
          <RollPanel
            painting={painting}
            setPainting={setPainting}
            count={count}
            onRollChosen={() => {
              act.rollChosen();
              setPop(null);
            }}
            onClose={() => setPop(null)}
          />
        )}
        {pop === 'glide' && !drums && (
          <GlidePanel
            track={track}
            count={count}
            slid={notes.filter((n) => chosen.has(n.id) && (n.slide ?? 0) > 0).length}
            onSlide={act.slide}
            onClose={() => setPop(null)}
          />
        )}
        {(pop === 'quantize' || pop === 'humanize') && (
          <ToolPanel
            kind={pop}
            grid={ui.grid}
            count={count}
            onClose={() => setPop(null)}
            onApply={() => {
              if (pop === 'quantize') act.quantize();
              else act.humanize();
            }}
          />
        )}
      </div>
      <div className="roll__area">
        <canvas
          ref={ref}
          tabIndex={0}
          aria-label={drums ? 'Drum editor' : 'Note editor'}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onDoubleClick={remove}
          onContextMenu={remove}
        />
      </div>
      {/* Kept in the page when hidden, so its size is known again when shown. */}
      <div className="roll__vel" hidden={!velOpen}>
        <canvas
          ref={velRef}
          aria-label="Velocity of each note"
          onPointerDown={onVelDown}
          onPointerMove={onVelMove}
          onPointerUp={onVelUp}
          onPointerCancel={onVelUp}
          onContextMenu={(e) => e.preventDefault()}
        />
      </div>
      {autoOpen && <AutomationLane track={track} keysW={keysW} from={from} span={span} />}
      {keyPick !== null && <KeySoundPicker track={track} pitch={keyPick} layersFirst={keyLayers} onClose={() => setKeyPick(null)} />}
    </div>
  );
}

/** Quantize or humanize the chosen notes: the amounts, then Apply (one undo step each time). */
function ToolPanel({
  kind,
  grid,
  count,
  onApply,
  onClose,
}: {
  kind: 'quantize' | 'humanize';
  grid: number;
  count: number;
  onApply: () => void;
  onClose: () => void;
}) {
  const [, redraw] = useState(0);
  const set = (patch: Partial<typeof tools>) => {
    Object.assign(tools, patch);
    redraw((n) => n + 1);
  };
  // Until a size is chosen, quantize to the editor's grid.
  if (!tools.size) tools.size = sizeForGrid(grid);
  return (
    <div className="rbar__panel" role="dialog" aria-label={kind === 'quantize' ? 'Quantize' : 'Humanize'}>
      {kind === 'quantize' ? (
        <>
          <label className="rbar__row">
            <span>Grid</span>
            <select className="input" value={tools.size} onChange={(e) => set({ size: e.target.value })}>
              {QUANTIZE_SIZES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <label className="rbar__row">
            <span>Strength</span>
            <input type="range" min={0} max={100} step={5} value={tools.strength} onChange={(e) => set({ strength: Number(e.target.value) })} />
            <output>{tools.strength}%</output>
          </label>
        </>
      ) : (
        <>
          <label className="rbar__row">
            <span>Timing ±</span>
            <input type="range" min={0} max={40} step={1} value={tools.timingMs} onChange={(e) => set({ timingMs: Number(e.target.value) })} />
            <output>{tools.timingMs} ms</output>
          </label>
          <label className="rbar__row">
            <span>Velocity ±</span>
            <input type="range" min={0} max={40} step={1} value={tools.velocity} onChange={(e) => set({ velocity: Number(e.target.value) })} />
            <output>{tools.velocity}</output>
          </label>
        </>
      )}
      <div className="rbar__actions">
        <span className="hint">
          {count} {count === 1 ? 'note' : 'notes'}
        </span>
        <button className="btn" onClick={onClose}>
          Close
        </button>
        <button className="btn btn--primary" disabled={!count} onClick={onApply}>
          {kind === 'quantize' ? 'Quantize' : 'Humanize'}
        </button>
      </div>
    </div>
  );
}
