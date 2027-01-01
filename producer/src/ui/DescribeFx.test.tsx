import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../store/library', () => ({
  listBackups: async () => [],
  saveStyle: vi.fn(async () => {}),
  loadStyle: async () => null,
  listStyles: async () => [],
  onLocalChange: () => () => {},
}));

import { registerCommands } from '../app/commands';
import { DialogHost } from './DialogHost';
import { closeDialog, openDialog, shownDialog } from './dialogs';
import { blankStyle } from '../app/files';
import { closeStyle, getState, openStyle, setUi, undo } from '../store/state';
import { HELP } from '../app/helpKb';
import { learnTarget } from '../play/learnTargets';
import { trackMix } from '../audio/oneKnob';

function open() {
  const s = blankStyle('Fx');
  s.sections.mainA = { bars: 4, notes: {} };
  act(() => openStyle(s));
  return s;
}

describe('the help assistant in the command search', () => {
  beforeEach(() => {
    act(() => closeDialog());
    localStorage.clear();
  });

  it('answers a question with steps, and Enter does it', () => {
    const pump = vi.fn();
    const off = registerCommands([{ id: 'pump', title: 'Sidechain pump on this part', group: 'Make', run: pump }]);
    render(<DialogHost />);
    act(() => openDialog({ kind: 'commands' }));
    const box = screen.getByRole('combobox', { name: 'Search commands' });
    fireEvent.change(box, { target: { value: 'how do I sidechain the bass' } });
    const answer = screen.getByRole('region', { name: 'Answer' });
    expect(answer.textContent).toContain('Sidechain a part to the kick');
    expect(answer.querySelectorAll('li').length).toBeGreaterThanOrEqual(2);
    // The answer's command is first in the list: Enter does it.
    expect(screen.getAllByRole('option')[0]!.textContent).toContain('Sidechain pump on this part');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(pump).toHaveBeenCalledTimes(1);
    expect(shownDialog()).toBeNull();
    off();
  });

  it('"Do it" runs the command; a command name alone shows no answer', () => {
    const mixer = vi.fn();
    const off = registerCommands([
      { id: 'mastering', title: 'Mastering', group: 'Make', run: mixer },
      { id: 'mixer', title: 'Mixer', group: 'Make', run: () => {} },
    ]);
    render(<DialogHost />);
    act(() => openDialog({ kind: 'commands' }));
    const box = screen.getByRole('combobox');
    fireEvent.change(box, { target: { value: 'mixer' } });
    expect(screen.queryByRole('region', { name: 'Answer' })).toBeNull();
    fireEvent.change(box, { target: { value: 'make my song louder for spotify' } });
    fireEvent.click(screen.getByRole('button', { name: 'Do it' }));
    expect(mixer).toHaveBeenCalledTimes(1);
    off();
  });

  it('Ask mode offers questions to try', () => {
    render(<DialogHost />);
    act(() => openDialog({ kind: 'commands', ask: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Make the kick punchier' }));
    expect(screen.getByRole('region', { name: 'Answer' }).textContent).toContain('punchier');
  });

  it('every command an answer names is one the app has', async () => {
    open();
    const { appCommands } = await import('./appCommands');
    const ids = new Set(appCommands().map((c) => c.id));
    for (const e of HELP) if (e.command) expect(ids.has(e.command), `${e.id}: ${e.command}`).toBe(true);
    act(() => closeStyle());
  });
});

describe('Describe an effect', () => {
  beforeEach(() => act(() => closeDialog()));

  it('puts the chain on the part the words name, as one undo step', () => {
    const s = open();
    const pad = s.tracks.find((t) => t.part === 'pad')!;
    render(<DialogHost />);
    act(() => openDialog({ kind: 'fx-words' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'The sound you want' }), { target: { value: 'dark pumping pad' } });
    expect((screen.getByRole('combobox', { name: 'Put it on' }) as HTMLSelectElement).value).toBe(pad.id);
    const chain = screen.getByRole('list', { name: 'Effect chain' });
    expect(chain.textContent).toContain('Sidechain pump');
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    const after = getState().style!.tracks.find((t) => t.id === pad.id)!;
    expect(after.fx?.duck?.on).toBe(true);
    expect(after.fx?.eq?.on).toBe(true);
    act(() => undo());
    expect(getState().style!.tracks.find((t) => t.id === pad.id)!.fx).toBeUndefined();
    act(() => closeStyle());
  });

  it('Listen puts it on while the words change, and Cancel puts everything back', () => {
    const s = open();
    const bass = s.tracks.find((t) => t.part === 'bass')!;
    act(() => setUi({ track: bass.id }));
    render(<DialogHost />);
    act(() => openDialog({ kind: 'fx-words' }));
    const box = screen.getByRole('textbox', { name: 'The sound you want' });
    fireEvent.change(box, { target: { value: 'crunchy' } });
    fireEvent.click(screen.getByRole('button', { name: 'Listen' }));
    expect(getState().style!.tracks.find((t) => t.id === bass.id)!.fx?.drive?.on).toBe(true);
    // New words while listening: the old chain goes, the new one is heard.
    fireEvent.change(box, { target: { value: 'huge reverb' } });
    const now = getState().style!.tracks.find((t) => t.id === bass.id)!;
    expect(now.fx?.drive).toBeUndefined();
    expect(now.reverb).toBeGreaterThan(bass.reverb);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const back = getState().style!.tracks.find((t) => t.id === bass.id)!;
    expect(back.fx).toBeUndefined();
    expect(back.reverb).toBe(bass.reverb);
    expect(getState().canUndo).toBe(false);
    act(() => closeStyle());
  });

  it('on the master: EQ, glue and multiband', () => {
    open();
    render(<DialogHost />);
    act(() => openDialog({ kind: 'fx-words', target: 'master' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'The sound you want' }), { target: { value: 'bright punchy glue with reverb' } });
    expect(screen.getByText(/The master has no reverb/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    const m = getState().style!.mixer?.master;
    expect(m?.eq?.highGain).toBeGreaterThan(0);
    expect(m?.glue?.on).toBe(true);
    act(() => closeStyle());
  });
});

describe('One Knob effects and MIDI learn', () => {
  it('a part’s One Knob can be driven from a MIDI knob, and is heard', () => {
    const s = open();
    const lead = s.tracks.find((t) => t.part === 'phrase1')!;
    const target = learnTarget('knob.phrase1.space')!;
    expect(target.name).toMatch(/ Space$/);
    expect(target.kind).toBe('knob');
    act(() => target.set(0.7));
    const t = getState().style!.tracks.find((x) => x.id === lead.id)!;
    expect(t.fx?.knobs?.space).toBe(0.7);
    expect(target.get?.()).toBe(0.7);
    expect(trackMix(t).reverb).toBeGreaterThan(t.reverb);
    expect(learnTarget('knob.phrase1.nope')).toBeNull();
    act(() => closeStyle());
  });
});
