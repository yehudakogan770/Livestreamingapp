// The master's Balance panel (the Mix page): "Balance my mix". Pick the
// focus part and a style (Club, Radio, Chill); Balance hears each part on
// its own (on this device) and lists what it would change, a checkbox each:
// volumes, pans, EQ moves where parts mask each other, and the pump from the
// kick. Lock a part to keep it as it is. Listen switches between before and
// after at the same loudness while the section plays; Apply keeps the
// checked changes as one undo step.

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Style, Track } from '../model';
import { PART_COLOR } from '../model';
import { change, getState, setTrack, toast, undo } from '../store/state';
import { transport } from '../play/transport';
import { masterBus } from '../play/masterBus';
import { MIX_STYLES, applyProposals, focusOf, planBalance, type BalancePlan, type MixStyle, type Proposal } from '../app/balance';
import { runBalance, type BalanceRun } from '../app/balanceJob';
import { SECTION_LABELS } from '../model';
import * as I from './icons';
import './balance.css';

// ---- Kept while the page is open (switching tabs doesn't lose it) -------------------------------

interface Kept {
  run: BalanceRun | null;
  /** What it was run with. */
  mix: MixStyle;
  focus: string | null;
  unchecked: Set<string>;
}
let kept: Kept = { run: null, mix: 'club', focus: null, unchecked: new Set() };
const keptListeners = new Set<() => void>();
function setKept(patch: Partial<Kept>) {
  kept = { ...kept, ...patch };
  for (const l of keptListeners) l();
}
function useKept(): Kept {
  return useSyncExternalStore(
    (l) => {
      keptListeners.add(l);
      return () => keptListeners.delete(l);
    },
    () => kept,
  );
}

/** The same mix as when it was measured, but for the parts' locks. */
function sameMix(a: Style, b: Style): boolean {
  if (a === b) return true;
  if (a.sections !== b.sections || a.mixer !== b.mixer || a.tempo !== b.tempo || a.tracks.length !== b.tracks.length) return false;
  return a.tracks.every((t, i) => {
    const u = b.tracks[i]!;
    if (t === u) return true;
    const keys = new Set([...Object.keys(t), ...Object.keys(u)]);
    keys.delete('mixLock');
    return [...keys].every((k) => t[k as keyof Track] === u[k as keyof Track]);
  });
}

/** The plan for `style` from what was measured, with the unchecked proposals left out and headroom kept. */
function planFor(run: BalanceRun, style: Style, mix: MixStyle, focus: string | null, without: ReadonlySet<string>): BalancePlan {
  const opts = { mix, focus, levels: run.levels, without };
  let plan = planBalance(style, run.measures, run.section, { ...opts, trim: run.trim });
  // Louder than the mix that was checked for peaks (locks moved the balance): down by the difference.
  const extra = Math.min(0, run.plan.loudness.after - plan.loudness.after);
  if (extra < -0.05) plan = planBalance(style, run.measures, run.section, { ...opts, trim: run.trim + extra });
  return run.plan.masking ? { ...plan, masking: run.plan.masking } : plan;
}

const f1 = (v: number) => `${v < -0.05 ? '−' : v > 0.05 ? '+' : ''}${Math.abs(v).toFixed(1)}`;
const fmtDb = (v: number | null) => (v === null ? '–' : f1(v));

export function BalancePanel({ style }: { style: Style }) {
  const k = useKept();
  const [busy, setBusy] = useState(false);
  const [mix, setMix] = useState<MixStyle>(k.run ? k.mix : kept.mix);
  const [focusPick, setFocusPick] = useState<string | null>(k.focus);
  /** While listening: which side is heard, the style before, and the one made with the changes. */
  const [side, setSide] = useState<'before' | 'after' | null>(null);
  const listening = useRef<{ before: Style; made: Style | null; started: boolean } | null>(null);

  const run = k.run && k.run.style.id === style.id ? k.run : null;
  const base = listening.current?.before ?? style;
  const focus = focusOf(base, focusPick, undefined);
  const settingsChanged = !!run && (mix !== k.mix || focus !== k.focus);
  const stale = !!run && !sameMix(run.style, base);
  const plan = useMemo(() => (run && !stale ? planFor(run, base, k.mix, k.focus, k.unchecked) : null), [run, stale, base, k.mix, k.focus, k.unchecked]);
  // Every proposal (checked or not), for the list: the plan with nothing left out.
  const full = useMemo(() => (run && !stale ? planFor(run, base, k.mix, k.focus, new Set()) : null), [run, stale, base, k.mix, k.focus]);

  const analyze = async () => {
    stopListening();
    setBusy(true);
    try {
      const r = await runBalance(style, { mix, focus });
      setKept({ run: r, mix, focus, unchecked: new Set() });
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') toast('Canceled.');
      else toast(e instanceof Error ? e.message : 'The parts could not be heard.');
    } finally {
      setBusy(false);
    }
  };

  // ---- Listening: before and after at the same loudness -------------------------------------

  /** The louder side turned down to the quieter. */
  const trimFor = (s: 'before' | 'after', p: BalancePlan) => {
    const d = p.loudness.after - p.loudness.before;
    if (!Number.isFinite(d)) return 0;
    return s === 'after' ? Math.min(0, -d) : Math.min(0, d);
  };

  const hear = (s: 'before' | 'after', p: BalancePlan | null = plan) => {
    const l = listening.current;
    if (!l || !p) return;
    if (l.made && getState().style === l.made) undo();
    l.made = null;
    if (s === 'after') {
      const was = getState().style;
      change(() => applyProposals(l.before, p.proposals));
      // Nothing to change (every proposal unchecked): no undo step was made, so none is taken back later.
      const now = getState().style ?? null;
      l.made = now !== was ? now : null;
    }
    masterBus.setBalanceTrim(trimFor(s, p));
    setSide(s);
  };

  function stopListening() {
    const l = listening.current;
    listening.current = null;
    setSide(null);
    masterBus.setBalanceTrim(0);
    if (!l) return;
    if (l.made && getState().style === l.made) undo();
    if (l.started) transport.stop();
  }

  const listen = () => {
    if (listening.current) return stopListening();
    if (!run || !plan) return;
    const before = getState().style;
    if (!before) return;
    listening.current = { before, made: null, started: false };
    if (!transport.isPlaying() && before.sections[run.section]) {
      transport.loopOne = true;
      listening.current.started = true;
      void transport.play(run.section);
    }
    hear('after');
  };

  // Checking or unchecking while listening to After: heard at once.
  useEffect(() => {
    if (side === 'after' && plan) hear('after', plan);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan]);

  // Closed (another tab, another page): nothing stays on that was only listened to.
  useEffect(() => () => stopListening(), []);

  const apply = () => {
    if (!plan) return;
    const l = listening.current;
    const keep = l && l.made && getState().style === l.made;
    listening.current = null;
    setSide(null);
    masterBus.setBalanceTrim(0);
    if (l?.started) transport.stop();
    // Listening to After already put it on (one undo step): keep it. Otherwise put it on now.
    if (!keep) change((s) => applyProposals(s, plan.proposals));
    const n = plan.proposals.length;
    toast(`${n} ${n === 1 ? 'change' : 'changes'} applied. Undo takes them back.`);
    setKept({ run: null, unchecked: new Set() });
  };

  const toggle = (p: Proposal) => {
    const next = new Set(k.unchecked);
    if (next.has(p.id)) next.delete(p.id);
    else next.add(p.id);
    setKept({ unchecked: next });
  };

  const heard = style.tracks.filter((t) => !t.mute);
  const partOf = (id: string) => base.tracks.find((t) => t.id === id);
  const byTrack = new Map<string, Proposal[]>();
  for (const p of full?.proposals ?? []) byTrack.set(p.track, [...(byTrack.get(p.track) ?? []), p]);
  const checkedCount = plan?.proposals.length ?? 0;
  const maskBefore = plan?.masking?.before;
  const maskAfter = plan?.masking?.after;

  return (
    <div className="bal-wrap">
      <div className="mxr-fx bal">
        <div className="mxr-fx__side bal-side">
          <label className="bal-field">
            <span>Focus</span>
            <select className="input" aria-label="Focus part" value={focus ?? ''} onChange={(e) => setFocusPick(e.target.value || null)}>
              {heard.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <div className="seg bal-styles" role="radiogroup" aria-label="Style">
            {MIX_STYLES.map((s) => (
              <button key={s.id} className="seg__btn" role="radio" aria-checked={mix === s.id} title={s.about} onClick={() => setMix(s.id)}>
                {s.name}
              </button>
            ))}
          </div>
          <button
            className="btn btn--small bal-go"
            disabled={busy || !heard.length}
            onClick={() => void analyze()}
            title="Hear each part on its own and work out the balance"
          >
            {busy ? 'Listening…' : run ? 'Balance again' : 'Balance my mix'}
          </button>
          <p className="hint bal-private">Each part is heard on this device, over the busiest 8 bars.</p>
        </div>

        <div className="bal-main">
          {!run && (
            <p className="hint bal-about">
              Sets each part’s level against the drums for the style you pick, spreads doubled parts, cuts lows that muddy the kick and bass, and adds the pump
              where they clash. Locked and muted parts are left as they are. Nothing changes until you Apply.
            </p>
          )}
          {run && (
            <div className="bal-head">
              <span className="bal-result">
                {SECTION_LABELS[run.section]}, {run.bars} bars, heard in <b>{(run.ms / 1000).toFixed(1)} s</b>
              </span>
              <span className="bal-result" title="The balanced mix's highest peak, before mastering (kept at −6 dBFS or under)">
                Peak <b>{f1(run.peak)}</b> dBFS
              </span>
              {maskBefore !== undefined && (
                <span className="bal-result" title="How much of the bass's low end (40–120 Hz) sits under the kick, against its own average (lower is clearer)">
                  Kick–bass overlap <b>{Math.round(maskBefore * 100)}%</b>
                  {maskAfter !== null && maskAfter !== undefined && (
                    <>
                      {' '}
                      → <b>{Math.round(maskAfter * 100)}%</b>
                    </>
                  )}
                </span>
              )}
            </div>
          )}
          {stale && <p className="mst-stale">The mix changed since it was balanced. Balance again to see what it needs now.</p>}
          {!stale && settingsChanged && <p className="mst-stale">The focus or style changed. Balance again to hear it with them.</p>}
          {plan && full && (
            <>
              <div className="bal-foot">
                <button className="btn btn--small" aria-pressed={side !== null} onClick={listen} title="Hear it while the section plays">
                  {side ? <I.Stop /> : <I.Play />}
                  {side ? 'Stop' : 'Listen'}
                </button>
                <div className="seg mst-ab" role="radiogroup" aria-label="Listen to">
                  {(['before', 'after'] as const).map((s) => (
                    <button key={s} className="seg__btn" role="radio" aria-checked={side === s} disabled={!side} onClick={() => hear(s)}>
                      {s === 'before' ? 'Before' : 'After'}
                    </button>
                  ))}
                </div>
                <span className="mst-offset" title="The louder of the two is turned down to the quieter, so you hear the balance, not the level">
                  Same loudness
                </span>
                <span className="bar__grow" />
                <button className="btn btn--small btn--primary" disabled={!checkedCount} onClick={apply}>
                  Apply {checkedCount ? `(${checkedCount})` : ''}
                </button>
              </div>
              <ul className="bal-list" aria-label="Proposed changes">
                {plan.parts
                  .filter((p) => p.now !== null || partOf(p.track)?.mixLock)
                  .map((p) => {
                    const t = partOf(p.track);
                    if (!t) return null;
                    const mine = byTrack.get(p.track) ?? [];
                    return (
                      <li key={p.track} className="bal-part" data-locked={p.locked}>
                        <div className="bal-part__head">
                          <span className="bal-part__swatch" style={{ background: PART_COLOR[t.part] }} />
                          <strong className="bal-part__name" title={t.name}>
                            {t.name}
                          </strong>
                          <span className="bal-part__levels" title="Level against the drums: now, the target, after">
                            {fmtDb(p.now)} <span className="bal-arrow">→</span> {p.locked ? fmtDb(p.now) : fmtDb(p.after)} dB
                            {!p.locked && <small> (target {f1(p.target)})</small>}
                          </span>
                          <button
                            className="btn btn--ghost btn--small bal-lock"
                            aria-pressed={p.locked}
                            disabled={side !== null}
                            title={p.locked ? 'Locked: Balance leaves it as it is (click to unlock)' : 'Lock: Balance leaves it as it is'}
                            onClick={() => setTrack(t.id, { mixLock: !t.mixLock || undefined })}
                          >
                            {p.locked ? 'Locked' : 'Lock'}
                          </button>
                        </div>
                        {!p.locked && mine.length === 0 && <p className="bal-none">Already in place</p>}
                        {!p.locked &&
                          mine.map((x) => (
                            <label key={x.id} className="bal-item" title={x.why}>
                              <input type="checkbox" checked={!k.unchecked.has(x.id)} onChange={() => toggle(x)} />
                              <span className="bal-item__text">{x.text}</span>
                              <span className="bal-item__why">{x.why}</span>
                            </label>
                          ))}
                      </li>
                    );
                  })}
              </ul>
              {plan.notes.map((n) => (
                <p key={n} className="hint bal-note">
                  {n}
                </p>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
