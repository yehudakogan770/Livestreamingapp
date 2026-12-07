// Picture smarts, offline, on the operator's computer: taking the background
// away without a green screen (a person "mask"), and auto-framing (a wide
// camera that zooms in on and follows the people in it). The models are
// bundled with Lumora (public/models) and load the first time they're used.
//
// Safety first: if the models can't load or a frame fails, the picture is
// simply shown as it is. Nothing here may ever stop the show.

import type { ThreadIn, ThreadOut, VisionKind } from './visionThreadWire';
import type { AutoFrame } from './types/AutoFrame';
import type { Background } from './types/Background';
import { isLean } from './loadGuard';

/** A person found in the picture: a box in 0 – 1 of the picture's size. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where the shot is: its center (0 – 1) and how far it is zoomed in (1: the whole picture). */
export interface Shot {
  cx: number;
  cy: number;
  zoom: number;
}

export const WIDE: Shot = { cx: 0.5, cy: 0.5, zoom: 1 };

/**
 * How far a camera can zoom in and stay sharp: as many times as it has more
 * pixels than the picture it goes into (a 4K camera in a 1080p stream: 2×),
 * with a little allowance nobody can see. Without "keep it sharp": up to 3×.
 */
export function maxZoom(cameraWidth: number, outputWidth: number, keepSharp: boolean): number {
  if (!keepSharp) return 3;
  if (!cameraWidth || !outputWidth) return 1;
  return Math.min(3, Math.max(1, (cameraWidth / outputWidth) * 1.15));
}

/** The part of the picture to frame (everyone, or the main person), tight shots keeping the top (head and shoulders). */
export function subject(people: Box[], f: Pick<AutoFrame, 'who' | 'tightness'>): (Box & { pad: number }) | null {
  if (people.length === 0) return null;
  let b: Box;
  if (f.who === 'main') {
    b = people.reduce((a, p) => (p.w * p.h > a.w * a.h ? p : a));
  } else {
    const x0 = Math.min(...people.map((p) => p.x));
    const y0 = Math.min(...people.map((p) => p.y));
    const x1 = Math.max(...people.map((p) => p.x + p.w));
    const y1 = Math.max(...people.map((p) => p.y + p.h));
    b = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  const t = Math.min(1, Math.max(0, f.tightness));
  // Tight shots keep the top of the person (head and shoulders), not the feet.
  const keep = t > 0.5 ? 1 - (t - 0.5) * 1.1 : 1;
  // Room around them: generous when loose, close when tight.
  return { ...b, h: b.h * keep, pad: 1.6 - 0.45 * t };
}

/** How many times closer the shot should be to frame the subject well (below 1: wider). */
export const wantedZoom = (b: Box & { pad: number }) => Math.min(1 / (b.w * b.pad), 1 / (b.h * b.pad));

/** The shot that frames the people found, as the settings ask. */
export function frameFor(people: Box[], f: Pick<AutoFrame, 'who' | 'tightness'>, limit: number): Shot {
  const b = subject(people, f);
  if (!b) return WIDE;
  const zoom = Math.min(limit, Math.max(1, wantedZoom(b)));
  const half = 0.5 / zoom;
  const clampC = (c: number) => Math.min(1 - half, Math.max(half, c));
  return { cx: clampC(b.x + b.w / 2), cy: clampC(b.y + b.h / 2), zoom };
}

/** Move the shot a step toward where it should be: calm, never jumpy. */
export function stepShot(cur: Shot, target: Shot, speed: number, dtMs: number): Shot {
  const rate = 0.5 + Math.min(1, Math.max(0, speed)) * 3;
  const k = 1 - Math.exp((-rate * Math.min(dtMs, 200)) / 1000);
  const zoom = Math.exp(Math.log(cur.zoom) + (Math.log(target.zoom) - Math.log(cur.zoom)) * k);
  return { cx: cur.cx + (target.cx - cur.cx) * k, cy: cur.cy + (target.cy - cur.cy) * k, zoom };
}

/** A new target only when people really moved (small moves are ignored, so the shot stays still). */
export function worthMoving(target: Shot, next: Shot): boolean {
  const room = 0.06 / target.zoom;
  return Math.abs(next.cx - target.cx) > room || Math.abs(next.cy - target.cy) > room || Math.abs(Math.log(next.zoom / target.zoom)) > 0.12;
}

/** The picture processor's zoom and pan (see chroma.ts) for a shot. */
export function shotToView(s: Shot): { zoom: number; panX: number; panY: number } {
  const room = 0.5 - 0.5 / s.zoom;
  if (room < 1e-4) return { zoom: 1, panX: 0, panY: 0 };
  const clamp = (v: number) => Math.min(1, Math.max(-1, v));
  return { zoom: s.zoom, panX: clamp((s.cx - 0.5) / room), panY: clamp((s.cy - 0.5) / room) };
}

// ---------------------------------------------------------------------------
// The models (one of each, shared by every input in this window). They run on
// a thread of their own (visionThread.ts), so loading them and waiting for
// their answers never holds up drawing the show.

type Kind = VisionKind;

let failed = false;
/** Each model was asked for. */
const asked: Record<Kind, boolean> = { segmenter: false, detector: false };
/** Each model finished loading (true: done, with or without success). */
const tried: Record<Kind, boolean> = { segmenter: false, detector: false };
/** Each model runs here. */
const loaded: Record<Kind, boolean> = { segmenter: false, detector: false };

/** Who gets each answer: the InputVision that sent the frame. */
const waiting = new Map<string, InputVision>();

let worker: Worker | null = null;
function thread(): Worker | null {
  if (worker || failed) return worker;
  try {
    // A classic worker in the released app (see visionThread.ts); the developer preview can only run modules.
    worker = import.meta.env.DEV
      ? new Worker(new URL('./visionThread.ts', import.meta.url), { type: 'module' })
      : new Worker(new URL('./visionThread.ts', import.meta.url));
  } catch {
    failed = true;
    return null;
  }
  worker.onerror = () => {
    failed = true;
  };
  worker.onmessage = (e: MessageEvent<ThreadOut>) => {
    const m = e.data;
    if (m.type === 'ready') {
      tried[m.kind] = true;
      loaded[m.kind] = m.ok;
      return;
    }
    waiting.get(m.id)?.answer(m);
  };
  worker.postMessage({ type: 'init', base: document.baseURI } satisfies ThreadIn);
  return worker;
}

const send = (m: ThreadIn, transfer: Transferable[] = []) => thread()?.postMessage(m, transfer);

/**
 * Is a model ready? It is loaded (on its thread) the first time it is wanted.
 * Only the models in use are loaded: background removal alone never loads the
 * person finder, and the other way around.
 */
function ready(kind: Kind): boolean {
  if (failed) return false;
  if (!asked[kind]) {
    asked[kind] = true;
    send({ type: 'load', kind });
  }
  return loaded[kind];
}

/**
 * The safety net: when the models take too long (the computer is too busy),
 * they pause for a while and pictures show as they are, so the show stays
 * smooth. Shared by every input in this window.
 */
const BUSY_MS = 28;
const PAUSE_MS = 30_000;
let cost = 0;
let pausedUntil = 0;
/** The picture smarts are paused because the computer is too busy. */
export const visionPaused = (now = performance.now()) => now < pausedUntil;
/** Note how long one model call took; too long on average pauses them all. */
export function noteCost(ms: number, now = performance.now()): void {
  // One slow call (a new picture size, the graphics card busy for a moment)
  // never pauses them by itself: only calls that stay slow do.
  cost = cost * 0.9 + Math.min(ms, BUSY_MS * 3) * 0.1;
  if (cost > BUSY_MS) {
    pausedUntil = now + PAUSE_MS;
    cost = 0;
  }
}

type Picture = HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | ImageBitmap;

/** A person mask: how sure the model is each spot is a person, 0 – 255. */
export interface Mask {
  data: Uint8Array;
  w: number;
  h: number;
}

/**
 * One input's picture smarts: its person mask and its auto-framed shot,
 * kept up to date as frames come.
 */
/** How wide a frame the person mask and the person finder are given. */
const MASK_IN_W = 512;
const LOOK_IN_W = 640;

let made = 0;

export class InputVision {
  mask: Mask | null = null;
  shot: Shot = WIDE;
  /** The people found the last time it looked (auto-framing). */
  people: Box[] = [];
  /** When it last looked for people. */
  lookedAt = 0;
  private target: Shot = WIDE;
  private lastMask = 0;
  private lastLook = 0;
  private lastStep = 0;
  private seenAt = 0;
  private stillDone = false;
  /** A frame is with the models' thread (one of each at a time: a slow thread gets fewer, never a queue). */
  private busy: Record<'mask' | 'look', boolean> = { mask: false, look: false };
  /** What the last update asked for, used when the answers come back. */
  private want = { mask: false, look: false, w: 1, h: 1, af: null as AutoFrame | null, outW: 1920 };
  /** The next mask starts afresh (the input went back to its own background in between). */
  private fresh = true;
  /** A frame failed: this input is left alone from now on. */
  broken = false;
  /** Small copies of the frame the models look at (see `shrink`). */
  private smalls: Partial<Record<'mask' | 'look', OffscreenCanvas | HTMLCanvasElement>> = {};

  constructor(readonly id = `vision-${++made}`) {}

  /**
   * The frame made small, as a picture the models' thread can be handed. The
   * models work on small pictures anyway (the person mask at 256 wide, the
   * person finder at 320), and a small copy is quick to hand over.
   */
  private shrink(which: 'mask' | 'look', el: Picture, w: number, h: number, maxW: number): ImageBitmap | Promise<ImageBitmap> | null {
    const sw = Math.min(w, maxW);
    const sh = Math.max(1, Math.round((h * sw) / w));
    let c = this.smalls[which];
    if (!c) {
      c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(sw, sh) : document.createElement('canvas');
      this.smalls[which] = c;
    }
    if (c.width !== sw || c.height !== sh) {
      c.width = sw;
      c.height = sh;
    }
    const g = c.getContext('2d') as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
    if (!g) return null;
    g.drawImage(el, 0, 0, sw, sh);
    return 'transferToImageBitmap' in c ? c.transferToImageBitmap() : createImageBitmap(c);
  }

  /** Hand a frame to the models' thread. */
  private ask(which: 'mask' | 'look', el: Picture, w: number, h: number): void {
    const pic = this.shrink(which, el, w, h, which === 'mask' ? MASK_IN_W : LOOK_IN_W);
    if (!pic) return;
    this.busy[which] = true;
    waiting.set(this.id, this);
    const go = (bm: ImageBitmap) => {
      if (which === 'mask') {
        send({ type: 'mask', id: this.id, pic: bm, fresh: this.fresh }, [bm]);
        this.fresh = false;
      } else send({ type: 'look', id: this.id, pic: bm }, [bm]);
    };
    if (pic instanceof Promise)
      pic.then(go, () => {
        this.busy[which] = false;
      });
    else go(pic);
  }

  /** An answer from the models' thread. */
  answer(m: Exclude<ThreadOut, { type: 'ready' }>): void {
    if (m.type === 'error') {
      console.warn('Lumora: picture smarts stopped for an input', m.message);
      this.broken = true;
      this.mask = null;
      this.shot = WIDE;
      return;
    }
    const now = performance.now();
    if (m.type === 'mask') {
      this.busy.mask = false;
      if (this.want.mask && !visionPaused(now)) this.mask = m.data ? { data: m.data, w: m.w, h: m.h } : this.mask;
      return;
    }
    this.busy.look = false;
    const af = this.want.af;
    if (!this.want.look || !af || visionPaused(now)) return;
    // Nobody for a moment (someone turned away): hold the shot 3 s, then go wide.
    this.people = m.people;
    this.lookedAt = now;
    if (m.people.length) this.seenAt = now;
    if (m.people.length || now - this.seenAt > 3000) {
      // Framed for the output (at least full HD), whichever view asked: a
      // small tile must not set a different zoom than the recording.
      const next = frameFor(m.people, af, maxZoom(this.want.w, Math.max(FRAME_OUT_W, this.want.outW), af.keepSharp));
      if (worthMoving(this.target, next)) this.target = next;
    }
  }

  /** Where auto-framing aims now (the shot moves toward it). */
  get aim(): Shot {
    return this.target;
  }

  /**
   * Bring this input up to date with a new frame of `el` (sized w × h).
   * `outW` is how wide it is shown (for "keep it sharp"). `moving`: frames
   * of a moving picture (a camera's frames drawn on a canvas, for the
   * unified engine); by default only a video element is one. The mask and
   * the people found come back from the models' thread a moment later.
   */
  update(el: Picture, w: number, h: number, bg: Background, af: AutoFrame, outW: number, now = performance.now(), moving?: boolean): void {
    if (this.broken || !w || !h) return;
    if (visionPaused(now)) {
      this.mask = null;
      this.shot = WIDE;
      return;
    }
    const wantMask = bg.mode !== 'keep';
    this.want = { mask: wantMask, look: af.enabled, w, h, af, outW };
    if (!wantMask) {
      this.mask = null;
      this.fresh = true;
      this.stillDone = false;
    }
    const segmenter = wantMask && ready('segmenter');
    const detector = af.enabled && ready('detector');
    const still = moving === undefined ? !(el instanceof HTMLVideoElement) : !moving;
    try {
      // The mask 15 times a second (a still picture: once; half as often while
      // the computer is very busy): blended with the last one, the edge moves
      // smoothly, and every view of the input shares it (sharedVision).
      if (segmenter && !this.busy.mask && (still ? !this.stillDone : now - this.lastMask >= (isLean() ? 133 : 66))) {
        this.lastMask = now;
        this.stillDone = still;
        const t0 = performance.now();
        this.ask('mask', el, w, h);
        // Only what the drawing thread spends counts (the models run on their own thread).
        if (!still) noteCost(performance.now() - t0, now);
      }
      // Auto-framing: look for people 5 times a second; move smoothly every frame.
      if (af.enabled) {
        if (detector && !this.busy.look && now - this.lastLook >= (isLean() ? 400 : 200)) {
          this.lastLook = now;
          const t0 = performance.now();
          this.ask('look', el, w, h);
          noteCost(performance.now() - t0, now);
        }
        this.shot = stepShot(this.shot, this.target, af.speed, this.lastStep ? now - this.lastStep : 0);
        this.lastStep = now;
      } else {
        this.shot = WIDE;
        this.target = WIDE;
        this.lastStep = 0;
      }
    } catch (e) {
      console.warn('Lumora: picture smarts stopped for an input', e);
      this.broken = true;
      this.mask = null;
      this.shot = WIDE;
    }
  }

  /** Nothing shows this input any more: forget it on the models' thread. */
  dispose(): void {
    if (waiting.get(this.id) === this) waiting.delete(this.id);
    if (worker) send({ type: 'forget', id: this.id });
  }
}

/**
 * One InputVision per input in this window, shared by every view that shows
 * it (its tile, Preview, Program, the multiview and the recording's picture):
 * the models then run once per frame for that input, not once per view.
 * `users` counts the views holding it; the last one to let go removes it.
 */
const shared = new Map<string, { v: InputVision; users: number; drop?: ReturnType<typeof setTimeout> }>();
/** The output width framing is worked out for (views smaller than it frame the same). */
const FRAME_OUT_W = 1920;
/**
 * How long an input's smarts are kept after the last view lets go: a camera
 * moving from Next to on air (one view closes, another opens) keeps its
 * framing instead of starting wide and sliding in again.
 */
export const VISION_KEEP_MS = 5000;
export function sharedVision(key: string): { vision: InputVision; release: () => void } {
  let e = shared.get(key);
  if (!e) {
    e = { v: new InputVision(`shared:${key}`), users: 0 };
    shared.set(key, e);
  }
  if (e.drop) {
    clearTimeout(e.drop);
    e.drop = undefined;
  }
  e.users++;
  const entry = e;
  let done = false;
  return {
    vision: e.v,
    release: () => {
      if (done) return;
      done = true;
      entry.users--;
      if (entry.users > 0 || shared.get(key) !== entry) return;
      entry.drop = setTimeout(() => {
        if (entry.users <= 0 && shared.get(key) === entry) {
          shared.delete(key);
          entry.v.dispose();
        }
      }, VISION_KEEP_MS);
    },
  };
}

/** An input's picture smarts if a view holds them now (the test event checks they work). */
export const peekVision = (key: string): InputVision | null => shared.get(key)?.v ?? null;

/** Does this input need the picture smarts at all? */
export const usesVision = (bg: Background | undefined, af: AutoFrame | undefined) => (bg?.mode ?? 'keep') !== 'keep' || !!af?.enabled;

/** The models can't run on this computer (shown to the operator). */
/** A model was asked for and is still getting ready on its thread. */
export const visionLoading = () => (asked.segmenter && !tried.segmenter) || (asked.detector && !tried.detector);
export const visionFailed = () => failed || (tried.segmenter && !loaded.segmenter) || (tried.detector && !loaded.detector);
