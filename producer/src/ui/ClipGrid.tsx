// Play live's clip grid (play/clipGrid.ts): a column for each part, a row
// (scene) for each section. Tap a clip to launch it, a scene's button to
// launch its row, a column's stop button (or an empty slot) to stop that
// part; everything starts at the next bar line. "Record to song" keeps the
// launches as song blocks (app/clipRecord.ts), shown in Song and Clips.

import { useEffect, useSyncExternalStore } from 'react';
import type { SectionId, Style, Track } from '../model';
import { PART_COLOR, PART_NAMES, SECTIONS, barTicks, sectionTicks } from '../model';
import { change, getState, setUi, toast } from '../store/state';
import { transport } from '../play/transport';
import { clipGrid } from '../play/clipGrid';
import { recordIntoSong } from '../app/clipRecord';
import { useRequest } from '../app/requests';
import { sectionName, sectionShort } from './sectionNames';
import { usePosition } from './TopBar';
import { Play as PlayIcon, Stop as StopIcon, Rec as RecIcon } from './icons';
import './clipGrid.css';

/** The style the grid's columns are of. */
let gridStyle: string | null = null;

const gridSub = (l: () => void) => clipGrid.subscribe(l);
const gridVersion = () => clipGrid.changed;

/** The scenes of `style`: its sections that have bars, in the keyboard's order. */
export function gridScenes(style: Style): SectionId[] {
  return SECTIONS.filter((s) => style.sections[s]);
}

/** Whether part `track` has notes in `section` (a clip in that slot). */
function hasClip(style: Style, section: SectionId, track: Track): boolean {
  return (style.sections[section]?.notes[track.id]?.length ?? 0) > 0;
}

/** Every column's clip in scene `section` (null: an empty slot, which stops the column). */
function sceneClips(style: Style, section: SectionId): Record<string, SectionId | null> {
  return Object.fromEntries(style.tracks.map((t) => [t.id, hasClip(style, section, t) ? section : null]));
}

/** Start playing from the grid (nothing playing yet): the transport follows `base`, the clips as they are now. */
function startFrom(base: SectionId) {
  transport.loopOne = true;
  void transport.play(base);
}

/** Launch scene `section` (its whole row) at the next bar line, or now and start playing. */
export function launchScene(style: Style, section: SectionId) {
  if (!style.sections[section]) return;
  const at = transport.launchTick();
  clipGrid.launchScene(section, sceneClips(style, section), at);
  if (at === null) startFrom(section);
}

/** Launch part `track`'s clip of `section` (null: stop the part) at the next bar line, or now. */
function launchClip(style: Style, track: Track, section: SectionId | null) {
  const at = transport.launchTick();
  clipGrid.launch(track.id, section, at);
  if (at === null && section) startFrom(clipGrid.scene && style.sections[clipGrid.scene] ? clipGrid.scene : section);
}

/** Stop every clip at the next bar line (the beat keeps going, silent, until Stop). */
export function stopAllClips() {
  clipGrid.stopAll(transport.launchTick());
}

/** Record into the song, or stop recording and add what was recorded to the song. */
export function toggleGridRecording(style: Style | null) {
  if (!clipGrid.recording) {
    clipGrid.startRecording();
    toast(transport.isPlaying() ? 'Recording the grid from the next bar line.' : 'Recording starts when the grid plays.');
    return;
  }
  finishRecording(style);
}

function finishRecording(style: Style | null) {
  const snaps = clipGrid.stopRecording();
  if (!style || !snaps.length) return;
  const done = recordIntoSong(style, snaps);
  if (!done) {
    toast('Nothing was playing, so nothing was added to the song.');
    return;
  }
  change(() => done.style);
  toast(
    `${done.bars} ${done.bars === 1 ? 'bar' : 'bars'} added to the song as ${done.parts} ${done.parts === 1 ? 'block' : 'blocks'} (from block ${done.first + 1}). See them in Song; Undo takes them back.`,
  );
}

export function ClipGrid({ style }: { style: Style }) {
  useSyncExternalStore(gridSub, gridVersion);
  const pos = usePosition();
  const playing = pos.state !== 'stopped' && !transport.isSong();
  const scenes = gridScenes(style);

  // Another style: its parts are other columns, so the grid starts empty.
  useEffect(() => {
    if (gridStyle === style.id) return;
    gridStyle = style.id;
    clipGrid.clear();
  }, [style.id]);

  // The grid plays while it is shown: the transport asks it what each part plays.
  useEffect(() => {
    clipGrid.on = true;
    transport.grid = clipGrid;
    transport.loopOne = true;
    // Already playing a section: the grid carries on with it where it is, in step.
    const pos = transport.position();
    const run = transport.runTick();
    const s = pos.section;
    if (transport.launchTick() !== null && run !== null && s && style.sections[s]) {
      const bar = barTicks(style);
      clipGrid.launchScene(s, sceneClips(style, s), null, Math.round((run - pos.tick) / bar) * bar);
    } else if (pos.loading) {
      // Play was pressed and the sounds are loading: the grid starts with the section chosen.
      const chosen = getState().ui.section;
      if (style.sections[chosen]) clipGrid.launchScene(chosen, sceneClips(style, chosen), null);
    }
    return () => {
      if (clipGrid.recording) finishRecording(getStyle());
      clipGrid.on = false;
      transport.grid = null;
    };
    // Set up once while shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Playing stopped while recording: the recording goes into the song.
  useEffect(
    () =>
      transport.subscribe(() => {
        if (!transport.isPlaying() && clipGrid.recording && clipGrid.recordedBars() > 0) finishRecording(getStyle());
      }),
    [],
  );

  useRequest('live:grid:stop', stopAllClips);
  useRequest('live:grid:record', () => toggleGridRecording(getStyle()));

  const run = playing ? transport.runTick() : null;
  /** How far a playing clip is through its loop (0–1). */
  const progress = (start: number, section: SectionId) => {
    const sec = style.sections[section];
    if (run === null || !sec) return 0;
    const len = sectionTicks(style, sec);
    return len > 0 ? ((((run - start) % len) + len) % len) / len : 0;
  };
  const sceneNow = playing ? clipGrid.scene : null;
  const sceneNext = clipGrid.queuedScene();

  return (
    <div className="cg" role="group" aria-label="Clip grid">
      <div className="cg__scroll">
        <div className="cg__table" style={{ gridTemplateColumns: `minmax(92px, 132px) repeat(${style.tracks.length}, minmax(62px, 1fr))` }}>
          <div className="cg__corner">Scenes</div>
          {style.tracks.map((t) => {
            const cur = clipGrid.playing(t.id);
            const q = clipGrid.queued(t.id);
            return (
              <div key={t.id} className="cg__head" style={{ borderTopColor: PART_COLOR[t.part] }}>
                <span className="cg__name" title={t.name || PART_NAMES[t.part]}>
                  {t.name || PART_NAMES[t.part]}
                </span>
                <button
                  className="cg__stop"
                  aria-label={`Stop ${t.name || PART_NAMES[t.part]}`}
                  title={`Stop ${t.name || PART_NAMES[t.part]} at the next bar line`}
                  data-next={(q && q.section === null) || undefined}
                  disabled={!cur && !q}
                  onClick={() => launchClip(style, t, null)}
                >
                  <StopIcon />
                </button>
              </div>
            );
          })}
          {scenes.map((s) => (
            <SceneRow key={s} style={style} section={s} sceneNow={sceneNow === s} sceneNext={sceneNext === s} playing={playing} progress={progress} />
          ))}
        </div>
        {scenes.length === 0 && <p className="hint cg__empty">This style has no sections yet. Make some in Make, then launch them here.</p>}
      </div>
      <div className="cg__foot">
        <button className="btn" onClick={stopAllClips} disabled={!playing} title="Stop every part at the next bar line">
          Stop all clips
        </button>
        <button
          className="btn cg__rec"
          aria-pressed={clipGrid.recording}
          onClick={() => toggleGridRecording(style)}
          title={clipGrid.recording ? 'Stop recording and add the launches to the song' : 'Record the launches into the song (Song and Clips views)'}
        >
          <RecIcon />
          {clipGrid.recording ? `Recording ${clipGrid.recordedBars()} ${clipGrid.recordedBars() === 1 ? 'bar' : 'bars'}` : 'Record to song'}
        </button>
        <span className="hint cg__hint">Clips and scenes start at the next bar line, each looping its section.</span>
        <button className="btn btn--ghost cg__song" onClick={() => setUi({ view: 'song' })} title="Open the song">
          Song
        </button>
      </div>
    </div>
  );
}

function SceneRow({
  style,
  section,
  sceneNow,
  sceneNext,
  playing,
  progress,
}: {
  style: Style;
  section: SectionId;
  sceneNow: boolean;
  sceneNext: boolean;
  playing: boolean;
  progress: (start: number, section: SectionId) => number;
}) {
  const bars = style.sections[section]?.bars ?? 0;
  return (
    <>
      <button
        className="cg__scene"
        aria-current={sceneNow || undefined}
        data-next={sceneNext || undefined}
        title={`Launch ${sectionName(section)}: every part plays its ${sectionName(section)} clip from the next bar line`}
        onClick={() => launchScene(style, section)}
      >
        <PlayIcon />
        <span className="cg__sname">
          <span className="cg__long">{sectionName(section)}</span>
          <span className="cg__short">{sectionShort(section)}</span>
        </span>
        <span className="cg__bars" title={`${bars} ${bars === 1 ? 'bar' : 'bars'}`}>
          {bars}
        </span>
      </button>
      {style.tracks.map((t) => {
        const filled = hasClip(style, section, t);
        const cur = clipGrid.playing(t.id);
        const q = clipGrid.queued(t.id);
        const on = playing && cur?.section === section;
        const next = q?.section === section;
        const label = `${t.name || PART_NAMES[t.part]}, ${sectionName(section)}`;
        if (!filled)
          return (
            <button
              key={t.id}
              className="cg__slot"
              aria-label={`Empty: stop ${t.name || PART_NAMES[t.part]}`}
              title={`No ${t.name || PART_NAMES[t.part]} notes in ${sectionName(section)}: tap to stop this part`}
              onClick={() => launchClip(style, t, null)}
            />
          );
        return (
          <button
            key={t.id}
            className="cg__clip"
            style={{ ['--c' as string]: PART_COLOR[t.part] }}
            data-on={on || undefined}
            data-next={next || undefined}
            aria-pressed={on}
            aria-label={label}
            title={`${label}: launch at the next bar line`}
            onClick={() => launchClip(style, t, section)}
          >
            <span className="cg__cname">{sectionShort(section)}</span>
            {on && cur && <span className="cg__prog" style={{ width: `${Math.round(progress(cur.start, section) * 100)}%` }} aria-hidden="true" />}
          </button>
        );
      })}
    </>
  );
}

/** The style as it is now (a closure may hold an older one). */
function getStyle(): Style | null {
  return getState().style;
}
