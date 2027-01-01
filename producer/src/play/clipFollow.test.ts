import { describe, expect, it } from 'vitest';
import { ClipGrid, followContext, followTarget, pickKind, withFollow, cleanFollow, dueAt, type FollowContext } from './clipGrid';
import { snapsToParts } from '../app/clipRecord';
import { blankStyle } from '../app/files';
import { readProject, writeProject } from '../formats/project';
import { seeded } from '../theory/notation';
import type { FollowAction, SectionId, Style } from '../model';

const BAR = 1920;

/** A style with Main A (2 bars), Main B (1 bar) and Main C (4 bars), bass and drums in each. */
function style(): { s: Style; bass: string; drums: string } {
  const s = blankStyle();
  const note = (start: number, pitch: number) => ({ start, length: 240, pitch, velocity: 100 });
  const bass = s.tracks.find((t) => t.part === 'bass')!.id;
  const drums = s.tracks.find((t) => t.part === 'rhythm1')!.id;
  s.sections = {
    mainA: { bars: 2, notes: { [bass]: [note(0, 36)], [drums]: [note(0, 36)] } },
    mainB: { bars: 1, notes: { [bass]: [note(0, 43)], [drums]: [note(0, 38)] } },
    mainC: { bars: 4, notes: { [bass]: [note(0, 41)] } },
  } as Style['sections'];
  return { s, bass, drums };
}

const fa = (a: FollowAction['a'], more: Partial<FollowAction> = {}): FollowAction => ({ bars: 0, a, b: 'again', chance: 100, ...more });

/** Plays the grid's run from bar 0 as the transport does, a window of `win` ticks at a time, for `bars` bars. */
function run(g: ClipGrid, ctx: FollowContext, ids: string[], bars: number, win = 480) {
  for (let t = 0; t < bars * BAR; t += win) {
    g.follow(t + win, t, ctx);
    g.takeScene(t + win - 1);
    for (let b = Math.ceil(t / BAR) * BAR; b < t + win; b += BAR) g.bar(b, 'C', ids, BAR, (s) => ctx.bars(s));
    g.promote(t + win - 1);
  }
}

describe('follow actions: which clip comes next', () => {
  const list: SectionId[] = ['mainA', 'mainB', 'mainC'];
  const r = seeded('follow');

  it('moves through the column, wrapping at its ends', () => {
    expect(followTarget('stop', list, 'mainB', r)).toBeNull();
    expect(followTarget('again', list, 'mainB', r)).toBe('mainB');
    expect(followTarget('next', list, 'mainB', r)).toBe('mainC');
    expect(followTarget('next', list, 'mainC', r)).toBe('mainA');
    expect(followTarget('previous', list, 'mainA', r)).toBe('mainC');
    expect(followTarget('previous', list, 'mainC', r)).toBe('mainB');
    expect(followTarget('first', list, 'mainC', r)).toBe('mainA');
    expect(followTarget('last', list, 'mainA', r)).toBe('mainC');
  });

  it('picks Any among all, Other never the clip itself (or plays it again when it is alone)', () => {
    const rand = seeded('any');
    const any = new Set(Array.from({ length: 200 }, () => followTarget('any', list, 'mainA', rand)));
    expect([...any].sort()).toEqual(['mainA', 'mainB', 'mainC']);
    const other = Array.from({ length: 200 }, () => followTarget('other', list, 'mainA', rand));
    expect(other).not.toContain('mainA');
    expect(new Set(other).size).toBe(2);
    expect(followTarget('other', ['mainA'], 'mainA', rand)).toBe('mainA');
  });

  it('chooses A or B by the chance, the same way every time from the same seed', () => {
    const f = fa('next', { b: 'stop', chance: 70 });
    const picks = (seed: string) => {
      const rand = seeded(seed);
      return Array.from({ length: 1000 }, () => pickKind(f, rand));
    };
    const a = picks('chance').filter((k) => k === 'next').length;
    expect(a).toBeGreaterThan(650);
    expect(a).toBeLessThan(750);
    expect(picks('chance')).toEqual(picks('chance'));
    const never = () => 0.999;
    expect(pickKind(fa('next', { chance: 100 }), never)).toBe('next');
    expect(pickKind(fa('next', { b: 'stop', chance: 0 }), () => 0)).toBe('stop');
  });

  it('counts its bars, or its section length, from the bar it was launched on', () => {
    expect(dueAt(fa('next'), BAR * 3, 2, BAR)).toBe(BAR * 5);
    expect(dueAt(fa('next', { bars: 8 }), 0, 2, BAR)).toBe(BAR * 8);
  });
});

describe('follow actions on the grid', () => {
  it('launches the next clip at its bar line, exactly when its bars are up', () => {
    const { s, bass, drums } = style();
    const st = withFollow(s, 'mainA', bass, fa('next'));
    const ctx = followContext(st, BAR);
    const g = new ClipGrid();
    g.launchScene('mainA', { [bass]: 'mainA', [drums]: 'mainA' }, null);
    expect(g.followAt(bass, ctx)).toBe(BAR * 2);
    expect(g.followAt(drums, ctx)).toBeNull();
    // Not yet in the window.
    g.follow(BAR * 2, BAR, ctx);
    expect(g.queued(bass)).toBeNull();
    g.follow(BAR * 2 + 100, BAR * 2, ctx);
    expect(g.queued(bass)).toEqual({ at: BAR * 2, section: 'mainB' });
    // Asked again (the next window): nothing changes.
    g.follow(BAR * 2 + 200, BAR * 2 + 100, ctx);
    expect(g.queued(bass)).toEqual({ at: BAR * 2, section: 'mainB' });
    g.promote(BAR * 2);
    expect(g.playing(bass)).toEqual({ section: 'mainB', start: BAR * 2 });
    expect(g.playing(drums)?.section).toBe('mainA');
  });

  it('never launches in the past: a late one waits for the next bar line not scheduled', () => {
    const { s, bass, drums } = style();
    const ctx = followContext(withFollow(s, 'mainA', bass, fa('stop', { bars: 1 })), BAR);
    const g = new ClipGrid();
    g.launchScene('mainA', { [bass]: 'mainA', [drums]: 'mainA' }, null);
    g.follow(BAR * 4, BAR * 2 + 10, ctx);
    expect(g.queued(bass)).toEqual({ at: BAR * 3, section: null });
  });

  it('lets a tap waiting in the column win, and a scene follow action win over its clips', () => {
    const { s, bass, drums } = style();
    let st = withFollow(s, 'mainA', bass, fa('next'));
    st = withFollow(st, 'mainA', null, fa('last'));
    const ctx = followContext(st, BAR);
    const g = new ClipGrid();
    g.launchScene('mainA', { [bass]: 'mainA', [drums]: 'mainA' }, null);
    g.launch(bass, 'mainC', BAR * 2);
    g.follow(BAR * 2 + 1, BAR * 2, ctx);
    // The scene's Last (Main C) takes every column over; drums have no Main C clip, so they stop.
    expect(g.queuedScene()).toBe('mainC');
    expect(g.queued(bass)).toEqual({ at: BAR * 2, section: 'mainC' });
    expect(g.queued(drums)).toEqual({ at: BAR * 2, section: null });
  });

  it('keeps the play position with Legato', () => {
    const { s, bass, drums } = style();
    const ctx = followContext(withFollow(s, 'mainC', bass, fa('first', { bars: 3, legato: true })), BAR);
    const g = new ClipGrid();
    g.launch(bass, 'mainC', null);
    g.launch(drums, 'mainA', null);
    run(g, ctx, [bass, drums], 4);
    // Main A picks up at bar 3 of the run, as if it had played from bar 0: its second bar.
    expect(g.playing(bass)).toEqual({ section: 'mainA', start: 0 });
  });

  it('stops every column with a scene Stop, and plays a scene again', () => {
    const { s, bass, drums } = style();
    const ctx = followContext(withFollow(s, 'mainB', null, fa('stop', { bars: 2 })), BAR);
    const g = new ClipGrid();
    g.launchScene('mainB', { [bass]: 'mainB', [drums]: 'mainB' }, null);
    run(g, ctx, [bass, drums], 3);
    expect(g.playing(bass)).toBeNull();
    expect(g.playing(drums)).toBeNull();
    // Stopped: nothing more happens.
    expect(g.sceneFollowAt(ctx)).toBeNull();

    const again = followContext(withFollow(s, 'mainB', null, fa('again')), BAR);
    const h = new ClipGrid();
    h.launchScene('mainB', { [bass]: 'mainB', [drums]: 'mainB' }, null);
    run(h, again, [bass, drums], 3);
    expect(h.scene).toBe('mainB');
    expect(h.sceneFollowAt(again)).toBe(BAR * 3);
  });

  it('records the clips the follow actions played into the song', () => {
    const { s, bass, drums } = style();
    // Main A → Main B → Main A … in the bass; the drums stay on Main A.
    let st = withFollow(s, 'mainA', bass, fa('next'));
    st = withFollow(st, 'mainB', bass, fa('previous'));
    const ctx = followContext(st, BAR);
    const g = new ClipGrid();
    const ids = st.tracks.map((t) => t.id);
    g.launchScene('mainA', Object.fromEntries(ids.map((id) => [id, id === bass || id === drums ? 'mainA' : null])), null);
    g.startRecording();
    run(g, ctx, ids, 6);
    const snaps = g.stopRecording();
    expect(snaps.map((b) => b.clips[bass]?.section)).toEqual(['mainA', 'mainA', 'mainB', 'mainA', 'mainA', 'mainB']);
    expect(snaps.map((b) => b.clips[drums]?.phase)).toEqual([0, 1, 0, 1, 0, 1]);
    const parts = snapsToParts(st, snaps);
    expect(parts.reduce((n, p) => n + p.bars, 0)).toBe(6);
    expect(parts.some((p) => p.lanes?.[bass] && 'section' in p.lanes[bass]! && p.lanes[bass]!.section === 'mainB')).toBe(true);
  });

  it('is deterministic with a seeded random', () => {
    const { s, bass, drums } = style();
    const ctx = followContext(withFollow(s, 'mainA', bass, fa('any', { bars: 1 })), BAR);
    const play = () => {
      const g = new ClipGrid();
      g.rand = seeded('grid');
      g.launch(bass, 'mainA', null);
      g.launch(drums, 'mainA', null);
      g.startRecording();
      run(g, ctx, [bass, drums], 16);
      return g.stopRecording().map((b) => b.clips[bass]?.section ?? '-');
    };
    expect(play()).toEqual(play());
  });
});

describe('follow actions in the project', () => {
  it('are set and taken away (undo keeps the style before)', () => {
    const { s, bass } = style();
    const st = withFollow(s, 'mainA', bass, fa('next'));
    expect(st.sections.mainA?.clipFollow?.[bass]?.a).toBe('next');
    expect(s.sections.mainA?.clipFollow).toBeUndefined();
    const gone = withFollow(st, 'mainA', bass, null);
    expect(gone.sections.mainA?.clipFollow).toBeUndefined();
  });

  it('are saved and read back, and a project without them reads as before', () => {
    const { s, bass } = style();
    let st = withFollow(s, 'mainA', bass, fa('other', { bars: 4, b: 'stop', chance: 60, legato: true }));
    st = withFollow(st, 'mainB', null, fa('first'));
    const back = readProject(writeProject(st))!;
    expect(back.sections.mainA?.clipFollow?.[bass]).toEqual({ bars: 4, a: 'other', b: 'stop', chance: 60, legato: true });
    expect(back.sections.mainB?.follow).toEqual(fa('first'));
    const old = readProject(writeProject(s))!;
    expect(old.sections.mainA?.follow).toBeUndefined();
    expect(old.sections.mainA?.clipFollow).toBeUndefined();
  });

  it('leave out what is broken in a file', () => {
    expect(cleanFollow({ a: 'jump' })).toBeNull();
    expect(cleanFollow(null)).toBeNull();
    expect(cleanFollow({ a: 'next', bars: -3, chance: 400, b: 'nope' })).toEqual({ bars: 0, a: 'next', b: 'again', chance: 100 });
  });
});
