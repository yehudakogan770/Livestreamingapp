// The app's Multi Pad player (play/multiPad.ts), playing through the transport.

import { PadPlayer } from './multiPad';
import { transport } from './transport';

export const pads = new PadPlayer({
  now: () => transport.ctx?.currentTime ?? null,
  start: async () => {
    await transport.start();
  },
  note: (channel, voice, pitch, velocity, when, dur) => void transport.handNoteAt(channel, voice, pitch, velocity, when, dur),
  mix: (channel, mix) => transport.handMix(channel, mix),
  clock: () => transport.arpClock(),
  tickSec: () => transport.styleTickSec(),
  chord: () => transport.chord,
});
