// Small pictures of the inputs for control surfaces (the Stream Deck's input
// keys show what each input shows), and each screen's on-air picture for the
// phone remote. The unified engine draws its own; with
// the Standard engine this window draws the ones a control surface asked for
// lately — once a second, small, only while asked — and hands them to the
// remote server (src-tauri/src/remote.rs, `/api/picture`).

import { useEffect, useRef } from 'react';
import { ProgramCompositor } from '../broadcast/compositor';
import type { EngineClient } from './client';
import type { Show } from './types/Show';
import { unifiedOn } from './unified';

/** The pictures' size: a Stream Deck key is 144 × 144, the picture fills its width. */
export const PICTURE_W = 240;
export const PICTURE_H = 135;
/** A screen's on-air picture (the phone remote shows it): `program/live`, `program/back`. */
export const SCREEN_W = 640;
export const SCREEN_H = 360;
/** How often a screen's picture is drawn (ten a second: smooth on the phone, and still quick). */
export const SCREEN_MS = 100;
export type PictureScreen = 'live' | 'back';
/** The screen a picture address names (`program/live`), or null for an input. */
export function pictureScreen(id: string): PictureScreen | null {
  return id === 'program/live' ? 'live' : id === 'program/back' ? 'back' : null;
}
/** How often the pictures are drawn. */
export const PICTURE_MS = 1000;
/** The drawing canvas is let go after this long with nothing asked for. */
const IDLE_MS = 30_000;

export interface PictureDrawer {
  setShow(show: Show): void;
  drawInputs(ids: string[], now: number, took: (id: string) => void): void;
  readonly canvas: HTMLCanvasElement;
  dispose(): void;
}

/** Draws one screen's on-air picture. */
export interface ScreenDrawer {
  setShow(show: Show): void;
  draw(now: number): void;
  readonly canvas: HTMLCanvasElement;
  dispose(): void;
}

function sendJpeg(client: EngineClient, id: string, canvas: HTMLCanvasElement, quality: number): Promise<void> {
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
    .then((jpeg) => (jpeg ? client.putPicture(id, jpeg) : undefined))
    .catch(() => {});
}

/** One round: draw what is wanted (or nothing) and hand it in. Returns whether anything was wanted. */
export async function drawWanted(
  client: EngineClient,
  show: Show | null,
  drawer: () => PictureDrawer,
  opts: { skipCameras: boolean; now?: number; screen?: (s: PictureScreen) => ScreenDrawer; inputs?: boolean },
): Promise<boolean> {
  const wanted = await client.picturesWanted();
  if (!wanted.length || !show) return wanted.length > 0;
  const now = opts.now ?? Date.now();
  const shots: Promise<void>[] = [];
  for (const id of wanted) {
    const s = pictureScreen(id);
    // The unified engine draws the screens itself (and this window opens no camera then).
    if (!s || !opts.screen || opts.skipCameras) continue;
    const d = opts.screen(s);
    d.setShow(show);
    d.draw(now);
    shots.push(sendJpeg(client, id, d.canvas, 0.78));
  }
  // With the unified engine running, cameras come from the engine: this window never opens one.
  const ids = wanted.filter((id) => {
    const src = show.sources.find((s) => s.id === id);
    return !!src && !(opts.skipCameras && src.kind.type === 'camera');
  });
  if (ids.length && opts.inputs !== false) {
    const d = drawer();
    d.setShow(show);
    d.drawInputs(ids, now, (id) => shots.push(sendJpeg(client, id, d.canvas, 0.72)));
  }
  await Promise.all(shots);
  return true;
}

/** Keep drawing the inputs' pictures control surfaces ask for, from this window. */
export function useDeckPictures(show: Show | null, client: EngineClient): void {
  const showRef = useRef(show);
  showRef.current = show;
  useEffect(() => {
    if (!client.live) return;
    let drawer: ProgramCompositor | null = null;
    const screens = new Map<PictureScreen, ProgramCompositor>();
    let lastWanted = 0;
    let busy = false;
    const make = () => {
      if (!drawer) {
        drawer = new ProgramCompositor(client, PICTURE_W, PICTURE_H);
        drawer.smartsAllowed = false;
      }
      return drawer;
    };
    const screen = (s: PictureScreen) => {
      let d = screens.get(s);
      if (!d) {
        d = new ProgramCompositor(client, SCREEN_W, SCREEN_H, s);
        // A small picture for the phone: no background removal or framing of its own (that work stays with the recording).
        d.smartsAllowed = false;
        screens.set(s, d);
      }
      return d;
    };
    const letGo = () => {
      drawer?.dispose();
      drawer = null;
      for (const d of screens.values()) d.dispose();
      screens.clear();
    };
    let lastInputs = 0;
    // Screens' pictures often (the phone shows them moving), the inputs' once a second.
    const id = setInterval(() => {
      if (busy) return;
      busy = true;
      const t = Date.now();
      const inputs = t - lastInputs >= PICTURE_MS;
      if (inputs) lastInputs = t;
      void drawWanted(client, showRef.current, make, { skipCameras: unifiedOn(), screen, inputs })
        .then((any) => {
          const now = Date.now();
          if (any) lastWanted = now;
          else if (now - lastWanted > IDLE_MS) letGo();
        })
        .catch(() => {})
        .finally(() => (busy = false));
    }, SCREEN_MS);
    return () => {
      clearInterval(id);
      letGo();
    };
  }, [client]);
}
