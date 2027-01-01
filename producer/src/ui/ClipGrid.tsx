// Play live's clip grid (play/clipGrid.ts): a column for each part, a row
// (scene) for each section. Tap a clip to launch it, a scene's button to
// launch its row, a column's stop button (or an empty slot) to stop that
// part; everything starts at the next bar line. "Record to song" keeps the
// launches as song blocks (app/clipRecord.ts), shown in Song and Clips.
// Follow actions: with "Follow actions" on (or a right-click), a tap picks a
// clip or a scene and the bar under the grid sets what plays after it.

import { useEffect, useSyncExternalStore } from 'react';
import type { FollowAction, FollowKind, SectionId, Style, Track } from '../model';
import { FOLLOW_KINDS, PART_COLOR, PART_NAMES, barTicks, sectionTicks } from '../model';
import { change, getState, setUi, toast } from '../store/state';
import { transport } from '../play/transport';
import { clipGrid, followContext, gridScenes, hasClip, sceneClips, withFollow, type FollowContext } from '../play/clipGrid';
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

export { gridScenes };

/** The follow actions' names, as the menus show them. */
export const FOLLOW_NAMES: Record<FollowKind, string> = {
  stop: 'Stop',
  again: 'Play again',
  next: 'Next',
  previous: 'Previous',
  first: 'First',
  last: 'Last',
  any: 'Any',
  other: 'Other',
};

/** A follow action in a few words ("After 4 bars: Next 70%, Play again 30%"). */
function followText(f: FollowAction, sectionBars: number): string {
  const bars = f.bars > 0 ? f.bars : sectionBars;
  const when = `After ${bars} ${bars === 1 ? 'bar' : 'bars'}`;
  const what =
    f.chance >= 100 ? FOLLOW_NAMES[f.a] : f.chance <= 0 ? FOLLOW_NAMES[f.b] : `${FOLLOW_NAMES[f.a]} ${f.chance}%, ${FOLLOW_NAMES[f.b]} ${100 - f.chance}%`;
  return `${when}: ${what}${f.legato ? ' (legato)' : ''}`;
}

/** What the follow bar edits: a part's clip in a section, or a scene (track null). */
interface FollowPick {
  section: SectionId;
  track: string | null;
}

/** Follow actions being set (the grid's taps pick instead of launching), and the clip or scene picked. */
let followEdit: { on: boolean; pick: FollowPick | null } = { on: false, pick: null };
const followSubs = new Set<() => void>();
function setFollowEdit(next: typeof followEdit) {
  followEdit = next;
  for (const l of followSubs) l();
}
const followSub = (l: () => void) => {
  followSubs.add(l);
  return () => followSubs.delete(l);
};
const followVersion = () => followEdit;

/** Turn setting follow actions on or off (command search). */
export function toggleFollowEdit(on = !followEdit.on) {
  setFollowEdit({ on, pick: on ? followEdit.pick : null });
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
  useRequest('live:grid:follow', () => toggleFollowEdit(true));
  const edit = useSyncExternalStore(followSub, followVersion);
  // The grid closed: follow actions are no longer being set.
  useEffect(() => () => setFollowEdit({ on: false, pick: null }), []);
  const ctx = followContext(style, barTicks(style));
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
  /** Bars until a follow action launches (the countdown), from its run tick. */
  const barsTo = (due: number | null) => (run === null || due === null ? null : Math.max(1, Math.ceil((due - run) / ctx.barT - 1e-6)));
  const pick = (p: FollowPick) => setFollowEdit({ on: true, pick: p });
  const picked = edit.on ? edit.pick : null;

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
            <SceneRow
              key={s}
              style={style}
              section={s}
              sceneNow={sceneNow === s}
              sceneNext={sceneNext === s}
              playing={playing}
              progress={progress}
              ctx={ctx}
              barsTo={barsTo}
              editing={edit.on}
              picked={picked}
              pick={pick}
            />
          ))}
        </div>
        {scenes.length === 0 && <p className="hint cg__empty">This style has no sections yet. Make some in Make, then launch them here.</p>}
      </div>
      {edit.on && <FollowBar style={style} pick={picked && style.sections[picked.section] ? picked : null} />}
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
        <button
          className="btn cg__follow"
          aria-pressed={edit.on}
          onClick={() => toggleFollowEdit()}
          title={edit.on ? 'Done setting follow actions: taps launch again' : 'Set what plays after a clip or a scene (or right-click one)'}
        >
          <FollowIcon />
          Follow actions
        </button>
        <span className="hint cg__hint">
          {edit.on ? 'Tap a clip or a scene to set what plays after it.' : 'Clips and scenes start at the next bar line, each looping its section.'}
        </span>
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
  ctx,
  barsTo,
  editing,
  picked,
  pick,
}: {
  style: Style;
  section: SectionId;
  sceneNow: boolean;
  sceneNext: boolean;
  playing: boolean;
  progress: (start: number, section: SectionId) => number;
  ctx: FollowContext;
  barsTo: (due: number | null) => number | null;
  editing: boolean;
  picked: FollowPick | null;
  pick: (p: FollowPick) => void;
}) {
  const bars = style.sections[section]?.bars ?? 0;
  const sceneFollow = style.sections[section]?.follow;
  const sceneLeft = sceneNow && sceneFollow ? barsTo(clipGrid.sceneFollowAt(ctx)) : null;
  const scenePicked = picked?.track === null && picked.section === section;
  const sceneTitle = editing
    ? `Set what plays after ${sectionName(section)}`
    : `Launch ${sectionName(section)}: every part plays its ${sectionName(section)} clip from the next bar line` +
      (sceneFollow ? `. ${followText(sceneFollow, bars)}` : '');
  return (
    <>
      <button
        className="cg__scene"
        aria-current={sceneNow || undefined}
        data-next={sceneNext || undefined}
        data-pick={scenePicked || undefined}
        title={sceneTitle}
        onClick={() => (editing ? pick({ section, track: null }) : launchScene(style, section))}
        onContextMenu={(e) => {
          e.preventDefault();
          pick({ section, track: null });
        }}
      >
        <PlayIcon />
        <span className="cg__sname">
          <span className="cg__long">{sectionName(section)}</span>
          <span className="cg__short">{sectionShort(section)}</span>
        </span>
        {sceneFollow && <FollowMark left={sceneLeft} />}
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
              disabled={editing}
              onClick={() => launchClip(style, t, null)}
            />
          );
        const f = style.sections[section]?.clipFollow?.[t.id];
        const left = on && f ? barsTo(clipGrid.followAt(t.id, ctx)) : null;
        return (
          <button
            key={t.id}
            className="cg__clip"
            style={{ ['--c' as string]: PART_COLOR[t.part] }}
            data-on={on || undefined}
            data-next={next || undefined}
            data-pick={(picked?.track === t.id && picked.section === section) || undefined}
            aria-pressed={on}
            aria-label={label}
            title={editing ? `Set what plays after ${label}` : `${label}: launch at the next bar line${f ? `. ${followText(f, bars)}` : ''}`}
            onClick={() => (editing ? pick({ section, track: t.id }) : launchClip(style, t, section))}
            onContextMenu={(e) => {
              e.preventDefault();
              pick({ section, track: t.id });
            }}
          >
            <span className="cg__cname">{sectionShort(section)}</span>
            {f && <FollowMark left={left} />}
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

/** The follow action's arrow, with the bars left before it on the clip or scene playing. */
function FollowMark({ left }: { left: number | null }) {
  return (
    <span className="cg__fol" aria-label={left === null ? 'Has a follow action' : `Follow action in ${left} ${left === 1 ? 'bar' : 'bars'}`}>
      <FollowIcon />
      {left !== null && <span className="cg__left">{left}</span>}
    </span>
  );
}

function FollowIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 4.5h7a3 3 0 0 1 0 6H5M7 8l-2.5 2.5L7 13" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const FOLLOW_BARS = [0, 1, 2, 4, 8, 16, 32];
const NEW_FOLLOW: FollowAction = { bars: 0, a: 'next', b: 'again', chance: 100 };

/** The bar under the grid that sets the picked clip's or scene's follow action. */
function FollowBar({ style, pick }: { style: Style; pick: FollowPick | null }) {
  const track = pick?.track ? style.tracks.find((t) => t.id === pick.track) : null;
  if (!pick || (pick.track && !track))
    return (
      <div className="cg__fbar" role="group" aria-label="Follow action">
        <span className="hint">Tap a clip or a scene to set what plays after it.</span>
        <button className="btn cg__fdone" onClick={() => toggleFollowEdit(false)}>
          Done
        </button>
      </div>
    );
  const sec = style.sections[pick.section]!;
  const f = pick.track === null ? sec.follow : sec.clipFollow?.[pick.track];
  const name = track ? `${track.name || PART_NAMES[track.part]}, ${sectionName(pick.section)}` : `Scene ${sectionName(pick.section)}`;
  const set = (next: FollowAction | null, merge?: string) => {
    if (JSON.stringify(next ?? null) === JSON.stringify(f ?? null)) return;
    change((s) => withFollow(s, pick.section, pick.track, next), merge);
  };
  const upd = (p: Partial<FollowAction>, merge?: string) => {
    const next = { ...(f ?? NEW_FOLLOW), ...p };
    if (!next.legato) delete next.legato;
    set(next, merge);
  };
  const among = pick.track === null ? 'scene' : 'clip';
  const bars = f && !FOLLOW_BARS.includes(f.bars) ? [...FOLLOW_BARS, f.bars].sort((x, y) => x - y) : FOLLOW_BARS;
  const kinds = (which: 'A' | 'B') =>
    FOLLOW_KINDS.map((k) => (
      <option key={k} value={k} title={`${which}: ${k === 'any' ? `any ${among}, this one too` : k === 'other' ? `another ${among}` : FOLLOW_NAMES[k]}`}>
        {FOLLOW_NAMES[k]}
      </option>
    ));
  return (
    <div className="cg__fbar" role="group" aria-label={`Follow action: ${name}`}>
      <span className="cg__fname" title={name}>
        {name}
      </span>
      <label className="cg__ff">
        <span>After</span>
        <select
          className="input"
          aria-label="Bars before the follow action"
          value={f?.bars ?? 0}
          disabled={!f}
          onChange={(e) => upd({ bars: Number(e.target.value) })}
        >
          {bars.map((b) => (
            <option key={b} value={b}>
              {b === 0 ? `Its length (${sec.bars} ${sec.bars === 1 ? 'bar' : 'bars'})` : `${b} ${b === 1 ? 'bar' : 'bars'}`}
            </option>
          ))}
        </select>
      </label>
      <label className="cg__ff">
        <span>A</span>
        <select
          className="input"
          aria-label="Follow action A"
          value={f?.a ?? ''}
          onChange={(e) => (e.target.value ? upd({ a: e.target.value as FollowKind }) : set(null))}
        >
          <option value="">None</option>
          {kinds('A')}
        </select>
      </label>
      <label className="cg__ff cg__fchance" title="The chance of A; B gets the rest">
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          aria-label="Chance of A"
          value={f?.chance ?? 100}
          disabled={!f}
          onChange={(e) => upd({ chance: Number(e.target.value) }, `follow-chance:${pick.section}:${pick.track ?? ''}`)}
        />
        <span className="cg__fpct">{f ? `${f.chance}% / ${100 - f.chance}%` : '100% / 0%'}</span>
      </label>
      <label className="cg__ff">
        <span>B</span>
        <select
          className="input"
          aria-label="Follow action B"
          value={f?.b ?? 'again'}
          disabled={!f || f.chance >= 100}
          onChange={(e) => upd({ b: e.target.value as FollowKind })}
        >
          {kinds('B')}
        </select>
      </label>
      <label className="cg__ff cg__fleg" title="The clip launched carries on from the same place, rather than from its first bar">
        <input type="checkbox" checked={!!f?.legato} disabled={!f} onChange={(e) => upd({ legato: e.target.checked })} />
        <span>Legato</span>
      </label>
      <button className="btn cg__fdone" onClick={() => toggleFollowEdit(false)}>
        Done
      </button>
    </div>
  );
}
