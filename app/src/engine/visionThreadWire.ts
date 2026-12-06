// The messages between the drawing thread (vision.ts) and the models' own
// thread (visionThread.ts).

import type { Box } from './vision';

export type VisionKind = 'segmenter' | 'detector';

export type ThreadIn =
  /** Where the model files are (the page's address). */
  | { type: 'init'; base: string }
  /** Load a model now (it is wanted soon). */
  | { type: 'load'; kind: VisionKind }
  /** A small copy of an input's frame to make a person mask of; `fresh`: don't blend with its last mask. */
  | { type: 'mask'; id: string; pic: ImageBitmap; fresh: boolean }
  /** A small copy of an input's frame to look for people in. */
  | { type: 'look'; id: string; pic: ImageBitmap }
  /** The input is gone: drop what is kept for it. */
  | { type: 'forget'; id: string };

export type ThreadOut =
  /** A model finished loading (`ok`: it runs on this computer). */
  | { type: 'ready'; kind: VisionKind; ok: boolean }
  /** A person mask (0 – 255 per spot), or none; `ms`: how long the model took. */
  | { type: 'mask'; id: string; data: Uint8Array | null; w: number; h: number; ms: number }
  /** The people found, as parts of the picture (0 – 1). */
  | { type: 'look'; id: string; people: Box[]; ms: number }
  /** A frame failed. */
  | { type: 'error'; id: string; kind: VisionKind; message: string };
