// Keeps the EDM FX in step with the open style: made at its tempo (a 4-bar riser lasts four of its
// bars), and the FX it uses made ahead of time, between other work, so none waits to be made when
// it is first played. Started once by the app (ui/App.tsx).

import { getState, subscribe } from '../store/state';
import { styleFxIds } from './apply';
import { prepareFx, setFxTempo } from './fx/fxSounds';

let started = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let last: unknown = null;

export function startFxSync() {
  if (started) return;
  started = true;
  const check = () => {
    const style = getState().style;
    if (!style || style === last) return;
    last = style;
    setFxTempo(style.tempo);
    clearTimeout(timer);
    // After the edits settle (dragging the tempo makes many changes in a row).
    timer = setTimeout(() => {
      const s = getState().style;
      if (s) void prepareFx(styleFxIds(s), s.tempo);
    }, 400);
  };
  subscribe(check);
  check();
}
