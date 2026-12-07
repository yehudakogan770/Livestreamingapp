// The test event itself: puts the person's show aside, builds a test show
// with every kind of input, runs a realistic show with it while recording and
// streaming to this computer, measures everything, checks the files, puts the
// person's show back and cleans up. The plan is in ./plan.ts; the judgment in
// ./verdict.ts; the report in ./report.ts.

import { emit, listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import type { CaptureSettings, CaptureStatus, EngineClient, PerfStats } from '../engine/client';
import { defaultCountdown } from '../engine/client';
import { countdownRemaining, sourcePosition } from '../engine/timing';
import { defaultAutoFrame, defaultBackground } from '../engine/chroma';
import { defaultCredits, parseNames } from '../engine/credits';
import { defaultLyrics } from '../engine/lyrics';
import { defaultPesukim } from '../engine/pesukim';
import { defaultScoreboard } from '../engine/score';
import { defaultSlideshow } from '../engine/slideshow';
import { defaultSplit } from '../engine/split';
import { TEXT_TEMPLATES } from '../engine/text';
import { defaultBackup, MANUAL_GRACE_MS } from '../engine/backup';
import { backupLog as defaultBackupLog, type BackupLog } from '../engine/backupLog';
import { inputHealth, type InputHealth } from '../engine/inputHealth';
import type { Action } from '../engine/types/Action';
import type { NewSource } from '../engine/types/NewSource';
import type { Show } from '../engine/types/Show';
import type { TransitionKind } from '../engine/types/TransitionKind';
import type { Problem } from '../problems/problems';
import type { ScreenMeasured, ScreenStill } from './verdict';
import { brightness } from './outputProbe';
import { peekVision, visionFailed, visionLoading, visionPaused } from '../engine/vision';
import { scrub } from '../reports/scrub';
import { PROBE_EVENT, PROBE_RESULT, type ProbeAnswer } from './outputProbe';
import { refreshEngineInfo, unifiedOn } from '../engine/unified';
import { noteEngine, type EngineMeasured } from './engineReport';
import {
  LENGTHS,
  longVideos,
  pictureInputs,
  planInputs,
  planShow,
  plannedSeconds,
  transitions,
  type PlannedInput,
  type PlannedStep,
  type TestEnv,
  type TestOptions,
} from './plan';
import { runSweep, type SweepResult } from './sweep';
import { withTestSession, type SessionApi } from './session';
import type { Measured, OutputCheck, OutputName, Phase, Probe, Reach, Sample, StepRecord, StreamCheck } from './verdict';
import { settledSpeeds } from './verdict';

/** What the runner needs from the control window (always the latest). */
export interface BroadcastApi {
  status: CaptureStatus;
  settings: CaptureSettings;
  saveSettings(s: CaptureSettings): Promise<void>;
  start(kind: 'record' | 'stream'): Promise<void>;
  stop(kind: 'record' | 'stream'): Promise<void>;
  rehearsal: boolean;
  setRehearsal(on: boolean): void;
  replayOn: boolean;
  setReplay(on: boolean): void;
  frameStats(): { fps: number; target: number; dropped: number } | null;
  makeReplay(seconds: number, speed: number): Promise<string>;
}

export interface RunnerDeps {
  client: EngineClient;
  broadcast: () => BroadcastApi | null;
  show: () => Show | null;
  levels: () => Map<string, number> | null;
  problems: () => Problem[];
  onProgress: (p: Progress) => void;
  signal: AbortSignal;
  /** Tauri commands (a test can replace it). */
  call?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  /** What has a picture, and what the backup lineup did (a test can replace them). */
  health?: InputHealth;
  backupLog?: BackupLog;
  /** The report's name (the screen recording's folder is named after it). */
  name?: string;
}

export interface Progress {
  /** 0 – 1. */
  done: number;
  elapsedMs: number;
  plannedMs: number;
  current: string;
  steps: StepRecord[];
  sample: Sample | null;
}

export interface RunResult {
  measured: Measured;
  inputs: PlannedInput[];
  skipped: { what: string; why: string }[];
  settings: CaptureSettings | null;
  error: string | null;
}

class Stopped extends Error {
  constructor() {
    super('Stopped');
    this.name = 'Stopped';
  }
}

interface Media {
  video: string | null;
  videoSeconds: number;
  image: string | null;
  slides: string[];
  errors: string[];
}

interface LongVideoInfo {
  name: string;
  seconds: number;
  fps: number;
  ready: boolean;
  path: string;
}

/** A position in a video, as “1:05:09” or “4:07”. */
function clockText(seconds: number): string {
  const t = Math.max(0, Math.round(seconds));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(t % 60)}` : `${m}:${pad(t % 60)}`;
}

interface ReceiverInfo {
  port: number;
  file: string;
  vertical: boolean;
}

const TEST_SHOW_NAME = 'Lumora test event';

/** The person's cameras and microphones (asking once so their names can be read). */
export async function findDevices(): Promise<Pick<TestEnv, 'cameras' | 'mics'>> {
  const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
  if (!md?.enumerateDevices) return { cameras: [], mics: [] };
  let list = await md.enumerateDevices().catch(() => [] as MediaDeviceInfo[]);
  if (list.some((d) => !d.label && d.kind !== 'audiooutput')) {
    try {
      const s = await md.getUserMedia({ video: list.some((d) => d.kind === 'videoinput'), audio: list.some((d) => d.kind === 'audioinput') });
      s.getTracks().forEach((t) => t.stop());
      list = await md.enumerateDevices();
    } catch {
      // No permission: the devices are still used, with plain names.
    }
  }
  const real = (d: MediaDeviceInfo) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications';
  return {
    cameras: list.filter((d) => d.kind === 'videoinput' && real(d)).map((d) => ({ deviceId: d.deviceId, label: d.label })),
    mics: list.filter((d) => d.kind === 'audioinput' && real(d)).map((d) => ({ deviceId: d.deviceId, label: d.label })),
  };
}

/** Why the test can't start now (null: it can). */
export function cannotStart(status: CaptureStatus | null | undefined): string | null {
  if (status?.recording) return 'Lumora is recording. Stop the recording first; the test event can’t run during a real one.';
  if (status?.streaming || status?.vertical) return 'Lumora is streaming. The test event can’t run while you are live.';
  return null;
}

/** MB/s a recording with these settings writes (the main file, plus a file per camera). */
export function neededMBps(s: Pick<CaptureSettings, 'videoKbps' | 'audioKbps' | 'iso' | 'isoKbps'>, cameras: number): number {
  const main = (s.videoKbps + s.audioKbps) / 8 / 1000;
  const camera = s.isoKbps ? s.isoKbps / 8 / 1000 : main * 0.8;
  return main + (s.iso ? cameras * camera : 0);
}

/**
 * Why the drive is too full for the whole test (the recording plus a fifth
 * to spare), or null when it is fine or its free space isn't known.
 */
export function notEnoughSpace(
  freeBytes: number | null,
  s: Pick<CaptureSettings, 'videoKbps' | 'audioKbps' | 'iso' | 'isoKbps'> | null,
  cameras: number,
  ms: number,
): string | null {
  if (freeBytes === null || !s) return null;
  const need = neededMBps(s, cameras) * 1e6 * (ms / 1000) * 1.2;
  if (freeBytes >= need) return null;
  const gb = (b: number) => (b / 1e9).toFixed(b < 10e9 ? 1 : 0);
  return `The recording drive has ${gb(freeBytes)} GB free, and this test needs about ${gb(need)} GB. Free up space or choose a shorter test.`;
}

/** Contact sheets from the screen recording: a still every 2 s, 20 to a sheet. */
export const SHEET_EVERY_S = 2;
export const SHEET_SECONDS = 40;

/** The step that was running `t` ms into the test (the latest one started by then). */
export function stepAt(steps: StepRecord[], t: number): string | null {
  let found: StepRecord | null = null;
  for (const s of steps) if (s.at <= t && (!found || s.at >= found.at)) found = s;
  return found ? (found.round ? `${found.label} (round ${found.round + 1})` : found.label) : null;
}

/** The longest one step may take before the test moves on (the longest, checking the recording, waits up to 2 minutes). */
export const STEP_LIMIT_MS = 4 * 60_000;
/** How long opening or arranging one window may take. */
export const WINDOW_LIMIT_MS = 15_000;

export async function runTestEvent(opts: TestOptions, env: TestEnv, deps: RunnerDeps): Promise<RunResult> {
  const call = deps.call ?? (<T>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args));
  const { client, signal } = deps;
  const health = deps.health ?? inputHealth;
  const backupLog = deps.backupLog ?? defaultBackupLog;
  const why = cannotStart(deps.broadcast()?.status);
  if (why) throw new Error(why);
  const t0 = Date.now();
  const at = () => Date.now() - t0;
  const { inputs, skipped } = planInputs(opts, env);
  const plan = planShow(opts, env, inputs);
  // A first guess (setup about 40 s); set again once setup is done, from the real clock.
  let plannedMs = (plan.reduce((t, s) => t + s.seconds, 0) + 40) * 1000;

  const steps: StepRecord[] = [];
  const samples: Sample[] = [];
  const consoleLines: string[] = [];
  const seenProblems = new Map<string, Measured['problems'][number]>();
  const captureFailures: string[] = [];
  const outputs: OutputCheck[] = [];
  const streams: StreamCheck[] = [];
  let preflight: Reach[] = [];
  let diskMBps: number | null = null;
  let extraDisplays = 0;
  let fullscreenOk: boolean | null = null;
  let phase: Phase = 'setup';
  let current = 'Getting ready';
  // Every control, one by one (each time it ran).
  const controls: (SweepResult & { round: number })[] = [];
  let ownSettings: CaptureSettings | null = null;
  const recording: Measured['recording'] = { file: null, probe: null, seconds: 0 };
  let recStartedAt = 0;
  // Which encoders did the work (the report says, since a graphics card can't be checked from here).
  const encoders: NonNullable<Measured['encoders']> = { recording: null, stream: null, vertical: null, hardware: [], failed: [] };
  const noteEncoders = () => {
    const st = deps.broadcast()?.status;
    if (!st) return;
    encoders.recording = st.recording?.encoder ?? encoders.recording;
    encoders.stream = st.streaming?.encoder ?? encoders.stream;
    encoders.vertical = st.vertical?.encoder ?? encoders.vertical;
    encoders.hardware = st.hwEncoders ?? encoders.hardware;
    encoders.failed = st.hwFailed ?? encoders.failed;
  };
  const problemsBefore = new Set(deps.problems().map((p) => p.key));
  let screen: ScreenMeasured | null = null;
  /** Inputs the test took away on purpose (the backup lineup): their notices are expected. */
  const pretendLost = new Set<string>();
  const logMark = await call<number>('test_event_log_mark').catch(() => null);
  const reportName = deps.name ?? `Lumora test report ${new Date(t0).toISOString().slice(0, 16).replace('T', ' ').replace(':', '.')}`;
  // Kept on disk every few seconds, so a test the app crashed in still gets a
  // report (made at the next start, from this and the app's own log).
  let journaledAt = 0;
  const journal = () => {
    journaledAt = at();
    const json = JSON.stringify({
      kind: 'lumora-test-journal',
      name: reportName,
      startedAt: t0,
      writtenAt: Date.now(),
      logMark,
      current,
      phase,
      plannedMs,
      // What it takes to carry the test on if Lumora restarts in the middle.
      options: { ...opts, resume: undefined, minutes: undefined },
      resume: opts.resume ?? { startedAt: t0, endsAt: t0 + plannedMs, parts: [] },
      steps: steps.slice(-300),
      samples: samples.slice(-900),
      problems: [...seenProblems.values()].slice(-100),
      captureFailures: captureFailures.slice(-50),
      console: consoleLines.slice(-80),
      screenFile: screen?.file ?? null,
    });
    call('test_event_journal', { name: reportName, json }).catch(() => {});
  };

  const progress = () =>
    deps.onProgress({ done: Math.min(0.99, at() / plannedMs), elapsedMs: at(), plannedMs, current, steps: [...steps], sample: samples.at(-1) ?? null });

  const sleep = (ms: number) =>
    new Promise<void>((resolve, reject) => {
      if (signal.aborted) return reject(new Stopped());
      const id = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(id);
        reject(new Stopped());
      };
      signal.addEventListener('abort', onAbort, { once: true });
    });
  /**
   * `p`, or an error once `ms` pass without an answer, so one stuck part
   * (a window that never opens, say) can't hold up the whole test. Stopping
   * the test ends the wait at once, unless `always` (the finishing steps).
   */
  const within = <T>(p: Promise<T>, ms: number, what: string, always = false) =>
    new Promise<T>((resolve, reject) => {
      const done = () => {
        clearTimeout(id);
        signal.removeEventListener('abort', onAbort);
      };
      const id = setTimeout(() => {
        done();
        reject(new Error(`${what} did not answer within ${Math.round(ms / 1000)} s`));
      }, ms);
      const onAbort = () => {
        done();
        reject(new Stopped());
      };
      if (!always) {
        if (signal.aborted) return onAbort();
        signal.addEventListener('abort', onAbort, { once: true });
      }
      p.then(
        (v) => {
          done();
          resolve(v);
        },
        (e: unknown) => {
          done();
          reject(e instanceof Error ? e : new Error(String(e)));
        },
      );
    });
  const act = (a: Action) => client.dispatch(a);
  const show = () => {
    const s = deps.show();
    if (!s) throw new Error('The show is not loaded');
    return s;
  };
  const bc = () => {
    const b = deps.broadcast();
    if (!b) throw new Error('Recording is not available here');
    return b;
  };
  const waitFor = async (what: string, ok: () => boolean, ms: number) => {
    const end = Date.now() + ms;
    while (!ok()) {
      if (Date.now() > end) throw new Error(`Timed out: ${what}`);
      await sleep(150);
    }
  };

  // ----- console errors and warnings during the run -----
  const original = { error: console.error, warn: console.warn };
  const keep = (level: string, args: unknown[]) => {
    if (consoleLines.length < 400)
      consoleLines.push(
        `${new Date().toISOString().slice(11, 23)} ${level} ${scrub(args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : typeof a === 'string' ? a : safe(a))).join(' '), 400)}`,
      );
  };
  console.error = (...a: unknown[]) => {
    keep('ERROR', a);
    original.error.apply(console, a);
  };
  console.warn = (...a: unknown[]) => {
    keep('WARN ', a);
    original.warn.apply(console, a);
  };
  const onError = (e: ErrorEvent) => keep('ERROR', [`Uncaught ${e.message}${e.error instanceof Error && e.error.stack ? `\n${e.error.stack}` : ''}`]);
  const onRejection = (e: PromiseRejectionEvent) =>
    keep('ERROR', [`Unhandled rejection: ${e.reason instanceof Error ? `${e.reason.message}\n${e.reason.stack ?? ''}` : safe(e.reason)}`]);
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);

  // ----- measuring, about once a second -----
  let sampling = true;
  // The unified engine's own numbers, when it draws and records.
  let engine: EngineMeasured | null = null;
  let firstSession = Number.MAX_SAFE_INTEGER;
  const sampleLoop = (async () => {
    while (sampling) {
      try {
        const b = deps.broadcast();
        const fs = b?.frameStats() ?? null;
        const perf = await client.perfStats().catch((): PerfStats | null => null);
        if (unifiedOn()) {
          const info = await refreshEngineInfo().catch(() => null);
          if (info?.stats) engine = noteEngine(engine, info.stats);
        }
        const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
        const levels = deps.levels();
        const mics: Record<string, number> = {};
        for (const i of inputs) if (i.kind === 'microphone') mics[i.id] = levels?.get(i.id) ?? 0;
        const st = b?.status;
        samples.push({
          t: at(),
          step: phase,
          fps: fs?.fps ?? null,
          target: fs?.target ?? null,
          dropped: fs?.dropped ?? null,
          recSpeed: st?.recording?.speed ?? null,
          streamSpeed: st?.streaming?.speed ?? null,
          recBytes: st?.recording?.bytes ?? null,
          streamBytes: st?.streaming?.bytes ?? null,
          cpu: perf?.cpu ?? null,
          memUsedMb: perf?.memUsedMb ?? null,
          appMemMb: perf?.appMemMb ?? null,
          jsHeapMb: mem ? Math.round(mem.usedJSHeapSize / 1e6) : null,
          mics,
        });
        for (const p of deps.problems())
          if (!problemsBefore.has(p.key) && !seenProblems.has(p.key))
            seenProblems.set(p.key, {
              level: p.level,
              title: p.title,
              detail: p.detail,
              at: at(),
              ...(p.sourceId && pretendLost.has(p.sourceId) ? { expected: true } : {}),
            });
        for (const f of st?.failures ?? (st?.failure ? [st.failure] : [])) {
          const line = `${f.kind} (session ${f.session}): ${f.message}`;
          if (f.session >= firstSession && !captureFailures.includes(line)) captureFailures.push(line);
        }
        progress();
        if (at() - journaledAt >= 5000) journal();
      } catch {
        // Measuring must never stop the test.
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  })();

  /** Runs one step and records it. */
  const step = async (
    kind: Phase,
    label: string,
    round: number,
    run: (note: (s: string) => void) => Promise<void>,
    always = false,
    limitMs = STEP_LIMIT_MS,
  ) => {
    const rec: StepRecord = { kind, label, round, at: at(), ms: 0, ok: false, notes: [] };
    steps.push(rec);
    phase = kind;
    current = label;
    progress();
    try {
      if (signal.aborted && !always) throw new Stopped();
      // A planned step may run its own length on top.
      const planned = plan.find((p) => p.label === label && p.round === round)?.seconds ?? 0;
      const errorsBefore = new Set(deps.problems().map((p) => p.key));
      await within(
        run((s) => rec.notes.push(s)),
        limitMs + planned * 1000,
        `“${label}”`,
        always,
      );
      // A new error in the problem center while it ran (what the audience
      // sees or hears went wrong) is written on the step that caused it. A
      // camera lost on purpose (the backup lineup) is expected.
      // Every control, one by one, raises some on purpose (no signal, PANIC).
      if (kind !== 'backup' && kind !== 'controls')
        for (const p of deps.problems())
          if (p.level === 'error' && !errorsBefore.has(p.key) && !problemsBefore.has(p.key)) rec.notes.push(`problem: ${p.title}`);
      rec.ok = true;
    } catch (e) {
      if (e instanceof Stopped) {
        rec.skipped = true;
        rec.notes.push('stopped');
        throw e;
      }
      rec.error = e instanceof Error ? e.message : String(e);
      rec.stack = e instanceof Error ? e.stack : undefined;
    } finally {
      rec.ms = at() - rec.at;
    }
  };

  const api: SessionApi = {
    begin: (userDrive) => call<{ folder: string }>('test_event_begin', { userDrive }),
    end: () => call<boolean>('test_event_end'),
    cleanup: async (folder, replays) => {
      await call('test_event_cleanup', { folder, replays });
    },
  };

  let error: string | null = null;
  let stopped = false;
  ownSettings = deps.broadcast()?.settings ?? null;

  // The whole screen is recorded from the very start, so a glitch the numbers
  // miss (a window flashing, the picture jumping) can be seen afterwards.
  if (opts.screen !== false && env.ffmpeg) {
    const name = reportName;
    screen = { folder: null, file: null, bytes: 0, startedAt: 0, sheetSeconds: SHEET_SECONDS, everySeconds: SHEET_EVERY_S, sheets: [], jumps: [], errors: [] };
    try {
      const s = await call<{ folder: string; file: string; startedAt: number }>('test_event_screen_start', { name, maxS: Math.round(plannedMs / 1000) + 900 });
      screen.folder = s.folder;
      screen.file = s.file;
      screen.startedAt = s.startedAt - t0;
    } catch (e) {
      screen.error = e instanceof Error ? e.message : String(e);
    }
  }

  const session = await withTestSession(
    api,
    opts.userDrive,
    async ({ folder, undo, replays }) => {
      const rec0 = bc();
      // The provider's own copy of the settings follows the test's; it is
      // reloaded after the person's settings are put back (afterRestore).
      await bc().saveSettings(await client.captureSettings());
      if (rec0.rehearsal) rec0.setRehearsal(false);

      // ----- setting up -----
      await step('setup', 'Switch to the test show', 0, async (note) => {
        await waitFor('the test show', () => deps.show()?.event.name === TEST_SHOW_NAME, 10_000);
        note('your event is put aside safely');
      });
      let media: Media | null = null;
      if (env.ffmpeg)
        await step('setup', 'Make the test video, picture and slides', 0, async (note) => {
          media = await call<Media>('test_event_media', { folder });
          note(`video: ${media.video ? 'made' : 'not made'}, slides: ${media.slides.length}`);
          if (media.errors.length && !media.video) throw new Error(`FFmpeg could not make the test media: ${media.errors.join(' | ')}`);
        });
      // A long test plays long 4K videos, each different (made once, kept for the next test).
      const long: { id: string; name: string; path: string; seconds: number; fps: number }[] = [];
      if (longVideos(opts, env))
        await step(
          'setup',
          'Make the long 4K videos (the first test only)',
          0,
          async (note) => {
            const minutes = LENGTHS[opts.length].minutes;
            const list = await call<LongVideoInfo[]>('test_event_long_videos', { minutes });
            const failed: string[] = [];
            for (const [i, v] of list.entries()) {
              current = v.ready ? `4K video ${i + 1} of ${list.length}: ready` : `Making 4K video ${i + 1} of ${list.length} (the first test only)`;
              progress();
              const made = Date.now();
              try {
                const path = await call<string>('test_event_make_long_video', { minutes, index: i });
                long.push({ id: `test-4k-${i + 1}`, name: v.name, path, seconds: v.seconds, fps: v.fps });
                note(
                  `${v.name} (${Math.round(v.seconds / 60)} min, ${v.fps} fps): ${v.ready ? 'ready' : `made in ${Math.round((Date.now() - made) / 1000)} s`}`,
                );
              } catch (e) {
                failed.push(`${v.name}: ${e instanceof Error ? e.message : String(e)}`);
              }
            }
            if (failed.length) throw new Error(`${long.length} of ${list.length} 4K videos made. ${failed.join(' | ')}`);
          },
          false,
          90 * 60_000,
        );
      await step('setup', 'Measure the recording drive', 0, async (note) => {
        diskMBps = await call<number>('test_event_disk_speed', { folder });
        note(`${Math.round(diskMBps)} MB/s`);
      });
      // A long test records for hours: never start one that would fill the drive.
      const free = await call<number | null>('test_event_free_space', { folder }).catch(() => null);
      const short = notEnoughSpace(free, ownSettings, inputs.filter((i) => i.kind === 'camera').length, plannedMs);
      if (short) throw new Error(short);
      await step('setup', `Add ${inputs.length} inputs`, 0, async (note) => {
        for (const i of inputs) {
          const src = newSource(i, media, inputs);
          if (!src) {
            note(`${i.name}: left out (no test media)`);
            continue;
          }
          await act({ type: 'addSource', source: src });
        }
        await waitFor('the inputs', () => inputs.every((i) => show().sources.some((s) => s.id === i.id) || !newSource(i, media, inputs)), 10_000);
        note(inputs.map((i) => i.kind).join(', '));
        for (const v of long) {
          await act({
            type: 'addSource',
            source: {
              id: v.id,
              name: v.name,
              looping: true,
              kind: { type: 'video', path: v.path, durationS: v.seconds, playback: { playing: true, posS: 0, at: Date.now() } },
            },
          });
          inputs.push({ id: v.id, kind: 'video', name: v.name });
        }
        if (long.length) {
          await waitFor('the 4K videos', () => long.every((v) => show().sources.some((s) => s.id === v.id)), 10_000);
          note(`${long.length} long 4K videos`);
        }
      });
      const pics = pictureInputs(inputs).filter((i) => show().sources.some((s) => s.id === i.id));
      if (pics.length < 2) throw new Error('Not enough picture inputs to run a show');
      let next = 0;
      const nextPic = (not?: string | null) => {
        for (let k = 0; k < pics.length; k++) {
          const p = pics[(next + k) % pics.length]!;
          if (p.id !== not) {
            next = (next + k + 1) % pics.length;
            return p.id;
          }
        }
        return pics[0]!.id;
      };
      await step('setup', 'Set up the name title, a preset and instant replay', 0, async () => {
        await act({ type: 'setOverlaySource', channel: 0, sourceId: 'test-name' });
        await act({ type: 'updateOverlay', channel: 0, patch: { autoHideMs: 4000, screens: ['live', 'back'] } });
        await act({
          type: 'addPreset',
          preset: {
            id: 'test-preset',
            name: 'Test segment',
            category: 'Test',
            screen: 'live',
            sources: pics.slice(0, 3).map((p) => p.id),
            transition: { kind: 'fade', durationMs: 500 },
            loadFirst: true,
            buttons: [],
          },
        });
        await act({ type: 'cutTo', screen: 'live', sourceId: pics[0]!.id });
        await act({ type: 'setPreview', screen: 'live', sourceId: pics[1]!.id });
        bc().setReplay(true);
        undo.add('turn instant replay off', () => deps.broadcast()?.setReplay(false));
      });
      await step('setup', 'Start recording', 0, async (note) => {
        const before = bc().status.recording?.session ?? 0;
        undo.add('stop the recording', async () => {
          if (deps.broadcast()?.status.recording) await deps.broadcast()?.stop('record');
        });
        await bc().start('record');
        await waitFor('the recording to start', () => !!deps.broadcast()?.status.recording, 20_000);
        firstSession = Math.min(firstSession, bc().status.recording!.session);
        recStartedAt = Date.now();
        noteEncoders();
        note(`session ${bc().status.recording!.session} (was ${before})`);
      });

      // ----- the show -----
      const streamRun: { check: StreamCheck | null; vertical: StreamCheck | null; receivers: ReceiverInfo[]; startedAt: number; startBytes: number } = {
        check: null,
        vertical: null,
        receivers: [],
        startedAt: 0,
        startBytes: 0,
      };
      const openedOutputs: string[] = [];
      undo.add('close the output windows', async () => {
        for (const o of openedOutputs) {
          if (o === 'multiview') await client.closeMultiview().catch(() => {});
          else await client.closeOutput(o as 'live').catch(() => {});
        }
      });

      /** A source's own settings (to see that a button really did something). */
      const kindOf = (id: string) => show().sources.find((x) => x.id === id)?.kind;
      const nameOf = (id: string) => show().sources.find((x) => x.id === id)?.name ?? id;
      /**
       * What Program shows on this window's own Program monitor: the input on
       * air is drawn there, and (for inputs that are never dark) not black.
       */
      const checkProgram = (want: string): string | null => {
        const box = document.querySelector('.mon--pgm [data-screen="live"]');
        if (!box) return null;
        if (show().screens.live.blank || show().panic) return null;
        const layer = box.querySelector(`[data-layer="${CSS.escape(want)}"]`);
        if (!layer) return 'not drawn on the Program monitor';
        const lit = ['video', 'pattern', 'image'].includes(inputs.find((i) => i.id === want)?.kind ?? '');
        const pic = layer.querySelector<HTMLVideoElement | HTMLCanvasElement | HTMLImageElement>('video, canvas, img');
        const b = lit && pic ? brightness(pic) : null;
        return b !== null && b < 3 && !pretendLost.has(want) ? 'black on the Program monitor' : null;
      };
      /**
       * The same, but a video that reads black is given up to 3 s, and only
       * counts as black if it really draws no new pictures (reading a playing
       * video's picture back can come out black on some graphics cards while
       * the screen shows it). Says what the video was doing when it fails.
       */
      const checkProgramSettled = async (want: string): Promise<string | null> => {
        let bad = checkProgram(want);
        for (let i = 0; bad && i < 6; i++) {
          await sleep(500);
          bad = checkProgram(want);
        }
        if (bad !== 'black on the Program monitor') return bad;
        const v = document.querySelector<HTMLVideoElement>(`.mon--pgm [data-screen="live"] [data-layer="${CSS.escape(want)}"] video`);
        if (!v) return bad;
        const frames = await new Promise<number>((done) => {
          let n = 0;
          const rvfc = (v as HTMLVideoElement & { requestVideoFrameCallback?: (f: () => void) => number }).requestVideoFrameCallback;
          if (!rvfc) return done(-1);
          const tick = () => {
            n++;
            rvfc.call(v, tick);
          };
          rvfc.call(v, tick);
          setTimeout(() => done(n), 1000);
        });
        // New pictures are coming and the video is shown: the screen is not black.
        if (frames >= 5 && v.readyState >= 2 && v.videoWidth > 0) return null;
        return `${bad} (video: ${frames < 0 ? 'frames not countable' : `${frames} new frames in 1 s`}, ready ${v.readyState}, ${v.paused ? 'paused' : 'playing'} at ${v.currentTime.toFixed(1)} s, ${v.videoWidth}×${v.videoHeight})`;
      };

      const takeWith = async (kind: TransitionKind, ms: number) => {
        const target = nextPic(show().screens.live.program);
        await act({ type: 'setPreview', screen: 'live', sourceId: target });
        await act({ type: 'take', screen: 'live', transition: kind, durationMs: ms });
        return target;
      };
      const stingerMs = (k: TransitionKind) => {
        const st = show().settings.stingers;
        const s = k === 'stinger1' ? st[0] : k === 'stinger2' ? st[1] : undefined;
        return s ? s.durationMs : 0;
      };

      /** `dueAt`: when the step should be over by the plan (the quiet stretch of cuts ends there, taking up any time lost before it). */
      const run = async (s: PlannedStep, dueAt: number) => {
        await step(s.kind, s.label, s.round, async (note) => {
          switch (s.kind) {
            case 'outputs':
              await testOutputs(note);
              break;
            case 'streamStart':
              await startStream(note);
              break;
            case 'streamStop':
              await stopStream(note);
              break;
            case 'realDestination':
              await realDestination(note);
              break;
            case 'cuts': {
              // Ends on time: steps that ran long before it shorten it (at least a few cuts still happen).
              const end = Math.max(Date.now() + 3000, dueAt);
              let n = 0;
              const wrong = new Map<string, string>();
              while (Date.now() < end) {
                const to = nextPic(show().screens.live.program);
                await act({ type: 'cutTo', screen: 'live', sourceId: to });
                n++;
                if (show().screens.live.program !== to) throw new Error(`A cut to ${nameOf(to)} did not put it on air`);
                // Every input on air really draws: looked at a moment after the cut.
                await sleep(500);
                let bad = show().screens.live.program === to ? checkProgram(to) : null;
                // A video's first frame can take a moment: asked once more before it counts.
                if (bad) {
                  await sleep(1000);
                  bad = show().screens.live.program === to ? checkProgram(to) : null;
                }
                if (bad) wrong.set(to, bad);
                // A quiet stretch: a name now and then.
                if (n % 6 === 0) await act({ type: 'setOverlayOn', channel: 0, value: true });
                await sleep(s.seconds > 30 ? 4000 : 1200);
              }
              note(`${n} cuts`);
              if (wrong.size) throw new Error([...wrong].map(([id, why]) => `${nameOf(id)}: ${why}`).join('; '));
              note('every input on air was drawn');
              break;
            }
            case 'videos': {
              if (!long.length) {
                note('no 4K videos on this computer');
                break;
              }
              const ids = long.map((v) => v.id);
              const backBefore = show().backFollowsLive;
              const pos = (id: string) => {
                const src = show().sources.find((x) => x.id === id);
                return src ? sourcePosition(src, Date.now()) : 0;
              };
              try {
                const a = ids[(s.round * 2) % ids.length]!;
                const b = ids[(s.round * 2 + 1) % ids.length]!;
                const lenA = long.find((v) => v.id === a)!.seconds;
                // Somewhere new in the video each time (never the same few seconds).
                const at = Math.floor((((s.round * 137) % 90) / 100) * lenA);
                await act({ type: 'seek', id: a, posS: at });
                await act({ type: 'play', id: a });
                await act({ type: 'cutTo', screen: 'live', sourceId: a });
                await sleep(8000);
                const moved = pos(a) - at;
                if (show().screens.live.program !== a) throw new Error(`${nameOf(a)} was not on air`);
                if (moved < 4) throw new Error(`${nameOf(a)} did not play (moved ${moved.toFixed(1)} s in 8 s)`);
                const bad = checkProgram(a);
                if (bad) throw new Error(`${nameOf(a)}: ${bad}`);
                note(`${nameOf(a)} played from ${clockText(at)}`);
                // A second 4K video on the Back Screen at the same time: two decoding at once.
                if (b !== a) {
                  await act({ type: 'play', id: b });
                  await act({ type: 'cutTo', screen: 'back', sourceId: b });
                  await sleep(6000);
                  if (show().screens.back.program !== b) throw new Error(`${nameOf(b)} was not on the Back Screen`);
                  note(`${nameOf(b)} on the Back Screen at the same time`);
                }
                // Jump ahead, pause, play again.
                const jump = Math.min(lenA - 30, pos(a) + 60);
                await act({ type: 'seek', id: a, posS: jump });
                await sleep(1500);
                if (Math.abs(pos(a) - jump) > 5) throw new Error(`A jump in ${nameOf(a)} to ${clockText(jump)} landed at ${clockText(pos(a))}`);
                await act({ type: 'pause', id: a });
                await sleep(1500);
                const held = pos(a);
                await sleep(2000);
                if (Math.abs(pos(a) - held) > 0.2) throw new Error(`${nameOf(a)} kept moving while paused`);
                await act({ type: 'play', id: a });
                // Double speed for a moment, then normal.
                await act({ type: 'setSpeed', id: a, speed: 2 });
                await sleep(3000);
                await act({ type: 'setSpeed', id: a, speed: 1 });
                note('jump, pause, play and double speed all worked');
                // A dissolve from one 4K video to another (both drawn during it).
                if (b !== a) {
                  await act({ type: 'setPreview', screen: 'live', sourceId: b });
                  await act({ type: 'take', screen: 'live', transition: 'fade', durationMs: 1500 });
                  await sleep(2500);
                  if (show().screens.live.program !== b) throw new Error(`The dissolve to ${nameOf(b)} did not finish`);
                  note(`dissolved to ${nameOf(b)}`);
                }
                // Then a long stretch of it playing, as at an event.
                await sleep(Math.max(5000, dueAt - Date.now() - 1000));
              } finally {
                if (backBefore && !show().backFollowsLive) await act({ type: 'setBackFollowsLive', value: true });
              }
              break;
            }
            case 'controls': {
              const r = await runSweep(
                {
                  show,
                  act,
                  sleep,
                  settle: async (ok, ms = 3000) => {
                    const end = Date.now() + ms;
                    while (!ok(show())) {
                      if (Date.now() > end || signal.aborted) return false;
                      await sleep(25);
                    }
                    return true;
                  },
                  inputs: {
                    pictures: pics.map((p) => p.id),
                    video: inputs.find((i) => i.id === 'test-video' && show().sources.some((x) => x.id === i.id))?.id,
                    image: inputs.find((i) => i.kind === 'image' && show().sources.some((x) => x.id === i.id))?.id,
                    camera: inputs.find((i) => i.kind === 'camera')?.id,
                    microphone: inputs.find((i) => i.kind === 'microphone')?.id,
                  },
                },
                (r, i, n) => {
                  current = `${s.label}: ${i + 1} of ${n}`;
                  progress();
                  void r;
                },
              );
              controls.push(...r.map((x) => ({ ...x, round: s.round })));
              const bad = r.filter((x) => x.ok === false).length;
              note(`${r.filter((x) => x.ok).length} worked, ${bad} did not, ${r.filter((x) => x.ok === null).length} not sent`);
              break;
            }
            case 'transitions': {
              let ok = 0;
              // Which transitions cost frames (each one's own drops, written down).
              const dropped = () => deps.broadcast()?.frameStats()?.dropped ?? null;
              const slow: string[] = [];
              const halfway: string[] = [];
              const failed: string[] = [];
              for (const k of transitions(env)) {
                const ms = k.startsWith('stinger') ? stingerMs(k) || 1000 : 500;
                const before = dropped();
                const target = await takeWith(k, ms);
                // Half-way it must really be moving: running, with both pictures drawn.
                await sleep(ms / 2);
                if (k !== 'cut' && !k.startsWith('stinger')) {
                  if (show().screens.live.transition?.kind !== k) throw new Error(`The ${k} transition did not run (it jumped straight over)`);
                  // Dip and flash pass through one color half-way; the rest show both pictures.
                  const box = document.querySelector('.mon--pgm [data-screen="live"]');
                  if (k !== 'dip' && k !== 'flash' && box && box.querySelectorAll('[data-layer]').length < 2) halfway.push(k);
                }
                await sleep(ms / 2 + 400);
                const after = dropped();
                if (before !== null && after !== null && after - before >= 2) slow.push(`${k} ${after - before}`);
                if (show().screens.live.program !== target) throw new Error(`After the ${k} transition the wrong input was on air`);
                const bad = await checkProgramSettled(target);
                // Every transition is tried, even after one goes wrong: the report lists them all.
                if (bad) failed.push(`After the ${k} transition ${nameOf(target)} was ${bad}`);
                else ok++;
              }
              note(`${ok} transitions, each running half-way and finished`);
              if (halfway.length) note(`half-way, only one picture was drawn for: ${halfway.join(', ')}`);
              note(slow.length ? `dropped frames: ${slow.join(', ')}` : 'none dropped frames');
              if (failed.length) throw new Error(failed.join(' | '));
              break;
            }
            case 'tbar': {
              const from = show().screens.live.program;
              const target = nextPic(from);
              await act({ type: 'setPreview', screen: 'live', sourceId: target });
              for (let v = 1; v <= 10; v++) {
                await act({ type: 'setTbar', screen: 'live', value: v / 10 });
                await sleep(150);
                // Half-way, the picture on air is still the one it started from.
                if (v === 5 && show().screens.live.program !== from && show().screens.live.preview === target)
                  throw new Error('The T-bar took the input at half-way');
              }
              await sleep(300);
              if (show().screens.live.program !== target) throw new Error('The T-bar did not put the input on air');
              const bad = checkProgram(target);
              if (bad) throw new Error(`After the T-bar ${nameOf(target)} was ${bad}`);
              break;
            }
            case 'names': {
              await act({ type: 'setOverlayOn', channel: 0, value: true });
              await sleep(1500);
              if (!show().overlays[0]?.on) throw new Error('The name title did not come on');
              await sleep(4000);
              if (show().overlays[0]?.on) {
                note('auto-hide did not take it off; taken off by hand');
                await act({ type: 'setOverlayOn', channel: 0, value: false });
                throw new Error('The name title did not hide by itself after 4 s');
              }
              note('came on and hid by itself');
              await act({ type: 'cutTo', screen: 'live', sourceId: 'test-title' });
              await sleep(1500);
              break;
            }
            case 'scoreboard': {
              await act({ type: 'cutTo', screen: 'live', sourceId: 'test-scoreboard' });
              await act({ type: 'scoreReset', id: 'test-scoreboard' });
              await act({ type: 'score', id: 'test-scoreboard', side: 'home', delta: 1 });
              await act({ type: 'score', id: 'test-scoreboard', side: 'away', delta: 2 });
              await act({ type: 'scoreClock', id: 'test-scoreboard', run: true });
              await sleep(3000);
              await act({ type: 'score', id: 'test-scoreboard', side: 'home', delta: 3 });
              await act({ type: 'scoreClock', id: 'test-scoreboard', run: false });
              const sb = show().sources.find((x) => x.id === 'test-scoreboard')?.kind;
              if (sb?.type === 'scoreboard' && (sb.home.score !== 4 || sb.away.score !== 2))
                throw new Error(`The score was ${sb.home.score}–${sb.away.score}, not 4–2`);
              if (sb?.type === 'scoreboard' && sb.clock.runMs < 2000) throw new Error('The game clock did not run');
              break;
            }
            case 'countdown': {
              const id = 'test-countdown';
              const timer = () => {
                const k = show().sources.find((x) => x.id === id)?.kind;
                return k?.type === 'countdown' ? k.timer : null;
              };
              const left = () => {
                const c = timer();
                return c ? countdownRemaining(c, Date.now()) : NaN;
              };
              // Counting: it goes down at the speed of a clock, and is drawn.
              await act({ type: 'pauseCountdown', id });
              await act({ type: 'setCountdownRemaining', id, ms: 30_000 });
              await act({ type: 'cutTo', screen: 'live', sourceId: id });
              await act({ type: 'startCountdown', id });
              await sleep(3000);
              const ran = 30_000 - left();
              if (!(ran > 2000 && ran < 4500)) throw new Error(`In 3 seconds the countdown went down ${(ran / 1000).toFixed(1)} s`);
              const drawn = checkProgram(id);
              if (drawn) throw new Error(`The countdown was ${drawn}`);
              // Pause holds it still.
              await act({ type: 'pauseCountdown', id });
              const held = left();
              await sleep(1500);
              if (Math.abs(left() - held) > 100) throw new Error('The countdown kept going while paused');
              // Add time, take it away, then go back to the start.
              await act({ type: 'addCountdownTime', id, ms: 60_000 });
              if (Math.abs(left() - held - 60_000) > 200) throw new Error('Adding a minute did not add a minute');
              await act({ type: 'addCountdownTime', id, ms: -60_000 });
              if (Math.abs(left() - held) > 200) throw new Error('Taking a minute away did not take a minute');
              await act({ type: 'resetCountdown', id });
              if (left() !== timer()?.lengthMs) throw new Error('Reset did not go back to the full time');
              note('counted, paused, added and took away time, and reset');
              // The end: it reaches zero, shows 0, and takes Next.
              await act({ type: 'setCountdownRemaining', id, ms: 4000 });
              const after = nextPic(null);
              await act({ type: 'setPreview', screen: 'live', sourceId: after });
              await act({ type: 'startCountdown', id });
              await waitFor('the countdown to reach zero and take Next', () => show().screens.live.program === after, 12_000);
              note('reached zero and took Next');
              break;
            }
            case 'slideshow': {
              await act({ type: 'cutTo', screen: 'live', sourceId: 'test-slideshow' });
              await act({ type: 'slideGo', id: 'test-slideshow', index: 0 });
              const at = () => {
                const k = kindOf('test-slideshow');
                return k?.type === 'slideshow' ? k.current : -1;
              };
              const sk = kindOf('test-slideshow');
              const n = Math.max(1, sk?.type === 'slideshow' ? sk.slides.length : 1);
              for (let k = 1; k <= 3; k++) {
                await sleep(1500);
                await act({ type: 'slideNext', id: 'test-slideshow' });
                if (at() !== k % n) throw new Error(`Next slide went to slide ${at() + 1}, not ${(k % n) + 1}`);
              }
              await act({ type: 'slidePrevious', id: 'test-slideshow' });
              if (at() !== 2 % n) throw new Error('Previous slide did not go back');
              const bad = checkProgram('test-slideshow');
              if (bad) throw new Error(`The slides were ${bad}`);
              note('next and previous slide worked');
              await sleep(1000);
              break;
            }
            case 'credits': {
              const c = () => {
                const k = kindOf('test-credits');
                return k?.type === 'credits' ? k : null;
              };
              // Waiting in Next they stay still; on air they roll from the top.
              await act({ type: 'setPreview', screen: 'live', sourceId: 'test-credits' });
              await sleep(1000);
              if (c()?.playing) throw new Error('The credits started rolling in Next, before they were on air');
              await act({ type: 'take', screen: 'live' });
              if (!c()?.playing) throw new Error('The credits did not start rolling when they went on air');
              if ((c()?.posMs ?? 0) > 0) throw new Error('The credits did not start from the top');
              await sleep(5000);
              await act({ type: 'creditsPlay', id: 'test-credits', value: false });
              if (c()?.playing) throw new Error('The credits did not stop');
              if ((c()?.posMs ?? 0) < 2000) throw new Error('The credits did not move while rolling');
              // Off air they stop.
              await act({ type: 'creditsPlay', id: 'test-credits', value: true });
              await act({ type: 'cutTo', screen: 'live', sourceId: nextPic(null) });
              if (c()?.playing) throw new Error('The credits kept rolling after they came off air');
              note('still in Next, rolled from the top on air, paused, and stopped off air');
              break;
            }
            case 'lyrics': {
              await act({ type: 'cutTo', screen: 'live', sourceId: 'test-lyrics' });
              await act({ type: 'lyricsGo', id: 'test-lyrics', index: 0 });
              const lk = kindOf('test-lyrics');
              const verses = lk?.type === 'lyrics' ? lk.text.split(/\n\s*\n/).filter((x) => x.trim()).length : 1;
              const line = () => {
                const l = kindOf('test-lyrics');
                return l?.type === 'lyrics' ? l.current : -1;
              };
              for (let k = 1; k < verses; k++) {
                await sleep(1000);
                await act({ type: 'lyricsNext', id: 'test-lyrics' });
                if (line() !== k) throw new Error(`Next verse went to verse ${line() + 1}, not ${k + 1}`);
              }
              if (verses > 1) {
                await sleep(800);
                await act({ type: 'lyricsPrevious', id: 'test-lyrics' });
                if (line() !== verses - 2) throw new Error('Previous verse did not go back');
              }
              note('next and previous verse worked');
              break;
            }
            case 'split': {
              await act({ type: 'cutTo', screen: 'live', sourceId: 'test-split' });
              await sleep(3500);
              const bad = checkProgram('test-split');
              if (bad) throw new Error(`The split screen was ${bad}`);
              break;
            }
            case 'visuals': {
              await act({ type: 'cutTo', screen: 'live', sourceId: 'test-visuals' });
              const before = JSON.stringify(show().visuals.scene);
              await act({ type: 'visualsStep', step: 1 });
              if (JSON.stringify(show().visuals.scene) === before) throw new Error('Next look did not change the stage visuals');
              await sleep(3000);
              note('next look worked');
              break;
            }
            case 'pesukim': {
              await act({ type: 'cutTo', screen: 'live', sourceId: 'test-pesukim' });
              const place = () => {
                const k = kindOf('test-pesukim');
                return k?.type === 'pesukim' ? k.place : null;
              };
              await act({ type: 'pesukimGo', id: 'test-pesukim', pasuk: 0, word: 0 });
              // A new pasuk can start with the child's name first: Next moves past it.
              if (place()?.intro) await act({ type: 'pesukimNext', id: 'test-pesukim' });
              for (let k = 1; k <= 3; k++) {
                await act({ type: 'pesukimNext', id: 'test-pesukim' });
                await sleep(600);
                if (place()?.word !== k) throw new Error(`Next word went to word ${(place()?.word ?? -1) + 1}, not ${k + 1}`);
              }
              await act({ type: 'pesukimAddWord', id: 'test-pesukim' });
              await sleep(600);
              if (!place()?.added) throw new Error('Add word did not add the next word');
              await act({ type: 'pesukimBack', id: 'test-pesukim' });
              await act({ type: 'pesukimWhole', id: 'test-pesukim', value: true });
              await sleep(600);
              if (!place()?.whole) throw new Error('Whole pasuk did not show');
              await act({ type: 'pesukimWhole', id: 'test-pesukim', value: false });
              note('next word, add word, back and whole pasuk worked');
              break;
            }
            case 'screens': {
              // The Back Screen shows its own input while the Live Screen keeps its own.
              const was = show().backFollowsLive;
              const live = show().screens.live.program;
              const other = nextPic(live);
              try {
                await act({ type: 'setBackFollowsLive', value: false });
                await act({ type: 'cutTo', screen: 'back', sourceId: other });
                await sleep(1200);
                if (show().screens.back.program !== other) throw new Error('The Back Screen did not take its own input');
                if (show().screens.live.program !== live) throw new Error('Switching the Back Screen changed the Live Screen');
                const third = nextPic(other);
                await act({ type: 'cutTo', screen: 'live', sourceId: third });
                await sleep(1200);
                if (show().screens.back.program !== other) throw new Error('Switching the Live Screen changed the Back Screen');
                await act({ type: 'setBackFollowsLive', value: true });
                await act({ type: 'cutTo', screen: 'live', sourceId: nextPic(third) });
                await sleep(800);
                if (show().screens.back.program !== show().screens.live.program) throw new Error('With “Back follows Live” on, the Back Screen did not follow');
                note('each screen switched on its own, and Back followed Live when asked');
              } finally {
                await act({ type: 'setBackFollowsLive', value: was });
              }
              break;
            }
            case 'overlays': {
              // Lined up in Next, it comes on with the take; one button takes every overlay off.
              await act({ type: 'updateOverlay', channel: 0, patch: { autoHideMs: 0 } });
              try {
                await act({ type: 'setOverlayInNext', channel: 0, value: true });
                await act({ type: 'setPreview', screen: 'live', sourceId: nextPic(show().screens.live.program) });
                await act({ type: 'take', screen: 'live' });
                await sleep(1200);
                if (!show().overlays[0]?.on) throw new Error('The name title lined up in Next did not come on with the take');
                await act({ type: 'overlaysOff' });
                await sleep(800);
                if (show().overlays.some((o) => o.on)) throw new Error('“All overlays off” left an overlay on');
                note('came on with the take; all off worked');
              } finally {
                await act({ type: 'setOverlayInNext', channel: 0, value: false });
                await act({ type: 'updateOverlay', channel: 0, patch: { autoHideMs: 4000 } });
              }
              break;
            }
            case 'sound': {
              // The mixer's buttons do what they say, and are put back.
              const vol = show().masterVolume;
              const a = show().audio.a;
              try {
                await act({ type: 'setMasterVolume', value: 0.5 });
                if (Math.abs(show().masterVolume - 0.5) > 0.01) throw new Error('The master volume did not change');
                await act({ type: 'updateBus', bus: 'a', patch: { muted: true } });
                if (!show().audio.a.muted) throw new Error('The stream sound did not mute');
                await act({ type: 'updateBus', bus: 'a', patch: { muted: false } });
                if (show().audio.a.muted) throw new Error('The stream sound did not come back');
              } finally {
                await act({ type: 'setMasterVolume', value: vol });
                await act({ type: 'updateBus', bus: 'a', patch: { muted: a.muted, volume: a.volume } });
              }
              // A microphone that is connected is heard.
              const mics = inputs.filter((i) => i.kind === 'microphone');
              if (mics.length) {
                let heard = false;
                for (let k = 0; k < 6 && !heard; k++) {
                  await sleep(500);
                  heard = mics.some((m) => (deps.levels()?.get(m.id) ?? 0) > 0.001);
                }
                note(heard ? 'the microphone is heard' : 'the microphone was silent (nobody spoke, or it is muted in Windows)');
              }
              note('volume and mute worked');
              break;
            }
            case 'preset':
              await act({ type: 'pickPreset', id: 'test-preset' });
              await sleep(1500);
              if (show().activePreset !== 'test-preset') throw new Error('The preset was not picked');
              await act({ type: 'take', screen: 'live' });
              await sleep(1000);
              await act({ type: 'pickPreset' });
              break;
            case 'blank': {
              await act({ type: 'setBlank', screens: ['live'], value: true });
              await sleep(1200);
              if (!show().screens.live.blank) throw new Error('Blank did not go black');
              await act({ type: 'setBlank', screens: ['live'], value: false });
              await sleep(800);
              if (show().screens.live.blank) throw new Error('Blank did not come back');
              await act({ type: 'fadeToBlack', screen: 'live' });
              await sleep(show().settings.fadeToBlackMs + 600);
              if (!show().screens.live.blank) throw new Error('Fade to black did not go black');
              await act({ type: 'fadeToBlack', screen: 'live' });
              await sleep(show().settings.fadeToBlackMs + 300);
              if (show().screens.live.blank) {
                await act({ type: 'setBlank', screens: ['live'], value: false });
                throw new Error('Fade to black did not come back');
              }
              break;
            }
            case 'backup': {
              // A camera on air loses its picture (pretended): the next one in the lineup must go on air, and say so.
              // Two inputs that have their picture now: one already lost would be switched
              // away from at once, before the test starts listening for the notice.
              const working = pics.filter((p) => !(show().noSignal ?? []).includes(p.id));
              const [lost, spare] = working.length >= 2 ? working : pics;
              if (!lost || !spare) throw new Error('Two inputs with a picture are needed');
              const before = show().event.backup ?? defaultBackup();
              await act({ type: 'updateEvent', patch: { backup: { ...defaultBackup(), lineup: [lost.id, spare.id], screens: ['live'] } } });
              try {
                const mark = backupLog.lastId();
                await act({ type: 'cutTo', screen: 'live', sourceId: lost.id });
                // The cut above is a take of the operator's, which the lineup never overrules straight away.
                await sleep(MANUAL_GRACE_MS + 500);
                const t = Date.now();
                pretendLost.add(lost.id);
                health.simulate(lost.id, 8000);
                await waitFor(`${spare.name} to go on air in place of ${lost.name}`, () => show().screens.live.program === spare.id, 6000);
                const took = Date.now() - t;
                const said = backupLog.since(mark).find((n) => n.kind === 'switched' && n.from === lost.id && n.to === spare.id);
                if (!said) throw new Error('The switch was made but the operator was not told');
                await waitFor(`${lost.name} to be marked “No signal”`, () => !!show().noSignal?.includes(lost.id), 3000);
                note(`${lost.name} lost: switched to ${spare.name} after ${(took / 1000).toFixed(1)} s, told at once, marked “No signal”`);
              } finally {
                health.endSimulation(lost.id);
                backupLog.settle('live', lost.id);
                await act({ type: 'updateEvent', patch: { backup: before } });
              }
              break;
            }
            case 'replay': {
              const id = await bc().makeReplay(5, 1);
              await act({ type: 'take', screen: 'live', transition: 'fade', durationMs: 400 });
              await act({ type: 'play', id }).catch(() => {});
              // Played to its end: every piece of it must open and play.
              const made = show().sources.find((x) => x.id === id);
              const total = made?.playlist?.items.reduce((sum, x) => sum + (x.durationS ?? 0), 0) ?? 5;
              await sleep(Math.min(9000, Math.max(5000, total * 1000 + 1000)));
              const src = show().sources.find((x) => x.id === id);
              if (src?.kind.type === 'video') replays.push(src.kind.path, ...(src.playlist?.items.map((x) => x.path) ?? []));
              const broken = deps.problems().find((p) => p.level === 'error' && p.sourceId === id);
              if (broken) throw new Error(`The replay did not play: ${broken.title}${broken.detail ? ` (${broken.detail})` : ''}`);
              await act({ type: 'cutTo', screen: 'live', sourceId: nextPic(id) });
              note(unifiedOn() ? 'the last 5 seconds were replayed (kept, encoded and played by the engine)' : 'the last 5 seconds were replayed');
              break;
            }
            case 'background':
            case 'autoframe': {
              const cam = inputs.find((i) => i.kind === 'camera');
              if (!cam) throw new Error('No camera');
              await act({ type: 'cutTo', screen: 'live', sourceId: cam.id });
              phase = 'cuts';
              await sleep(3000);
              phase = s.kind;
              const patch =
                s.kind === 'background'
                  ? { background: { ...defaultBackground(), mode: 'remove' as const } }
                  : { autoFrame: { ...defaultAutoFrame(), enabled: true } };
              await act({ type: 'updateSource', id: cam.id, patch });
              try {
                // Watch it work: a person mask made, people looked for.
                let masked = false;
                let looked = 0;
                let most = 0;
                let paused = false;
                const start = Date.now();
                let until = start + s.seconds * 1000 - 3000;
                // A slow computer gets up to 30 more seconds to get the models
                // ready: the show waits for them in the same way.
                const latest = until + 30_000;
                let readyAt = 0;
                let waited = false;
                while (Date.now() < until) {
                  await sleep(Math.min(500, Math.max(0, until - Date.now())));
                  if (visionLoading()) {
                    waited = true;
                    until = Math.max(until, Math.min(latest, Date.now() + 3000));
                  } else if (waited) readyAt ||= Date.now();
                  const v = peekVision(cam.id);
                  if (v?.mask) masked = true;
                  if (v && v.lookedAt) {
                    looked++;
                    most = Math.max(most, v.people.length);
                  }
                  if (visionPaused()) paused = true;
                }
                if (!unifiedOn()) {
                  if (readyAt - start > 5000) note(`the models took ${Math.round((readyAt - start) / 1000)} s to get ready`);
                  if (visionLoading()) throw new Error('The person-finding models were still getting ready after 40 seconds.');
                  if (visionFailed()) throw new Error('The person-finding models could not run on this computer.');
                  if (paused) note('paused for a while: the computer was too busy');
                  if (s.kind === 'background') {
                    if (masked) note('a person mask was made');
                    else if (!paused) throw new Error('Background removal never made a person mask.');
                  } else if (looked)
                    note(most ? `found ${most} ${most === 1 ? 'person' : 'people'} in the picture` : 'looked for people (nobody in front of the camera)');
                  else if (!paused) throw new Error('Auto-framing never looked for people.');
                }
                // The engine runs the models in its vision worker: say how it did.
                const v = unifiedOn() ? (await refreshEngineInfo().catch(() => null))?.stats?.vision : null;
                if (v)
                  note(
                    `engine: ${v.frames} frames to the person-finding models, ${v.answers} answers, ${v.masks ? 'a person mask in use' : 'no person mask yet'}`,
                  );
              } finally {
                await act({
                  type: 'updateSource',
                  id: cam.id,
                  patch: s.kind === 'background' ? { background: defaultBackground() } : { autoFrame: defaultAutoFrame() },
                });
              }
              break;
            }
            case 'captions': {
              const before = show().captions;
              const mic = inputs.find((i) => i.kind === 'microphone');
              await act({ type: 'setCaptions', captions: { ...before, on: true, listen: mic?.id ?? null } });
              try {
                await sleep(s.seconds * 1000);
              } finally {
                await act({ type: 'setCaptions', captions: { ...before, on: false } });
              }
              break;
            }
            case 'panic': {
              const onAir = show().screens.live.program;
              await act({ type: 'panic', value: true });
              await sleep(2000);
              if (!show().panic) throw new Error('PANIC did not come on');
              await act({ type: 'panic', value: false });
              await sleep(1000);
              if (show().panic) throw new Error('PANIC did not go off');
              if (show().screens.live.program !== onAir) throw new Error('After PANIC a different input was on air');
              const target = await takeWith('cut', 0);
              await sleep(500);
              if (show().screens.live.program !== target) throw new Error('Switching did not work after PANIC');
              note('on, off, and switching works again');
              break;
            }
          }
        });
      };

      // Output screens: open, set out, check each draws in step; full screen once.
      const testOutputs = async (note: (s: string) => void) => {
        const already = await outputsOpenNow(client);
        if (await client.multiviewOpen().catch(() => false)) already.add('multiview');
        const names: OutputName[] = ['live', 'back', 'monitor', 'multiview'];
        for (const o of names) {
          const check: OutputCheck = { output: o, opened: false, ownDisplay: false, fps: null, inSync: null, black: null, overlays: null, tally: null };
          outputs.push(check);
          try {
            await within(o === 'multiview' ? client.openMultiview() : client.openOutput(o), WINDOW_LIMIT_MS, `The ${o} window`);
            check.opened = true;
            if (!already.has(o)) openedOutputs.push(o);
          } catch (e) {
            check.error = e instanceof Error ? e.message : String(e);
          }
        }
        await sleep(2500);
        const arranged = await within(
          call<{ extraDisplays: number; windows: [string, boolean][] }>('test_event_arrange_outputs'),
          WINDOW_LIMIT_MS,
          'Setting out the windows',
        );
        extraDisplays = arranged.extraDisplays;
        for (const [label, full] of arranged.windows) {
          const c = outputs.find((x) => `output-${x.output}` === label);
          if (c) c.ownDisplay = full;
        }
        note(extraDisplays ? `${extraDisplays} extra screen(s)` : 'no extra screens: tested as windows on the main screen');
        // Something on air and a name title on, so there is something to check.
        await act({ type: 'cutTo', screen: 'live', sourceId: pics[0]!.id });
        await act({ type: 'cutTo', screen: 'back', sourceId: pics[1]!.id });
        await act({ type: 'updateOverlay', channel: 0, patch: { autoHideMs: 0 } });
        await act({ type: 'setOverlayOn', channel: 0, value: true });
        await sleep(1500);
        const answers = await probeOutputs(2000);
        // The unified engine's screens are its own windows: it answers for them.
        if (unifiedOn())
          for (const o of ['live', 'back', 'monitor'] as const) {
            if (answers.some((a) => a.output === o)) continue;
            const p = await call<{
              fps: number;
              inSync: boolean | null;
              black: boolean | null;
              overlays: boolean | null;
              width: number;
              height: number;
            } | null>('live_engine_probe', { screen: o }).catch(() => null);
            if (p)
              answers.push({
                id: 0,
                output: o,
                fps: p.fps,
                inSync: p.inSync,
                black: p.black,
                overlays: p.overlays,
                tally: null,
                width: p.width,
                height: p.height,
              });
          }
        // And for its multiview (its tally comes from the show itself).
        if (unifiedOn() && !answers.some((a) => a.output === 'multiview')) {
          const s = (await refreshEngineInfo().catch(() => null))?.stats;
          if (s?.outputs.includes('multiview'))
            answers.push({ id: 0, output: 'multiview', fps: s.fps, inSync: null, black: null, overlays: null, tally: true, width: 1920, height: 1080 });
        }
        await act({ type: 'setOverlayOn', channel: 0, value: false });
        await act({ type: 'updateOverlay', channel: 0, patch: { autoHideMs: 4000 } });
        for (const c of outputs) {
          const a = answers.find((x) => x.output === c.output);
          if (!a) {
            if (c.opened) c.error = c.error ?? 'It did not answer the check (its page may not have loaded).';
            continue;
          }
          Object.assign(c, { fps: a.fps, inSync: a.inSync, black: a.black, overlays: a.overlays, tally: a.tally });
        }
        // Full screen once on the main display (an output that is not on its own screen).
        // (The unified engine's windows are its own: full screen there is its screen choice.)
        const win = unifiedOn() ? undefined : outputs.find((x) => x.opened && !x.ownDisplay && x.output !== 'monitor');
        if (win) {
          const label = `output-${win.output}`;
          try {
            const on = await within(call<boolean>('test_event_fullscreen', { label, on: true }), WINDOW_LIMIT_MS, 'Full screen');
            await sleep(2500);
            const off = await within(call<boolean>('test_event_fullscreen', { label, on: false }), WINDOW_LIMIT_MS, 'Leaving full screen');
            fullscreenOk = on && !off;
            note(`full screen ${fullscreenOk ? 'worked' : 'did not work'}`);
          } catch (e) {
            fullscreenOk = false;
            note(`full screen: ${e instanceof Error ? e.message : String(e)}`);
          } finally {
            await within(call('test_event_arrange_outputs'), WINDOW_LIMIT_MS, 'Setting out the windows', true).catch(() => {});
          }
        }
      };

      const probeOutputs = async (ms: number): Promise<ProbeAnswer[]> => {
        const id = Date.now();
        const got: ProbeAnswer[] = [];
        const stop = await listen<ProbeAnswer>(PROBE_RESULT, (e) => {
          if (e.payload.id === id) got.push(e.payload);
        });
        try {
          await emit(PROBE_EVENT, { id, ms });
          await sleep(ms + 2500);
        } finally {
          stop();
        }
        return got;
      };

      // The stream: Lumora's real streaming path, to receivers on this computer.
      const startStream = async (note: (s: string) => void) => {
        preflight = await call<Reach[]>('test_event_preflight').catch(() => []);
        if (preflight.length) note(`checked ${preflight.length} of your destinations (nothing sent)`);
        streamRun.receivers = await call<ReceiverInfo[]>('test_event_receivers', { folder, vertical: env.vertical });
        undo.add('stop the test stream', async () => {
          if (deps.broadcast()?.status.streaming) await deps.broadcast()?.stop('stream');
          await call('test_event_stop_receivers');
        });
        const settings = await client.captureSettings();
        // Only ever this computer.
        if (!settings.destinations.every((d) => d.url.startsWith('rtmp://127.0.0.1:')))
          throw new Error('The test destinations were not local; the stream was not started');
        await bc().saveSettings(settings);
        await sleep(300);
        streamRun.check = {
          name: 'Test receiver',
          vertical: false,
          local: true,
          started: false,
          seconds: 0,
          avgKbps: null,
          minSpeed: null,
          reconnects: 0,
          probe: null,
        };
        streams.push(streamRun.check);
        if (env.vertical) {
          streamRun.vertical = {
            name: 'Test receiver (vertical)',
            vertical: true,
            local: true,
            started: false,
            seconds: 0,
            avgKbps: null,
            minSpeed: null,
            reconnects: 0,
            probe: null,
          };
          streams.push(streamRun.vertical);
        }
        try {
          await bc().start('stream');
          await waitFor('the stream to start', () => !!deps.broadcast()?.status.streaming, 20_000);
        } catch (e) {
          streamRun.check.error = e instanceof Error ? e.message : String(e);
          throw e;
        }
        const st = bc().status.streaming!;
        firstSession = Math.min(firstSession, st.session);
        noteEncoders();
        streamRun.check.started = true;
        streamRun.startedAt = Date.now();
        streamRun.startBytes = st.bytes;
        if (streamRun.vertical) {
          await waitFor('the vertical stream', () => !!deps.broadcast()?.status.vertical, 15_000).catch((e: unknown) => {
            streamRun.vertical!.error = e instanceof Error ? e.message : String(e);
          });
          streamRun.vertical.started = !!bc().status.vertical;
        }
        note(`streaming to ${streamRun.receivers.length} receiver(s) on this computer`);
      };

      const finishStreamStats = () => {
        const c = streamRun.check;
        if (!c || !c.started) return;
        const st = deps.broadcast()?.status.streaming;
        const secs = (Date.now() - streamRun.startedAt) / 1000;
        c.seconds = Math.round(secs);
        if (st && secs > 0) c.avgKbps = ((st.bytes - streamRun.startBytes) * 8) / 1000 / secs;
        const speeds = settledSpeeds(
          samples.filter((x) => x.t >= streamRun.startedAt - t0),
          (x) => x.streamSpeed,
        );
        c.minSpeed = speeds.length ? Math.round(Math.min(...speeds) * 100) / 100 : null;
        c.reconnects = captureFailures.filter((f) => f.startsWith('stream')).length;
        if (streamRun.vertical) {
          streamRun.vertical.seconds = c.seconds;
          streamRun.vertical.reconnects = captureFailures.filter((f) => f.startsWith('vertical')).length;
        }
      };

      const stopStream = async (note: (s: string) => void) => {
        finishStreamStats();
        if (deps.broadcast()?.status.streaming) await bc().stop('stream');
        await call('test_event_stop_receivers');
        await bc().saveSettings(await client.captureSettings());
        for (const r of streamRun.receivers) {
          const c = r.vertical ? streamRun.vertical : streamRun.check;
          if (!c) continue;
          try {
            c.probe = await call<Probe>('test_event_probe', { file: r.file });
          } catch (e) {
            c.error = e instanceof Error ? e.message : String(e);
          }
        }
        note(streams.map((s) => `${s.vertical ? 'vertical' : 'wide'}: ${s.probe?.frames ?? 0} frames received`).join(', '));
      };

      // The person's own destination, only when they chose and confirmed it: 30 s at most.
      const realDestination = async (note: (s: string) => void) => {
        const id = opts.realDestination!;
        finishStreamStats();
        if (deps.broadcast()?.status.streaming) await bc().stop('stream');
        const name = await call<string>('test_event_real_destination', { id });
        await bc().saveSettings(await client.captureSettings());
        const check: StreamCheck = {
          name,
          vertical: false,
          local: false,
          started: false,
          seconds: 0,
          avgKbps: null,
          minSpeed: null,
          reconnects: 0,
          probe: null,
        };
        streams.push(check);
        const started = Date.now();
        try {
          await bc().start('stream');
          await waitFor('the stream to start', () => !!deps.broadcast()?.status.streaming, 20_000);
          check.started = true;
          const begin = bc().status.streaming!.bytes;
          await sleep(30_000);
          const st = bc().status.streaming;
          check.seconds = Math.round((Date.now() - started) / 1000);
          if (st) check.avgKbps = ((st.bytes - begin) * 8) / 1000 / check.seconds;
          check.minSpeed = st?.speed ?? null;
        } catch (e) {
          check.error = e instanceof Error ? e.message : String(e);
          throw e;
        } finally {
          if (deps.broadcast()?.status.streaming) await bc().stop('stream');
          // Back to the test's own (local) destinations.
          await call('test_event_stop_receivers').catch(() => {});
          await bc().saveSettings(await client.captureSettings());
        }
        note(`streamed ${check.seconds} s to ${name}`);
      };

      try {
        // From here on the test keeps to the plan's clock: the setup's real
        // length is now known, and the stretch of cuts takes up any delay.
        const showStart = Date.now();
        plannedMs = at() + plannedSeconds(plan) * 1000 + 8_000;
        let due = showStart;
        for (const s of plan) {
          due += s.seconds * 1000;
          await run(s, due);
        }
      } catch (e) {
        if (!(e instanceof Stopped)) throw e;
        stopped = true;
        // PANIC off and the stream stopped, whatever was happening.
        await within(act({ type: 'panic', value: false }), 5000, 'PANIC off', true).catch(() => {});
      }

      // ----- finishing -----
      phase = 'finish';
      if (streamRun.check?.started && !streams.some((s) => s.probe)) {
        await step('finish', 'Stop the stream', 0, stopStream, true).catch(() => {});
      }
      await step(
        'finish',
        'Stop the recording and check the file',
        0,
        async (note) => {
          if (!deps.broadcast()?.status.recording) throw new Error('The recording was not running at the end');
          recording.seconds = (Date.now() - recStartedAt) / 1000;
          const last = bc().status.lastRecording;
          await bc().stop('record');
          await waitForPlain(
            () => !deps.broadcast()?.status.recording && !deps.broadcast()?.status.finishing && deps.broadcast()?.status.lastRecording !== last,
            120_000,
          );
          const files = await call<{ path: string; size: number }[]>('test_event_videos', { folder });
          const newest = deps.broadcast()?.status.lastRecording ?? null;
          const main = files.find((f) => f.path === newest) ?? [...files].sort((a, b) => b.size - a.size)[0];
          if (!main) throw new Error('No recording file was found');
          recording.file = baseName(main.path);
          recording.probe = await call<Probe>('test_event_probe', { file: main.path });
          note(`${recording.probe.frames} frames, ${recording.probe.audioStreams} sound track(s); ${files.length} file(s) in all`);
        },
        true,
      ).catch(() => {});
      if (!recording.probe && !recording.error) recording.error = steps.at(-1)?.error ?? 'The recording could not be checked';
    },
    async () => {
      // After the event is back: the settings screen gets the person's own
      // settings again (a stale test copy saved later would put the test's
      // destination in place of theirs), then the screens catch up.
      await deps.broadcast()?.saveSettings(await client.captureSettings());
      await new Promise((r) => setTimeout(r, 300));
    },
  );

  sampling = false;
  await sampleLoop;
  // The test ended by itself: nothing to recover at the next start.
  await call('test_event_journal_done', { name: reportName }).catch(() => {});
  const rustLog = logMark === null ? null : await call<string>('test_event_log_since', { offset: logMark }).catch(() => null);
  if (screen?.file) {
    current = 'Making stills from the screen recording';
    progress();
    try {
      const done = await call<{
        file: string;
        bytes: number;
        sheets: { file: string; atS: number }[];
        jumps: { file: string; atS: number }[];
        errors: string[];
      } | null>('test_event_screen_stop');
      if (done) {
        const place = (x: { file: string; atS: number }): ScreenStill => {
          const t = screen!.startedAt + x.atS * 1000;
          return { file: x.file, at: Math.round(t), step: stepAt(steps, t) };
        };
        screen.bytes = done.bytes;
        screen.sheets = done.sheets.map(place);
        screen.jumps = done.jumps.map(place);
        screen.errors = done.errors.map((e) => scrub(e, 400));
        if (!done.bytes) screen.error = 'The screen recording came out empty.';
      }
    } catch (e) {
      screen.errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  console.error = original.error;
  console.warn = original.warn;
  window.removeEventListener('error', onError);
  window.removeEventListener('unhandledrejection', onRejection);
  if (session.error instanceof Stopped) stopped = true;
  else if (session.error) error = session.error instanceof Error ? session.error.message : String(session.error);
  for (const u of session.undo) if (!u.ok) consoleLines.push(`ERROR undo “${u.name}” failed: ${scrub(u.error ?? '', 400)}`);
  if (session.restored === null && session.error) throw session.error;

  const camCount = inputs.filter((i) => i.kind === 'camera').length;
  const measured: Measured = {
    ms: at(),
    samples,
    steps,
    outputsTested: opts.outputs,
    outputs,
    extraDisplays,
    fullscreenOk,
    streamTested: opts.stream && env.ffmpeg,
    streams,
    preflight,
    recording,
    diskMBps,
    neededMBps: ownSettings ? neededMBps(ownSettings, camCount) : 1,
    userDrive: opts.userDrive,
    mics: inputs.filter((i) => i.kind === 'microphone').map((i) => ({ id: i.id, name: i.name })),
    problems: [...seenProblems.values()],
    console: consoleLines,
    captureFailures,
    encoders: (noteEncoders(), encoders),
    engine,
    screen,
    rustLog,
    controls,
    restarts: opts.resume?.parts ?? [],
    restored: session.restored,
    stopped,
  };
  if (error && !stopped)
    steps.push({
      kind: 'finish',
      label: 'The test itself',
      round: 0,
      at: at(),
      ms: 0,
      ok: false,
      error,
      stack: session.error instanceof Error ? session.error.stack : undefined,
      notes: [],
    });
  return { measured, inputs, skipped, settings: ownSettings, error };

  async function waitForPlain(ok: () => boolean, ms: number) {
    const end = Date.now() + ms;
    while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 250));
    if (!ok()) throw new Error('Timed out waiting for the recording to finish');
  }
}

function safe(v: unknown): string {
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
}

function baseName(p: string): string {
  return p.split(/[\\/]/).pop() ?? p;
}

/** The test show's input for a planned one (null: its media could not be made). */
export function newSource(i: PlannedInput, media: Media | null, all: PlannedInput[]): NewSource | null {
  const base = { id: i.id, name: i.name };
  switch (i.kind) {
    case 'camera':
      return { ...base, kind: { type: 'camera', deviceId: i.deviceId ?? '', label: i.name } };
    case 'microphone':
      return { ...base, kind: { type: 'microphone', deviceId: i.deviceId ?? '', label: i.name } };
    case 'pattern':
      return { ...base, kind: { type: 'pattern' } };
    case 'color':
      return { ...base, kind: { type: 'color', color: '#0b2545' } };
    case 'video':
      return media?.video
        ? {
            ...base,
            looping: true,
            kind: { type: 'video', path: media.video, durationS: media.videoSeconds, playback: { playing: true, posS: 0, at: Date.now() } },
          }
        : null;
    case 'image':
      return media?.image ? { ...base, kind: { type: 'image', path: media.image } } : null;
    case 'slideshow':
      return media?.slides.length
        ? { ...base, kind: { type: 'slideshow', ...defaultSlideshow(), slides: media.slides.map((path) => ({ type: 'image' as const, path })), autoMs: null } }
        : null;
    case 'name': {
      const t = TEXT_TEMPLATES[0]!.make();
      return { ...base, kind: { type: 'text', ...t, text: 'Jordan Rivera', sub: 'Test speaker' } };
    }
    case 'title': {
      const t = (TEXT_TEMPLATES.find((x) => x.layout === 'title') ?? TEXT_TEMPLATES[0]!).make();
      return { ...base, kind: { type: 'text', ...t, text: 'Lumora test event', sub: 'Everything here is a test' } };
    }
    case 'scoreboard':
      return { ...base, kind: { type: 'scoreboard', ...defaultScoreboard() } };
    case 'countdown':
      return {
        ...base,
        kind: { type: 'countdown', background: '#0b2545', timer: { ...defaultCountdown(), lengthMs: 4000, remainingMs: 4000, label: 'Test countdown' } },
      };
    case 'visuals':
      return { ...base, kind: { type: 'visuals' } };
    case 'credits':
      return {
        ...base,
        kind: {
          type: 'credits',
          ...defaultCredits(),
          names: parseNames('Jordan Rivera — Host\nSam Lee — Camera\nAlex Kim — Sound\nRiley Chen — Lights\nTaylor Brooks — Producer'),
        },
      };
    case 'split': {
      const s = defaultSplit();
      const pics = all.filter((x) => x.kind === 'camera' || x.kind === 'pattern' || x.kind === 'color').slice(0, 2);
      return { ...base, kind: { type: 'split', ...s, boxes: s.boxes.map((b, k) => ({ ...b, sourceId: pics[k]?.id ?? null })) } };
    }
    case 'lyrics':
      return {
        ...base,
        kind: {
          type: 'lyrics',
          ...defaultLyrics(),
          title: 'Test song',
          text: 'This is the first verse\nof the Lumora test song\n\nThis is the second verse\nthe show goes on\n\nAnd this is the chorus\nsing it once more',
        },
      };
    case 'pesukim':
      return { ...base, kind: { type: 'pesukim', ...defaultPesukim() } };
  }
}

/**
 * The output windows open before the test opens its own: asked once, and
 * the answer kept only from then (windows the test opens afterwards are its
 * own, and are closed at the end).
 */
export function outputsOpenNow(client: Pick<EngineClient, 'watchOutputs'>, waitMs = 1000): Promise<Set<string>> {
  return new Promise((resolve) => {
    let done = false;
    let stop: (() => void) | null = null;
    const finish = (open: string[]) => {
      if (done) return;
      done = true;
      stop?.();
      resolve(new Set(open));
    };
    stop = client.watchOutputs((open) => finish(open));
    if (done) stop();
    setTimeout(() => finish([]), waitMs);
  });
}
