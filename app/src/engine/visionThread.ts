// The person-finding models' own thread (a Web Worker, started by vision.ts).
//
// The models used to run on the drawing thread: loading them took seconds
// (setting them up on the graphics card), and each call waited for its answer
// to come back from the graphics card. While that happened nothing was drawn,
// so turning on background removal froze the show for about ten seconds and
// then made it drop frames. Here they can take as long as they like: the
// drawing thread hands over a small copy of the frame and keeps drawing, and
// uses each answer when it arrives.

/// <reference lib="webworker" />

import { FilesetResolver, ImageSegmenter, ObjectDetector } from '@mediapipe/tasks-vision';
import type { ThreadIn, ThreadOut, VisionKind } from './visionThreadWire';

declare const self: DedicatedWorkerGlobalScope & { import?: (url: string) => Promise<void> };

// The released app runs this as a classic worker, where the models' loader
// script is read with importScripts. The developer preview can only run it as
// a module (no importScripts): there the loader is read and run by hand.
if (import.meta.env.DEV)
  self.import = async (url) => {
    (0, eval)(await (await fetch(url)).text());
  };

let base = '';
let files: ReturnType<typeof FilesetResolver.forVisionTasks> | null = null;
const models: { segmenter: Promise<ImageSegmenter | null> | null; detector: Promise<ObjectDetector | null> | null } = {
  segmenter: null,
  detector: null,
};

const post = (m: ThreadOut, transfer: Transferable[] = []) => self.postMessage(m, transfer);

// The processor first: on this thread it never holds up the show, it is ready
// in a second or two, and it leaves the graphics card to the show's own
// drawing. Setting a model up on the graphics card from here took longer than
// ten seconds on some computers (or never finished), so it is only the fallback.
async function make<T>(f: (delegate: 'GPU' | 'CPU') => Promise<T>): Promise<T | null> {
  try {
    return await f('CPU');
  } catch {
    try {
      return await f('GPU');
    } catch {
      return null;
    }
  }
}

/** The first call to a model is the slow one: done once on a tiny blank picture. */
function blank(): OffscreenCanvas {
  const c = new OffscreenCanvas(64, 64);
  c.getContext('2d')?.fillRect(0, 0, 64, 64);
  return c;
}

/** Every call to a model gets a later time than its last (the models ask for it). */
const stamps: Record<VisionKind, number> = { segmenter: 0, detector: 0 };
const stamp = (k: VisionKind) => (stamps[k] = Math.max(stamps[k] + 1, performance.now()));

function model(kind: 'segmenter'): Promise<ImageSegmenter | null>;
function model(kind: 'detector'): Promise<ObjectDetector | null>;
function model(kind: VisionKind): Promise<ImageSegmenter | ObjectDetector | null> {
  const have = models[kind];
  if (have) return have;
  files ??= FilesetResolver.forVisionTasks(new URL('mediapipe', base).href);
  const p = (async () => {
    const fs = await files!;
    if (kind === 'segmenter') {
      const m = await make((delegate) =>
        ImageSegmenter.createFromOptions(fs, {
          baseOptions: { modelAssetPath: new URL('models/selfie_segmenter.tflite', base).href, delegate },
          runningMode: 'VIDEO',
          outputCategoryMask: false,
          outputConfidenceMasks: true,
        }),
      );
      try {
        m?.segmentForVideo(blank(), stamp('segmenter')).close();
      } catch {
        // A model that fails here fails on a real frame too, and is left alone then.
      }
      return m;
    }
    const m = await make((delegate) =>
      ObjectDetector.createFromOptions(fs, {
        baseOptions: { modelAssetPath: new URL('models/efficientdet_lite0.tflite', base).href, delegate },
        runningMode: 'VIDEO',
        categoryAllowlist: ['person'],
        scoreThreshold: 0.35,
        maxResults: 8,
      }),
    );
    try {
      m?.detectForVideo(blank(), stamp('detector'));
    } catch {
      // As above.
    }
    return m;
  })().catch(() => null);
  (models as Record<VisionKind, Promise<unknown> | null>)[kind] = p;
  void p.then((m) => post({ type: 'ready', kind, ok: !!m }));
  return p;
}

/** Each input's last mask, blended into the next so the edge doesn't flicker. */
const lastMask = new Map<string, Uint8Array>();

async function handle(m: ThreadIn): Promise<void> {
  if (m.type === 'init') {
    base = m.base;
    return;
  }
  if (m.type === 'load') {
    void (m.kind === 'segmenter' ? model('segmenter') : model('detector'));
    return;
  }
  if (m.type === 'forget') {
    lastMask.delete(m.id);
    return;
  }
  const t0 = performance.now();
  try {
    if (m.type === 'mask') {
      const seg = await model('segmenter');
      if (!seg) throw new Error('no segmenter');
      const r = seg.segmentForVideo(m.pic, stamp('segmenter'));
      const conf = r.confidenceMasks?.[0];
      if (!conf) {
        r.close();
        post({ type: 'mask', id: m.id, data: null, w: 0, h: 0, ms: performance.now() - t0 });
        return;
      }
      const f = conf.getAsFloat32Array();
      const w = conf.width;
      const h = conf.height;
      r.close();
      const prev = m.fresh ? undefined : lastMask.get(m.id);
      const data = new Uint8Array(f.length);
      const blend = prev && prev.length === f.length ? prev : null;
      for (let i = 0; i < f.length; i++) {
        const v = f[i]! * 255;
        data[i] = blend ? (v * 0.65 + blend[i]! * 0.35) | 0 : v | 0;
      }
      lastMask.set(m.id, data);
      // A copy goes back (the worker keeps its own for the next blend).
      const out = data.slice();
      post({ type: 'mask', id: m.id, data: out, w, h, ms: performance.now() - t0 }, [out.buffer]);
    } else {
      const det = await model('detector');
      if (!det) throw new Error('no detector');
      const found = det.detectForVideo(m.pic, stamp('detector')).detections;
      const people = [];
      for (const d of found) {
        const b = d.boundingBox;
        if (b) people.push({ x: b.originX / m.pic.width, y: b.originY / m.pic.height, w: b.width / m.pic.width, h: b.height / m.pic.height });
      }
      post({ type: 'look', id: m.id, people, ms: performance.now() - t0 });
    }
  } catch (e) {
    post({ type: 'error', id: m.id, kind: m.type === 'mask' ? 'segmenter' : 'detector', message: String(e) });
  } finally {
    m.pic.close();
  }
}

// One frame at a time, in the order they came (the models are not re-entrant).
let queue: Promise<void> = Promise.resolve();
self.onmessage = (e: MessageEvent<ThreadIn>) => {
  queue = queue.then(() => handle(e.data));
};
