// The test event's "Every control, one by one" check: every request the app
// can make of the engine (all of them, see SWEEP: TypeScript refuses to build
// if one is missing) is sent once, and the show is checked to have changed the
// way it should. Each is timed. The ones that would reach outside the test
// (move a real camera, open a web page, leave the app) are not sent, and the
// report says why. Pure of Tauri: it runs the same on the demo engine (in the
// tests) as in the app.

import type { Action } from '../engine/types/Action';
import type { Show } from '../engine/types/Show';

/** What the check needs from the app. */
export interface SweepCtx {
  /** The show as it is now (always the latest). */
  show(): Show;
  /** Sends one request to the engine. */
  act(a: Action): Promise<void>;
  /** Waits until the show passes `ok` (true), or gives up after `ms` (false). */
  settle(ok: (s: Show) => boolean, ms?: number): Promise<boolean>;
  /** Waits this long (milliseconds). */
  sleep(ms: number): Promise<void>;
  /** The test show's own inputs, when it has them. */
  inputs: {
    /** Inputs with a picture, best first (at least two in a test show). */
    pictures: string[];
    video?: string;
    image?: string;
    camera?: string;
    microphone?: string;
  };
}

export type SweepArea =
  | 'Switching'
  | 'Transitions'
  | 'Inputs'
  | 'Playback'
  | 'Overlays'
  | 'Titles and graphics'
  | 'Countdowns and clocks'
  | 'Scoreboard'
  | 'Slides and lyrics'
  | 'Pesukim and scripture'
  | 'Credits'
  | 'Audience'
  | 'Fundraising'
  | 'Sound'
  | 'Presets and cues'
  | 'Automation'
  | 'Stage and monitor'
  | 'Visuals'
  | 'Event'
  | 'Safety';

export interface SweepSpec {
  area: SweepArea;
  /** What it does, in plain words (for the report). */
  what: string;
  /** Why it is not sent in a test (it would reach outside the test). */
  skip?: string;
  /**
   * Sends it and checks the show changed as it should. Throws an Error with a
   * plain message when it did not; returns a short note of what was seen.
   * Returning `null` means it could not be tried here (the note in `skip` form
   * is thrown as a NotHere).
   */
  run?: (c: SweepCtx, f: SweepFixtures) => Promise<string>;
}

/** Thrown when a control cannot be tried on this computer (say why). */
export class NotHere extends Error {
  constructor(why: string) {
    super(why);
    this.name = 'NotHere';
  }
}

/** The inputs the check adds for itself (one of each kind), by kind. */
export type SweepFixtures = Record<string, string>;

export interface SweepResult {
  type: Action['type'];
  area: SweepArea;
  what: string;
  /** true: worked; false: failed; null: not sent (see detail). */
  ok: boolean | null;
  /** How long from sending to the show changing, milliseconds. */
  ms: number;
  detail: string;
}
