// Session players (app/players.ts): put a Drummer, a Bass player, a Keys
// player or a Synth player on a part of a section, choose its style and way
// of playing, and steer it on the XY pad (Simple to Complex across, Soft to
// Loud up) and with Fills. The part is written again as a control moves, so
// it can be heard changing while the section plays; Commit keeps the notes
// to edit by hand. Opened from Make (Players… and a part's player tag), Song
// (a block's section) and the command search.

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { SectionId, Style, Track } from '../model';
import { PART_COLOR, PART_NAMES, SECTIONS, barTicks } from '../model';
import { addSection, change, getState, setUi, toast, useApp } from '../store/state';
import { transport } from '../play/transport';
import { Dialog } from './Dialog';
import { sectionName } from './sectionNames';
import { stopAll, usePosition } from './TopBar';
import {
  PLAYER_NAMES,
  PLAYER_PATTERNS,
  PLAYER_STYLES,
  PLAYER_STYLE_NAMES,
  commitPlayer,
  newPlayer,
  patternOf,
  playerEdited,
  playersFor,
  playersOf,
  putGuitarPlayer,
  setPlayer,
  setPlayerEverywhere,
  type PlayerKind,
  type PlayerSettings,
  type PlayerStyle,
} from '../app/players';
import { GUITAR_PATTERN_SOUND, type GuitarPattern } from '../app/guitarPlayer';
import { MEGA_GUITARS, isMegaVoice, megaGuitar } from '../theory/megaVoice';
import './players.css';

/** The player style last chosen, for the next player put on a part. */
let lastStyle: PlayerStyle = 'house';

const round = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 100) / 100;
const pct = (v: number) => `${Math.round(v * 100)}%`;

export function Players({ section: initialSection, track: initialTrack, onClose }: { section?: SectionId; track?: string; onClose: () => void }) {
  const { style, ui } = useApp();
  const [section, setSection] = useState<SectionId>(initialSection ?? ui.section);
  const [trackId, setTrackId] = useState<string | null>(initialTrack ?? ui.track ?? style?.tracks[0]?.id ?? null);
  const pos = usePosition();
  if (!style) return null;
  const sec = style.sections[section];
  const players = playersOf(style, sec);
  const track = style.tracks.find((t) => t.id === trackId) ?? style.tracks[0] ?? null;
  const player = track ? players[track.id] : undefined;
  const playing = pos.state !== 'stopped' && pos.section === section && !transport.isSong();
  const existing = SECTIONS.filter((s) => style.sections[s]);

  const put = (p: PlayerSettings, merge?: string) => {
    if (!track) return;
    change((s) => setPlayer(s, section, track.id, p), merge);
  };
  const start = (kind: PlayerKind) => {
    if (!track) return;
    const prev = players[track.id];
    const p = newPlayer(kind, track.part, prev?.style ?? lastStyle);
    if (kind !== 'guitar') {
      put(p);
      return;
    }
    // The guitar player writes for a Mega Voice guitar that follows the chord as a guitar does: the part gets one.
    change((s) => putGuitarPlayer(s, section, track.id, p));
    if (!isMegaVoice(track.voice))
      toast(
        `${track.name || PART_NAMES[track.part]} now plays the ${megaGuitar(GUITAR_PATTERN_SOUND[patternOf(p) as GuitarPattern])!.name}: its velocities choose the way of playing.`,
      );
  };
  const play = () => {
    if (playing) {
      stopAll();
      return;
    }
    if (!sec || getState().ui.view === 'live') return;
    transport.loopOne = true;
    void transport.play(section);
  };

  return (
    <Dialog label="Session players" onClose={onClose} className="dialog players">
      <div className="players__head">
        <h2>Session players</h2>
        <select className="input" aria-label="Section" value={section} onChange={(e) => setSection(e.target.value as SectionId)}>
          {SECTIONS.filter((s) => style.sections[s] || s === section).map((s) => (
            <option key={s} value={s}>
              {sectionName(s)}
            </option>
          ))}
        </select>
        <span className="bar__grow" />
        {sec && (
          <button className={playing ? 'btn btn--small' : 'btn btn--small btn--primary'} onClick={play} disabled={ui.view === 'live'}>
            {playing ? 'Stop' : `Play ${sectionName(section)}`}
          </button>
        )}
      </div>
      {!sec ? (
        <div className="players__empty">
          <p>{sectionName(section)} is empty. Start it, then put players on its parts.</p>
          <button className="btn btn--primary" onClick={() => addSection(section, section.startsWith('fill') || section === 'break' ? 1 : 4)}>
            Start {sectionName(section)}
          </button>
          {existing.length > 0 && <p className="hint">Or choose a section that has bars from the list above.</p>}
        </div>
      ) : (
        <div className="players__body">
          <ul className="players__parts" role="listbox" aria-label="Parts">
            {style.tracks.map((t) => {
              const p = players[t.id];
              return (
                <li key={t.id}>
                  <button
                    className="players__part"
                    role="option"
                    aria-selected={track?.id === t.id}
                    onClick={() => {
                      setTrackId(t.id);
                      setUi({ track: t.id });
                    }}
                  >
                    <span className="players__color" style={{ background: PART_COLOR[t.part] }} />
                    <span className="players__name">{t.name || PART_NAMES[t.part]}</span>
                    <span className="players__who" data-on={!!p}>
                      {p ? `${PLAYER_NAMES[p.kind]}, ${PLAYER_STYLE_NAMES[p.style]}` : 'No player'}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {track && (
            <div className="players__panel">
              {!player ? (
                <NoPlayer track={track} onStart={start} />
              ) : (
                <PlayerPanel
                  style={style}
                  section={section}
                  track={track}
                  player={player}
                  onChange={(p, merge) => {
                    lastStyle = p.style;
                    put(p, merge);
                  }}
                  onKind={start}
                />
              )}
            </div>
          )}
        </div>
      )}
      <div className="dialog__foot">
        <span className="hint players__foot">Players write the part over the source chord, so it follows your left hand and the song's chords.</span>
        <button className="btn btn--primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Dialog>
  );
}

function NoPlayer({ track, onStart }: { track: Track; onStart: (k: PlayerKind) => void }) {
  return (
    <div className="players__none">
      <p>Choose a player for {track.name || PART_NAMES[track.part]}. It writes the part for this section, and plays it again as you move its controls.</p>
      <div className="players__kinds">
        {playersFor(track.part).map((k) => (
          <button key={k} className="btn" onClick={() => onStart(k)}>
            Add {PLAYER_NAMES[k]}
          </button>
        ))}
      </div>
    </div>
  );
}

function PlayerPanel({
  style,
  section,
  track,
  player,
  onChange,
  onKind,
}: {
  style: Style;
  section: SectionId;
  track: Track;
  player: PlayerSettings;
  onChange: (p: PlayerSettings, merge?: string) => void;
  onKind: (k: PlayerKind) => void;
}) {
  const sec = style.sections[section]!;
  const edited = playerEdited(sec, track.id);
  const kinds = playersFor(track.part);
  const set = (patch: Partial<PlayerSettings>, merge?: string) => onChange({ ...player, ...patch }, merge);
  const auto = PLAYER_PATTERNS[player.kind].find(([id]) => id === patternOf({ ...player, pattern: 'auto' }))?.[1];
  return (
    <>
      <div className="players__row">
        {kinds.length > 1 ? (
          <div className="seg" role="radiogroup" aria-label="Player">
            {kinds.map((k) => (
              <button key={k} className="seg__btn" role="radio" aria-checked={player.kind === k} onClick={() => player.kind !== k && onKind(k)}>
                {PLAYER_NAMES[k]}
              </button>
            ))}
          </div>
        ) : (
          <strong className="players__kind">{PLAYER_NAMES[player.kind]}</strong>
        )}
        <select className="input" aria-label="Way of playing" value={player.pattern} onChange={(e) => set({ pattern: e.target.value })}>
          {PLAYER_PATTERNS[player.kind].map(([id, name]) => (
            <option key={id} value={id}>
              {id === 'auto' && auto ? `${name} (${auto.toLowerCase()})` : name}
            </option>
          ))}
        </select>
      </div>
      <div className="players__styles" role="radiogroup" aria-label="Style">
        {PLAYER_STYLES.map((s) => (
          <button
            key={s}
            className="players__style"
            role="radio"
            aria-checked={player.style === s}
            onClick={() => set({ style: s, ...(player.kind === 'bass' ? { followKick: player.followKick ?? false } : {}) })}
          >
            {PLAYER_STYLE_NAMES[s]}
          </button>
        ))}
      </div>
      <div className="players__main">
        <XYPad
          x={player.complexity}
          y={player.loudness}
          color={PART_COLOR[track.part]}
          onChange={(x, y) => set({ complexity: round(x), loudness: round(y) }, `player-xy-${section}-${track.id}`)}
        />
        <div className="players__side">
          <label className="players__slider">
            <span>
              Fills and variation <b>{pct(player.fills)}</b>
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={player.fills}
              aria-label="Fills and variation"
              onChange={(e) => set({ fills: round(Number(e.target.value)) }, `player-fills-${section}-${track.id}`)}
            />
          </label>
          {player.kind === 'bass' && (
            <label className="players__check">
              <input type="checkbox" checked={!!player.followKick} onChange={(e) => set({ followKick: e.target.checked })} />
              Follow the kick drum
            </label>
          )}
          <div className="players__readout" aria-live="polite">
            <span>{player.complexity < 0.34 ? 'Simple' : player.complexity < 0.67 ? 'Moderate' : 'Complex'}</span>
            <span>{player.loudness < 0.34 ? 'Soft' : player.loudness < 0.67 ? 'Medium level' : 'Loud'}</span>
            <span>Take {player.take}</span>
          </div>
          <div className="players__btns">
            <button className="btn btn--small" title="Play the same settings another way" onClick={() => set({ take: (player.take % 9999) + 1 })}>
              New take
            </button>
            <button
              className="btn btn--small"
              title="This player in every section of the style: simplest in Main A, busiest in Main D, fills in the fills"
              onClick={() => {
                change((s) => setPlayerEverywhere(s, track.id, player));
                toast(`${PLAYER_NAMES[player.kind]} plays ${track.name} in every section. Undo takes it back.`);
              }}
            >
              Every section
            </button>
            <button
              className="btn btn--small"
              title="Keep the notes and edit them by hand (the player leaves this part)"
              onClick={() => {
                change((s) => commitPlayer(s, section, track.id));
                toast(`${track.name}: the ${PLAYER_NAMES[player.kind].toLowerCase()}'s notes are yours to edit.`);
              }}
            >
              Commit to notes
            </button>
            <button
              className="btn btn--small btn--ghost"
              title="Take the player and its notes away"
              onClick={() =>
                change((s) => {
                  const c = commitPlayer(s, section, track.id);
                  const cs = c.sections[section]!;
                  return { ...c, sections: { ...c.sections, [section]: { ...cs, notes: { ...cs.notes, [track.id]: [] } } } };
                })
              }
            >
              Remove
            </button>
          </div>
        </div>
      </div>
      {player.kind === 'guitar' && <GuitarSound track={track} />}
      <PartPreview style={style} section={section} track={track} />
      {edited && (
        <p className="players__warn">These notes were changed by hand. Moving a control plays the part again over the changes (Undo brings them back).</p>
      )}
    </>
  );
}

/** The guitar player's Mega guitar: which one, or a warning when the part plays another sound. */
function GuitarSound({ track }: { track: Track }) {
  const setVoice = (voice: string) =>
    change((s) => ({ ...s, tracks: s.tracks.map((t) => (t.id === track.id ? { ...t, voice, follow: 'chord' as const } : t)) }));
  const mega = isMegaVoice(track.voice);
  return (
    <div className="players__guitar">
      <label className="players__num">
        <span>Mega guitar</span>
        <select className="input" aria-label="Mega guitar" value={mega ? track.voice : ''} onChange={(e) => e.target.value && setVoice(e.target.value)}>
          {!mega && <option value="">Another sound (not a Mega Voice)</option>}
          {MEGA_GUITARS.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </label>
      <span className="hint">
        {mega
          ? "Each velocity is a way of playing (open, dead, muted, hammer-on, slide, harmonic); the keys above B5 are its strum, fret and body noises. Saved for the keyboard, the part plays the keyboard's Mega Voice."
          : 'This part plays a sound that is not a Mega guitar, so the ways of playing written as velocities will not sound right. Choose a Mega guitar.'}
      </span>
    </div>
  );
}

/** Simple to Complex across, Soft to Loud up; drag, tap, or the arrow keys. */
function XYPad({ x, y, color, onChange }: { x: number; y: number; color: string; onChange: (x: number, y: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState(false);
  const at = (e: PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    onChange((e.clientX - r.left) / r.width, 1 - (e.clientY - r.top) / r.height);
  };
  const key = (e: KeyboardEvent) => {
    const d = e.shiftKey ? 0.1 : 0.02;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, d], ArrowDown: [0, -d] };
    const m = moves[e.key];
    if (!m) return;
    e.preventDefault();
    onChange(x + m[0], y + m[1]);
  };
  return (
    <div className="xy">
      <span className="xy__label xy__label--top">Loud</span>
      <div
        ref={box}
        className="xy__pad"
        role="slider"
        tabIndex={0}
        aria-label="Simple to complex, soft to loud"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(x * 100)}
        aria-valuetext={`Complexity ${pct(x)}, loudness ${pct(y)}`}
        data-drag={drag || undefined}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          setDrag(true);
          at(e);
        }}
        onPointerMove={(e) => drag && at(e)}
        onPointerUp={() => setDrag(false)}
        onPointerCancel={() => setDrag(false)}
        onKeyDown={key}
      >
        {[25, 50, 75].map((v) => (
          <span key={`v${v}`} className="xy__line xy__line--v" style={{ left: `${v}%` }} aria-hidden="true" />
        ))}
        {[25, 50, 75].map((v) => (
          <span key={`h${v}`} className="xy__line xy__line--h" style={{ top: `${v}%` }} aria-hidden="true" />
        ))}
        <span className="xy__dot" style={{ left: `${x * 100}%`, top: `${(1 - y) * 100}%`, background: color }} aria-hidden="true" />
      </div>
      <span className="xy__label xy__label--bottom">Soft</span>
      <span className="xy__axis" aria-hidden="true">
        <span>Simple</span>
        <span>Complex</span>
      </span>
    </div>
  );
}

/** The part's notes in the section, drawn small. */
function PartPreview({ style, section, track }: { style: Style; section: SectionId; track: Track }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const sec = style.sections[section];
  const notes = sec?.notes[track.id];
  useEffect(() => {
    const c = ref.current;
    if (!c || !sec) return;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth;
    const h = c.clientHeight;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    const g = c.getContext('2d');
    if (!g) return;
    g.scale(dpr, dpr);
    g.clearRect(0, 0, w, h);
    const len = sec.bars * barTicks(style);
    const beat = barTicks(style) / style.beatsPerBar;
    for (let t = 0; t <= len; t += beat) {
      g.fillStyle = t % barTicks(style) === 0 ? '#3a3a41' : '#2a2a30';
      g.fillRect(Math.round((t / len) * w), 0, 1, h);
    }
    const ns = notes ?? [];
    if (!ns.length) return;
    let lo = 127;
    let hi = 0;
    for (const n of ns) {
      lo = Math.min(lo, n.pitch);
      hi = Math.max(hi, n.pitch);
    }
    const span = Math.max(12, hi - lo + 1);
    const rowH = Math.max(2, (h - 6) / span);
    g.fillStyle = PART_COLOR[track.part];
    for (const n of ns) {
      const x = (n.start / len) * w;
      const nw = Math.max(2, (n.length / len) * w - 1);
      const y = 3 + (hi - n.pitch) * ((h - 6 - rowH) / Math.max(1, span - 1));
      g.globalAlpha = 0.45 + (n.velocity / 127) * 0.55;
      g.fillRect(x, y, nw, Math.max(2, rowH - 1));
    }
    g.globalAlpha = 1;
  }, [notes, sec, style, track.part]);
  return <canvas ref={ref} className="players__preview" aria-label={`${track.name}: ${notes?.length ?? 0} notes`} role="img" />;
}
