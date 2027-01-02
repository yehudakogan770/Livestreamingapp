// The app's own commands: screens, playing, editing, every dialog and tool,
// saving out, and the library's. Screens add their own (the note editor's
// zoom, Song's "Add part") while they show. Listed in the command search and
// on the shortcuts sheet; the shortcuts are run by one key handler (App.tsx).

import { SHAPER_PRESETS, shaperOf, withShaperPreset } from '../audio/shaper/settings';
import type { Command } from '../app/commands';
import { SECTIONS, liveSetupOf, newId, type MultibandFx, type SectionId, type Style, type TransientFx } from '../model';
import {
  addSection,
  change,
  closeStyle,
  getState,
  openStyle,
  redo,
  removeSection,
  setLivePanel,
  setTrack,
  setUi,
  toast,
  undo,
  type Panel,
  type View,
} from '../store/state';
import { saveStyle } from '../store/library';
import { saveVersion } from '../store/history';
import { transport } from '../play/transport';
import { padRepeat, repeatSettings, setRepeat } from '../play/noteRepeat';
import { MASTERING_PRESETS } from '../audio/mastering/mastering';
import { DEFAULT_MULTIBAND, DEFAULT_TRANSIENT, MULTIBAND_PRESETS, TRANSIENT_PRESETS } from '../audio/dynamics/settings';
import { DEFAULT_DUCK, FLAT_EQ, vocoderOf } from '../audio/mixFx';
import { VOCODER_PRESETS } from '../audio/vocoder/settings';
import { request } from '../app/requests';
import { blankStyle, openFile, sectionsOf } from '../app/files';
import { isDesktop } from '../app/platform';
import { exportItems, runExport } from './ExportMenu';
import { openDialog, shownDialog, closeDialog } from './dialogs';
import { startRecording, stopAll } from './TopBar';
import { sectionName } from './sectionNames';
import { openError } from './Library';
import { openCapture } from './Capture';
import { openCaptureAudio } from './CaptureAudio';
import { perfPads } from '../play/perfPads';
import { pads } from '../play/pads';
import { pressPad } from './MultiPads';
import { setSongMode, songMode } from './songMode';
import { jam } from '../play/jam';
import { hasPads, padsOf } from '../app/multiPad';
import { chosenAudioClip } from './WarpControls';
import { chordLooper, sectionReset } from '../play/looper';
import { looperAction, pressLooper } from './Looper';
import { clipGrid } from '../play/clipGrid';
import { PLAYER_NAMES, commitPlayer, newPlayer, playersFor, putGuitarPlayer } from '../app/players';
import { midiMap } from '../play/learnTargets';
import { following, setFollowing } from '../play/follow';
import { midiSupported } from '../play/midiOut';
import { connectMidi } from '../play/input';
import { toggleLearnMode } from './MidiLearn';
import { DEFAULT_SMART, smartKeyName } from '../theory/smartChord';

const hasStyle = () => !!getState().style;
const view = () => getState().ui.view;
const inMake = () => hasStyle() && (view() === 'create' || view() === 'keyboard');

/** Show a screen of the open style (playing stops, as with the screen tabs). */
export function goView(v: View) {
  if (!hasStyle()) return;
  if (getState().ui.view === v) return;
  stopAll();
  transport.loopOne = v === 'create' || v === 'keyboard';
  setUi({ view: v });
}

/** The part chosen in Make. */
function chosenTrack() {
  const { style, ui } = getState();
  return style?.tracks.find((t) => t.id === ui.track);
}

const isDrums = (t: { part: string } | undefined) => !!t && t.part.startsWith('rhythm');

/** The note editor of the chosen part, then ask it for `what` (its Roll panel…). */
function inEditor(what: string) {
  goView('create');
  request('make:tab:edit');
  request(what);
}

/** Make, then ask it for `what` (its Mixer tab, the Humanize dialog…). */
function inMakeScreen(what: string) {
  goView('create');
  request(what);
}

/** The Mix page, then ask it for `what` (a part's Pump, the master's multiband…). */
function inMixer(what: string) {
  inMakeScreen('make:tab:mix');
  request(what);
}

/** The part the Mix page's commands act on (the one chosen, else the first). */
function chosenPart() {
  const { style, ui } = getState();
  return style?.tracks.find((t) => t.id === ui.track) ?? style?.tracks[0];
}

/** The Shaper (drawn, tempo-synced volume shape) on the chosen part, and each of its presets. */
function shaperCommands(): Command[] {
  const put = (preset: string | null) => {
    const t = chosenPart();
    if (!t) return;
    if (preset) setTrack(t.id, { fx: { ...t.fx, shaper: withShaperPreset(t.fx?.shaper, preset) } });
    else if (!t.fx?.shaper?.on) setTrack(t.id, { fx: { ...t.fx, shaper: { ...shaperOf(t.fx?.shaper), on: true } } });
    inMixer('mixer:shaper');
  };
  return [
    {
      id: 'shaper',
      title: 'Shaper on this part',
      group: 'Make',
      words: 'shaper lfo tool shaperbox kickstart volume shape curve draw gate trance chop tremolo pump duck tempo sync mixer effect',
      enabled: hasStyle,
      run: () => put(null),
    },
    // "Stutter" stays the FX pads' beat repeat in the search (the Stutter gate is in the Shaper's preset list).
    ...SHAPER_PRESETS.filter((p) => p.id !== 'stutter').map(
      (p): Command => ({
        id: `shaper-${p.id}`,
        title: `Shaper: ${p.name} on this part`,
        group: 'Make',
        words: `shaper preset volume shape ${p.about.toLowerCase()}`,
        enabled: hasStyle,
        run: () => put(p.id),
      }),
    ),
  ];
}

/** The multiband compressor and transient shaper: on a part (the one chosen) or the master, with their presets. */
function dynamicsCommands(): Command[] {
  const part = (key: 'multiband' | 'transient', fx: MultibandFx | TransientFx | null) => {
    const t = chosenPart();
    if (!t) return;
    if (fx) setTrack(t.id, { fx: { ...t.fx, [key]: fx } });
    else if (!t.fx?.[key]?.on) setTrack(t.id, { fx: { ...t.fx, [key]: { ...(t.fx?.[key] ?? (key === 'multiband' ? DEFAULT_MULTIBAND : DEFAULT_TRANSIENT)), on: true } } });
    inMixer(`mixer:${key}`);
  };
  return [
    {
      id: 'multiband',
      title: 'Multiband compressor (OTT) on this part',
      group: 'Make',
      words: 'ott multiband compressor upward downward squash loud detail three band dynamics mixer effect',
      enabled: hasStyle,
      run: () => part('multiband', null),
    },
    {
      id: 'transient',
      title: 'Transient shaper on this part',
      group: 'Make',
      words: 'transient shaper designer attack sustain punch snap drums mixer effect',
      enabled: hasStyle,
      run: () => part('transient', null),
    },
    ...(['', 'robot-voice', 'talkbox'] as const).map(
      (preset): Command => ({
        id: preset ? `vocoder-${preset}` : 'vocoder',
        title: preset === 'robot-voice' ? 'Vocoder: Robot voice on this part' : preset === 'talkbox' ? 'Talk box on this part' : 'Vocoder on this part',
        group: 'Make',
        words:
          preset === 'robot-voice'
            ? 'vocoder robot robotic voice daft talk synth voice mixer effect'
            : preset === 'talkbox'
              ? 'talk box talkbox vocoder mouth tube funk voice mixer effect'
              : 'vocoder voice carrier modulator robot choir sing synth words mic vocal mixer effect',
        enabled: hasStyle,
        run: () => {
          // Drums chosen: the first part that plays notes (a vocoder needs a synth, a pad or chords to sing with).
          const chosen = chosenPart();
          const t = chosen && isDrums(chosen) ? (getState().style?.tracks.find((x) => !isDrums(x)) ?? chosen) : chosen;
          if (!t) return;
          if (t !== chosen) setUi({ track: t.id });
          const p = VOCODER_PRESETS.find((x) => x.id === preset);
          const cur = vocoderOf(t.fx?.vocoder);
          if (p || !cur.on) setTrack(t.id, { fx: { ...t.fx, vocoder: { ...cur, ...(p?.settings ?? {}), on: true } } });
          inMixer('mixer:vocoder');
        },
      }),
    ),
    {
      id: 'master-multiband',
      title: 'Master multiband compressor',
      group: 'Make',
      words: 'ott multiband compressor master mix bus upward downward',
      enabled: hasStyle,
      run: () => {
        change((s) => {
          const m = s.mixer?.master?.multiband;
          return m?.on ? s : { ...s, mixer: { ...s.mixer, master: { ...s.mixer?.master, multiband: { ...(m ?? DEFAULT_MULTIBAND), on: true } } } };
        });
        inMixer('mixer:master-multiband');
      },
    },
    {
      id: 'pump',
      title: 'Sidechain pump on this part',
      group: 'Make',
      words: 'sidechain side chain pump duck ducking kick compression breathing mixer effect',
      enabled: hasStyle,
      run: () => {
        // Drums chosen: the bass, the part most often pumped (drums would duck from their own kick).
        const chosen = chosenPart();
        const t = chosen && isDrums(chosen) ? (getState().style?.tracks.find((x) => x.part === 'bass') ?? chosen) : chosen;
        if (!t) return;
        if (t !== chosen) {
          setUi({ track: t.id });
          toast(`Pump on ${t.name}: it dips on every kick.`);
        }
        if (!t.fx?.duck?.on) setTrack(t.id, { fx: { ...t.fx, duck: { ...(t.fx?.duck ?? DEFAULT_DUCK), on: true } } });
        inMixer('mixer:duck');
      },
    },
    {
      id: 'eq-part',
      title: 'EQ on this part',
      group: 'Make',
      words: 'eq equalizer low cut high cut filter shelf mud bright mixer effect',
      enabled: hasStyle,
      run: () => {
        const t = chosenPart();
        if (!t) return;
        if (!t.fx?.eq?.on) setTrack(t.id, { fx: { ...t.fx, eq: { ...(t.fx?.eq ?? FLAT_EQ), on: true } } });
        inMixer('mixer:eq');
      },
    },
    {
      id: 'one-knob',
      title: 'One Knob effects on this part',
      group: 'Make',
      words: 'one knob macro punch warmth space pump air lofi lo-fi crush squash quick effects mixer',
      enabled: hasStyle,
      run: () => inMixer('mixer:knobs'),
    },
    {
      id: 'describe-fx',
      title: 'Describe an effect…',
      group: 'Make',
      words: 'describe effect words chain reverb lofi lo-fi shimmer crunchy telephone dreamy wide dark mixer sound like',
      enabled: hasStyle,
      run: () => openDialog({ kind: 'fx-words' }),
    },
    ...MULTIBAND_PRESETS.map(
      (p): Command => ({
        id: `multiband-${p.id}`,
        title: `Multiband: ${p.name} on this part`,
        group: 'Make',
        words: `ott multiband compressor preset ${p.about.toLowerCase()}`,
        enabled: hasStyle,
        run: () => part('multiband', { ...p.settings, on: true }),
      }),
    ),
    ...TRANSIENT_PRESETS.map(
      (p): Command => ({
        id: `transient-${p.id}`,
        title: `Transient shaper: ${p.name} on this part`,
        group: 'Make',
        words: `transient shaper preset drums ${p.about.toLowerCase()}`,
        enabled: hasStyle,
        run: () => part('transient', { ...p.settings, on: true }),
      }),
    ),
  ];
}

/** Play or stop, as the Play button does on the screen shown. */
export function playStop() {
  const { style, ui } = getState();
  if (!style) return;
  if (transport.isPlaying()) {
    stopAll();
    return;
  }
  if (ui.view === 'song') void transport.playSong(0);
  else {
    transport.loopOne = ui.view !== 'live';
    void transport.play(ui.section);
  }
}

/** The sections the style has, in order. */
function existing(s: Style): SectionId[] {
  return SECTIONS.filter((id) => s.sections[id]);
}

function goSection(id: SectionId) {
  const s = getState().style;
  if (!s) return;
  if (view() !== 'create' && view() !== 'keyboard') goView('create');
  setUi({ section: id });
  if (transport.isPlaying() && s.sections[id]) transport.queue(id);
}

function stepSection(by: 1 | -1) {
  const s = getState().style;
  if (!s) return;
  const list = existing(s);
  if (!list.length) return;
  const i = list.indexOf(getState().ui.section);
  const next = i < 0 ? list[0]! : list[(i + by + list.length) % list.length]!;
  goSection(next);
}

function stepPart(by: 1 | -1) {
  const s = getState().style;
  if (!s?.tracks.length) return;
  const i = s.tracks.findIndex((t) => t.id === getState().ui.track);
  const next = s.tracks[(i + by + s.tracks.length) % s.tracks.length]!;
  setUi({ track: next.id });
}

async function start(style: Style) {
  try {
    await saveStyle(style);
  } catch {
    // It still opens; saving tries again with the next change.
  }
  openStyle(style);
}

/** Choose a file and open it as a new style. */
export function pickFile() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.lumbeat,.json,.sty,.prs,.bcs,.sst,.kst,.mid,.midi,.kar';
  input.onchange = async () => {
    const f = input.files?.[0];
    if (!f) return;
    try {
      const res = await openFile(f);
      await start(res.style);
      if (res.notes.length) toast(res.notes[0]!);
    } catch (err) {
      toast(openError(err));
    }
  };
  input.click();
}

async function saveCopy() {
  const s = getState().style;
  if (!s) return;
  const t = Date.now();
  const copy = { ...structuredClone(s), id: newId('s'), name: `${s.name || 'Untitled'} (copy)`, created: t, updated: t };
  try {
    await saveStyle(copy);
    toast(`“${copy.name}” is in your library.`);
  } catch {
    toast('The copy could not be saved.');
  }
}

const PANELS: [Panel, string, string][] = [
  ['keys', 'Piano keys', 'play keyboard notes on screen'],
  ['drums', 'Drum pads', 'pads finger drum kit note repeat'],
  ['guitar', 'Guitar strum', 'strum chords'],
  ['chords', 'Chord buttons', 'chords arranger left hand'],
];

const VIEWS: [View, string, string, string][] = [
  ['create', 'Make', 'Alt+1', 'sections parts editor create'],
  ['keyboard', 'Keyboard (Style Creator)', 'Alt+2', 'psr style creator display'],
  ['song', 'Song', 'Alt+3', 'arrange timeline whole beat'],
  ['live', 'Play live', 'Alt+4', 'stage perform'],
];

/** The Save as items, made again only when the style changes (the commands are read on every key press). */
let exportsFor: { style: Style; items: ReturnType<typeof exportItems> } | null = null;
function exportsOf(style: Style) {
  if (exportsFor?.style !== style) exportsFor = { style, items: exportItems(style) };
  return exportsFor.items;
}

export function appCommands(): Command[] {
  const s = getState().style;
  const list: Command[] = [
    // ---- Search and help
    {
      id: 'commands',
      title: 'Search commands',
      group: 'Search and help',
      words: 'command palette find action',
      keys: ['Mod+K'],
      inFields: true,
      run: () => (shownDialog()?.kind === 'commands' ? closeDialog() : openDialog({ kind: 'commands' })),
    },
    {
      id: 'help',
      title: 'Ask how to do something…',
      group: 'Search and help',
      words: 'help question how assistant guide manual answer steps faq',
      run: () => openDialog({ kind: 'commands', ask: true }),
    },
    {
      id: 'shortcuts',
      title: 'Keyboard shortcuts',
      group: 'Search and help',
      words: 'keys help hotkeys',
      keys: ['?'],
      run: () => openDialog({ kind: 'shortcuts' }),
    },

    // ---- Screens
    ...VIEWS.map(([v, title, key, words]): Command => ({
      id: `view-${v}`,
      title,
      group: 'Screens',
      words: `screen view ${words}`,
      keys: [key],
      enabled: hasStyle,
      run: () => goView(v),
    })),
    {
      id: 'view-library',
      title: 'Library (your styles)',
      group: 'Screens',
      words: 'back home close styles',
      keys: ['Alt+5'],
      enabled: hasStyle,
      run: closeStyle,
    },

    // ---- Play
    { id: 'play', title: 'Play or stop', group: 'Play', words: 'start transport', keys: ['Space'], enabled: hasStyle, run: playStop },
    {
      id: 'record',
      title: 'Record into the chosen part',
      group: 'Play',
      words: 'rec loop recording',
      keys: ['Shift+R'],
      enabled: () => {
        const { style, ui } = getState();
        return !!style && (ui.view === 'create' || ui.view === 'keyboard') && !!ui.track && !!style.sections[ui.section];
      },
      run: () => (getState().ui.rec !== 'off' ? stopAll() : void startRecording()),
    },
    {
      id: 'note-repeat',
      title: 'Note repeat on or off',
      group: 'Play',
      words: 'repeat pads mpc roll hold',
      keys: ['Alt+P'],
      run: () => {
        const on = !repeatSettings().on;
        setRepeat({ on });
        toast(on ? `Note repeat on (${repeatSettings().rate}). Hold a pad or drum key.` : 'Note repeat off.');
      },
    },
    {
      id: 'capture',
      title: 'Capture what I just played…',
      group: 'Play',
      words: 'capture midi take keep played recover retro loop notes',
      keys: ['Alt+C'],
      enabled: hasStyle,
      run: openCapture,
    },
    {
      id: 'capture-audio',
      title: 'Capture audio: keep what I just heard…',
      group: 'Play',
      words: 'capture audio retro retrospective record recover keep heard last minute sound wav bounce take',
      keys: ['Alt+Shift+C'],
      enabled: hasStyle,
      run: openCaptureAudio,
    },
    {
      id: 'fx-pads',
      title: 'FX pads: repeat, sweeps, tape stop, gate, throws',
      group: 'Play',
      words: 'fx pads performance stutter beat repeat filter sweep low-pass high-pass tape stop gate reverb echo throw',
      enabled: hasStyle,
      run: () => (view() === 'live' ? request('live:fx') : inMakeScreen('make:tab:fx')),
    },
    {
      id: 'clip-grid',
      title: 'Clip grid: launch clips and scenes',
      group: 'Play',
      words: 'clip launcher launching session view scenes grid live quantize ableton',
      enabled: hasStyle,
      run: () => {
        goView('live');
        request('live:grid');
      },
    },
    {
      id: 'live-keys',
      title: 'Play live: show or hide the keys',
      group: 'Play',
      words: 'keys keyboard piano hide show put away phone sideways landscape room grid pads',
      enabled: hasStyle,
      run: () => {
        goView('live');
        request('live:keys');
      },
    },
    {
      id: 'clip-grid-follow',
      title: 'Follow actions: what plays after a clip or scene',
      group: 'Play',
      words: 'follow action clip grid scene next previous random chance legato then after bars ableton launcher',
      enabled: hasStyle,
      run: () => {
        goView('live');
        request('live:grid');
        request('live:grid:follow');
      },
    },
    {
      id: 'clip-grid-stop',
      title: 'Stop all clips',
      group: 'Play',
      words: 'clip grid stop every column scenes',
      enabled: () => clipGrid.on && transport.isPlaying(),
      run: () => request('live:grid:stop'),
    },
    {
      id: 'clip-grid-record',
      title: 'Record the clip grid into the song',
      group: 'Play',
      words: 'clip grid record launches arrangement song blocks capture',
      enabled: hasStyle,
      run: () => {
        goView('live');
        request('live:grid');
        request('live:grid:record');
      },
    },
    {
      id: 'fx-off',
      title: 'Turn every FX pad off',
      group: 'Play',
      words: 'fx pads off stop effects',
      enabled: () => perfPads.anyOn(),
      run: () => perfPads.allOff(),
    },
    { id: 'panic', title: 'Stop every sound', group: 'Play', words: 'panic silence all notes off', run: () => (padRepeat.allOff(), transport.silence()) },
    {
      id: 'panic',
      title: 'Stop every sound',
      group: 'Play',
      words: 'panic silence all notes off',
      run: () => (padRepeat.allOff(), pads.stopAll(), perfPads.allOff(), transport.silence()),
    },
    {
      id: 'midi-learn',
      title: midiMap.learnMode ? 'MIDI learn: done' : 'MIDI learn: map a knob, slider or button',
      group: 'Play',
      words: 'midi learn map mapping controller knob slider fader pad button encoder cc assign control surface',
      run: () => toggleLearnMode(),
    },
    {
      id: 'midi-mappings',
      title: 'MIDI mappings…',
      group: 'Play',
      words: 'midi learn mappings controller list remove clear soft takeover encoder relative',
      run: () => openDialog({ kind: 'midi-mappings' }),
    },
    {
      id: 'follow-keyboard',
      title: following() ? "Stop following the keyboard's tempo" : "Follow the keyboard's tempo (MIDI clock in)",
      group: 'Play',
      words: 'follow keyboard midi clock sync slave external tempo start stop song position sx720',
      enabled: () => midiSupported(),
      run: () => {
        const on = !following();
        setFollowing(on);
        if (on) void connectMidi();
        toast(on ? "Following the keyboard's tempo, Start and Stop." : "The tempo is Lumora's own again.");
      },
    },
    {
      id: 'smart-chord',
      title: 'Smart Chord: one finger plays chords in the key',
      group: 'Play',
      words: 'smart chord one finger fingering key diatonic genos easy chords',
      enabled: hasStyle,
      run: () => {
        goView('live');
        setLivePanel({ fingering: 'smart-chord' });
        const s = getState().style;
        const smart = (s && liveSetupOf(s).panel.smartChord) ?? DEFAULT_SMART;
        toast(`Smart Chord in ${smartKeyName(smart)}: change the key and music in the panel's Setup tab.`);
      },
    },
    {
      id: 'practice',
      title: 'Practice chords…',
      group: 'Play',
      words: 'practice learn lesson chords fingering left hand wait for me score',
      enabled: () => !!getState().style && sectionsOf(getState().style!).length > 0,
      run: () => openDialog({ kind: 'practice' }),
    },
    {
      id: 'jam',
      title: jam.state === 'off' ? 'Start a Jam (record playing along)' : 'End the Jam',
      group: 'Play',
      words: 'jam record live take song capture stop',
      enabled: hasStyle,
      run: () => {
        goView('live');
        jam.toggle();
      },
    },
    {
      id: 'chord-looper',
      title: looperAction(),
      group: 'Play',
      words: 'chord looper loop chords left hand free record repeat genos sx720',
      keys: ['Alt+O'],
      enabled: hasStyle,
      run: () => {
        goView('live');
        pressLooper();
      },
    },
    {
      id: 'chord-looper-clear',
      title: 'Chord Looper: clear the loop',
      group: 'Play',
      words: 'chord looper clear forget loop',
      enabled: () => chordLooper.state !== 'off',
      run: () => chordLooper.clear(),
    },
    {
      id: 'section-reset',
      title: 'Section Reset: start the section again from bar 1',
      group: 'Play',
      words: 'section reset restart start over first bar downbeat top',
      keys: ['Alt+B'],
      enabled: () => transport.isPlaying() && !transport.isSong(),
      run: () => void sectionReset(),
    },
    {
      id: 'pads',
      title: 'Multi Pads…',
      group: 'Play',
      words: 'multi pad pads maker phrase one shot repeat chord match .pad yamaha',
      enabled: hasStyle,
      run: () => openDialog({ kind: 'pads' }),
    },
    ...[0, 1, 2, 3].map((i): Command => ({
      id: `pad-${i + 1}`,
      title: `Play Multi Pad ${i + 1}`,
      group: 'Play',
      words: 'multi pad press start stop',
      enabled: () => !!getState().style && !!padsOf(getState().style!).pads[i],
      run: () => pressPad(i),
    })),
    {
      id: 'pads-stop',
      title: 'Stop the Multi Pads',
      group: 'Play',
      words: 'multi pad stop',
      enabled: () => !!getState().style && hasPads(getState().style!.pads),
      run: () => pads.stopAll(),
    },
    {
      id: 'metronome',
      title: getState().ui.metronome ? 'Metronome while recording: turn off' : 'Metronome while recording: turn on',
      group: 'Play',
      words: 'click',
      run: () => {
        const on = !getState().ui.metronome;
        setUi({ metronome: on });
        // Said, as the button may not be on this screen.
        toast(on ? 'Metronome while recording: on.' : 'Metronome while recording: off.');
      },
    },
    {
      id: 'tempo-up',
      title: 'Tempo up by 1',
      group: 'Play',
      words: 'faster bpm',
      enabled: () => (getState().style?.tempo ?? 300) < 300,
      run: () => change((st) => ({ ...st, tempo: Math.min(300, st.tempo + 1) }), 'tempo'),
    },
    {
      id: 'tempo-down',
      title: 'Tempo down by 1',
      group: 'Play',
      words: 'slower bpm',
      enabled: () => (getState().style?.tempo ?? 30) > 30,
      run: () => change((st) => ({ ...st, tempo: Math.max(30, st.tempo - 1) }), 'tempo'),
    },

    // ---- Edit
    { id: 'undo', title: 'Undo', group: 'Edit', keys: ['Mod+Z'], enabled: () => getState().canUndo, run: undo },
    { id: 'redo', title: 'Redo', group: 'Edit', keys: ['Mod+Shift+Z', 'Mod+Y'], enabled: () => getState().canRedo, run: redo },
    {
      id: 'save',
      title: 'Save now and keep this version',
      group: 'Edit',
      words: 'save version snapshot history',
      keys: ['Mod+S'],
      inFields: true,
      enabled: hasStyle,
      run: () => void saveVersion(),
    },
    {
      id: 'history',
      title: 'Version history…',
      group: 'Edit',
      words: 'versions restore earlier undo backup snapshots',
      keys: ['Mod+Shift+H'],
      enabled: hasStyle,
      run: () => openDialog({ kind: 'history' }),
    },
    {
      id: 'rename',
      title: 'Rename this style',
      group: 'Edit',
      words: 'name title',
      enabled: hasStyle,
      run: () => {
        const el = document.querySelector<HTMLInputElement>('.bar__name');
        el?.focus();
        el?.select();
      },
    },
    { id: 'copy-style', title: 'Save a copy of this style', group: 'Edit', words: 'duplicate style copy', enabled: hasStyle, run: () => void saveCopy() },

    // ---- Make
    {
      id: 'prev-section',
      title: 'Previous section',
      group: 'Make',
      words: 'section main fill',
      keys: ['['],
      enabled: () => inMake() && existing(getState().style!).length > 0,
      run: () => stepSection(-1),
    },
    {
      id: 'next-section',
      title: 'Next section',
      group: 'Make',
      words: 'section main fill',
      keys: [']'],
      enabled: () => inMake() && existing(getState().style!).length > 0,
      run: () => stepSection(1),
    },
    { id: 'prev-part', title: 'Previous part', group: 'Make', words: 'track part choose', keys: ['Alt+Up'], enabled: inMake, run: () => stepPart(-1) },
    { id: 'next-part', title: 'Next part', group: 'Make', words: 'track part choose', keys: ['Alt+Down'], enabled: inMake, run: () => stepPart(1) },
    {
      id: 'mixer',
      title: 'Mixer',
      group: 'Make',
      words: 'mix volume pan reverb eq compressor sidechain effects fx faders',
      keys: ['Alt+M'],
      enabled: hasStyle,
      run: () => inMakeScreen('make:tab:mix'),
    },
    ...dynamicsCommands(),
    ...shaperCommands(),
    {
      id: 'editor',
      title: 'Note and drum editor',
      group: 'Make',
      words: 'piano roll edit notes',
      keys: ['Alt+N'],
      enabled: hasStyle,
      run: () => inMakeScreen('make:tab:edit'),
    },
    {
      id: 'mastering',
      title: 'Mastering',
      group: 'Make',
      words: 'master loudness lufs limiter finish loud',
      keys: ['Alt+Shift+M'],
      enabled: hasStyle,
      run: () => (inMakeScreen('make:tab:mix'), request('mixer:mastering')),
    },
    ...MASTERING_PRESETS.map((p): Command => ({
      id: `master-${p.id}`,
      title: `Master: ${p.name}`,
      group: 'Make',
      words: 'mastering preset loudness lufs',
      enabled: hasStyle,
      run: () => {
        inMakeScreen('make:tab:mix');
        request('mixer:mastering');
        request(`mastering:preset:${p.id}`);
      },
    })),
    {
      id: 'balance-mix',
      title: 'Balance my mix',
      group: 'Make',
      words: 'mix assistant auto mixing levels gain staging neutron clear muddy low end headroom',
      enabled: hasStyle,
      run: () => (inMakeScreen('make:tab:mix'), request('mixer:balance')),
    },
    {
      id: 'reference',
      title: 'Compare with a reference track',
      group: 'Make',
      words: 'reference compare a/b loudness master song',
      enabled: hasStyle,
      run: () => (inMakeScreen('make:tab:mix'), request('mixer:reference')),
    },
    {
      id: 'resample-part',
      title: 'Resample the chosen part…',
      group: 'Make',
      words: 'resample bounce render print audio track freeze',
      keys: ['Alt+R'],
      enabled: () => hasStyle() && !!chosenTrack(),
      run: () => openDialog({ kind: 'resample', track: chosenTrack()!.id }),
    },
    {
      id: 'resample-mix',
      title: 'Resample the mix of this section…',
      group: 'Make',
      words: 'resample bounce render print audio whole mix section',
      keys: ['Alt+Shift+R'],
      enabled: hasStyle,
      run: () => openDialog({ kind: 'resample', track: null }),
    },
    {
      id: 'resample-song',
      title: 'Resample the whole song…',
      group: 'Make',
      words: 'resample bounce render print audio whole mix song',
      enabled: () => !!getState().style && sectionsOf(getState().style!).length > 0,
      run: () => openDialog({ kind: 'resample', track: null, section: 'song' }),
    },
    ...(
      [
        ['audio-warp', 'Warp the chosen audio clip on or off', 'warp time stretch follow tempo sync bpm audio clip loop acapella', 'audio:warp'],
        ['audio-tempo', 'Read the chosen audio clip’s tempo', 'detect tempo bpm beat warp markers audio clip', 'audio:tempo'],
        ['audio-up', 'Transpose the chosen audio clip up a semitone', 'transpose pitch shift up key semitone audio clip', 'audio:up'],
        ['audio-down', 'Transpose the chosen audio clip down a semitone', 'transpose pitch shift down key semitone audio clip', 'audio:down'],
        [
          'audio-tune',
          'Tune the chosen audio clip on or off (pitch correction)',
          'tune pitch correction autotune auto-tune vocal key scale in tune melodyne',
          'audio:tune',
        ],
        ['audio-tune-hard', 'Hard-tune the chosen audio clip', 'hard tune robot vocal effect pitch correction snap autotune t-pain', 'audio:tune:hard'],
      ] as const
    ).map(([id, title, words, what]) => ({
      id,
      title,
      group: 'Song',
      words,
      enabled: () => view() === 'song' && chosenAudioClip() !== null,
      run: () => request(what),
    })),
    ...(
      [
        ['audio-notes-melody', 'Convert the chosen audio clip’s melody to notes…', 'audio to midi melody sung hummed whistle vocal lead transcribe pitch notes convert', 'melody'],
        ['audio-notes-chords', 'Convert the chosen audio clip’s chords to notes…', 'audio to midi chords harmony piano pad guitar polyphonic transcribe notes convert', 'chords'],
        ['audio-notes-drums', 'Convert the chosen audio clip’s drums to notes…', 'audio to midi drums beatbox drum loop kick snare hats transcribe notes convert', 'drums'],
      ] as const
    ).map(([id, title, words, mode]) => ({
      id,
      title,
      group: 'Song',
      words,
      enabled: () => view() === 'song' && chosenAudioClip() !== null,
      run: () => {
        const clip = chosenAudioClip();
        if (clip) openDialog({ kind: 'to-notes', clip, mode });
      },
    })),
    {
      id: 'audio-pitch-edit',
      title: 'Edit the chosen audio clip’s pitch note by note…',
      group: 'Song',
      words: 'edit pitch notes melodyne flex pitch newtone vocal tuning correct note by note move note vibrato drift formant',
      enabled: () => view() === 'song' && chosenAudioClip() !== null,
      run: () => {
        const clip = chosenAudioClip();
        if (clip) openDialog({ kind: 'pitch-edit', clip });
      },
    },
    {
      id: 'audio-replace-drums',
      title: 'Replace the chosen audio clip’s drums with a kit…',
      group: 'Song',
      words: 'replace drums drum replacer trigger slate sample replacement swap kick snare hats kit layer blend under loop stem',
      enabled: () => view() === 'song' && chosenAudioClip() !== null,
      run: () => {
        const clip = chosenAudioClip();
        if (clip) openDialog({ kind: 'replace-drums', clip });
      },
    },
    {
      id: 'roll-panel',
      title: 'Drum roll',
      group: 'Make',
      words: 'roll ratchet repeat snare hats fill',
      keys: ['Alt+L'],
      enabled: () => isDrums(chosenTrack()),
      run: () => inEditor('roll:roll'),
    },
    {
      id: 'glide-panel',
      title: 'Glide on the chosen part',
      group: 'Make',
      words: 'glide slide portamento 808 bass legato',
      keys: ['Alt+G'],
      enabled: () => {
        const t = chosenTrack();
        return !!t && !isDrums(t);
      },
      run: () => inEditor('roll:glide'),
    },
    {
      id: 'key-layers',
      title: 'Layer a drum key',
      group: 'Make',
      words: 'layers stack kick clap drum key sound',
      enabled: () => isDrums(chosenTrack()),
      run: () => inEditor('roll:layers'),
    },
    {
      id: 'note-tools',
      title: 'Note tools: chop, legato, strum, flam, randomize…',
      group: 'Make',
      words: 'chop split legato strum flam randomize random velocity timing scale run fill invert reverse flip piano roll helpers',
      enabled: hasStyle,
      run: () => inEditor('roll:tools'),
    },
    {
      id: 'ghost-notes',
      title: 'Ghost notes: show other parts in the editor',
      group: 'Make',
      words: 'ghost notes other parts faint overlay see',
      enabled: hasStyle,
      run: () => inEditor('roll:ghosts'),
    },
    {
      id: 'rhythm-generator',
      title: 'Rhythm generator (Euclidean)…',
      group: 'Make',
      words: 'euclidean euclid bjorklund rhythm generator pattern pulses steps rotate hits polyrhythm',
      enabled: hasStyle,
      run: () => inEditor('roll:rhythm'),
    },
    {
      id: 'chord-shapes',
      title: 'Chord shapes: write voicings from chords…',
      group: 'Make',
      words: 'chord shapes stacks voicings triad seventh open spread stabs supersaw progression generator',
      enabled: () => {
        const t = chosenTrack();
        return !!t && !isDrums(t);
      },
      run: () => inEditor('roll:shapes'),
    },
    {
      id: 'step-order',
      title: 'Step order: reverse, ping-pong, shuffle, random…',
      group: 'Make',
      words: 'playback order direction reverse backwards ping pong pingpong shuffle wander random step sequencer',
      enabled: () => !!chosenTrack(),
      run: () => inEditor('roll:order'),
    },
    {
      id: 'reroll',
      title: 'Keep and reroll parts…',
      group: 'Make',
      words: 'song starter reroll regenerate lock keep parts another take variation shuffle',
      enabled: () => !!getState().style?.starter,
      run: () => openDialog({ kind: 'reroll' }),
    },
    { id: 'step-edit', title: 'Step edit', group: 'Make', words: 'step rec event list', enabled: hasStyle, run: () => inMakeScreen('make:tab:step') },
    ...PANELS.map(([p, title, words]): Command => ({
      id: `panel-${p}`,
      title,
      group: 'Make',
      words,
      enabled: hasStyle,
      run: () => inMakeScreen(`make:panel:${p}`),
    })),
    {
      id: 'sound',
      title: 'Choose a sound for the chosen part…',
      group: 'Make',
      words: 'voice instrument kit patch',
      enabled: () => hasStyle() && !!getState().ui.track,
      run: () => inMakeScreen('make:sound'),
    },
    {
      id: 'mute',
      title: 'Mute or unmute the chosen part',
      group: 'Make',
      words: 'silence part',
      enabled: () => hasStyle() && !!getState().ui.track,
      run: () => {
        const t = getState().style?.tracks.find((x) => x.id === getState().ui.track);
        if (t) setTrack(t.id, { mute: !t.mute });
      },
    },
    {
      id: 'solo',
      title: 'Solo the chosen part (or stop soloing it)',
      group: 'Make',
      words: 'solo part',
      enabled: () => hasStyle() && !!getState().ui.track,
      run: () => {
        const t = getState().style?.tracks.find((x) => x.id === getState().ui.track);
        if (t) setTrack(t.id, { solo: !t.solo });
      },
    },
    ...(
      [
        ['generate', 'Make parts for me…', 'generate auto beat drums bass'],
        ['chords', 'Chord progression…', 'chords progression harmony'],
        ['sections', 'Make sections for me…', 'variations main fill intro ending break'],
        ['humanize', 'Humanize…', 'timing velocity feel loose'],
        ['buildup', 'Build-up…', 'riser snare roll drop sweep'],
        ['vary', 'Vary the drums…', 'variation busier less busy drums'],
      ] as const
    ).map(([id, title, words]): Command => ({
      id: `make-${id}`,
      title,
      group: 'Make',
      words,
      enabled: () => {
        const { style, ui } = getState();
        return !!style && !!style.sections[ui.section];
      },
      run: () => inMakeScreen(`make:${id}`),
    })),
    {
      id: 'players',
      title: 'Session players…',
      group: 'Make',
      words: 'session players drummer bass player keys keyboard synth player logic complex simple soft loud fills xy follow kick',
      keys: ['Alt+Y'],
      enabled: hasStyle,
      run: () => {
        const { ui } = getState();
        openDialog({ kind: 'players', section: ui.section, ...(ui.track ? { track: ui.track } : {}) });
      },
    },
    {
      id: 'guitar-player',
      title: 'Guitar player (Mega Voice strums, picking, power chords)…',
      group: 'Make',
      words:
        'guitar player mega voice strum strumming arpeggio picking power chords funk mutes palm mute dead notes slide hammer harmonics fret noise acoustic electric',
      enabled: () => {
        const t = chosenTrack();
        return !!t && playersFor(t.part).includes('guitar') && !!getState().style?.sections[getState().ui.section];
      },
      run: () => {
        const { style, ui } = getState();
        const t = chosenTrack();
        if (!style || !t) return;
        // A guitar player on the chosen part (unless it has one), then its window.
        if (style.sections[ui.section]?.players?.[t.id]?.kind !== 'guitar') change((s) => putGuitarPlayer(s, ui.section, t.id, newPlayer('guitar', t.part)));
        openDialog({ kind: 'players', section: ui.section, track: t.id });
      },
    },
    {
      id: 'player-commit',
      title: "Commit the session player's notes (the chosen part)",
      group: 'Make',
      words: 'commit player notes edit drummer bass keys synth',
      enabled: () => {
        const { style, ui } = getState();
        return !!style && !!ui.track && !!style.sections[ui.section]?.players?.[ui.track];
      },
      run: () => {
        const { style, ui } = getState();
        const p = ui.track ? style?.sections[ui.section]?.players?.[ui.track] : undefined;
        if (!p || !ui.track) return;
        const id = ui.track;
        change((s) => commitPlayer(s, ui.section, id));
        toast(`The ${PLAYER_NAMES[p.kind].toLowerCase()}'s notes are yours to edit.`);
      },
    },
    {
      id: 'start-section',
      title: 'Start this section (empty)',
      group: 'Make',
      words: 'new section add',
      enabled: () => {
        const { style, ui } = getState();
        return !!style && !style.sections[ui.section];
      },
      run: () => {
        const id = getState().ui.section;
        goView('create');
        addSection(id, id.startsWith('fill') || id === 'break' ? 1 : id.startsWith('main') ? 4 : 2);
      },
    },
    {
      id: 'remove-section',
      title: 'Remove this section',
      group: 'Make',
      words: 'delete section',
      enabled: () => {
        const { style, ui } = getState();
        return !!style && !!style.sections[ui.section];
      },
      run: () => {
        const id = getState().ui.section;
        stopAll();
        removeSection(id);
        toast(`${sectionName(id)} removed. Undo brings it back.`);
      },
    },

    // ---- Song
    {
      id: 'song-add',
      title: 'Add a part to the song',
      group: 'Song',
      words: 'song arrange add section part',
      enabled: () => !!getState().style && sectionsOf(getState().style!).length > 0,
      run: () => (goView('song'), request('song:add')),
    },
    {
      id: 'song-clips',
      title: songMode() === 'clips' ? 'Song as a timeline' : 'Song as clips (pattern chains)',
      group: 'Song',
      words: 'clips timeline view pattern chain switch',
      enabled: hasStyle,
      run: () => {
        goView('song');
        setSongMode(songMode() === 'clips' ? 'timeline' : 'clips');
      },
    },
    {
      id: 'song-template',
      title: 'Song template…',
      group: 'Song',
      words: 'template arrangement layout intro build drop break outro edm',
      enabled: () => !!getState().style && sectionsOf(getState().style!).length > 0,
      run: () => {
        goView('song');
        setSongMode('clips');
        request('clips:template');
      },
    },
    {
      id: 'song-play',
      title: 'Play the song from the start',
      group: 'Song',
      words: 'song play whole',
      enabled: () => !!getState().style && sectionsOf(getState().style!).length > 0,
      run: () => {
        goView('song');
        void transport.playSong(0);
      },
    },

    // ---- Sounds and tools
    {
      id: 'sampler',
      title: 'Sampler',
      group: 'Sounds and tools',
      words: 'sample slice record chop mpc time stretch fit bars tempo',
      run: () => openDialog({ kind: 'sampler' }),
    },
    {
      id: 'loops',
      title: 'Loops & FX library',
      group: 'Sounds and tools',
      words: 'loops library browse midi note loops',
      run: () => openDialog({ kind: 'loops', tab: 'loops' }),
    },
    {
      id: 'audio-loops',
      title: 'Audio loops and one-shots',
      group: 'Sounds and tools',
      words: 'audio loops samples sample pack one-shots one shots drum loop top loop vocal chop vox 808 kick snare clap hat impact riser wav splice warp',
      run: () => openDialog({ kind: 'loops', tab: 'audio' }),
    },
    {
      id: 'fx',
      title: 'EDM FX: risers, impacts, sweeps',
      group: 'Sounds and tools',
      words: 'fx riser impact downlifter sweep',
      run: () => openDialog({ kind: 'loops', tab: 'fx' }),
    },
    { id: 'designer', title: 'Sound Designer', group: 'Sounds and tools', words: 'synth make sound patch', run: () => openDialog({ kind: 'designer' }) },
    {
      id: 'granular',
      title: 'Granular sound (Sound Designer)',
      group: 'Sounds and tools',
      words: 'granular grains granulator texture atmosphere freeze scan spray grain cloud pigments',
      run: () => openDialog({ kind: 'designer', start: 'g-glass-cloud' }),
    },
    {
      id: 'import',
      title: 'Import purchased sounds and styles',
      group: 'Sounds and tools',
      words: 'import sf2 sounds expansion',
      run: () => openDialog({ kind: 'import' }),
    },
    { id: 'my-sounds', title: 'My sounds', group: 'Sounds and tools', words: 'imported sounds manage', run: () => openDialog({ kind: 'my-sounds' }) },
    ...(isDesktop
      ? []
      : [
          {
            id: 'offline',
            title: 'Keep all sounds for offline',
            group: 'Sounds and tools',
            words: 'download offline',
            run: () => openDialog({ kind: 'offline' }),
          },
        ]),
    { id: 'voices', title: 'Voices on my keyboard', group: 'Sounds and tools', words: 'psr voices keyboard list', run: () => openDialog({ kind: 'voices' }) },
    {
      id: 'more',
      title: 'More settings',
      group: 'Sounds and tools',
      words: 'settings midi out keyboard menu',
      enabled: hasStyle,
      run: () => request('topbar:more'),
    },

    // ---- Files
    {
      id: 'save-as',
      title: 'Save as…',
      group: 'Files',
      words: 'export file download',
      keys: ['Mod+Shift+S'],
      inFields: true,
      enabled: hasStyle,
      run: () => request('topbar:export'),
    },
    ...(s
      ? exportsOf(s).map((item): Command => ({
          id: `export-${item.id}`,
          title: item.command,
          group: 'Files',
          words: `export save file ${item.label}`,
          enabled: () => {
            const st = getState().style;
            return !!st && (!item.needsNotes || sectionsOf(st).length > 0);
          },
          run: () => {
            const st = getState().style;
            const fresh = st && exportItems(st).find((x) => x.id === item.id);
            if (fresh) void runExport(fresh);
          },
        }))
      : []),
    {
      id: 'sheet-music',
      title: 'Sheet music…',
      group: 'Files',
      words: 'notation score staff notes lead sheet print read chords treble bass drum',
      enabled: hasStyle,
      run: () => openDialog({ kind: 'sheet', section: getState().ui.section }),
    },
    {
      id: 'sheet-print',
      title: 'Print sheet music or save it as a PDF…',
      group: 'Files',
      words: 'sheet music notation score print pdf paper',
      enabled: hasStyle,
      run: () => {
        if (shownDialog()?.kind !== 'sheet') openDialog({ kind: 'sheet', section: getState().ui.section });
        request('sheet:print');
      },
    },
    {
      id: 'sheet-musicxml',
      title: 'Save sheet music as MusicXML',
      group: 'Files',
      words: 'sheet music notation score musicxml musescore sibelius finale dorico export',
      enabled: hasStyle,
      run: () => {
        if (shownDialog()?.kind !== 'sheet') openDialog({ kind: 'sheet', section: getState().ui.section });
        request('sheet:musicxml');
      },
    },
    {
      id: 'save-template',
      title: 'Save as template…',
      group: 'Files',
      words: 'template keep layout',
      enabled: hasStyle,
      run: () => openDialog({ kind: 'save-template' }),
    },

    // ---- Library
    {
      id: 'new-template',
      title: 'New from a template…',
      group: 'Library',
      words: 'template house future bass dubstep trap techno edm start',
      run: () => openDialog({ kind: 'templates' }),
    },
    { id: 'new-empty', title: 'New empty style', group: 'Library', words: 'new blank start', run: () => void start(blankStyle()) },
    { id: 'describe', title: 'Describe a beat…', group: 'Library', words: 'words make beat ai', run: () => openDialog({ kind: 'describe' }) },
    { id: 'from-song', title: 'Make a beat from a song…', group: 'Library', words: 'song audio analyze match', run: () => openDialog({ kind: 'from-song' }) },
    {
      id: 'split-stems',
      title: 'Split stems…',
      group: 'Library',
      words: 'stem splitter separate drums bass remix sample song audio',
      run: () => openDialog({ kind: 'stems' }),
    },
    { id: 'open-file', title: 'Open a file…', group: 'Library', words: 'open import sty midi lumbeat kst ketron', run: pickFile },
    {
      id: 'open-ketron',
      title: 'Open a Ketron style (.kst)…',
      group: 'Library',
      words: 'ketron kst audya sd event import convert style yamaha',
      run: pickFile,
    },
    {
      id: 'midi-song',
      title: 'MIDI song to style…',
      group: 'Library',
      words: 'midi song to style convert .mid sections main fill intro ending channels yamaha',
      run: () => openDialog({ kind: 'midi-song' }),
    },
    {
      id: 'library-history',
      title: 'Version history of this style…',
      group: 'Library',
      words: 'versions',
      enabled: hasStyle,
      run: () => openDialog({ kind: 'history' }),
      searchable: false,
    },

    // ---- The note editor's keys, for the sheet (the editor adds these, ready to run, while it shows)
    ...(
      [
        ['roll-all', 'Select all notes', 'Mod+A'],
        ['roll-copy', 'Copy the chosen notes', 'Mod+C'],
        ['roll-cut', 'Cut the chosen notes', 'Mod+X'],
        ['roll-paste', 'Paste notes', 'Mod+V'],
        ['roll-duplicate', 'Duplicate the chosen notes', 'Mod+D'],
        ['roll-delete', 'Delete the chosen notes', 'Delete'],
        ['roll-up', 'Chosen notes up (Shift: an octave)', 'Up'],
        ['roll-down', 'Chosen notes down (Shift: an octave)', 'Down'],
        ['roll-earlier', 'Chosen notes earlier (Shift: a beat)', 'Left'],
        ['roll-later', 'Chosen notes later (Shift: a beat)', 'Right'],
        ['roll-quantize', 'Quantize the chosen notes', 'Q'],
        ['roll-zoom-in', 'Zoom in (fewer bars)', '='],
        ['roll-zoom-out', 'Zoom out (more bars)', '-'],
        ['roll-taller', 'Taller rows', 'Shift+='],
        ['roll-shorter', 'Shorter rows', 'Shift+-'],
      ] as const
    ).map(([id, title, k]): Command => ({ id, title, group: 'Note editor', keys: [k], bind: false })),

    // ---- Playing notes (keys for reference: play.ts handles them)
    { id: 'keys-notes', title: 'Play notes (white keys A to ;, black keys W E T Y U O P)', group: 'Playing notes', keyText: 'A–;' },
    { id: 'keys-octave-down', title: 'Octave down', group: 'Playing notes', keys: ['Z'], bind: false },
    { id: 'keys-octave-up', title: 'Octave up', group: 'Playing notes', keys: ['X'], bind: false },
    { id: 'keys-close', title: 'Close a dialog or menu', group: 'Playing notes', keys: ['Esc'], bind: false },
  ];

  // Each section and part by name ("Main B", "Bass").
  if (s) {
    for (const id of SECTIONS)
      if (s.sections[id]) list.push({ id: `section-${id}`, title: `Go to ${sectionName(id)}`, group: 'Make', words: 'section', run: () => goSection(id) });
    for (const t of s.tracks)
      list.push({
        id: `part-${t.id}`,
        title: `Edit the ${t.name} part`,
        group: 'Make',
        words: `part track ${t.part}`,
        run: () => {
          if (view() !== 'create' && view() !== 'keyboard') goView('create');
          setUi({ track: t.id });
        },
      });
  }
  return list;
}
