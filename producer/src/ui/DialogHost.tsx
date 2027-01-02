// Shows the app-wide dialog that is open (dialogs.ts), on every screen.

import { closeDialog, useAppDialog } from './dialogs';
import { CommandSearch, ShortcutsSheet } from './CommandSearch';
import { History } from './History';
import { SaveTemplate, Templates } from './Templates';
import { OpenSampler } from './SamplerLazy';
import { OpenLoopLibrary } from './LoopLibraryLazy';
import { OpenSoundDesigner } from './SoundDesignerLazy';
import { ImportSounds } from './ImportSounds';
import { OfflineSoundsDialog } from './OfflineSounds';
import { KeyboardVoicesDialog } from './KeyboardVoices';
import { MatchSong } from './MatchSong';
import { SplitStems } from './SplitStems';
import { ToNotes } from './ToNotes';
import { ReplaceDrums } from './ReplaceDrums';
import { PitchEditor } from './PitchEditor';
import { Describe } from './Describe';
import { Resample } from './Resample';
import { MultiPads } from './MultiPads';
import { Practice } from './Practice';
import { saveStyle } from '../store/library';
import { openStyle } from '../store/state';
import { CaptureDialog } from './Capture';
import { CaptureAudioDialog } from './CaptureAudio';
import { RerollDialog } from './Reroll';
import { openDialog } from './dialogs';
import { Players } from './Players';
import { MidiSong } from './MidiSong';
import { SheetMusic } from './Sheet';
import { MidiMappings } from './MidiLearn';
import { DescribeFx } from './DescribeFx';

export function DialogHost() {
  const d = useAppDialog();
  if (!d) return null;
  // Closes this dialog only (not one opened after it, when it closes itself after a render).
  const close = () => closeDialog(d);
  switch (d.kind) {
    case 'commands':
      return <CommandSearch key={d.ask ? 'ask' : 'search'} ask={d.ask} />;
    case 'fx-words':
      return <DescribeFx target={d.target} onClose={close} />;
    case 'shortcuts':
      return <ShortcutsSheet />;
    case 'history':
      return <History styleId={d.styleId} name={d.name} onClose={close} />;
    case 'templates':
      return <Templates onClose={close} />;
    case 'save-template':
      return <SaveTemplate onClose={close} />;
    case 'sampler':
      return <OpenSampler onClose={close} />;
    case 'loops':
      return <OpenLoopLibrary tab={d.tab} onClose={close} />;
    case 'designer':
      return <OpenSoundDesigner start={d.start} onClose={close} />;
    case 'import':
      return <ImportSounds onClose={close} />;
    case 'my-sounds':
      return <ImportSounds startTab="mine" onClose={close} />;
    case 'offline':
      return <OfflineSoundsDialog onClose={close} />;
    case 'voices':
      return <KeyboardVoicesDialog onClose={close} />;
    case 'from-song':
      return <MatchSong onClose={close} />;
    case 'stems':
      return <SplitStems from={d.from} onClose={close} />;
    case 'to-notes':
      return <ToNotes clipId={d.clip} mode={d.mode} onClose={close} />;
    case 'replace-drums':
      return <ReplaceDrums clipId={d.clip} onClose={close} />;
    case 'pitch-edit':
      return <PitchEditor clipId={d.clip} onClose={close} />;
    case 'resample':
      return <Resample track={d.track} section={d.section} onClose={close} />;
    case 'capture':
      return <CaptureDialog onClose={close} />;
    case 'capture-audio':
      return <CaptureAudioDialog onClose={close} />;
    case 'reroll':
      return <RerollDialog onClose={close} />;
    case 'pads':
      return <MultiPads onClose={close} />;
    case 'practice':
      return <Practice onClose={close} />;
    case 'players':
      return <Players section={d.section} track={d.track} onClose={close} />;
    case 'midi-song':
      return <MidiSong onClose={close} />;
    case 'midi-mappings':
      return <MidiMappings onClose={close} />;
    case 'sheet':
      return <SheetMusic section={d.section} onClose={close} />;
    case 'describe':
      return (
        <Describe
          onClose={close}
          onMake={(s) => {
            close();
            void saveStyle(s)
              .catch(() => {})
              .then(() => {
                openStyle(s);
                // Song starter: keep the parts you like, reroll the rest.
                openDialog({ kind: 'reroll' });
              });
          }}
        />
      );
  }
}
