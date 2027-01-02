import { describe, expect, it } from 'vitest';
import {
  allCommands,
  commandForKey,
  formatKeys,
  keyLabels,
  matchesKeys,
  parseKeys,
  registerCommands,
  scoreCommand,
  searchCommands,
  type Command,
  type KeyLike,
} from './commands';
import { request, takeRequest, onRequest } from './requests';

const key = (code: string, more: Partial<KeyLike> = {}): KeyLike => ({
  key: '',
  code,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...more,
});

describe('shortcuts', () => {
  it('reads a shortcut into its keys', () => {
    expect(parseKeys('Mod+Shift+Z')).toEqual({ mod: true, shift: true, alt: false, key: 'KeyZ' });
    expect(parseKeys('Alt+1')).toEqual({ mod: false, shift: false, alt: true, key: 'Digit1' });
    expect(parseKeys('Space').key).toBe('Space');
    expect(parseKeys('[').key).toBe('BracketLeft');
    expect(parseKeys('Shift+=').key).toBe('Equal');
    expect(parseKeys('?').key).toBe('?');
  });

  it('matches Ctrl on Windows and Cmd on a Mac, and nothing with extra keys held', () => {
    expect(matchesKeys(key('KeyK', { ctrlKey: true }), 'Mod+K')).toBe(true);
    expect(matchesKeys(key('KeyK', { metaKey: true }), 'Mod+K')).toBe(true);
    expect(matchesKeys(key('KeyK'), 'Mod+K')).toBe(false);
    expect(matchesKeys(key('KeyK', { ctrlKey: true, shiftKey: true }), 'Mod+K')).toBe(false);
    expect(matchesKeys(key('KeyZ', { ctrlKey: true, shiftKey: true }), 'Mod+Shift+Z')).toBe(true);
    expect(matchesKeys(key('Digit1', { altKey: true }), 'Alt+1')).toBe(true);
    expect(matchesKeys(key('Digit1'), 'Alt+1')).toBe(false);
  });

  it('matches ? by the character typed, whatever the keyboard layout', () => {
    expect(matchesKeys({ ...key('Slash', { shiftKey: true }), key: '?' }, '?')).toBe(true);
    expect(matchesKeys({ ...key('Minus', { shiftKey: true }), key: '?' }, '?')).toBe(true);
    expect(matchesKeys({ ...key('Slash'), key: '/' }, '?')).toBe(false);
  });

  it('shows Ctrl on Windows and ⌘ on a Mac', () => {
    expect(formatKeys('Mod+Shift+S', false)).toBe('Ctrl+Shift+S');
    expect(formatKeys('Mod+Shift+S', true)).toBe('⌘⇧S');
    expect(keyLabels('Alt+Up', false)).toEqual(['Alt', '↑']);
    expect(keyLabels('-', false)).toEqual(['−']);
  });

  it('runs bound commands only, and only the ones for text boxes while typing', () => {
    const list: Command[] = [
      { id: 'a', title: 'A', group: 'G', keys: ['Mod+K'], inFields: true, run: () => {} },
      { id: 'b', title: 'B', group: 'G', keys: ['Space'], run: () => {} },
      { id: 'c', title: 'C', group: 'G', keys: ['Mod+D'], bind: false, run: () => {} },
    ];
    expect(commandForKey(list, key('KeyK', { ctrlKey: true }), true)?.id).toBe('a');
    expect(commandForKey(list, key('Space'), false)?.id).toBe('b');
    expect(commandForKey(list, key('Space'), true)).toBeNull();
    expect(commandForKey(list, key('KeyD', { ctrlKey: true }), false)).toBeNull();
  });

  it('gives no two app commands the same shortcut', async () => {
    // The app's own list, as the search and the key handler see it (no style open: every command is listed).
    const { appCommands } = await import('../ui/appCommands');
    const seen = new Map<string, string>();
    for (const c of appCommands()) {
      if (c.bind === false) continue;
      for (const k of c.keys ?? []) {
        const p = JSON.stringify(parseKeys(k));
        expect(seen.get(p), `${k} is on ${seen.get(p)} and ${c.id}`).toBeUndefined();
        seen.set(p, c.id);
      }
    }
    // None of them is a plain letter the computer keys play notes on.
    for (const c of appCommands())
      for (const k of c.keys ?? []) {
        const p = parseKeys(k);
        if (c.bind !== false && !p.mod && !p.alt && !p.shift) expect(/^Key[AWSEDFTGYHUJKOLPZX]$/.test(p.key), k).toBe(false);
      }
  });
});

describe('the mixing, resampling and editor commands', () => {
  it('lists mastering (and each preset), reference, resample, note repeat, roll, glide and layers', async () => {
    const { appCommands } = await import('../ui/appCommands');
    const { MASTERING_PRESETS } = await import('../audio/mastering/mastering');
    const ids = appCommands().map((c) => c.id);
    for (const id of [
      'mastering',
      'reference',
      'resample-part',
      'resample-mix',
      'resample-song',
      'note-repeat',
      'roll-panel',
      'glide-panel',
      'key-layers',
      'sampler',
      'loops',
      'fx',
    ])
      expect(ids, id).toContain(id);
    for (const p of MASTERING_PRESETS) expect(ids).toContain(`master-${p.id}`);
    const list = appCommands();
    expect(searchCommands(list, 'master')[0]!.id).toBe('mastering');
    expect(searchCommands(list, 'bounce').map((c) => c.id)).toContain('resample-part');
    expect(searchCommands(list, '808 slide')[0]!.id).toBe('glide-panel');
  });

  it('lists capture, FX pads, note tools, ghost notes and reroll, found by their everyday words', async () => {
    const { appCommands } = await import('../ui/appCommands');
    const list = appCommands();
    const ids = list.map((c) => c.id);
    for (const id of ['capture', 'fx-pads', 'fx-off', 'note-tools', 'ghost-notes', 'reroll']) expect(ids, id).toContain(id);
    expect(list.find((c) => c.id === 'capture')!.keys).toEqual(['Alt+C']);
    expect(searchCommands(list, 'stutter')[0]!.id).toBe('fx-pads');
    expect(searchCommands(list, 'legato').map((c) => c.id)).toContain('note-tools');
    expect(searchCommands(list, 'ghost')[0]!.id).toBe('ghost-notes');
    expect(searchCommands(list, 'reroll')[0]!.id).toBe('reroll');
  });

  it('turns note repeat on and off', async () => {
    const { appCommands } = await import('../ui/appCommands');
    const { repeatSettings } = await import('../play/noteRepeat');
    const cmd = appCommands().find((c) => c.id === 'note-repeat')!;
    const was = repeatSettings().on;
    cmd.run!();
    expect(repeatSettings().on).toBe(!was);
    cmd.run!();
    expect(repeatSettings().on).toBe(was);
  });
});

describe('the command search', () => {
  const list: Command[] = [
    { id: 'mixer', title: 'Mixer', group: 'Make', words: 'mix volume pan eq', run: () => {} },
    { id: 'sampler', title: 'Sampler', group: 'Sounds and tools', words: 'sample slice', run: () => {} },
    { id: 'loops', title: 'Loops & FX library', group: 'Sounds and tools', run: () => {} },
    { id: 'wav', title: 'Save as a sound file (.wav)', group: 'Files', words: 'export', run: () => {} },
    { id: 'off', title: 'Undo', group: 'Edit', enabled: () => false, run: () => {} },
    { id: 'ref', title: 'Octave down', group: 'Playing notes', keys: ['Z'], bind: false },
  ];

  it('finds by the start of the name, a word in it, or words it is known by', () => {
    expect(searchCommands(list, 'mix')[0]!.id).toBe('mixer');
    expect(searchCommands(list, 'fx')[0]!.id).toBe('loops');
    expect(searchCommands(list, 'export')[0]!.id).toBe('wav');
    expect(searchCommands(list, 'volume')[0]!.id).toBe('mixer');
    expect(searchCommands(list, 'slice')[0]!.id).toBe('sampler');
  });

  it('finds by first letters, needs every word, and ranks what can run first', () => {
    expect(searchCommands(list, 'lfl').map((c) => c.id)).toContain('loops');
    expect(searchCommands(list, 'save wav').map((c) => c.id)).toEqual(['wav']);
    expect(searchCommands(list, 'save banana')).toEqual([]);
    expect(scoreCommand(list[0]!, 'zzz')).toBe(0);
  });

  it('lists every command that can be run when nothing is typed, by group, without reference keys', () => {
    const all = searchCommands(list, '', ['Edit', 'Make', 'Sounds and tools', 'Files']);
    expect(all.map((c) => c.id)).toEqual(['off', 'mixer', 'sampler', 'loops', 'wav']);
  });

  it('keeps the latest registration of a command and forgets it when its screen closes', () => {
    const off1 = registerCommands([{ id: 'x-test', title: 'One', group: 'G', run: () => {} }]);
    const off2 = registerCommands(() => [{ id: 'x-test', title: 'Two', group: 'G', run: () => {} }]);
    expect(allCommands().find((c) => c.id === 'x-test')?.title).toBe('Two');
    off2();
    expect(allCommands().find((c) => c.id === 'x-test')?.title).toBe('One');
    off1();
    expect(allCommands().some((c) => c.id === 'x-test')).toBe(false);
  });
});

describe('requests to a screen', () => {
  it('wait for the screen and are taken once', () => {
    request('test:a');
    expect(takeRequest('test:a')).toBe(true);
    expect(takeRequest('test:a')).toBe(false);
  });

  it('reach a screen that is showing at once', () => {
    let n = 0;
    const off = onRequest('test:b', () => {
      if (takeRequest('test:b')) n++;
    });
    request('test:b');
    request('test:b');
    expect(n).toBe(2);
    off();
  });
});

describe('reference keys', () => {
  it('give way to the same command ready to run, whichever was added first', () => {
    const run = () => {};
    const a = registerCommands([{ id: 'x-ref', title: 'Live', group: 'G', keys: ['Q'], bind: false, run }]);
    const b = registerCommands([{ id: 'x-ref', title: 'Listed', group: 'G', keys: ['Q'], bind: false }]);
    expect(allCommands().find((c) => c.id === 'x-ref')?.title).toBe('Live');
    a();
    expect(allCommands().find((c) => c.id === 'x-ref')?.title).toBe('Listed');
    b();
  });
});

describe('the metronome command', () => {
  it('turns the metronome on or off and says so (its button is not on every screen)', async () => {
    const { appCommands } = await import('../ui/appCommands');
    const { getState } = await import('../store/state');
    const was = getState().ui.metronome;
    appCommands()
      .find((c) => c.id === 'metronome')!
      .run!();
    expect(getState().ui.metronome).toBe(!was);
    expect(getState().ui.toast).toBe(was ? 'Metronome while recording: off.' : 'Metronome while recording: on.');
  });
});
