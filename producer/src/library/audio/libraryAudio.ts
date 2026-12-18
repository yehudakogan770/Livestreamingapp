// Started once by the app (ui/App.tsx): audio of the audio library that a song uses but this
// device doesn't have yet (a song synced from another device, storage cleared) is rendered again
// when it is first played. The renderer loads only then.

import { setAudioMaker } from '../../play/audioBuffers';

const PREFIX = 'au-lib-';

export function startLibraryAudio() {
  setAudioMaker((id) => (id.startsWith(PREFIX) ? import('./audioRender').then((m) => m.makeLibraryAudio(id)) : Promise.resolve(null)));
}
