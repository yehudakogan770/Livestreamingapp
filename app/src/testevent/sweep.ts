// The test event's "Every control, one by one" check: every request the app
// can make of the engine (all of them, see SWEEP: TypeScript refuses to build
// if one is missing) is sent once, and the show is checked to have changed the
// way it should. Each is timed. The ones that would reach outside the test
// (move a real camera, open a web page, leave the app) are not sent, and the
// report says why. Pure of Tauri: it runs the same on the demo engine (in the
// tests) as in the app.
//
// Each check works on inputs of its own (added first, removed at the end),
// and after each one everything else it changed is put back as it was (see
// putBack), so the rest of the test carries on with the show it had.

import type { Action } from '../engine/types/Action';
import type { Show } from '../engine/types/Show';
import type { Source } from '../engine/types/Source';
import type { SourceKind } from '../engine/types/SourceKind';
import type { NewSource } from '../engine/types/NewSource';
import type { EventPatch } from '../engine/types/EventPatch';
import type { MonitorPatch } from '../engine/types/MonitorPatch';
import type { OverlayPatch } from '../engine/types/OverlayPatch';
import type { Overlay } from '../engine/types/Overlay';
import type { Step } from '../engine/types/Step';
import type { ScreenId } from '../engine/types/ScreenId';
import { defaultCountdown } from '../engine/client';
import { defaultFundraiser, defaultRaffle } from '../engine/audience';
import { defaultAuction, minimum, newItem } from '../engine/auction';
import { defaultWall } from '../engine/wall';
import { defaultTrivia } from '../engine/trivia';
import { defaultScripture } from '../engine/tanach';
import { defaultSeating } from '../engine/seating';
import { fromTemplate } from '../engine/graphic';
import { fromTemplate as fromTitlerTemplate, starterTemplates } from '../../../titler/src/core/templates';
import { projectOf, titlerKind } from '../titler/titlerSource';
import { defaultPoll, newPoll } from '../engine/poll';
import { defaultReactions } from '../engine/reactions';
import { defaultLyrics } from '../engine/lyrics';
import { defaultScoreboard } from '../engine/score';
import { defaultLogo3d } from '../engine/logo3d';
import { defaultPesukim, wordsOf } from '../engine/pesukim';
import { TEXT_TEMPLATES } from '../engine/text';
import { defaultCredits, parseNames } from '../engine/credits';
import { defaultSlideshow } from '../engine/slideshow';
import { defaultSplit } from '../engine/split';
import { BANKS } from '../visuals/data';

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
  /** How long one control may take before it counts as stuck, ms (8 s when left out). */
  limitMs?: number;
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
   * Throws a NotHere when it could not be tried here.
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

const LIMIT_MS = 8000;

// ----- small helpers -----

type Kind<T extends SourceKind['type']> = Extract<SourceKind, { type: T }>;

/** An input's own data, when it is of that kind. */
function kindOf<T extends SourceKind['type']>(s: Show, id: string, type: T): Kind<T> | null {
  const k = s.sources.find((x) => x.id === id)?.kind;
  return k && k.type === type ? (k as Kind<T>) : null;
}

/** The same, or a plain error when the input is gone. */
function must<T extends SourceKind['type']>(s: Show, id: string, type: T): Kind<T> {
  const k = kindOf(s, id, type);
  if (!k) throw new Error(`The test's own ${type} input was missing`);
  return k;
}

const nameOf = (s: Show, id: string | null | undefined) => s.sources.find((x) => x.id === id)?.name ?? String(id);

/** Waits for `ok`; throws `why` when the show never got there. */
async function until(c: SweepCtx, ok: (s: Show) => boolean, why: string, ms?: number): Promise<void> {
  if (!(await c.settle(ok, ms))) throw new Error(why);
}

/** The id of the check's own input of this kind. */
function fx(f: SweepFixtures, kind: string): string {
  const id = f[kind];
  if (!id) throw new NotHere(`the test's own ${kind} input could not be added`);
  return id;
}

/** An overlay channel nothing uses. */
function freeChannel(s: Show): number {
  const i = s.overlays.findIndex((o) => o.sourceId === null && !o.on && !o.inNext);
  if (i < 0) throw new NotHere('every overlay channel is in use by the test show');
  return i;
}

/** Puts an input on air in an overlay nobody can see (fully see-through): it counts as on air. */
async function onAirUnseen(c: SweepCtx, id: string): Promise<number> {
  const ch = freeChannel(c.show());
  await c.act({ type: 'setOverlaySource', channel: ch, sourceId: id });
  await c.act({ type: 'updateOverlay', channel: ch, patch: { opacity: 0 } });
  await c.act({ type: 'setOverlayOn', channel: ch, value: true });
  await until(c, (s) => s.overlays[ch]?.sourceId === id && s.overlays[ch]?.on === true, 'It could not be put on air (in an overlay) to try it');
  return ch;
}

/** The video the check uses (a copy of the test show's video). */
function video(f: SweepFixtures): string {
  const id = f.video;
  if (!id) throw new NotHere('the test show has no video (FFmpeg was not found to make one)');
  return id;
}

function videoPath(c: SweepCtx, f: SweepFixtures): string {
  return must(c.show(), video(f), 'video').path;
}

let serial = 0;
/** Words no one else has used in this show (to find what was just added). */
const fresh = (what: string) => `${what} ${Date.now() % 100_000}-${++serial}`;

// ----- one entry per request -----

/** A quick step that leaves a mark on the stage monitor (to see steps ran). */
const markStep = (text: string): Step => ({ type: 'monitorMessage', text });

async function presetPair(c: SweepCtx, f: SweepFixtures): Promise<[string, string]> {
  const a = fresh('sweep-preset');
  const b = fresh('sweep-preset');
  for (const id of [a, b])
    await c.act({
      type: 'addPreset',
      preset: {
        id,
        name: 'Sweep preset',
        category: 'Test',
        screen: 'live',
        sources: [fx(f, 'pattern'), fx(f, 'color')],
        transition: null,
        loadFirst: false,
        buttons: [],
      },
    });
  await until(c, (s) => s.presets.some((p) => p.id === a) && s.presets.some((p) => p.id === b), 'The presets were not added');
  return [a, b];
}

async function triviaReady(c: SweepCtx, id: string) {
  if (must(c.show(), id, 'trivia').phase !== 'join') {
    await c.act({ type: 'triviaReset', id, players: true });
    await until(c, (s) => kindOf(s, id, 'trivia')?.phase === 'join', 'The trivia game could not be reset');
  }
}

async function askFirst(c: SweepCtx, id: string) {
  await triviaReady(c, id);
  await c.act({ type: 'triviaAsk', id, index: 0 });
  await until(c, (s) => kindOf(s, id, 'trivia')?.phase === 'asking', 'The first question was not asked');
}

/** A new auction item on the block (nobody has bid on it yet). Returns its id. */
async function freshItem(c: SweepCtx, id: string): Promise<number> {
  const name = fresh('Sweep item');
  await c.act({ type: 'auctionSetItem', id, item: { ...newItem(), name, start: 50, step: 5 } });
  await until(c, (s) => !!kindOf(s, id, 'auction')?.items.some((x) => x.name === name), 'A new item was not added to the auction');
  const au = must(c.show(), id, 'auction');
  const index = au.items.findIndex((x) => x.name === name);
  await c.act({ type: 'auctionGo', id, index });
  await until(c, (s) => kindOf(s, id, 'auction')?.current === index, 'The new item did not come up for sale');
  return au.items[index]!.id;
}

/** A wall message added by the operator. Returns its id. */
async function wallMessage(c: SweepCtx, id: string): Promise<number> {
  const text = fresh('Hello from the test');
  await c.act({ type: 'wallAdd', id, name: 'Avery', text });
  await until(c, (s) => !!kindOf(s, id, 'wall')?.messages.some((m) => m.text === text), 'The message was not added');
  return must(c.show(), id, 'wall').messages.find((m) => m.text === text)!.id;
}

/** An audience question. Returns its id and words. */
async function question(c: SweepCtx): Promise<{ id: number; text: string }> {
  if (!c.show().qna.open) await c.act({ type: 'qnaOpen', value: true });
  const text = fresh('Sweep question');
  await c.act({ type: 'qnaAsk', author: 'Avery', text });
  await until(c, (s) => s.qna.questions.some((q) => q.text === text), 'The question was not asked');
  return { id: c.show().qna.questions.find((q) => q.text === text)!.id, text };
}

/** A pledge (from a phone, waiting for approval). Returns its id. */
async function phonePledge(c: SweepCtx, id: string): Promise<number> {
  const message = fresh('Good luck');
  await c.act({ type: 'fundraiserOpen', id, value: true });
  await c.act({ type: 'pledge', id, name: 'Avery', amount: 25, message });
  await until(c, (s) => !!kindOf(s, id, 'fundraiser')?.pledges.some((p) => p.message === message), 'The pledge was not taken');
  return must(c.show(), id, 'fundraiser').pledges.find((p) => p.message === message)!.id;
}

async function raffleNames(c: SweepCtx, id: string, names: string[]) {
  const n = must(c.show(), id, 'raffle').entries.length;
  await c.act({ type: 'raffleAdd', id, names });
  await until(c, (s) => kindOf(s, id, 'raffle')?.entries.length === n + names.length, 'The names were not added to the raffle');
}

async function vote(c: SweepCtx, id: string) {
  await c.act({ type: 'pollOpen', id, value: true });
  await until(c, (s) => kindOf(s, id, 'poll')?.open === true, 'The poll did not open');
  const p = must(c.show(), id, 'poll');
  const was = p.votes[0] ?? 0;
  await c.act({ type: 'pollVote', id, round: p.round, option: 0 });
  await until(c, (s) => kindOf(s, id, 'poll')?.votes[0] === was + 1, 'The vote was not counted');
}

async function reactWith(c: SweepCtx, id: string) {
  await c.act({ type: 'reactionsOpen', id, value: true });
  await until(c, (s) => kindOf(s, id, 'reactions')?.open === true, 'Reactions did not open');
  const was = must(c.show(), id, 'reactions').counts[0] ?? 0;
  await c.act({ type: 'react', id, taps: [2, 0, 1, 0] });
  await until(c, (s) => kindOf(s, id, 'reactions')?.counts[0] === was + 2, 'The reactions were not counted');
}

async function stroke(c: SweepCtx, id: string, n: number) {
  await c.act({
    type: 'drawStroke',
    id,
    stroke: {
      color: '#ff3b30',
      width: 6,
      points: [
        [0.2, 0.2],
        [0.5, 0.5],
        [0.8, 0.3],
      ],
      arrow: false,
    },
  });
  await until(c, (s) => kindOf(s, id, 'drawing')?.strokes.length === n, 'The line was not drawn');
}

async function titlerRows(c: SweepCtx, id: string) {
  await c.act({ type: 'setTitlerData', id, data: [{ source: 'sweep', headers: ['Name'], rows: [['Avery'], ['Sam'], ['Riley']], error: '' }] });
  await until(c, (s) => kindOf(s, id, 'titler')?.data[0]?.rows.length === 3, 'The data rows were not kept');
}

async function feedRows(c: SweepCtx) {
  await c.act({
    type: 'dataRows',
    headers: ['Team', 'Score'],
    rows: [
      ['Lions', '1'],
      ['Bears', '2'],
      ['Hawks', '3'],
    ],
    error: '',
  });
  await until(c, (s) => s.data.rows.length === 3, 'The rows were not kept');
}

async function startedShow(c: SweepCtx) {
  if (!c.show().run.running) await c.act({ type: 'startShow', utcOffsetMin: -new Date().getTimezoneOffset() });
  await until(c, (s) => s.run.running, 'The show did not start');
}

async function oneCue(c: SweepCtx, text: string) {
  await c.act({
    type: 'setCues',
    cues: [{ id: 'sweep-cue', section: 'Test', name: 'Sweep cue', trigger: { type: 'manual' }, lengthMs: null, steps: [markStep(text)] }],
  });
  await until(c, (s) => s.run.cues.length === 1 && s.run.cues[0]?.id === 'sweep-cue', 'The cue was not kept');
}

const monitorSays = (text: string) => (s: Show) => s.monitor.message === text;

async function countdownStarted(c: SweepCtx, id: string) {
  await c.act({ type: 'startCountdown', id });
  await until(c, (s) => kindOf(s, id, 'countdown')?.timer.endsAt != null, 'The countdown did not start');
}

async function slide(c: SweepCtx, id: string, index: number) {
  await c.act({ type: 'slideGo', id, index });
  await until(c, (s) => kindOf(s, id, 'slideshow')?.current === index && !kindOf(s, id, 'slideshow')?.black, `Slide ${index + 1} did not come up`);
}

async function lyricsAt(c: SweepCtx, id: string, index: number) {
  await c.act({ type: 'lyricsGo', id, index });
  await until(c, (s) => kindOf(s, id, 'lyrics')?.current === index && !kindOf(s, id, 'lyrics')?.blank, `Part ${index + 1} of the song did not come up`);
}

async function pesukimAt(c: SweepCtx, id: string, pasuk: number, word: number) {
  await c.act({ type: 'pesukimGo', id, pasuk, word });
  await until(
    c,
    (s) => {
      const pl = kindOf(s, id, 'pesukim')?.place;
      return pl?.pasuk === pasuk && pl.word === word && !pl.whole && !pl.blank && pl.added === 0;
    },
    `Pasuk ${pasuk + 1}, word ${word + 1} did not come up`,
  );
}

const placeOf = (s: Show, id: string) => kindOf(s, id, 'pesukim')?.place;

export const SWEEP: { [K in Action['type']]: SweepSpec } = {
  // ----- switching -----
  setPreview: {
    area: 'Switching',
    what: 'Lines up an input in Next',
    run: async (c, f) => {
      const id = fx(f, 'pattern');
      await c.act({ type: 'setPreview', screen: 'live', sourceId: id });
      await until(c, (s) => s.screens.live.preview === id, 'Next did not show the input lined up');
      return `Next showed ${nameOf(c.show(), id)}`;
    },
  },
  take: {
    area: 'Switching',
    what: 'Takes what is in Next on air',
    run: async (c, f) => {
      const id = fx(f, 'color');
      await c.act({ type: 'setPreview', screen: 'live', sourceId: id });
      await until(c, (s) => s.screens.live.preview === id, 'Next did not show the input lined up');
      await c.act({ type: 'take', screen: 'live', transition: 'cut' });
      await until(c, (s) => s.screens.live.program === id, 'What was in Next did not go on air');
      return `${nameOf(c.show(), id)} went on air`;
    },
  },
  cutTo: {
    area: 'Switching',
    what: 'Puts an input on air with a cut',
    run: async (c, f) => {
      const id = fx(f, 'pattern');
      await c.act({ type: 'cutTo', screen: 'live', sourceId: id });
      await until(c, (s) => s.screens.live.program === id, 'The input did not go on air');
      return `Live Screen showed ${nameOf(c.show(), id)}`;
    },
  },
  playNow: {
    area: 'Switching',
    what: 'Puts an input on air with a chosen transition',
    run: async (c, f) => {
      const id = fx(f, 'color');
      await c.act({ type: 'playNow', screen: 'live', sourceId: id, transition: { kind: 'fade', durationMs: 300 } });
      await until(c, (s) => s.screens.live.program === id && s.screens.live.transition?.kind === 'fade', 'The input did not go on air with a fade');
      return `${nameOf(c.show(), id)} faded on air`;
    },
  },
  setTbar: {
    area: 'Switching',
    what: 'Moves the T-bar part way',
    run: async (c, f) => {
      const on = fx(f, 'color');
      const next = fx(f, 'pattern');
      await c.act({ type: 'cutTo', screen: 'live', sourceId: on });
      await c.act({ type: 'setPreview', screen: 'live', sourceId: next });
      await until(c, (s) => s.screens.live.program === on && s.screens.live.preview === next, 'The inputs could not be lined up');
      await c.act({ type: 'setTbar', screen: 'live', value: 0.5 });
      await until(c, (s) => Math.abs(s.screens.live.tbar - 0.5) < 0.01, 'The T-bar did not move');
      return 'T-bar stood half-way';
    },
  },
  setBackFollowsLive: {
    area: 'Switching',
    what: 'Has the Back Screen follow the Live Screen (or not)',
    run: async (c) => {
      const to = !c.show().backFollowsLive;
      await c.act({ type: 'setBackFollowsLive', value: to });
      await until(c, (s) => s.backFollowsLive === to, 'The setting did not change');
      if (to) await until(c, (s) => s.screens.back.program === s.screens.live.program, 'The Back Screen did not take the Live Screen’s picture');
      return to ? 'Back Screen followed the Live Screen' : 'Back Screen stopped following';
    },
  },
  setAutoPlayOnTake: {
    area: 'Switching',
    what: 'Sets whether videos start playing when they go on air',
    run: async (c) => {
      const to = !c.show().settings.autoPlayOnTake;
      await c.act({ type: 'setAutoPlayOnTake', value: to });
      await until(c, (s) => s.settings.autoPlayOnTake === to, 'The setting did not change');
      return `turned ${to ? 'on' : 'off'}`;
    },
  },
  setMultiview: {
    area: 'Switching',
    what: 'Changes the multiview layout',
    run: async (c) => {
      const mv = c.show().settings.multiview;
      const layout = mv.layout === 'inputs' ? 'classic' : 'inputs';
      await c.act({ type: 'setMultiview', multiview: { ...mv, layout } });
      await until(c, (s) => s.settings.multiview.layout === layout, 'The layout did not change');
      return `layout ${layout}`;
    },
  },
  setDisplay: {
    area: 'Switching',
    what: 'Chooses which display a screen goes to',
    skip: 'It would move the output windows to other displays.',
  },

  // ----- transitions -----
  setTransition: {
    area: 'Transitions',
    what: 'Chooses the transition and its length',
    run: async (c) => {
      const kind = c.show().transition.kind === 'wipe' ? 'slide' : 'wipe';
      await c.act({ type: 'setTransition', kind, durationMs: 700 });
      await until(c, (s) => s.transition.kind === kind && s.transition.durationMs === 700, 'The transition did not change');
      return `${kind}, 0.7 s`;
    },
  },
  setStinger: {
    area: 'Transitions',
    what: 'Sets up a stinger video',
    run: async (c, f) => {
      const path = videoPath(c, f);
      await c.act({ type: 'setStinger', index: 1, stinger: { path, durationMs: 1500, cutMs: 700 } });
      await until(c, (s) => s.settings.stingers[1]?.path === path && s.settings.stingers[1]?.cutMs === 700, 'The stinger was not kept');
      return 'Stinger 2 kept the test video';
    },
  },
  setFadeToBlackLength: {
    area: 'Transitions',
    what: 'Sets how long Fade to black takes',
    run: async (c) => {
      const ms = c.show().settings.fadeToBlackMs === 1500 ? 2500 : 1500;
      await c.act({ type: 'setFadeToBlackLength', ms });
      await until(c, (s) => s.settings.fadeToBlackMs === ms, 'The length did not change');
      return `${ms / 1000} s`;
    },
  },
  setFavouriteTransition: {
    area: 'Transitions',
    what: 'Sets one of the favorite transitions',
    run: async (c) => {
      const kind = c.show().settings.favouriteTransitions[3]?.kind === 'iris' ? 'zoom' : 'iris';
      await c.act({ type: 'setFavouriteTransition', index: 3, transition: { kind, durationMs: 900 } });
      await until(
        c,
        (s) => s.settings.favouriteTransitions[3]?.kind === kind && s.settings.favouriteTransitions[3]?.durationMs === 900,
        'The favorite did not change',
      );
      return `favorite 4: ${kind}`;
    },
  },

  // ----- inputs -----
  addSource: {
    area: 'Inputs',
    what: 'Adds an input',
    run: async (c) => {
      await c.act({ type: 'addSource', source: { id: 'sweep-added', name: 'Sweep added', kind: { type: 'color', color: '#225588' } } });
      await until(c, (s) => kindOf(s, 'sweep-added', 'color')?.color === '#225588', 'The input was not added');
      return 'a color input was added';
    },
  },
  updateSource: {
    area: 'Inputs',
    what: 'Renames an input and changes its color',
    run: async (c, f) => {
      const id = fx(f, 'color');
      const color = must(c.show(), id, 'color').color === '#336699' ? '#663399' : '#336699';
      await c.act({ type: 'updateSource', id, patch: { name: 'Sweep renamed', color, volume: 0.5 } });
      await until(
        c,
        (s) => {
          const src = s.sources.find((x) => x.id === id);
          return src?.name === 'Sweep renamed' && kindOf(s, id, 'color')?.color === color && src.volume === 0.5;
        },
        'The name, color or volume did not change',
      );
      // Its own name back (the other checks' notes use it).
      await c.act({ type: 'updateSource', id, patch: { name: 'Sweep color', volume: 1 } });
      return `renamed, ${color}, half volume`;
    },
  },
  removeSource: {
    area: 'Inputs',
    what: 'Removes an input',
    run: async (c) => {
      await c.act({ type: 'addSource', source: { id: 'sweep-removed', name: 'Sweep removed', kind: { type: 'pattern' } } });
      await until(c, (s) => s.sources.some((x) => x.id === 'sweep-removed'), 'The input to remove could not be added');
      await c.act({ type: 'removeSource', id: 'sweep-removed' });
      await until(c, (s) => !s.sources.some((x) => x.id === 'sweep-removed'), 'The input was not removed');
      return 'the input was gone';
    },
  },
  moveSource: {
    area: 'Inputs',
    what: 'Moves an input in the list',
    run: async (c, f) => {
      const id = fx(f, 'pattern');
      await c.act({ type: 'moveSource', id, index: 0 });
      await until(c, (s) => s.sources[0]?.id === id, 'The input did not move to the top');
      return 'moved to the top';
    },
  },
  setNoSignal: {
    area: 'Inputs',
    what: 'Marks inputs that have no signal',
    run: async (c, f) => {
      const id = fx(f, 'pattern');
      await c.act({ type: 'setNoSignal', ids: [...c.show().noSignal, id] });
      await until(c, (s) => s.noSignal.includes(id), 'The input was not marked');
      return `${nameOf(c.show(), id)} marked as no signal`;
    },
  },
  relinkMedia: {
    area: 'Inputs',
    what: 'Points every use of a moved file at its new place',
    run: async (c, f) => {
      const id = fx(f, 'countdown');
      // A logo on the check's own countdown: nothing shows it, so no file is read.
      await c.act({ type: 'updateSource', id, patch: { logo: 'sweep-relink-before.png' } });
      await until(c, (s) => kindOf(s, id, 'countdown')?.logo === 'sweep-relink-before.png', 'The file to move could not be set');
      await c.act({ type: 'relinkMedia', from: 'sweep-relink-before.png', to: 'sweep-relink-after.png' });
      await until(c, (s) => kindOf(s, id, 'countdown')?.logo === 'sweep-relink-after.png', 'The file was not pointed at its new place');
      return 'the countdown’s logo moved to the new file';
    },
  },
  setPtz: { area: 'Inputs', what: 'Sets up a PTZ camera', skip: 'It would talk to (and could move) a real camera.' },
  setCameraControls: { area: 'Inputs', what: 'Sets a camera’s focus, exposure and the like', skip: 'It would change a real camera’s settings.' },
  reloadGuest: { area: 'Inputs', what: 'Reconnects a remote guest', skip: 'A guest input connects over the internet.' },
  updateScreenCapture: { area: 'Inputs', what: 'Changes what a screen capture shows', skip: 'It would capture the computer’s screen.' },
  updateStream: { area: 'Inputs', what: 'Changes a stream input’s address', skip: 'A stream input connects to other computers.' },
  updateBrowser: { area: 'Inputs', what: 'Changes a web page input', skip: 'A web page input goes on the internet.' },
  updateText: {
    area: 'Titles and graphics',
    what: 'Changes a title’s words',
    run: async (c, f) => {
      const id = fx(f, 'text');
      const t = must(c.show(), id, 'text');
      const text = fresh('Sweep title');
      await c.act({ type: 'updateText', id, text: { layout: t.layout, text, sub: 'Every control', style: t.style } });
      await until(c, (s) => kindOf(s, id, 'text')?.text === text, 'The words did not change');
      return `title read “${text}”`;
    },
  },
  updateSplit: {
    area: 'Inputs',
    what: 'Changes what a split screen shows',
    run: async (c, f) => {
      const id = fx(f, 'split');
      const sp = must(c.show(), id, 'split');
      const [a, b] = [fx(f, 'color'), fx(f, 'pattern')];
      await c.act({ type: 'updateSplit', id, split: { ...sp, boxes: sp.boxes.map((x, i) => ({ ...x, sourceId: i === 0 ? a : i === 1 ? b : null })) } });
      await until(c, (s) => kindOf(s, id, 'split')?.boxes[0]?.sourceId === a && kindOf(s, id, 'split')?.boxes[1]?.sourceId === b, 'The boxes did not change');
      return 'the two boxes were swapped';
    },
  },
  updateLogo3d: {
    area: 'Titles and graphics',
    what: 'Changes a 3D logo',
    run: async (c, f) => {
      const id = fx(f, 'logo3d');
      const l = must(c.show(), id, 'logo3d');
      const depth = l.depth === 30 ? 40 : 30;
      await c.act({ type: 'updateLogo3d', id, logo: { ...l, depth, color: '#aa3333' } });
      await until(c, (s) => kindOf(s, id, 'logo3d')?.depth === depth && kindOf(s, id, 'logo3d')?.color === '#aa3333', 'The logo did not change');
      return `depth ${depth}, red`;
    },
  },
  updateGraphic: {
    area: 'Titles and graphics',
    what: 'Changes a designed graphic',
    run: async (c, f) => {
      const id = fx(f, 'graphic');
      const g = must(c.show(), id, 'graphic');
      if (!g.elements.length) throw new Error('The designed graphic had nothing in it');
      const text = fresh('Sweep words');
      await c.act({ type: 'updateGraphic', id, graphic: { ...g, elements: g.elements.map((e, i) => (i === 0 ? { ...e, text } : e)) } });
      await until(c, (s) => kindOf(s, id, 'graphic')?.elements[0]?.text === text, 'The graphic did not change');
      return `first part read “${text}”`;
    },
  },
  updateTitler: {
    area: 'Titles and graphics',
    what: 'Changes a Lumora Titler graphic',
    run: async (c, f) => {
      const id = fx(f, 'titler');
      const t = must(c.show(), id, 'titler');
      const key = projectOf(t)?.variables[0]?.key ?? 'title';
      const value = fresh('Sweep');
      await c.act({ type: 'updateTitler', id, titler: { ...t, values: [{ key, value }] } });
      await until(c, (s) => kindOf(s, id, 'titler')?.values.some((v) => v.key === key && v.value === value) === true, 'The graphic did not change');
      return `${key} read “${value}”`;
    },
  },
  setTitlerValues: {
    area: 'Titles and graphics',
    what: 'Fills in a Titler graphic’s fields',
    run: async (c, f) => {
      const id = fx(f, 'titler');
      const key = projectOf(must(c.show(), id, 'titler'))?.variables[0]?.key ?? 'title';
      const value = fresh('Field');
      await c.act({ type: 'setTitlerValues', id, values: [{ key, value }] });
      await until(c, (s) => kindOf(s, id, 'titler')?.values.some((v) => v.key === key && v.value === value) === true, 'The field did not change');
      return `${key} read “${value}”`;
    },
  },
  setTitlerData: {
    area: 'Titles and graphics',
    what: 'Gives a Titler graphic its data rows',
    run: async (c, f) => {
      await titlerRows(c, fx(f, 'titler'));
      return '3 rows kept';
    },
  },
  titlerDataRow: {
    area: 'Titles and graphics',
    what: 'Chooses the data row a Titler graphic shows',
    run: async (c, f) => {
      const id = fx(f, 'titler');
      await titlerRows(c, id);
      await c.act({ type: 'titlerDataRow', id, row: 2 });
      await until(c, (s) => kindOf(s, id, 'titler')?.dataRow === 2, 'The row did not change');
      return 'row 3';
    },
  },
  titlerDataStep: {
    area: 'Titles and graphics',
    what: 'Steps a Titler graphic to the next data row',
    run: async (c, f) => {
      const id = fx(f, 'titler');
      await titlerRows(c, id);
      await c.act({ type: 'titlerDataRow', id, row: 0 });
      await until(c, (s) => kindOf(s, id, 'titler')?.dataRow === 0, 'The first row could not be chosen');
      await c.act({ type: 'titlerDataStep', id, delta: 1 });
      await until(c, (s) => kindOf(s, id, 'titler')?.dataRow === 1, 'It did not step to the next row');
      return 'row 1 → row 2';
    },
  },
  applyBrand: {
    area: 'Titles and graphics',
    what: 'Applies the event look to every title',
    run: async (c, f) => {
      const id = fx(f, 'scoreboard');
      const accent = c.show().event.brand.accent === '#c0392b' ? '#16a085' : '#c0392b';
      await c.act({ type: 'applyBrand', brand: { ...c.show().event.brand, accent } });
      await until(c, (s) => s.event.brand.accent === accent && kindOf(s, id, 'scoreboard')?.home.color === accent, 'The look did not reach the scoreboard');
      return `accent ${accent} reached the scoreboard`;
    },
  },
  updateSeating: {
    area: 'Titles and graphics',
    what: 'Changes the table finder’s guest list',
    run: async (c, f) => {
      const id = fx(f, 'seating');
      const st = must(c.show(), id, 'seating');
      await c.act({
        type: 'updateSeating',
        id,
        seating: {
          ...st,
          title: 'Sweep seats',
          guests: [
            { name: 'Avery Stone', table: '4' },
            { name: 'Sam Lee', table: '7' },
          ],
        },
      });
      await until(
        c,
        (s) => kindOf(s, id, 'seating')?.guests.length === 2 && kindOf(s, id, 'seating')?.title === 'Sweep seats',
        'The guest list did not change',
      );
      return '2 guests';
    },
  },

  // ----- playback -----
  play: {
    area: 'Playback',
    what: 'Plays a video',
    run: async (c, f) => {
      const id = video(f);
      await c.act({ type: 'play', id });
      await until(c, (s) => kindOf(s, id, 'video')?.playback.playing === true, 'The video did not play');
      return 'playing';
    },
  },
  pause: {
    area: 'Playback',
    what: 'Pauses a video',
    run: async (c, f) => {
      const id = video(f);
      await c.act({ type: 'play', id });
      await until(c, (s) => kindOf(s, id, 'video')?.playback.playing === true, 'The video did not play');
      await c.act({ type: 'pause', id });
      await until(c, (s) => kindOf(s, id, 'video')?.playback.playing === false, 'The video did not pause');
      return 'paused';
    },
  },
  seek: {
    area: 'Playback',
    what: 'Jumps to a place in a video',
    run: async (c, f) => {
      const id = video(f);
      const d = must(c.show(), id, 'video').durationS;
      const to = d > 0 ? Math.round(d * 40) / 100 : 3;
      await c.act({ type: 'seek', id, posS: to });
      await until(c, (s) => Math.abs((kindOf(s, id, 'video')?.playback.posS ?? -1) - to) < 0.01, 'It did not jump there');
      return `at ${to} s`;
    },
  },
  setDuration: {
    area: 'Playback',
    what: 'Records how long a video is',
    run: async (c, f) => {
      const id = video(f);
      const d = must(c.show(), id, 'video').durationS;
      const to = d > 0 ? d + 1 : 42;
      await c.act({ type: 'setDuration', id, durationS: to });
      await until(c, (s) => kindOf(s, id, 'video')?.durationS === to, 'The length was not kept');
      return `${to} s`;
    },
  },
  setSpeed: {
    area: 'Playback',
    what: 'Plays a video faster or slower',
    run: async (c, f) => {
      const id = video(f);
      await c.act({ type: 'setSpeed', id, speed: 1.5 });
      await until(c, (s) => s.sources.find((x) => x.id === id)?.speed === 1.5, 'The speed did not change');
      return '1.5 ×';
    },
  },
  setPlaylist: {
    area: 'Playback',
    what: 'Gives a video a list of videos to play',
    run: async (c, f) => {
      const id = video(f);
      const k = must(c.show(), id, 'video');
      const items = ['Sweep A', 'Sweep B'].map((name) => ({ path: k.path, name, durationS: k.durationS }));
      await c.act({ type: 'setPlaylist', id, playlist: { items, current: 0, autoNext: false, loopAll: false } });
      await until(c, (s) => s.sources.find((x) => x.id === id)?.playlist?.items.length === 2, 'The list was not kept');
      return '2 videos in the list';
    },
  },
  playlistGo: {
    area: 'Playback',
    what: 'Goes to another video in the list',
    run: async (c, f) => {
      const id = video(f);
      const k = must(c.show(), id, 'video');
      const items = ['Sweep A', 'Sweep B'].map((name) => ({ path: k.path, name, durationS: k.durationS }));
      await c.act({ type: 'setPlaylist', id, playlist: { items, current: 0, autoNext: false, loopAll: false } });
      await until(c, (s) => s.sources.find((x) => x.id === id)?.playlist?.items.length === 2, 'The list was not kept');
      await c.act({ type: 'playlistGo', id, index: 1 });
      await until(c, (s) => s.sources.find((x) => x.id === id)?.playlist?.current === 1, 'It did not go to the second video');
      return 'second video';
    },
  },

  // ----- overlays -----
  setOverlaySource: {
    area: 'Overlays',
    what: 'Chooses what an overlay shows',
    run: async (c, f) => {
      const ch = freeChannel(c.show());
      const id = fx(f, 'text');
      await c.act({ type: 'setOverlaySource', channel: ch, sourceId: id });
      await until(c, (s) => s.overlays[ch]?.sourceId === id, 'The overlay did not take the input');
      return `overlay ${ch + 1}: ${nameOf(c.show(), id)}`;
    },
  },
  updateOverlay: {
    area: 'Overlays',
    what: 'Changes where an overlay sits and how it looks',
    run: async (c, f) => {
      const ch = freeChannel(c.show());
      await c.act({ type: 'setOverlaySource', channel: ch, sourceId: fx(f, 'text') });
      await c.act({ type: 'updateOverlay', channel: ch, patch: { opacity: 0.5, frame: { x: 6, y: 72, w: 50, h: 16 }, animMs: 300 } });
      await until(c, (s) => s.overlays[ch]?.opacity === 0.5 && s.overlays[ch]?.frame.y === 72 && s.overlays[ch]?.animMs === 300, 'The overlay did not change');
      return 'half see-through, as a lower third';
    },
  },
  setOverlayOn: {
    area: 'Overlays',
    what: 'Puts an overlay on air',
    run: async (c, f) => {
      const ch = await onAirUnseen(c, fx(f, 'text'));
      return `overlay ${ch + 1} on air`;
    },
  },
  setOverlayInNext: {
    area: 'Overlays',
    what: 'Lines up an overlay to come on with the next take',
    run: async (c, f) => {
      const ch = freeChannel(c.show());
      await c.act({ type: 'setOverlaySource', channel: ch, sourceId: fx(f, 'text') });
      await c.act({ type: 'setOverlayInNext', channel: ch, value: true });
      await until(c, (s) => s.overlays[ch]?.inNext === true, 'The overlay was not lined up');
      return `overlay ${ch + 1} lined up in Next`;
    },
  },
  overlaysOff: {
    area: 'Overlays',
    what: 'Takes every overlay off',
    run: async (c, f) => {
      await onAirUnseen(c, fx(f, 'text'));
      await c.act({ type: 'overlaysOff' });
      await until(c, (s) => s.overlays.every((o) => !o.on && !o.inNext), 'An overlay stayed on');
      return 'every overlay went off';
    },
  },

  // ----- countdowns -----
  updateCountdown: {
    area: 'Countdowns and clocks',
    what: 'Changes a countdown’s words',
    run: async (c, f) => {
      const id = fx(f, 'countdown');
      const label = fresh('Sweep starts in');
      await c.act({ type: 'updateCountdown', id, patch: { label, endText: 'Here we go' } });
      await until(
        c,
        (s) => kindOf(s, id, 'countdown')?.timer.label === label && kindOf(s, id, 'countdown')?.timer.endText === 'Here we go',
        'The words did not change',
      );
      return `“${label}”`;
    },
  },
  setCountdownLength: {
    area: 'Countdowns and clocks',
    what: 'Sets how long a countdown is',
    run: async (c, f) => {
      const id = fx(f, 'countdown');
      const ms = must(c.show(), id, 'countdown').timer.lengthMs === 90_000 ? 120_000 : 90_000;
      await c.act({ type: 'setCountdownLength', id, lengthMs: ms });
      await until(
        c,
        (s) => kindOf(s, id, 'countdown')?.timer.lengthMs === ms && kindOf(s, id, 'countdown')?.timer.remainingMs === ms,
        'The length did not change',
      );
      return `${ms / 1000} s`;
    },
  },
  startCountdown: {
    area: 'Countdowns and clocks',
    what: 'Starts a countdown',
    run: async (c, f) => {
      await countdownStarted(c, fx(f, 'countdown'));
      return 'counting down';
    },
  },
  pauseCountdown: {
    area: 'Countdowns and clocks',
    what: 'Pauses a countdown',
    run: async (c, f) => {
      const id = fx(f, 'countdown');
      await countdownStarted(c, id);
      await c.act({ type: 'pauseCountdown', id });
      await until(c, (s) => kindOf(s, id, 'countdown')?.timer.endsAt === null, 'The countdown kept going');
      return `held at ${Math.round(must(c.show(), id, 'countdown').timer.remainingMs / 1000)} s`;
    },
  },
  resetCountdown: {
    area: 'Countdowns and clocks',
    what: 'Resets a countdown',
    run: async (c, f) => {
      const id = fx(f, 'countdown');
      await countdownStarted(c, id);
      await c.act({ type: 'resetCountdown', id });
      await until(
        c,
        (s) => {
          const t = kindOf(s, id, 'countdown')?.timer;
          return !!t && t.endsAt === null && t.remainingMs === t.lengthMs;
        },
        'The countdown did not go back to its full length',
      );
      return 'back to its full length';
    },
  },
  addCountdownTime: {
    area: 'Countdowns and clocks',
    what: 'Adds time to a countdown',
    run: async (c, f) => {
      const id = fx(f, 'countdown');
      await c.act({ type: 'resetCountdown', id });
      await until(c, (s) => kindOf(s, id, 'countdown')?.timer.endsAt === null, 'The countdown could not be stopped first');
      const was = must(c.show(), id, 'countdown').timer.remainingMs;
      await c.act({ type: 'addCountdownTime', id, ms: 60_000 });
      await until(c, (s) => kindOf(s, id, 'countdown')?.timer.remainingMs === was + 60_000, 'The minute was not added');
      return 'one minute more';
    },
  },
  setCountdownRemaining: {
    area: 'Countdowns and clocks',
    what: 'Sets the time left on a countdown',
    run: async (c, f) => {
      const id = fx(f, 'countdown');
      await c.act({ type: 'resetCountdown', id });
      await c.act({ type: 'setCountdownRemaining', id, ms: 42_000 });
      await until(c, (s) => kindOf(s, id, 'countdown')?.timer.remainingMs === 42_000, 'The time left did not change');
      return '42 s left';
    },
  },
  countdownTo: {
    area: 'Countdowns and clocks',
    what: 'Counts down to a time of day',
    run: async (c, f) => {
      const id = fx(f, 'countdown');
      const at = Date.now() + 10 * 60_000;
      await c.act({ type: 'countdownTo', id, at });
      await until(c, (s) => kindOf(s, id, 'countdown')?.timer.endsAt === at, 'The countdown was not set to end then');
      return 'ends in 10 minutes';
    },
  },

  // ----- scoreboard -----
  updateScoreboard: {
    area: 'Scoreboard',
    what: 'Changes a scoreboard’s teams',
    run: async (c, f) => {
      const id = fx(f, 'scoreboard');
      const sb = must(c.show(), id, 'scoreboard');
      const name = sb.home.name === 'Lions' ? 'Tigers' : 'Lions';
      await c.act({ type: 'updateScoreboard', id, scoreboard: { ...sb, home: { ...sb.home, name }, period: '2nd' } });
      await until(c, (s) => kindOf(s, id, 'scoreboard')?.home.name === name && kindOf(s, id, 'scoreboard')?.period === '2nd', 'The teams did not change');
      return `${name}, 2nd period`;
    },
  },
  score: {
    area: 'Scoreboard',
    what: 'Adds points',
    run: async (c, f) => {
      const id = fx(f, 'scoreboard');
      const was = must(c.show(), id, 'scoreboard').home.score;
      await c.act({ type: 'score', id, side: 'home', delta: 3 });
      await until(c, (s) => kindOf(s, id, 'scoreboard')?.home.score === was + 3, 'The points were not added');
      return `home ${was} → ${was + 3}`;
    },
  },
  scoreReset: {
    area: 'Scoreboard',
    what: 'Sets the scores back to 0',
    run: async (c, f) => {
      const id = fx(f, 'scoreboard');
      const was = must(c.show(), id, 'scoreboard').away.score;
      await c.act({ type: 'score', id, side: 'away', delta: 2 });
      await until(c, (s) => kindOf(s, id, 'scoreboard')?.away.score === was + 2, 'The points could not be added first');
      await c.act({ type: 'scoreReset', id });
      await until(c, (s) => kindOf(s, id, 'scoreboard')?.home.score === 0 && kindOf(s, id, 'scoreboard')?.away.score === 0, 'The scores did not go to 0');
      return '0 – 0';
    },
  },
  scoreClock: {
    area: 'Scoreboard',
    what: 'Starts the game clock',
    run: async (c, f) => {
      const id = fx(f, 'scoreboard');
      try {
        await c.act({ type: 'scoreClock', id, run: true });
        await until(c, (s) => kindOf(s, id, 'scoreboard')?.clock.since != null, 'The clock did not start');
        await c.act({ type: 'scoreClock', id, run: false });
        await until(c, (s) => kindOf(s, id, 'scoreboard')?.clock.since === null, 'The clock did not stop');
      } finally {
        await c.act({ type: 'scoreClock', id, run: false });
      }
      return 'started and stopped';
    },
  },
  scoreClockSet: {
    area: 'Scoreboard',
    what: 'Sets the game clock',
    run: async (c, f) => {
      const id = fx(f, 'scoreboard');
      await c.act({ type: 'scoreClock', id, run: false });
      await c.act({ type: 'scoreClockSet', id, ms: 120_000 });
      await until(c, (s) => kindOf(s, id, 'scoreboard')?.clock.runMs === 120_000, 'The clock was not set');
      return 'at 2:00';
    },
  },

  // ----- slides and lyrics -----
  updateSlideshow: {
    area: 'Slides and lyrics',
    what: 'Changes a slideshow',
    run: async (c, f) => {
      const id = fx(f, 'slideshow');
      const sh = must(c.show(), id, 'slideshow');
      const background = sh.background === '#222222' ? '#333333' : '#222222';
      await c.act({ type: 'updateSlideshow', id, slideshow: { ...sh, background, looping: !sh.looping } });
      await until(
        c,
        (s) => kindOf(s, id, 'slideshow')?.background === background && kindOf(s, id, 'slideshow')?.looping === !sh.looping,
        'The slideshow did not change',
      );
      return `background ${background}`;
    },
  },
  slideNext: {
    area: 'Slides and lyrics',
    what: 'Goes to the next slide',
    run: async (c, f) => {
      const id = fx(f, 'slideshow');
      await slide(c, id, 0);
      await c.act({ type: 'slideNext', id });
      await until(c, (s) => kindOf(s, id, 'slideshow')?.current === 1, 'It did not go to slide 2');
      return 'slide 1 → 2';
    },
  },
  slidePrevious: {
    area: 'Slides and lyrics',
    what: 'Goes back a slide',
    run: async (c, f) => {
      const id = fx(f, 'slideshow');
      await slide(c, id, 1);
      await c.act({ type: 'slidePrevious', id });
      await until(c, (s) => kindOf(s, id, 'slideshow')?.current === 0, 'It did not go back to slide 1');
      return 'slide 2 → 1';
    },
  },
  slideGo: {
    area: 'Slides and lyrics',
    what: 'Goes to a chosen slide',
    run: async (c, f) => {
      await slide(c, fx(f, 'slideshow'), 1);
      return 'slide 2';
    },
  },
  slideBlack: {
    area: 'Slides and lyrics',
    what: 'Blacks out the slides',
    run: async (c, f) => {
      const id = fx(f, 'slideshow');
      await c.act({ type: 'slideBlack', id, value: true });
      await until(c, (s) => kindOf(s, id, 'slideshow')?.black === true, 'The slides were not blacked out');
      await c.act({ type: 'slideBlack', id, value: false });
      await until(c, (s) => kindOf(s, id, 'slideshow')?.black === false, 'The slides did not come back');
      return 'black, then back';
    },
  },
  updateLyrics: {
    area: 'Slides and lyrics',
    what: 'Changes a song',
    run: async (c, f) => {
      const id = fx(f, 'lyrics');
      const l = must(c.show(), id, 'lyrics');
      const title = fresh('Sweep song');
      await c.act({ type: 'updateLyrics', id, lyrics: { ...l, title, place: l.place === 'low' ? 'middle' : 'low' } });
      await until(c, (s) => kindOf(s, id, 'lyrics')?.title === title, 'The song did not change');
      return `“${title}”`;
    },
  },
  lyricsGo: {
    area: 'Slides and lyrics',
    what: 'Goes to a part of a song',
    run: async (c, f) => {
      await lyricsAt(c, fx(f, 'lyrics'), 2);
      return 'part 3';
    },
  },
  lyricsNext: {
    area: 'Slides and lyrics',
    what: 'Goes to the next part of a song',
    run: async (c, f) => {
      const id = fx(f, 'lyrics');
      await lyricsAt(c, id, 0);
      await c.act({ type: 'lyricsNext', id });
      await until(c, (s) => kindOf(s, id, 'lyrics')?.current === 1, 'It did not go to part 2');
      return 'part 1 → 2';
    },
  },
  lyricsPrevious: {
    area: 'Slides and lyrics',
    what: 'Goes back a part of a song',
    run: async (c, f) => {
      const id = fx(f, 'lyrics');
      await lyricsAt(c, id, 2);
      await c.act({ type: 'lyricsPrevious', id });
      await until(c, (s) => kindOf(s, id, 'lyrics')?.current === 1, 'It did not go back to part 2');
      return 'part 3 → 2';
    },
  },
  lyricsBlank: {
    area: 'Slides and lyrics',
    what: 'Hides the words of a song',
    run: async (c, f) => {
      const id = fx(f, 'lyrics');
      await c.act({ type: 'lyricsBlank', id, value: true });
      await until(c, (s) => kindOf(s, id, 'lyrics')?.blank === true, 'The words were not hidden');
      return 'hidden';
    },
  },

  // ----- credits -----
  updateCredits: {
    area: 'Credits',
    what: 'Changes the credits',
    run: async (c, f) => {
      const id = fx(f, 'credits');
      const cr = must(c.show(), id, 'credits');
      const title = fresh('Sweep thanks');
      await c.act({ type: 'updateCredits', id, credits: { ...cr, title, names: [...cr.names, 'Jamie Park — Lights'] } });
      await until(
        c,
        (s) => kindOf(s, id, 'credits')?.title === title && kindOf(s, id, 'credits')?.names.length === cr.names.length + 1,
        'The credits did not change',
      );
      return `“${title}”, one more name`;
    },
  },
  creditsPlay: {
    area: 'Credits',
    what: 'Stops and starts the credits rolling',
    run: async (c, f) => {
      const id = fx(f, 'credits');
      // Credits roll only while seen: on air in an overlay nobody can see.
      await onAirUnseen(c, id);
      await until(c, (s) => kindOf(s, id, 'credits')?.playing === true, 'The credits did not roll when they went on air');
      await c.act({ type: 'creditsPlay', id, value: false });
      await until(c, (s) => kindOf(s, id, 'credits')?.playing === false, 'The credits did not stop');
      await c.act({ type: 'creditsPlay', id, value: true });
      await until(c, (s) => kindOf(s, id, 'credits')?.playing === true, 'The credits did not roll again');
      return 'stopped, then rolled again';
    },
  },
  creditsRestart: {
    area: 'Credits',
    what: 'Rolls the credits from the top',
    run: async (c, f) => {
      const id = fx(f, 'credits');
      await onAirUnseen(c, id);
      await c.sleep(300);
      await c.act({ type: 'creditsPlay', id, value: false });
      await until(c, (s) => kindOf(s, id, 'credits')?.playing === false && (kindOf(s, id, 'credits')?.posMs ?? 0) > 0, 'The credits did not roll on');
      await c.act({ type: 'creditsRestart', id });
      await until(c, (s) => kindOf(s, id, 'credits')?.posMs === 0, 'The credits did not go back to the top');
      return 'back to the top';
    },
  },
  creditsSpeed: {
    area: 'Credits',
    what: 'Changes how fast the credits roll',
    run: async (c, f) => {
      const id = fx(f, 'credits');
      const speed = must(c.show(), id, 'credits').speed === 120 ? 90 : 120;
      await c.act({ type: 'creditsSpeed', id, speed });
      await until(c, (s) => kindOf(s, id, 'credits')?.speed === speed, 'The speed did not change');
      return `${speed} px a second`;
    },
  },

  // ----- pesukim and scripture -----
  pesukimNext: {
    area: 'Pesukim and scripture',
    what: 'Goes to the next word of the Pesukim',
    run: async (c, f) => {
      const id = fx(f, 'pesukim');
      await pesukimAt(c, id, 0, 0);
      await c.act({ type: 'pesukimNext', id });
      await until(c, (s) => placeOf(s, id)?.word === 1, 'It did not go to the next word');
      return 'word 1 → 2';
    },
  },
  pesukimSkipVideo: {
    area: 'Pesukim and scripture',
    what: 'Skips the video played between two pesukim',
    run: async (c, f) => {
      const id = fx(f, 'pesukim');
      const vid = video(f);
      const p = must(c.show(), id, 'pesukim');
      // A video before pasuk 2; at the last word of pasuk 1, Next shows the child's name (when there is one), then Next plays the video where the words are on air.
      await c.act({ type: 'updatePesukim', id, pesukim: p.pesukim.map((x, i) => ({ ...x, videoBefore: i === 1 ? vid : null })) });
      await until(c, (s) => kindOf(s, id, 'pesukim')?.pesukim[1]?.videoBefore === vid, 'The video could not be set before pasuk 2');
      await pesukimAt(c, id, 0, Math.max(0, wordsOf(p.pesukim[0]?.text ?? '').length - 1));
      const ch = await onAirUnseen(c, id);
      const screen = c.show().overlays[ch]?.screens.find((x) => x !== 'monitor') ?? 'live';
      const was = c.show().screens[screen].program;
      await c.act({ type: 'pesukimNext', id });
      await until(c, (s) => placeOf(s, id)?.pasuk === 1, 'Next did not move on to pasuk 2');
      if (kindOf(c.show(), id, 'pesukim')?.place.intro) {
        if (kindOf(c.show(), id, 'pesukim')?.between != null) throw new Error('The video played before the child’s name');
        await c.act({ type: 'pesukimNext', id });
      }
      await until(c, (s) => kindOf(s, id, 'pesukim')?.between != null && s.screens[screen].program === vid, 'The video between the pesukim did not start');
      await c.act({ type: 'pesukimSkipVideo', id });
      await until(
        c,
        (s) => kindOf(s, id, 'pesukim')?.between == null && s.screens[screen].program === was,
        'Skipping the video did not put back what was on air',
      );
      return `the video played, then was skipped back to ${nameOf(c.show(), was)}`;
    },
  },
  pesukimBack: {
    area: 'Pesukim and scripture',
    what: 'Goes back a word of the Pesukim',
    run: async (c, f) => {
      const id = fx(f, 'pesukim');
      await pesukimAt(c, id, 0, 2);
      await c.act({ type: 'pesukimBack', id });
      await until(c, (s) => placeOf(s, id)?.word === 1, 'It did not go back a word');
      return 'word 3 → 2';
    },
  },
  pesukimAddWord: {
    area: 'Pesukim and scripture',
    what: 'Adds the next word to the one being said',
    run: async (c, f) => {
      const id = fx(f, 'pesukim');
      await pesukimAt(c, id, 0, 0);
      await c.act({ type: 'pesukimAddWord', id });
      await until(c, (s) => placeOf(s, id)?.added === 1, 'The word was not added');
      return 'two words together';
    },
  },
  pesukimGo: {
    area: 'Pesukim and scripture',
    what: 'Goes to a chosen pasuk and word',
    run: async (c, f) => {
      await pesukimAt(c, fx(f, 'pesukim'), 2, 1);
      return 'pasuk 3, word 2';
    },
  },
  pesukimWhole: {
    area: 'Pesukim and scripture',
    what: 'Shows the whole pasuk',
    run: async (c, f) => {
      const id = fx(f, 'pesukim');
      await c.act({ type: 'pesukimWhole', id, value: true });
      await until(c, (s) => placeOf(s, id)?.whole === true, 'The whole pasuk did not show');
      return 'whole pasuk';
    },
  },
  pesukimBlank: {
    area: 'Pesukim and scripture',
    what: 'Hides the Pesukim words',
    run: async (c, f) => {
      const id = fx(f, 'pesukim');
      await c.act({ type: 'pesukimBlank', id, value: true });
      await until(c, (s) => placeOf(s, id)?.blank === true, 'The words were not hidden');
      return 'hidden';
    },
  },
  updatePesukim: {
    area: 'Pesukim and scripture',
    what: 'Changes the Pesukim’s look and names',
    run: async (c, f) => {
      const id = fx(f, 'pesukim');
      const p = must(c.show(), id, 'pesukim');
      const design = p.look.design === 'royal' ? 'gold' : 'royal';
      await c.act({ type: 'updatePesukim', id, look: { ...p.look, design }, pesukim: p.pesukim.map((x, i) => (i === 11 ? { ...x, child: 'Avery' } : x)) });
      await until(
        c,
        (s) => kindOf(s, id, 'pesukim')?.look.design === design && kindOf(s, id, 'pesukim')?.pesukim[11]?.child === 'Avery',
        'The look did not change',
      );
      return `${design} design`;
    },
  },
  updateScripture: {
    area: 'Pesukim and scripture',
    what: 'Changes a Tanach passage',
    run: async (c, f) => {
      const id = fx(f, 'scripture');
      const sc = must(c.show(), id, 'scripture');
      const lang = sc.lang === 'en' ? 'he' : 'en';
      await c.act({ type: 'updateScripture', id, scripture: { ...sc, lang, showRef: !sc.showRef } });
      await until(c, (s) => kindOf(s, id, 'scripture')?.lang === lang && kindOf(s, id, 'scripture')?.showRef === !sc.showRef, 'The passage did not change');
      return `language ${lang}`;
    },
  },
  scriptureStep: {
    area: 'Pesukim and scripture',
    what: 'Goes to the next verse',
    run: async (c, f) => {
      const id = fx(f, 'scripture');
      const from = must(c.show(), id, 'scripture').from;
      await c.act({ type: 'scriptureGo', id, verse: from });
      await until(c, (s) => kindOf(s, id, 'scripture')?.current === from, 'The first verse did not come up');
      await c.act({ type: 'scriptureStep', id, delta: 1 });
      await until(c, (s) => kindOf(s, id, 'scripture')?.current === from + 1, 'It did not go to the next verse');
      return `verse ${from} → ${from + 1}`;
    },
  },
  scriptureGo: {
    area: 'Pesukim and scripture',
    what: 'Goes to a chosen verse',
    run: async (c, f) => {
      const id = fx(f, 'scripture');
      const to = must(c.show(), id, 'scripture').to;
      await c.act({ type: 'scriptureGo', id, verse: to });
      await until(c, (s) => kindOf(s, id, 'scripture')?.current === to, 'It did not go to the verse');
      return `verse ${to}`;
    },
  },
  scriptureBlank: {
    area: 'Pesukim and scripture',
    what: 'Hides the verse',
    run: async (c, f) => {
      const id = fx(f, 'scripture');
      await c.act({ type: 'scriptureBlank', id, value: true });
      await until(c, (s) => kindOf(s, id, 'scripture')?.blank === true, 'The verse was not hidden');
      return 'hidden';
    },
  },
  updateZmanim: {
    area: 'Pesukim and scripture',
    what: 'Changes how the zmanim look',
    run: async (c, f) => {
      const id = fx(f, 'zmanim');
      const style = must(c.show(), id, 'zmanim').style === 'bar' ? 'card' : 'bar';
      await c.act({ type: 'updateZmanim', id, zmanim: { style } });
      await until(c, (s) => kindOf(s, id, 'zmanim')?.style === style, 'The look did not change');
      return style;
    },
  },

  // ----- audience -----
  updateRaffle: {
    area: 'Audience',
    what: 'Changes a raffle’s prize',
    run: async (c, f) => {
      const id = fx(f, 'raffle');
      const prize = fresh('A test prize');
      await c.act({ type: 'updateRaffle', id, raffle: { ...must(c.show(), id, 'raffle'), prize } });
      await until(c, (s) => kindOf(s, id, 'raffle')?.prize === prize, 'The prize did not change');
      return `“${prize}”`;
    },
  },
  raffleOpen: {
    area: 'Audience',
    what: 'Opens a raffle to names from phones',
    run: async (c, f) => {
      const id = fx(f, 'raffle');
      await c.act({ type: 'raffleOpen', id, value: true });
      await until(c, (s) => kindOf(s, id, 'raffle')?.open === true, 'The raffle did not open');
      return 'open';
    },
  },
  raffleJoin: {
    area: 'Audience',
    what: 'Takes a name from a phone into a raffle',
    run: async (c, f) => {
      const id = fx(f, 'raffle');
      const name = fresh('Avery');
      await c.act({ type: 'raffleOpen', id, value: true });
      await c.act({ type: 'raffleJoin', id, name });
      await until(c, (s) => !!kindOf(s, id, 'raffle')?.entries.some((e) => e.name === name), 'The name was not taken');
      return `${name} joined`;
    },
  },
  raffleAdd: {
    area: 'Audience',
    what: 'Adds names to a raffle',
    run: async (c, f) => {
      await raffleNames(c, fx(f, 'raffle'), ['Avery Stone', 'Sam Lee', 'Riley Chen']);
      return '3 names added';
    },
  },
  raffleRemove: {
    area: 'Audience',
    what: 'Removes a name from a raffle',
    run: async (c, f) => {
      const id = fx(f, 'raffle');
      const name = fresh('Remove me');
      await raffleNames(c, id, [name]);
      const entry = must(c.show(), id, 'raffle').entries.find((e) => e.name === name)!.id;
      await c.act({ type: 'raffleRemove', id, entry });
      await until(c, (s) => !kindOf(s, id, 'raffle')?.entries.some((e) => e.id === entry), 'The name was not removed');
      return 'the name was gone';
    },
  },
  raffleDraw: {
    area: 'Audience',
    what: 'Draws a raffle winner',
    run: async (c, f) => {
      const id = fx(f, 'raffle');
      await raffleNames(c, id, [fresh('Avery'), fresh('Sam'), fresh('Riley')]);
      const was = must(c.show(), id, 'raffle').winners.length;
      await c.act({ type: 'raffleDraw', id });
      await until(c, (s) => kindOf(s, id, 'raffle')?.winners.length === was + 1 && kindOf(s, id, 'raffle')?.draw != null, 'No winner was drawn');
      const r = must(c.show(), id, 'raffle');
      return `winner: ${r.entries.find((e) => e.id === r.winners[r.winners.length - 1])?.name ?? '?'}`;
    },
  },
  raffleReset: {
    area: 'Audience',
    what: 'Clears a raffle’s winners',
    run: async (c, f) => {
      const id = fx(f, 'raffle');
      await raffleNames(c, id, [fresh('Avery'), fresh('Sam')]);
      await c.act({ type: 'raffleDraw', id });
      await until(c, (s) => (kindOf(s, id, 'raffle')?.winners.length ?? 0) > 0, 'No winner could be drawn first');
      await c.act({ type: 'raffleReset', id });
      await until(c, (s) => kindOf(s, id, 'raffle')?.winners.length === 0 && kindOf(s, id, 'raffle')?.draw === null, 'The winners were not cleared');
      return 'no winners';
    },
  },
  updateTrivia: {
    area: 'Audience',
    what: 'Changes a trivia game',
    run: async (c, f) => {
      const id = fx(f, 'trivia');
      await triviaReady(c, id);
      const title = fresh('Sweep quiz');
      await c.act({ type: 'updateTrivia', id, trivia: { ...must(c.show(), id, 'trivia'), title } });
      await until(c, (s) => kindOf(s, id, 'trivia')?.title === title, 'The game did not change');
      return `“${title}”`;
    },
  },
  triviaAsk: {
    area: 'Audience',
    what: 'Asks a trivia question',
    run: async (c, f) => {
      const id = fx(f, 'trivia');
      await triviaReady(c, id);
      await c.act({ type: 'triviaAsk', id, index: 1 });
      await until(c, (s) => kindOf(s, id, 'trivia')?.phase === 'asking' && kindOf(s, id, 'trivia')?.current === 1, 'The question was not asked');
      return 'question 2 asked';
    },
  },
  triviaReveal: {
    area: 'Audience',
    what: 'Shows the right answer',
    run: async (c, f) => {
      const id = fx(f, 'trivia');
      await askFirst(c, id);
      await c.act({ type: 'triviaReveal', id });
      await until(c, (s) => kindOf(s, id, 'trivia')?.phase === 'reveal', 'The answer was not shown');
      return 'answer shown';
    },
  },
  triviaBoard: {
    area: 'Audience',
    what: 'Shows the trivia leaderboard',
    run: async (c, f) => {
      const id = fx(f, 'trivia');
      await c.act({ type: 'triviaBoard', id, value: true });
      await until(c, (s) => kindOf(s, id, 'trivia')?.phase === 'leaderboard', 'The leaderboard did not show');
      return 'leaderboard';
    },
  },
  triviaAnswer: {
    area: 'Audience',
    what: 'Takes an answer from a phone',
    run: async (c, f) => {
      const id = fx(f, 'trivia');
      await askFirst(c, id);
      const q = must(c.show(), id, 'trivia').questions[0]!;
      await c.act({ type: 'triviaAnswer', id, key: 'sweep-player', name: 'Avery', question: 0, option: q.correct });
      await until(c, (s) => kindOf(s, id, 'trivia')?.answers.some((a) => a.key === 'sweep-player') === true, 'The answer was not taken');
      return 'one answer in';
    },
  },
  triviaReset: {
    area: 'Audience',
    what: 'Starts a trivia game over',
    run: async (c, f) => {
      const id = fx(f, 'trivia');
      await askFirst(c, id);
      await c.act({ type: 'triviaAnswer', id, key: 'sweep-reset', name: 'Sam', question: 0, option: 0 });
      await until(c, (s) => (kindOf(s, id, 'trivia')?.players.length ?? 0) > 0, 'No player could join first');
      await c.act({ type: 'triviaReset', id, players: true });
      await until(c, (s) => kindOf(s, id, 'trivia')?.phase === 'join' && kindOf(s, id, 'trivia')?.players.length === 0, 'The game did not start over');
      return 'no players, waiting to start';
    },
  },
  updatePoll: {
    area: 'Audience',
    what: 'Changes a poll’s question',
    run: async (c, f) => {
      const id = fx(f, 'poll');
      const question = fresh('Which song next?');
      await c.act({ type: 'updatePoll', id, poll: { ...must(c.show(), id, 'poll'), question } });
      await until(c, (s) => kindOf(s, id, 'poll')?.question === question, 'The question did not change');
      return `“${question}”`;
    },
  },
  pollOpen: {
    area: 'Audience',
    what: 'Opens a poll to votes',
    run: async (c, f) => {
      const id = fx(f, 'poll');
      await c.act({ type: 'pollOpen', id, value: true });
      await until(c, (s) => kindOf(s, id, 'poll')?.open === true, 'The poll did not open');
      return 'open';
    },
  },
  pollShowResults: {
    area: 'Audience',
    what: 'Shows or hides a poll’s results',
    run: async (c, f) => {
      const id = fx(f, 'poll');
      const to = !must(c.show(), id, 'poll').showResults;
      await c.act({ type: 'pollShowResults', id, value: to });
      await until(c, (s) => kindOf(s, id, 'poll')?.showResults === to, 'The setting did not change');
      return to ? 'results shown' : 'results hidden';
    },
  },
  pollVote: {
    area: 'Audience',
    what: 'Takes a vote from a phone',
    run: async (c, f) => {
      await vote(c, fx(f, 'poll'));
      return 'one vote counted';
    },
  },
  pollReset: {
    area: 'Audience',
    what: 'Clears a poll’s votes',
    run: async (c, f) => {
      const id = fx(f, 'poll');
      await vote(c, id);
      const round = must(c.show(), id, 'poll').round;
      await c.act({ type: 'pollReset', id });
      await until(
        c,
        (s) => kindOf(s, id, 'poll')?.votes.every((v) => v === 0) === true && kindOf(s, id, 'poll')?.round === round + 1,
        'The votes were not cleared',
      );
      return 'no votes, a new round';
    },
  },
  pollWord: {
    area: 'Audience',
    what: 'Takes a word for the word cloud',
    run: async (c, f) => {
      const id = fx(f, 'wordcloud');
      await c.act({ type: 'pollOpen', id, value: true });
      await until(c, (s) => kindOf(s, id, 'poll')?.open === true, 'The word cloud did not open');
      await c.act({ type: 'pollWord', id, round: must(c.show(), id, 'poll').round, text: 'sunshine' });
      await until(c, (s) => kindOf(s, id, 'poll')?.words.some((w) => w.text === 'sunshine') === true, 'The word was not taken');
      return '“sunshine” in the cloud';
    },
  },
  pollWordRemove: {
    area: 'Audience',
    what: 'Takes a word out of the word cloud',
    run: async (c, f) => {
      const id = fx(f, 'wordcloud');
      await c.act({ type: 'pollOpen', id, value: true });
      await until(c, (s) => kindOf(s, id, 'poll')?.open === true, 'The word cloud did not open');
      await c.act({ type: 'pollWord', id, round: must(c.show(), id, 'poll').round, text: 'rainbow' });
      await until(c, (s) => kindOf(s, id, 'poll')?.words.some((w) => w.text === 'rainbow') === true, 'The word could not be added first');
      await c.act({ type: 'pollWordRemove', id, word: 'rainbow' });
      await until(c, (s) => kindOf(s, id, 'poll')?.words.some((w) => w.text === 'rainbow') === false, 'The word stayed');
      return 'the word was gone';
    },
  },
  pollComment: {
    area: 'Audience',
    what: 'Takes a rating with a comment',
    run: async (c, f) => {
      const id = fx(f, 'rating');
      await c.act({ type: 'pollOpen', id, value: true });
      await until(c, (s) => kindOf(s, id, 'poll')?.open === true, 'The rating did not open');
      const text = fresh('Great show');
      await c.act({ type: 'pollComment', id, round: must(c.show(), id, 'poll').round, stars: 5, text });
      await until(c, (s) => kindOf(s, id, 'poll')?.comments.some((x) => x.text === text) === true, 'The comment was not taken');
      return '5 stars, one comment';
    },
  },
  updateReactions: {
    area: 'Audience',
    what: 'Changes where reactions float up',
    run: async (c, f) => {
      const id = fx(f, 'reactions');
      const r = must(c.show(), id, 'reactions');
      const side = r.side === 'left' ? 'right' : 'left';
      await c.act({ type: 'updateReactions', id, reactions: { ...r, side } });
      await until(c, (s) => kindOf(s, id, 'reactions')?.side === side, 'The side did not change');
      return side;
    },
  },
  reactionsOpen: {
    area: 'Audience',
    what: 'Opens reactions to phones',
    run: async (c, f) => {
      const id = fx(f, 'reactions');
      await c.act({ type: 'reactionsOpen', id, value: true });
      await until(c, (s) => kindOf(s, id, 'reactions')?.open === true, 'Reactions did not open');
      return 'open';
    },
  },
  react: {
    area: 'Audience',
    what: 'Takes reactions from phones',
    run: async (c, f) => {
      await reactWith(c, fx(f, 'reactions'));
      return '3 reactions counted';
    },
  },
  reactionsReset: {
    area: 'Audience',
    what: 'Clears the reaction counts',
    run: async (c, f) => {
      const id = fx(f, 'reactions');
      await reactWith(c, id);
      await c.act({ type: 'reactionsReset', id });
      await until(c, (s) => kindOf(s, id, 'reactions')?.counts.every((n) => n === 0) === true, 'The counts were not cleared');
      return 'all 0';
    },
  },
  updateWall: {
    area: 'Audience',
    what: 'Changes a messages wall',
    run: async (c, f) => {
      const id = fx(f, 'wall');
      const w = must(c.show(), id, 'wall');
      const title = fresh('Sweep wall');
      const style = w.style === 'grid' ? 'cards' : 'grid';
      await c.act({ type: 'updateWall', id, wall: { ...w, title, style } });
      await until(c, (s) => kindOf(s, id, 'wall')?.title === title && kindOf(s, id, 'wall')?.style === style, 'The wall did not change');
      return `“${title}”, ${style}`;
    },
  },
  wallOpen: {
    area: 'Audience',
    what: 'Opens a messages wall to phones',
    run: async (c, f) => {
      const id = fx(f, 'wall');
      await c.act({ type: 'wallOpen', id, value: true });
      await until(c, (s) => kindOf(s, id, 'wall')?.open === true, 'The wall did not open');
      return 'open';
    },
  },
  wallPost: {
    area: 'Audience',
    what: 'Takes a message from a phone',
    run: async (c, f) => {
      const id = fx(f, 'wall');
      const text = fresh('From a phone');
      await c.act({ type: 'wallOpen', id, value: true });
      await c.act({ type: 'wallPost', id, name: 'Sam', text });
      await until(c, (s) => kindOf(s, id, 'wall')?.messages.some((m) => m.text === text) === true, 'The message was not taken');
      return 'one message waiting';
    },
  },
  wallAdd: {
    area: 'Audience',
    what: 'Adds a message to the wall',
    run: async (c, f) => {
      const id = fx(f, 'wall');
      const m = await wallMessage(c, id);
      if (!must(c.show(), id, 'wall').messages.find((x) => x.id === m)?.approved) throw new Error('The operator’s message was not let through');
      return 'one message on the wall';
    },
  },
  wallApprove: {
    area: 'Audience',
    what: 'Lets a message through (or holds it back)',
    run: async (c, f) => {
      const id = fx(f, 'wall');
      const m = await wallMessage(c, id);
      await c.act({ type: 'wallApprove', id, message: m, value: false });
      await until(c, (s) => kindOf(s, id, 'wall')?.messages.find((x) => x.id === m)?.approved === false, 'The message was not held back');
      await c.act({ type: 'wallApprove', id, message: m, value: true });
      await until(c, (s) => kindOf(s, id, 'wall')?.messages.find((x) => x.id === m)?.approved === true, 'The message was not let through');
      return 'held back, then let through';
    },
  },
  wallPin: {
    area: 'Audience',
    what: 'Pins a message',
    run: async (c, f) => {
      const id = fx(f, 'wall');
      const m = await wallMessage(c, id);
      await c.act({ type: 'wallPin', id, message: m });
      await until(c, (s) => kindOf(s, id, 'wall')?.pinned === m, 'The message was not pinned');
      return 'pinned';
    },
  },
  wallRemove: {
    area: 'Audience',
    what: 'Removes a message',
    run: async (c, f) => {
      const id = fx(f, 'wall');
      const m = await wallMessage(c, id);
      await c.act({ type: 'wallRemove', id, message: m });
      await until(c, (s) => kindOf(s, id, 'wall')?.messages.some((x) => x.id === m) === false, 'The message stayed');
      return 'the message was gone';
    },
  },
  qnaOpen: {
    area: 'Audience',
    what: 'Opens audience questions',
    run: async (c) => {
      await c.act({ type: 'qnaOpen', value: true });
      await until(c, (s) => s.qna.open, 'Questions did not open');
      return 'open';
    },
  },
  qnaAsk: {
    area: 'Audience',
    what: 'Takes a question from a phone',
    run: async (c) => {
      const q = await question(c);
      return `“${q.text}”`;
    },
  },
  qnaShow: {
    area: 'Audience',
    what: 'Shows a question on screen',
    run: async (c, f) => {
      const id = fx(f, 'comment');
      const q = await question(c);
      await c.act({ type: 'qnaShow', question: q.id, id });
      await until(
        c,
        (s) => kindOf(s, id, 'comment')?.comment?.text === q.text && s.qna.questions.find((x) => x.id === q.id)?.shown === true,
        'The question did not show',
      );
      return 'shown on the comment card';
    },
  },
  qnaRemove: {
    area: 'Audience',
    what: 'Removes a question',
    run: async (c) => {
      const q = await question(c);
      await c.act({ type: 'qnaRemove', question: q.id });
      await until(c, (s) => !s.qna.questions.some((x) => x.id === q.id), 'The question stayed');
      return 'the question was gone';
    },
  },
  qnaModerate: {
    area: 'Audience',
    what: 'Holds questions back until let through',
    run: async (c) => {
      const to = !c.show().qna.moderate;
      await c.act({ type: 'qnaModerate', value: to });
      await until(c, (s) => s.qna.moderate === to, 'The setting did not change');
      return to ? 'questions held back' : 'questions straight through';
    },
  },
  qnaApprove: {
    area: 'Audience',
    what: 'Lets a question through',
    run: async (c) => {
      await c.act({ type: 'qnaModerate', value: true });
      await until(c, (s) => s.qna.moderate, 'Questions could not be held back first');
      const q = await question(c);
      if (c.show().qna.questions.find((x) => x.id === q.id)?.approved) throw new Error('A question was let through while they were held back');
      await c.act({ type: 'qnaApprove', question: q.id, value: true });
      await until(c, (s) => s.qna.questions.find((x) => x.id === q.id)?.approved === true, 'The question was not let through');
      return 'let through';
    },
  },
  qnaVote: {
    area: 'Audience',
    what: 'Takes a vote for a question',
    run: async (c) => {
      await c.act({ type: 'qnaModerate', value: false });
      await until(c, (s) => !s.qna.moderate, 'Questions could not be let straight through first');
      const q = await question(c);
      await c.act({ type: 'qnaVote', question: q.id, up: true });
      await until(c, (s) => s.qna.questions.find((x) => x.id === q.id)?.votes === 1, 'The vote was not counted');
      return 'one vote';
    },
  },
  showComment: {
    area: 'Audience',
    what: 'Shows a chat comment on screen',
    run: async (c, f) => {
      const id = fx(f, 'comment');
      const text = fresh('Hello from the chat');
      await c.act({ type: 'showComment', id, comment: { author: 'Avery', text, platform: 'youtube' } });
      await until(c, (s) => kindOf(s, id, 'comment')?.comment?.text === text, 'The comment did not show');
      return 'comment shown';
    },
  },
  updateCommentCard: {
    area: 'Audience',
    what: 'Changes how chat comments look',
    run: async (c, f) => {
      const id = fx(f, 'comment');
      const place = must(c.show(), id, 'comment').place === 'low' ? 'middle' : 'low';
      await c.act({ type: 'updateCommentCard', id, place, accent: '#33aa55' });
      await until(c, (s) => kindOf(s, id, 'comment')?.place === place && kindOf(s, id, 'comment')?.accent === '#33aa55', 'The look did not change');
      return `${place}, green`;
    },
  },
  drawStroke: {
    area: 'Titles and graphics',
    what: 'Draws a line on the drawing input',
    run: async (c, f) => {
      const id = fx(f, 'drawing');
      await stroke(c, id, must(c.show(), id, 'drawing').strokes.length + 1);
      return 'one line drawn';
    },
  },
  drawUndo: {
    area: 'Titles and graphics',
    what: 'Takes back the last line drawn',
    run: async (c, f) => {
      const id = fx(f, 'drawing');
      const n = must(c.show(), id, 'drawing').strokes.length;
      await stroke(c, id, n + 1);
      await c.act({ type: 'drawUndo', id });
      await until(c, (s) => kindOf(s, id, 'drawing')?.strokes.length === n, 'The line stayed');
      return 'the line was gone';
    },
  },
  drawClear: {
    area: 'Titles and graphics',
    what: 'Clears the drawing',
    run: async (c, f) => {
      const id = fx(f, 'drawing');
      await stroke(c, id, must(c.show(), id, 'drawing').strokes.length + 1);
      await c.act({ type: 'drawClear', id });
      await until(c, (s) => kindOf(s, id, 'drawing')?.strokes.length === 0, 'The drawing was not cleared');
      return 'nothing drawn';
    },
  },

  // ----- fundraising -----
  updateFundraiser: {
    area: 'Fundraising',
    what: 'Changes a fundraiser’s goal',
    run: async (c, f) => {
      const id = fx(f, 'fundraiser');
      const fr = must(c.show(), id, 'fundraiser');
      const goal = fr.goal === 5000 ? 7500 : 5000;
      await c.act({ type: 'updateFundraiser', id, fundraiser: { ...fr, goal } });
      await until(c, (s) => kindOf(s, id, 'fundraiser')?.goal === goal, 'The goal did not change');
      return `goal ${goal}`;
    },
  },
  fundraiserOpen: {
    area: 'Fundraising',
    what: 'Opens a fundraiser to pledges from phones',
    run: async (c, f) => {
      const id = fx(f, 'fundraiser');
      await c.act({ type: 'fundraiserOpen', id, value: true });
      await until(c, (s) => kindOf(s, id, 'fundraiser')?.open === true, 'The fundraiser did not open');
      return 'open';
    },
  },
  pledge: {
    area: 'Fundraising',
    what: 'Takes a pledge from a phone',
    run: async (c, f) => {
      const id = fx(f, 'fundraiser');
      const p = await phonePledge(c, id);
      if (must(c.show(), id, 'fundraiser').pledges.find((x) => x.id === p)?.amount !== 25) throw new Error('The pledge’s amount was wrong');
      return '25 pledged';
    },
  },
  addDonation: {
    area: 'Fundraising',
    what: 'Adds a gift by hand',
    run: async (c, f) => {
      const id = fx(f, 'fundraiser');
      const message = fresh('In memory of a friend');
      await c.act({ type: 'addDonation', id, name: 'Sam', amount: 40, message });
      await until(
        c,
        (s) => kindOf(s, id, 'fundraiser')?.pledges.some((p) => p.message === message && p.amount === 40 && p.approved) === true,
        'The gift was not counted',
      );
      return '40 counted';
    },
  },
  pledgeApprove: {
    area: 'Fundraising',
    what: 'Counts a pledge in the total',
    run: async (c, f) => {
      const id = fx(f, 'fundraiser');
      const p = await phonePledge(c, id);
      await c.act({ type: 'pledgeApprove', id, pledge: p, value: true });
      await until(c, (s) => kindOf(s, id, 'fundraiser')?.pledges.find((x) => x.id === p)?.approved === true, 'The pledge was not counted');
      return 'counted';
    },
  },
  pledgeRemove: {
    area: 'Fundraising',
    what: 'Removes a pledge',
    run: async (c, f) => {
      const id = fx(f, 'fundraiser');
      const p = await phonePledge(c, id);
      await c.act({ type: 'pledgeRemove', id, pledge: p });
      await until(c, (s) => kindOf(s, id, 'fundraiser')?.pledges.some((x) => x.id === p) === false, 'The pledge stayed');
      return 'the pledge was gone';
    },
  },
  updateAuction: {
    area: 'Fundraising',
    what: 'Changes an auction',
    run: async (c, f) => {
      const id = fx(f, 'auction');
      const title = fresh('Sweep auction');
      await c.act({ type: 'updateAuction', id, auction: { ...must(c.show(), id, 'auction'), title } });
      await until(c, (s) => kindOf(s, id, 'auction')?.title === title, 'The auction did not change');
      return `“${title}”`;
    },
  },
  auctionSetItem: {
    area: 'Fundraising',
    what: 'Adds an item to an auction',
    run: async (c, f) => {
      const id = fx(f, 'auction');
      const name = fresh('Signed poster');
      await c.act({ type: 'auctionSetItem', id, item: { ...newItem(), name, start: 100, step: 10 } });
      await until(c, (s) => kindOf(s, id, 'auction')?.items.some((x) => x.name === name) === true, 'The item was not added');
      return `“${name}” added`;
    },
  },
  auctionRemoveItem: {
    area: 'Fundraising',
    what: 'Removes an item from an auction',
    run: async (c, f) => {
      const id = fx(f, 'auction');
      const item = await freshItem(c, id);
      await c.act({ type: 'auctionRemoveItem', id, item });
      await until(c, (s) => kindOf(s, id, 'auction')?.items.some((x) => x.id === item) === false, 'The item stayed');
      return 'the item was gone';
    },
  },
  auctionGo: {
    area: 'Fundraising',
    what: 'Puts another item up for sale',
    run: async (c, f) => {
      const id = fx(f, 'auction');
      await freshItem(c, id);
      await freshItem(c, id);
      await c.act({ type: 'auctionGo', id, index: 0 });
      await until(c, (s) => kindOf(s, id, 'auction')?.current === 0, 'The first item did not come up');
      return 'item 1 up for sale';
    },
  },
  auctionOpen: {
    area: 'Fundraising',
    what: 'Opens bidding from phones',
    run: async (c, f) => {
      const id = fx(f, 'auction');
      await c.act({ type: 'auctionOpen', id, value: true });
      await until(c, (s) => kindOf(s, id, 'auction')?.open === true, 'Bidding did not open');
      return 'open';
    },
  },
  auctionTimer: {
    area: 'Fundraising',
    what: 'Starts and stops the time to bid',
    run: async (c, f) => {
      const id = fx(f, 'auction');
      await freshItem(c, id);
      await c.act({ type: 'auctionTimer', id, seconds: 60 });
      await until(c, (s) => kindOf(s, id, 'auction')?.endsAt != null, 'The time to bid did not start');
      await c.act({ type: 'auctionTimer', id });
      await until(c, (s) => kindOf(s, id, 'auction')?.endsAt === null, 'The time to bid did not stop');
      return 'one minute, then stopped';
    },
  },
  auctionBid: {
    area: 'Fundraising',
    what: 'Takes a bid from a phone',
    run: async (c, f) => {
      const id = fx(f, 'auction');
      const item = await freshItem(c, id);
      await c.act({ type: 'auctionOpen', id, value: true });
      const amount = minimum(must(c.show(), id, 'auction').items.find((x) => x.id === item)!);
      await c.act({ type: 'auctionBid', id, item, name: 'Avery', amount });
      await until(c, (s) => kindOf(s, id, 'auction')?.items.find((x) => x.id === item)?.bids.length === 1, 'The bid was not taken');
      return `a bid of ${amount}`;
    },
  },
  auctionRoomBid: {
    area: 'Fundraising',
    what: 'Takes a bid in the room',
    run: async (c, f) => {
      const id = fx(f, 'auction');
      const item = await freshItem(c, id);
      const amount = minimum(must(c.show(), id, 'auction').items.find((x) => x.id === item)!);
      await c.act({ type: 'auctionRoomBid', id, name: 'Table 4', amount });
      await until(c, (s) => kindOf(s, id, 'auction')?.items.find((x) => x.id === item)?.bids.length === 1, 'The bid was not taken');
      return `a bid of ${amount}`;
    },
  },
  auctionSold: {
    area: 'Fundraising',
    what: 'Sells an item',
    run: async (c, f) => {
      const id = fx(f, 'auction');
      const item = await freshItem(c, id);
      await c.act({ type: 'auctionRoomBid', id, name: 'Table 4', amount: 50 });
      await until(c, (s) => kindOf(s, id, 'auction')?.items.find((x) => x.id === item)?.bids.length === 1, 'No bid could be taken first');
      await c.act({ type: 'auctionSold', id, value: true });
      await until(c, (s) => kindOf(s, id, 'auction')?.items.find((x) => x.id === item)?.sold === true, 'The item was not sold');
      return 'sold';
    },
  },
  auctionRemoveBid: {
    area: 'Fundraising',
    what: 'Removes a bid',
    run: async (c, f) => {
      const id = fx(f, 'auction');
      const item = await freshItem(c, id);
      await c.act({ type: 'auctionRoomBid', id, name: 'Table 4', amount: 50 });
      await until(c, (s) => kindOf(s, id, 'auction')?.items.find((x) => x.id === item)?.bids.length === 1, 'No bid could be taken first');
      const bid = must(c.show(), id, 'auction').items.find((x) => x.id === item)!.bids[0]!.id;
      await c.act({ type: 'auctionRemoveBid', id, item, bid });
      await until(c, (s) => kindOf(s, id, 'auction')?.items.find((x) => x.id === item)?.bids.length === 0, 'The bid stayed');
      return 'the bid was gone';
    },
  },

  // ----- sound -----
  setMasterVolume: {
    area: 'Sound',
    what: 'Sets the master volume',
    run: async (c) => {
      const value = c.show().masterVolume === 0.8 ? 0.7 : 0.8;
      await c.act({ type: 'setMasterVolume', value });
      await until(c, (s) => Math.abs(s.masterVolume - value) < 0.001, 'The volume did not change');
      return `${Math.round(value * 100)}%`;
    },
  },
  setMasterMuted: {
    area: 'Sound',
    what: 'Mutes the master sound',
    run: async (c) => {
      const to = !c.show().audio.masterMuted;
      await c.act({ type: 'setMasterMuted', value: to });
      await until(c, (s) => s.audio.masterMuted === to, 'The mute did not change');
      return to ? 'muted (for a moment)' : 'unmuted (for a moment)';
    },
  },
  updateBus: {
    area: 'Sound',
    what: 'Sets a mix’s volume',
    run: async (c) => {
      const volume = c.show().audio.a.volume === 0.7 ? 0.6 : 0.7;
      await c.act({ type: 'updateBus', bus: 'a', patch: { volume } });
      await until(c, (s) => Math.abs(s.audio.a.volume - volume) < 0.001, 'The volume did not change');
      return `${c.show().audio.a.name}: ${Math.round(volume * 100)}%`;
    },
  },
  setSolo: {
    area: 'Sound',
    what: 'Listens to one input alone (headphones)',
    run: async (c, f) => {
      const id = f.video ?? c.inputs.microphone;
      if (!id) throw new NotHere('the test show has no video or microphone to listen to');
      await c.act({ type: 'setSolo', sourceId: id });
      await until(c, (s) => s.audio.solo === id, 'The input was not listened to alone');
      return `${nameOf(c.show(), id)} alone`;
    },
  },
  setAudioOutput: { area: 'Sound', what: 'Chooses a sound device', skip: 'It would change which sound device this computer plays to.' },

  // ----- presets and cues -----
  addPreset: {
    area: 'Presets and cues',
    what: 'Adds a preset',
    run: async (c, f) => {
      const [a] = await presetPair(c, f);
      return `“${a}” added`;
    },
  },
  updatePreset: {
    area: 'Presets and cues',
    what: 'Changes a preset',
    run: async (c, f) => {
      const [a] = await presetPair(c, f);
      const p = c.show().presets.find((x) => x.id === a)!;
      await c.act({ type: 'updatePreset', preset: { ...p, name: 'Sweep renamed' } });
      await until(c, (s) => s.presets.find((x) => x.id === a)?.name === 'Sweep renamed', 'The preset did not change');
      return 'renamed';
    },
  },
  removePreset: {
    area: 'Presets and cues',
    what: 'Removes a preset',
    run: async (c, f) => {
      const [a] = await presetPair(c, f);
      await c.act({ type: 'removePreset', id: a });
      await until(c, (s) => !s.presets.some((x) => x.id === a), 'The preset stayed');
      return 'the preset was gone';
    },
  },
  movePreset: {
    area: 'Presets and cues',
    what: 'Moves a preset in the list',
    run: async (c, f) => {
      const [, b] = await presetPair(c, f);
      await c.act({ type: 'movePreset', id: b, index: 0 });
      await until(c, (s) => s.presets[0]?.id === b, 'The preset did not move');
      return 'moved to the top';
    },
  },
  pickPreset: {
    area: 'Presets and cues',
    what: 'Picks a preset',
    run: async (c, f) => {
      const [a] = await presetPair(c, f);
      await c.act({ type: 'pickPreset', id: a });
      await until(c, (s) => s.activePreset === a, 'The preset was not picked');
      return 'picked';
    },
  },
  nextPreset: {
    area: 'Presets and cues',
    what: 'Goes to the next preset',
    run: async (c, f) => {
      const [a, b] = await presetPair(c, f);
      await c.act({ type: 'pickPreset', id: a });
      await until(c, (s) => s.activePreset === a, 'The first preset could not be picked');
      await c.act({ type: 'nextPreset' });
      await until(c, (s) => s.activePreset === b, 'It did not go to the next preset');
      return 'to the next';
    },
  },
  previousPreset: {
    area: 'Presets and cues',
    what: 'Goes back a preset',
    run: async (c, f) => {
      const [a, b] = await presetPair(c, f);
      await c.act({ type: 'pickPreset', id: b });
      await until(c, (s) => s.activePreset === b, 'The second preset could not be picked');
      await c.act({ type: 'previousPreset' });
      await until(c, (s) => s.activePreset === a, 'It did not go back a preset');
      return 'back one';
    },
  },
  setCues: {
    area: 'Presets and cues',
    what: 'Sets the run of show',
    run: async (c) => {
      await oneCue(c, 'Sweep cue');
      return 'one cue kept';
    },
  },
  goCue: {
    area: 'Presets and cues',
    what: 'Runs a chosen cue',
    run: async (c) => {
      const text = fresh('Sweep cue ran');
      await oneCue(c, text);
      await c.act({ type: 'goCue', index: 0 });
      await until(c, (s) => s.run.current === 0 && monitorSays(text)(s), 'The cue did not run');
      return 'the cue’s step ran';
    },
  },
  nextCue: {
    area: 'Presets and cues',
    what: 'Runs the next cue',
    run: async (c) => {
      const text = fresh('Next cue ran');
      await oneCue(c, text);
      await c.act({ type: 'nextCue' });
      await until(c, (s) => s.run.current === 0 && monitorSays(text)(s), 'The next cue did not run');
      return 'the cue’s step ran';
    },
  },
  startShow: {
    area: 'Presets and cues',
    what: 'Starts the run of show',
    run: async (c) => {
      if (c.show().run.running) throw new NotHere('the test show’s own run of show is running');
      await startedShow(c);
      return 'running';
    },
  },
  stopShow: {
    area: 'Presets and cues',
    what: 'Stops the run of show',
    run: async (c) => {
      if (c.show().run.running) throw new NotHere('the test show’s own run of show is running; stopping it would stop the test');
      await startedShow(c);
      await c.act({ type: 'stopShow' });
      await until(c, (s) => !s.run.running, 'The show did not stop');
      return 'started, then stopped';
    },
  },
  pauseShow: {
    area: 'Presets and cues',
    what: 'Pauses the run of show',
    run: async (c) => {
      if (c.show().run.running) throw new NotHere('the test show’s own run of show is running');
      await startedShow(c);
      await c.act({ type: 'pauseShow', value: true });
      await until(c, (s) => s.run.paused, 'The show did not pause');
      return 'paused';
    },
  },

  // ----- automation -----
  runSteps: {
    area: 'Automation',
    what: 'Runs a list of steps (a button)',
    run: async (c) => {
      const text = fresh('Steps ran');
      await c.act({ type: 'runSteps', name: 'Sweep', steps: [markStep(text)] });
      await until(c, monitorSays(text), 'The steps did not run');
      return 'the step ran';
    },
  },
  stopSteps: {
    area: 'Automation',
    what: 'Stops steps that are waiting to run',
    run: async (c) => {
      if (c.show().running.length) throw new NotHere('other steps are running; stopping them would disturb the test');
      await c.act({ type: 'runSteps', name: 'Sweep', steps: [{ type: 'wait', ms: 60_000 }, markStep('Should not show')] });
      await until(c, (s) => s.running.length > 0, 'The steps did not start waiting');
      await c.act({ type: 'stopSteps' });
      await until(c, (s) => s.running.length === 0, 'The steps kept waiting');
      return 'stopped before the second step';
    },
  },
  setTriggers: {
    area: 'Automation',
    what: 'Sets the automatic triggers',
    run: async (c) => {
      const t = {
        id: 'sweep-trigger',
        name: 'Sweep',
        enabled: false,
        when: { type: 'every' as const, minutes: 60 },
        steps: [markStep('Trigger ran')],
        lastFired: 0,
      };
      await c.act({ type: 'setTriggers', triggers: [...c.show().triggers, t] });
      await until(c, (s) => s.triggers.some((x) => x.id === 'sweep-trigger'), 'The trigger was not kept');
      return 'one trigger kept (switched off)';
    },
  },
  fireTrigger: {
    area: 'Automation',
    what: 'Runs a trigger by hand',
    run: async (c) => {
      const text = fresh('Trigger ran');
      const t = { id: 'sweep-trigger', name: 'Sweep', enabled: false, when: { type: 'every' as const, minutes: 60 }, steps: [markStep(text)], lastFired: 0 };
      await c.act({ type: 'setTriggers', triggers: [...c.show().triggers.filter((x) => x.id !== t.id), t] });
      await until(c, (s) => s.triggers.some((x) => x.id === t.id), 'The trigger could not be set up');
      await c.act({ type: 'fireTrigger', id: t.id });
      await until(c, monitorSays(text), 'The trigger’s steps did not run');
      return 'its step ran';
    },
  },
  setMacros: {
    area: 'Automation',
    what: 'Sets the macros',
    run: async (c) => {
      const m = { id: 'sweep-macro', name: 'Sweep', steps: [markStep('Macro ran')], hotkey: '' };
      await c.act({ type: 'setMacros', macros: [...c.show().macros.filter((x) => x.id !== m.id), m] });
      await until(c, (s) => s.macros.some((x) => x.id === m.id), 'The macro was not kept');
      return 'one macro kept';
    },
  },
  runMacro: {
    area: 'Automation',
    what: 'Runs a macro',
    run: async (c) => {
      const text = fresh('Macro ran');
      const m = { id: 'sweep-macro', name: 'Sweep', steps: [markStep(text)], hotkey: '' };
      await c.act({ type: 'setMacros', macros: [...c.show().macros.filter((x) => x.id !== m.id), m] });
      await until(c, (s) => s.macros.some((x) => x.id === m.id), 'The macro could not be set up');
      await c.act({ type: 'runMacro', id: m.id });
      await until(c, monitorSays(text), 'The macro’s steps did not run');
      return 'its step ran';
    },
  },
  updateAutoSwitch: {
    area: 'Automation',
    what: 'Sets up automatic camera switching',
    run: async (c, f) => {
      // Left off: switching on would cut the Live Screen by itself.
      const cameras = [fx(f, 'pattern'), fx(f, 'color')];
      await c.act({ type: 'updateAutoSwitch', auto: { ...c.show().autoSwitch, on: false, cameras, minS: 7, maxS: 12 } });
      await until(c, (s) => s.autoSwitch.cameras.length === 2 && s.autoSwitch.minS === 7 && s.autoSwitch.maxS === 12, 'The settings were not kept');
      return '2 inputs, 7 – 12 s';
    },
  },
  dataRows: {
    area: 'Automation',
    what: 'Takes rows from the data file',
    run: async (c) => {
      await feedRows(c);
      return '3 rows';
    },
  },
  dataRow: {
    area: 'Automation',
    what: 'Chooses a row of the data file',
    run: async (c) => {
      await feedRows(c);
      await c.act({ type: 'dataRow', row: 2 });
      await until(c, (s) => s.data.row === 2, 'The row did not change');
      return 'row 3';
    },
  },
  dataStep: {
    area: 'Automation',
    what: 'Steps to the next row of the data file',
    run: async (c) => {
      await feedRows(c);
      await c.act({ type: 'dataRow', row: 0 });
      await until(c, (s) => s.data.row === 0, 'The first row could not be chosen');
      await c.act({ type: 'dataStep', delta: 1 });
      await until(c, (s) => s.data.row === 1, 'It did not step to the next row');
      return 'row 1 → 2';
    },
  },
  setDataFile: { area: 'Automation', what: 'Chooses the data file', skip: 'It would read a file from this computer’s disk (or the internet).' },
  setCaptions: {
    area: 'Automation',
    what: 'Changes the live captions’ settings',
    run: async (c) => {
      // Not switched on: that would start listening and download a speech model.
      const cap = c.show().captions;
      const lines = cap.lines === 3 ? 2 : 3;
      const place = cap.place === 'top' ? 'bottom' : 'top';
      await c.act({ type: 'setCaptions', captions: { ...cap, lines, place } });
      await until(c, (s) => s.captions.lines === lines && s.captions.place === place, 'The captions settings did not change');
      return `${lines} lines, at the ${place}`;
    },
  },
  setSpeakerNames: {
    area: 'Automation',
    what: 'Changes the automatic speaker names',
    run: async (c) => {
      const sp = c.show().speakers;
      const holdS = sp.holdS === 9 ? 8 : 9;
      await c.act({ type: 'setSpeakerNames', speakers: { ...sp, holdS } });
      await until(c, (s) => s.speakers.holdS === holdS, 'The setting did not change');
      return `names stay ${holdS} s`;
    },
  },
  requestApp: { area: 'Automation', what: 'Asks the app to record, stream, replay or mark', skip: 'It asks the app itself to act (record, stream, replay).' },

  // ----- stage and monitor -----
  updateMonitor: {
    area: 'Stage and monitor',
    what: 'Shows a message on the stage monitor',
    run: async (c) => {
      const message = fresh('Sweep message');
      await c.act({ type: 'updateMonitor', patch: { message, messageOn: true } });
      await until(c, (s) => s.monitor.message === message && s.monitor.messageOn, 'The message did not show');
      return 'message shown';
    },
  },
  setQuickMessage: {
    area: 'Stage and monitor',
    what: 'Changes a quick message',
    run: async (c) => {
      const text = fresh('Sweep quick');
      await c.act({ type: 'setQuickMessage', index: 7, text });
      await until(c, (s) => s.monitor.quick[7] === text, 'The quick message did not change');
      return `quick message 8: “${text}”`;
    },
  },
  monitorFlash: {
    area: 'Stage and monitor',
    what: 'Flashes the stage monitor',
    run: async (c) => {
      const was = c.show().screens.monitor.flashAt;
      await c.sleep(20);
      await c.act({ type: 'monitorFlash' });
      await until(c, (s) => s.screens.monitor.flashAt > was, 'The monitor did not flash');
      return 'flashed';
    },
  },
  updatePrompter: {
    area: 'Stage and monitor',
    what: 'Turns on the prompter with a script',
    run: async (c) => {
      const script = fresh('Good evening and welcome.');
      await c.act({ type: 'updatePrompter', on: true, script, size: 9, mirror: false });
      await until(c, (s) => s.monitor.prompter.on && s.monitor.prompter.script === script && s.monitor.prompter.size === 9, 'The prompter did not come on');
      return 'on, with the script';
    },
  },
  prompterRun: {
    area: 'Stage and monitor',
    what: 'Scrolls the prompter',
    run: async (c) => {
      await c.act({ type: 'prompterRun', run: true });
      await until(c, (s) => s.monitor.prompter.since !== null, 'The prompter did not scroll');
      await c.act({ type: 'prompterRun', run: false });
      await until(c, (s) => s.monitor.prompter.since === null, 'The prompter did not stop');
      return 'scrolled, then stopped';
    },
  },
  prompterJump: {
    area: 'Stage and monitor',
    what: 'Jumps the prompter to a place',
    run: async (c) => {
      const pos = c.show().monitor.prompter.pos === 120 ? 80 : 120;
      await c.act({ type: 'prompterJump', pos });
      await until(c, (s) => Math.abs(s.monitor.prompter.pos - pos) < 0.01, 'The prompter did not jump');
      return `at ${pos}`;
    },
  },
  prompterSpeed: {
    area: 'Stage and monitor',
    what: 'Changes how fast the prompter scrolls',
    run: async (c) => {
      const speed = c.show().monitor.prompter.speed === 9 ? 7 : 9;
      await c.act({ type: 'prompterSpeed', speed });
      await until(c, (s) => s.monitor.prompter.speed === speed, 'The speed did not change');
      return `speed ${speed}`;
    },
  },

  // ----- visuals -----
  visualsScene: {
    area: 'Visuals',
    what: 'Changes the stage visuals’ scene',
    run: async (c) => {
      const now = c.show().visuals.scene;
      const n = BANKS[now.bank]?.scenes.length ?? 0;
      if (n < 2) throw new NotHere('the visuals have only one scene here');
      const scene = { bank: now.bank, scene: (now.scene + 1) % n };
      await c.act({ type: 'visualsScene', scene });
      await until(c, (s) => s.visuals.scene.scene === scene.scene && s.visuals.scene.bank === scene.bank, 'The scene did not change');
      return `scene ${scene.scene + 1}`;
    },
  },
  visualsStep: {
    area: 'Visuals',
    what: 'Steps to the next visuals scene',
    run: async (c) => {
      const was = c.show().visuals.scene;
      await c.act({ type: 'visualsStep', step: 1 });
      await until(c, (s) => s.visuals.scene.scene !== was.scene || s.visuals.scene.bank !== was.bank, 'The scene did not change');
      return 'next scene';
    },
  },
  visualsTempo: {
    area: 'Visuals',
    what: 'Sets the visuals’ tempo',
    run: async (c) => {
      const bpm = c.show().visuals.bpm === 128 ? 120 : 128;
      await c.act({ type: 'visualsTempo', bpm });
      await until(c, (s) => s.visuals.bpm === bpm, 'The tempo did not change');
      return `${bpm} BPM`;
    },
  },
  visualsSync: {
    area: 'Visuals',
    what: 'Lines the visuals up with the beat',
    run: async (c) => {
      const was = c.show().visuals.anchorAt;
      await c.sleep(20);
      await c.act({ type: 'visualsSync' });
      await until(c, (s) => s.visuals.anchorAt > was && s.visuals.anchorBeat % 4 === 0, 'The beat was not lined up');
      return 'on the one';
    },
  },
  visualsFlash: {
    area: 'Visuals',
    what: 'Flashes the visuals',
    run: async (c) => {
      const was = c.show().visuals.flashAt;
      await c.sleep(20);
      await c.act({ type: 'visualsFlash' });
      await until(c, (s) => s.visuals.flashAt > was, 'The visuals did not flash');
      return 'flashed';
    },
  },
  updateVisuals: {
    area: 'Visuals',
    what: 'Changes the visuals’ effects',
    run: async (c) => {
      const to = !c.show().visuals.invert;
      await c.act({ type: 'updateVisuals', patch: { invert: to } });
      await until(c, (s) => s.visuals.invert === to, 'The effect did not change');
      return to ? 'colors turned around' : 'colors back';
    },
  },
  visualsLook: {
    area: 'Visuals',
    what: 'Keeps a visuals look and brings it back',
    run: async (c) => {
      const slot = 7;
      await c.act({ type: 'visualsLook', slot, store: true });
      await until(c, (s) => s.visuals.looks[slot] != null, 'The look was not kept');
      await c.act({ type: 'visualsLook', slot, store: false });
      return 'kept in look 8 and brought back';
    },
  },

  // ----- event -----
  updateEvent: {
    area: 'Event',
    what: 'Changes the event’s details',
    run: async (c) => {
      const name = fresh('Lumora sweep');
      await c.act({ type: 'updateEvent', patch: { name } });
      await until(c, (s) => s.event.name === name, 'The event’s name did not change');
      return `named “${name}”`;
    },
  },
  setBackupOn: {
    area: 'Event',
    what: 'Turns the backup lineup on or off',
    run: async (c) => {
      const to = !c.show().event.backup.on;
      await c.act({ type: 'setBackupOn', value: to });
      await until(c, (s) => s.event.backup.on === to, 'The backup did not change');
      return `turned ${to ? 'on' : 'off'} (for a moment)`;
    },
  },

  // ----- safety (late: each puts itself back) -----
  setBlank: {
    area: 'Safety',
    what: 'Blanks a screen',
    run: async (c) => {
      await c.act({ type: 'setBlank', screens: ['back'], value: true, fadeMs: 200 });
      await until(c, (s) => s.screens.back.blank, 'The Back Screen did not blank');
      return 'Back Screen blank (for a moment)';
    },
  },
  fadeToBlack: {
    area: 'Safety',
    what: 'Fades a screen to black',
    run: async (c) => {
      const was = c.show().screens.back.blank;
      await c.act({ type: 'fadeToBlack', screen: 'back' });
      await until(c, (s) => s.screens.back.blank === !was && s.screens.back.blankFadeMs === s.settings.fadeToBlackMs, 'The Back Screen did not fade');
      return `Back Screen ${was ? 'came back' : 'went black'} (for a moment)`;
    },
  },
  panic: {
    area: 'Safety',
    what: 'PANIC: the safe picture on every screen',
    run: async (c) => {
      await c.act({ type: 'panic', value: true });
      await until(c, (s) => s.panic, 'PANIC did not come on');
      await c.act({ type: 'panic', value: false });
      await until(c, (s) => !s.panic, 'PANIC did not go off');
      return 'on, then off';
    },
  },
};

// ----- the check's own inputs -----

interface Fixture {
  kind: string;
  source: NewSource['kind'];
  more?: Partial<NewSource>;
}

/** One of each kind of input the check uses (none that reach outside the computer). */
function fixtureSources(c: SweepCtx): Fixture[] {
  const testVideo = kindOf(c.show(), c.inputs.video ?? '', 'video');
  const titler = starterTemplates()[0];
  const lyrics = 'The first part of the song\nsung all together\n\nThe second part\nwith one more line\n\nAnd the last part\nto finish it';
  const out: (Fixture | null)[] = [
    { kind: 'pattern', source: { type: 'pattern' } },
    { kind: 'color', source: { type: 'color', color: '#1d3557' } },
    // A copy of the test show's video (the same file), so the test's own is left alone.
    testVideo
      ? {
          kind: 'video',
          source: { type: 'video', path: testVideo.path, durationS: testVideo.durationS, playback: { playing: false, posS: 0, at: 0 } },
          more: { muted: true, looping: true },
        }
      : null,
    // At zero it only hides (it never takes the Live Screen to Next).
    {
      kind: 'countdown',
      source: { type: 'countdown', background: '#0b2545', timer: { ...defaultCountdown(), label: 'Sweep countdown', atZero: { type: 'hide' } } },
    },
    { kind: 'text', source: { type: 'text', ...TEXT_TEMPLATES[0]!.make(), text: 'Sweep title', sub: 'Every control' } },
    { kind: 'graphic', source: { type: 'graphic', ...fromTemplate(0) } },
    titler ? { kind: 'titler', source: titlerKind(fromTitlerTemplate(titler)) } : null,
    { kind: 'logo3d', source: { type: 'logo3d', ...defaultLogo3d() } },
    { kind: 'split', source: { type: 'split', ...defaultSplit() } },
    { kind: 'slideshow', source: { type: 'slideshow', ...defaultSlideshow() } },
    { kind: 'credits', source: { type: 'credits', ...defaultCredits(), names: parseNames('Avery Stone — Host\nSam Lee — Camera\nRiley Chen — Sound') } },
    { kind: 'lyrics', source: { type: 'lyrics', ...defaultLyrics(), title: 'Sweep song', text: lyrics } },
    { kind: 'scoreboard', source: { type: 'scoreboard', ...defaultScoreboard() } },
    { kind: 'pesukim', source: { type: 'pesukim', ...defaultPesukim() } },
    { kind: 'scripture', source: { type: 'scripture', ...defaultScripture() } },
    { kind: 'zmanim', source: { type: 'zmanim', style: 'card' } },
    { kind: 'raffle', source: { type: 'raffle', ...defaultRaffle(), title: 'Sweep raffle' } },
    { kind: 'fundraiser', source: { type: 'fundraiser', ...defaultFundraiser() } },
    { kind: 'auction', source: { type: 'auction', ...defaultAuction(), title: 'Sweep auction' } },
    { kind: 'wall', source: { type: 'wall', ...defaultWall() } },
    {
      kind: 'trivia',
      source: {
        type: 'trivia',
        ...defaultTrivia(),
        title: 'Sweep trivia',
        questions: [
          { text: 'Which color is the sky?', options: ['Blue', 'Green'], correct: 0, seconds: 60 },
          { text: 'How many sides has a triangle?', options: ['Four', 'Three'], correct: 1, seconds: 60 },
        ],
      },
    },
    { kind: 'seating', source: { type: 'seating', ...defaultSeating() } },
    { kind: 'poll', source: { type: 'poll', ...defaultPoll() } },
    { kind: 'wordcloud', source: { type: 'poll', ...newPoll('words', '') } },
    { kind: 'rating', source: { type: 'poll', ...newPoll('rating', '') } },
    { kind: 'reactions', source: { type: 'reactions', ...defaultReactions() } },
    { kind: 'drawing', source: { type: 'drawing', strokes: [], changedAt: 0 } },
    { kind: 'comment', source: { type: 'comment', comment: null, changedAt: 0, place: 'low', accent: '#2f80ed' } },
  ];
  return out.filter((x): x is Fixture => x !== null);
}

/** Adds the inputs into `f` as it goes (so a half-way failure still knows what to remove). */
async function addFixtures(c: SweepCtx, f: SweepFixtures): Promise<void> {
  for (const { kind, source, more } of fixtureSources(c)) {
    const id = `sweep-${kind}`;
    // Left over from a test that stopped half-way.
    if (c.show().sources.some((x) => x.id === id)) await c.act({ type: 'removeSource', id });
    await c.act({ type: 'addSource', source: { id, name: `Sweep ${kind}`, kind: source, ...more } });
    f[kind] = id;
  }
  const ids = Object.values(f);
  await until(c, (s) => ids.every((id) => s.sources.some((x) => x.id === id)), 'The check’s own inputs were not added', 10_000);
  // Inputs shown inside others can only be chosen once those are there.
  const [show, pattern, color] = [f.slideshow!, f.pattern!, f.color!];
  const sh = must(c.show(), show, 'slideshow');
  const slides = [pattern, color].map((sourceId) => ({ type: 'input' as const, sourceId }));
  await c.act({ type: 'updateSlideshow', id: show, slideshow: { ...sh, slides } });
  const sp = must(c.show(), f.split!, 'split');
  await c.act({
    type: 'updateSplit',
    id: f.split!,
    split: { ...sp, boxes: sp.boxes.map((b, i) => ({ ...b, sourceId: i === 0 ? pattern : i === 1 ? color : null })) },
  });
  await until(c, (s) => kindOf(s, show, 'slideshow')?.slides.length === 2, 'The slideshow could not be set up');
}

/** Adds the check's own inputs (one of each kind it needs) and waits for them. Returns kind → id. */
export async function setupFixtures(c: SweepCtx): Promise<SweepFixtures> {
  const f: SweepFixtures = {};
  await addFixtures(c, f);
  return f;
}

/** Removes the check's own inputs. */
export async function removeFixtures(c: SweepCtx, f: SweepFixtures): Promise<void> {
  const ids = Object.values(f);
  for (const id of [...ids].reverse()) if (c.show().sources.some((x) => x.id === id)) await c.act({ type: 'removeSource', id }).catch(() => {});
  await until(c, (s) => !s.sources.some((x) => ids.includes(x.id)), 'The check’s own inputs were not removed', 10_000);
}

// ----- putting the show back after each check -----

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** An overlay without its timing (an overlay that hides by itself keeps no on/off). */
const overlayPrint = (o: Overlay) => ({ ...o, changedAt: 0, on: o.autoHideMs === null ? o.on : null });

/** An input of the test show's own, as far as the check could have changed it. */
function sourcePrint(x: Source) {
  const k = x.kind;
  const kind =
    k.type === 'text'
      ? { layout: k.layout, text: k.text, sub: k.sub, style: k.style }
      : k.type === 'lyrics'
        ? { title: k.title, text: k.text, place: k.place, style: k.style }
        : k.type === 'scoreboard'
          ? { home: k.home, away: k.away, period: k.period, title: k.title, style: k.style, showClock: k.showClock }
          : k.type === 'color'
            ? { color: k.color }
            : k.type === 'video'
              ? { path: k.path, durationS: k.durationS }
              : null;
  return {
    id: x.id,
    name: x.name,
    volume: x.volume,
    muted: x.muted,
    looping: x.looping,
    fit: x.fit,
    speed: x.speed ?? null,
    playlist: x.playlist ?? null,
    kind,
  };
}

/** Everything the check puts back, without the times things happened. */
function print(s: Show, fixtures: Set<string>) {
  const sc = (id: ScreenId) => {
    const x = s.screens[id];
    return { program: x.program, preview: x.preview, blank: x.blank, tbar: x.tbar };
  };
  const pr = s.monitor.prompter;
  const v = s.visuals;
  return {
    panic: s.panic,
    live: sc('live'),
    back: s.backFollowsLive ? { blank: s.screens.back.blank } : sc('back'),
    monitorBlank: s.screens.monitor.blank,
    transition: s.transition,
    masterVolume: s.masterVolume,
    audio: s.audio,
    backFollowsLive: s.backFollowsLive,
    settings: { ...s.settings, stingers: s.settings.stingers.map((x) => x.path) },
    overlays: s.overlays.map(overlayPrint),
    monitor: { ...s.monitor, prompter: { ...pr, since: pr.since !== null, pos: pr.since === null ? pr.pos : null } },
    event: s.event,
    presets: s.presets,
    activePreset: s.activePreset,
    running: s.running.length,
    run: { cues: s.run.cues, running: s.run.running, paused: s.run.paused },
    triggers: s.triggers.map((t) => ({ ...t, lastFired: 0 })),
    macros: s.macros,
    qna: { open: s.qna.open, moderate: s.qna.moderate, ids: s.qna.questions.map((q) => q.id) },
    data: { headers: s.data.headers, rows: s.data.rows, row: s.data.row, error: s.data.error, path: s.data.path },
    autoSwitch: { ...s.autoSwitch, nextAt: 0, seed: 0 },
    captions: s.captions,
    speakers: s.speakers,
    noSignal: s.noSignal,
    visuals: {
      scene: v.scene,
      bpm: v.bpm,
      settings: v.settings,
      fx: v.fx,
      text: v.text,
      strobe: v.strobe,
      blackout: v.blackout,
      invert: v.invert,
      frozen: v.frozen !== null,
      favourites: v.favourites,
      logo: v.logo,
    },
    order: s.sources.map((x) => x.id),
    sources: s.sources.filter((x) => !fixtures.has(x.id)).map(sourcePrint),
  };
}

type Print = ReturnType<typeof print>;

/** The parts of the show that differ (by name). */
function differences(a: Print, b: Print): string[] {
  return (Object.keys(a) as (keyof Print)[]).filter((k) => !same(a[k], b[k]));
}

/** The requests that put `n` back to `b` (as far as they can). */
function putBack(b: Show, n: Show, fixtures: Set<string>): Action[] {
  const out: Action[] = [];
  const add = (a: Action) => out.push(a);
  if (n.running.length && !b.running.length) add({ type: 'stopSteps' });
  if (n.panic !== b.panic) add({ type: 'panic', value: b.panic });

  // Inputs the check added for one check, then the order.
  const had = new Set(b.sources.map((x) => x.id));
  for (const x of n.sources) if (!had.has(x.id) && x.id.startsWith('sweep-')) add({ type: 'removeSource', id: x.id });
  const order = n.sources.map((x) => x.id).filter((id) => had.has(id));
  b.sources.forEach((x, i) => {
    if (order[i] !== x.id && order.includes(x.id)) {
      add({ type: 'moveSource', id: x.id, index: i });
      order.splice(order.indexOf(x.id), 1);
      order.splice(i, 0, x.id);
    }
  });

  // The run of show.
  if (!same(n.run.cues, b.run.cues)) add({ type: 'setCues', cues: b.run.cues });
  if (n.run.running && !b.run.running) add({ type: 'stopShow' });
  else if (!n.run.running && b.run.running) add({ type: 'startShow', utcOffsetMin: b.run.utcOffsetMin });
  if (b.run.running && (n.run.paused !== b.run.paused || !n.run.running)) add({ type: 'pauseShow', value: b.run.paused });

  // Presets (picking one can change the transition and Next: those come after).
  for (const p of n.presets) if (!b.presets.some((x) => x.id === p.id)) add({ type: 'removePreset', id: p.id });
  const presets = n.presets.map((p) => p.id).filter((id) => b.presets.some((x) => x.id === id));
  for (const p of b.presets) {
    const now = n.presets.find((x) => x.id === p.id);
    if (!now) {
      add({ type: 'addPreset', preset: p });
      presets.push(p.id);
    } else if (!same(now, p)) add({ type: 'updatePreset', preset: p });
  }
  b.presets.forEach((p, index) => {
    if (presets[index] !== p.id) {
      add({ type: 'movePreset', id: p.id, index });
      presets.splice(presets.indexOf(p.id), 1);
      presets.splice(index, 0, p.id);
    }
  });
  if (n.activePreset !== b.activePreset) add(b.activePreset === null ? { type: 'pickPreset' } : { type: 'pickPreset', id: b.activePreset });

  // Transition and settings.
  add({ type: 'setTransition', kind: b.transition.kind, durationMs: b.transition.durationMs });
  const st = b.settings;
  if (n.settings.autoPlayOnTake !== st.autoPlayOnTake) add({ type: 'setAutoPlayOnTake', value: st.autoPlayOnTake });
  if (n.settings.fadeToBlackMs !== st.fadeToBlackMs) add({ type: 'setFadeToBlackLength', ms: st.fadeToBlackMs });
  st.favouriteTransitions.forEach((t, index) => {
    if (!same(n.settings.favouriteTransitions[index], t)) add({ type: 'setFavouriteTransition', index, transition: t });
  });
  st.stingers.forEach((stinger, index) => {
    if (!same(n.settings.stingers[index], stinger)) add({ type: 'setStinger', index, stinger });
  });
  if (!same(n.settings.multiview, st.multiview)) add({ type: 'setMultiview', multiview: st.multiview });

  // Screens: the Live Screen, then the Back Screen (following it, or its own).
  const live = b.screens.live;
  const nl = n.screens.live;
  if (live.program !== null && nl.program !== live.program) add({ type: 'cutTo', screen: 'live', sourceId: live.program });
  if (nl.preview !== live.preview || nl.tbar !== live.tbar || (live.program !== null && nl.program !== live.program))
    add({ type: 'setPreview', screen: 'live', sourceId: live.preview });
  if (b.backFollowsLive) {
    if (!n.backFollowsLive) add({ type: 'setBackFollowsLive', value: true });
  } else {
    if (n.backFollowsLive) add({ type: 'setBackFollowsLive', value: false });
    const back = b.screens.back;
    const nb = n.screens.back;
    if (back.program !== null && nb.program !== back.program) add({ type: 'cutTo', screen: 'back', sourceId: back.program });
    if (nb.preview !== back.preview || nb.tbar !== back.tbar) add({ type: 'setPreview', screen: 'back', sourceId: back.preview });
  }
  for (const id of ['live', 'back', 'monitor'] as const)
    if (n.screens[id].blank !== b.screens[id].blank) add({ type: 'setBlank', screens: [id], value: b.screens[id].blank });

  // Overlays.
  b.overlays.forEach((o, channel) => {
    const now = n.overlays[channel];
    if (!now) return;
    const moved = now.sourceId !== o.sourceId;
    if (moved) add({ type: 'setOverlaySource', channel, sourceId: o.sourceId });
    const patch: OverlayPatch = {};
    if (!same(now.frame, o.frame)) patch.frame = o.frame;
    if (now.opacity !== o.opacity) patch.opacity = o.opacity;
    if (now.animIn !== o.animIn) patch.animIn = o.animIn;
    if (now.animOut !== o.animOut) patch.animOut = o.animOut;
    if (now.animMs !== o.animMs) patch.animMs = o.animMs;
    if (now.autoHideMs !== o.autoHideMs) patch.autoHideMs = o.autoHideMs ?? 0;
    if (!same(now.screens, o.screens)) patch.screens = o.screens;
    if (Object.keys(patch).length) add({ type: 'updateOverlay', channel, patch });
    // One that hides by itself is left as it is (it goes off on its own).
    if ((moved || now.on !== o.on) && (o.autoHideMs === null || !o.on)) add({ type: 'setOverlayOn', channel, value: o.on });
    if (moved || now.inNext !== o.inNext) add({ type: 'setOverlayInNext', channel, value: o.inNext });
  });

  // Sound.
  if (n.masterVolume !== b.masterVolume) add({ type: 'setMasterVolume', value: b.masterVolume });
  if (n.audio.masterMuted !== b.audio.masterMuted) add({ type: 'setMasterMuted', value: b.audio.masterMuted });
  for (const bus of ['a', 'b'] as const) if (!same(n.audio[bus], b.audio[bus])) add({ type: 'updateBus', bus, patch: b.audio[bus] });
  if (n.audio.solo !== b.audio.solo) add({ type: 'setSolo', sourceId: b.audio.solo });

  // The stage monitor and the prompter.
  const m = b.monitor;
  const nm = n.monitor;
  const mp: MonitorPatch = {};
  for (const k of [
    'message',
    'messageOn',
    'layout',
    'showClock',
    'showTimer',
    'showLyrics',
    'showVideo',
    'textSize',
    'clock24h',
    'wrapUpS',
    'overtime',
    'progress',
  ] as const)
    if (nm[k] !== m[k]) Object.assign(mp, { [k]: m[k] });
  if (Object.keys(mp).length) add({ type: 'updateMonitor', patch: mp });
  m.quick.forEach((text, index) => {
    if (nm.quick[index] !== text) add({ type: 'setQuickMessage', index, text });
  });
  const pr = m.prompter;
  const np = nm.prompter;
  if (np.on !== pr.on || np.script !== pr.script || np.size !== pr.size || np.mirror !== pr.mirror)
    add({ type: 'updatePrompter', on: pr.on, script: pr.script, size: pr.size, mirror: pr.mirror });
  if (np.speed !== pr.speed) add({ type: 'prompterSpeed', speed: pr.speed });
  if (np.since !== null && pr.since === null) add({ type: 'prompterRun', run: false });
  if (pr.since === null && (np.pos !== pr.pos || np.since !== null)) add({ type: 'prompterJump', pos: pr.pos });
  if (np.since === null && pr.since !== null) add({ type: 'prompterRun', run: true });

  // The event.
  const ev = b.event;
  const ne = n.event;
  const ep: EventPatch = {};
  if (ne.name !== ev.name) ep.name = ev.name;
  if (ne.logo !== ev.logo) ep.logo = ev.logo ?? '';
  if (ne.onFailure !== ev.onFailure) ep.onFailure = ev.onFailure;
  if (ne.panicShows !== ev.panicShows) ep.panicShows = ev.panicShows;
  if (ne.setUp !== ev.setUp) ep.setUp = ev.setUp;
  if (!same(ne.wifi, ev.wifi)) ep.wifi = ev.wifi;
  if (!same(ne.place, ev.place)) ep.place = ev.place;
  if (!same(ne.backup, ev.backup)) ep.backup = ev.backup;
  if (Object.keys(ep).length) add({ type: 'updateEvent', patch: ep });
  if (!same(ne.brand, ev.brand)) add({ type: 'applyBrand', brand: ev.brand });

  // Automation.
  if (!same(print(n, fixtures).triggers, print(b, fixtures).triggers)) add({ type: 'setTriggers', triggers: b.triggers });
  if (!same(n.macros, b.macros)) add({ type: 'setMacros', macros: b.macros });
  for (const q of n.qna.questions) if (!b.qna.questions.some((x) => x.id === q.id)) add({ type: 'qnaRemove', question: q.id });
  if (n.qna.open !== b.qna.open) add({ type: 'qnaOpen', value: b.qna.open });
  if (n.qna.moderate !== b.qna.moderate) add({ type: 'qnaModerate', value: b.qna.moderate });
  if (!same(n.data.headers, b.data.headers) || !same(n.data.rows, b.data.rows) || n.data.error !== b.data.error)
    add({ type: 'dataRows', headers: b.data.headers, rows: b.data.rows, error: b.data.error });
  if (n.data.row !== b.data.row || !same(n.data.rows, b.data.rows)) add({ type: 'dataRow', row: b.data.row });
  if (!same(n.noSignal, b.noSignal)) add({ type: 'setNoSignal', ids: b.noSignal });
  if (!same(print(n, fixtures).autoSwitch, print(b, fixtures).autoSwitch)) add({ type: 'updateAutoSwitch', auto: b.autoSwitch });
  if (!same(n.captions, b.captions)) add({ type: 'setCaptions', captions: b.captions });
  if (!same(n.speakers, b.speakers)) add({ type: 'setSpeakerNames', speakers: b.speakers });

  // Visuals: the scene first (it resets the effects), then the tempo and effects.
  const v = b.visuals;
  const nv = n.visuals;
  if (!same(nv.scene, v.scene)) add({ type: 'visualsScene', scene: v.scene });
  if (nv.bpm !== v.bpm || !same(nv.scene, v.scene)) add({ type: 'visualsTempo', bpm: v.bpm });
  if (!same(print(n, fixtures).visuals, print(b, fixtures).visuals))
    add({
      type: 'updateVisuals',
      patch: {
        settings: v.settings,
        fx: v.fx,
        text: v.text,
        strobe: v.strobe,
        blackout: v.blackout,
        invert: v.invert,
        freeze: v.frozen !== null,
        favourites: v.favourites,
        logo: v.logo,
      },
    });

  // The test show's own inputs.
  for (const was of b.sources) {
    const now = n.sources.find((x) => x.id === was.id);
    if (!now || fixtures.has(was.id)) continue;
    const a = sourcePrint(was);
    const z = sourcePrint(now);
    if (a.name !== z.name || a.volume !== z.volume || a.muted !== z.muted || a.looping !== z.looping || a.fit !== z.fit)
      add({ type: 'updateSource', id: was.id, patch: { name: was.name, volume: was.volume, muted: was.muted, looping: was.looping, fit: was.fit } });
    const k = was.kind;
    const nk = now.kind;
    if (same(a.kind, z.kind) && same(a.playlist, z.playlist) && a.speed === z.speed) continue;
    if (k.type === 'text') add({ type: 'updateText', id: was.id, text: { layout: k.layout, text: k.text, sub: k.sub, style: k.style } });
    else if (k.type === 'lyrics' && nk.type === 'lyrics')
      add({ type: 'updateLyrics', id: was.id, lyrics: { ...k, current: nk.current, blank: nk.blank, changedAt: nk.changedAt } });
    else if (k.type === 'scoreboard' && nk.type === 'scoreboard') {
      add({ type: 'updateScoreboard', id: was.id, scoreboard: k });
      if (nk.home.score !== k.home.score) add({ type: 'score', id: was.id, side: 'home', delta: k.home.score - nk.home.score });
      if (nk.away.score !== k.away.score) add({ type: 'score', id: was.id, side: 'away', delta: k.away.score - nk.away.score });
    } else if (k.type === 'color') add({ type: 'updateSource', id: was.id, patch: { color: k.color } });
    else if (k.type === 'video') {
      if (!same(a.playlist, z.playlist)) add(was.playlist ? { type: 'setPlaylist', id: was.id, playlist: was.playlist } : { type: 'setPlaylist', id: was.id });
      if (nk.type === 'video' && nk.durationS !== k.durationS && k.durationS > 0) add({ type: 'setDuration', id: was.id, durationS: k.durationS });
      if (a.speed !== z.speed) add({ type: 'setSpeed', id: was.id, speed: was.speed ?? 1 });
    }
  }
  return out;
}

/** Puts the show back to `before`; returns what could not be put back (by name). */
async function restore(c: SweepCtx, before: Show, fixtures: Set<string>): Promise<string[]> {
  const want = print(before, fixtures);
  const now = () => print(c.show(), fixtures);
  if (!differences(want, now()).length) return [];
  for (const a of putBack(before, c.show(), fixtures)) await c.act(a).catch(() => {});
  if (await c.settle((s) => !differences(want, print(s, fixtures)).length)) return [];
  // A second pass for anything a first change disturbed (a preset setting the transition).
  for (const a of putBack(before, c.show(), fixtures)) await c.act(a).catch(() => {});
  await c.settle((s) => !differences(want, print(s, fixtures)).length);
  return differences(want, now());
}

// ----- running them all -----

const AREAS: SweepArea[] = [
  'Inputs',
  'Switching',
  'Transitions',
  'Playback',
  'Overlays',
  'Titles and graphics',
  'Countdowns and clocks',
  'Scoreboard',
  'Slides and lyrics',
  'Pesukim and scripture',
  'Credits',
  'Audience',
  'Fundraising',
  'Sound',
  'Presets and cues',
  'Automation',
  'Stage and monitor',
  'Visuals',
  'Event',
  'Safety',
];

/** The ones that change the most at once: run last (each puts itself back). */
const LATE: Action['type'][] = ['overlaysOff', 'stopSteps', 'stopShow', 'removeSource', 'setBlank', 'fadeToBlack', 'panic'];

/** Every request, in the order the check sends them. */
export function sweepOrder(): Action['type'][] {
  const all = Object.keys(SWEEP) as Action['type'][];
  const rank = (t: Action['type']) => (LATE.includes(t) ? 100 + LATE.indexOf(t) : AREAS.indexOf(SWEEP[t].area));
  return all
    .map((t, i) => ({ t, i }))
    .sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i)
    .map((x) => x.t);
}

/** Gives up on `p` after `ms` (a control that never answers). */
function withLimit<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stuck = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`No answer within ${Math.round(ms / 1000)} s`)), ms);
  });
  return Promise.race([p, stuck]).finally(() => clearTimeout(timer));
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Sends every request once (or `only` these) and checks each, with the
 * check's own inputs added first and removed at the end. One that fails or
 * hangs never stops the rest.
 */
export async function runSweep(c: SweepCtx, onEach?: (r: SweepResult, i: number, total: number) => void, only?: Action['type'][]): Promise<SweepResult[]> {
  const limit = c.limitMs ?? LIMIT_MS;
  const order = sweepOrder().filter((t) => !only || only.includes(t));
  const results: SweepResult[] = [];
  const start = c.show();
  const f: SweepFixtures = {};
  const done = (r: SweepResult) => {
    results.push(r);
    onEach?.(r, results.length - 1, order.length);
  };
  try {
    let setup: string | null = null;
    try {
      await withLimit(addFixtures(c, f), Math.max(limit, 20_000));
    } catch (e) {
      // The checks whose inputs are missing say so; the rest still run.
      setup = message(e);
    }
    for (const [k, id] of Object.entries(f)) if (!c.show().sources.some((x) => x.id === id)) delete f[k];
    const fixtures = new Set(Object.values(f));
    for (const type of order) {
      const spec = SWEEP[type];
      const base = { type, area: spec.area, what: spec.what };
      if (spec.skip || !spec.run) {
        done({ ...base, ok: null, ms: 0, detail: spec.skip ?? 'Not sent.' });
        continue;
      }
      const before = c.show();
      const t0 = Date.now();
      let r: SweepResult;
      try {
        const note = await withLimit(spec.run(c, f), limit);
        r = { ...base, ok: true, ms: Math.round(Date.now() - t0), detail: note };
      } catch (e) {
        const ms = Math.round(Date.now() - t0);
        r =
          e instanceof NotHere
            ? { ...base, ok: null, ms, detail: `Not tried here: ${e.message}${setup ? ` (${setup})` : ''}.` }
            : { ...base, ok: false, ms, detail: message(e) };
      }
      try {
        const left = await withLimit(restore(c, before, fixtures), limit);
        if (left.length && r.ok !== false) r = { ...r, ok: false, detail: `${r.detail}; but it did not put back: ${left.join(', ')}` };
      } catch (e) {
        if (r.ok !== false) r = { ...r, ok: false, detail: `${r.detail}; but putting the show back failed: ${message(e)}` };
      }
      done(r);
    }
  } finally {
    await removeFixtures(c, f).catch(() => {});
    await withLimit(restore(c, start, new Set()), limit).catch(() => []);
  }
  return results;
}
