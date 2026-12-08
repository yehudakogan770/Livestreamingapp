// What each chosen file is: a sound (WAV, AIFF, a compressed audio file, a
// SoundFont, an SFZ instrument), a zip to unpack, a Yamaha style, or one of
// the keyboard's own files that only the keyboard (or Yamaha's software) can
// use, with the message that says what to do instead.

import { isAiff } from './aiff';
import { isSf2 } from './sf2';
import { isWav } from './wavRead';
import { isZip } from './zip';

export type FileKind =
  | 'wav'
  | 'aiff'
  | 'encoded'
  | 'sf2'
  | 'sfz'
  | 'zip'
  | 'style'
  | 'pad'
  | 'registration'
  | 'locked'
  | 'project'
  | 'voice'
  | 'ignore'
  | 'unknown';

/** Yamaha style files: Standard MIDI Files with the style's own chunks (CASM, OTSc, MDB, MH). */
export const STYLE_EXTENSIONS = ['sty', 'prs', 'sst', 'fps', 'bcs', 'pst', 'pcs'];
/** Compressed audio the browser decodes. */
export const ENCODED_EXTENSIONS = ['mp3', 'ogg', 'oga', 'flac', 'm4a', 'aac', 'opus'];

/** Shown for Yamaha's installation packs, which are encrypted for the keyboard. */
export const LOCKED_MESSAGE =
  'Yamaha pack files (.ppi/.cpi) are locked so only the keyboard can read them. If the seller gave you the WAV files, a SoundFont or an Expansion Manager project, import those. Many sellers include them; ask for that version if it isn’t in your download.';
export const PROJECT_MESSAGE =
  'This Expansion Manager project has no sound files Lumora Producer can read. Open it in Yamaha Expansion Manager to send it to your keyboard, and ask the seller for the WAV or SoundFont version to use it here.';
export const VOICE_MESSAGE =
  'Voice files (.uvn) hold the keyboard’s settings for a voice, not its recordings. Import the WAV files or SoundFont it was made from.';
export const REGISTRATION_MESSAGE = 'Registration banks (.rgt) hold your keyboard’s panel setups. Load them on the keyboard from a USB drive.';
export const UNKNOWN_MESSAGE = 'Not a sound or style file Lumora Producer can use.';

export function extOf(path: string): string {
  return /\.([a-z0-9]{1,6})$/i.exec(path)?.[1]?.toLowerCase() ?? '';
}

/** Files that come with packs and aren't sounds (read-me files, pictures): passed over without a message. */
const IGNORED = /^(txt|pdf|htm|html|rtf|doc|docx|jpg|jpeg|png|gif|bmp|webp|ico|url|nfo|ini|db|lnk|md|xml|json|plist|exe|dll|mid|midi|kar)$/;

/** The kind of a file, from its first bytes when they are known (they win over the name). */
export function fileKind(path: string, head?: Uint8Array): FileKind {
  const ext = extOf(path);
  if (head) {
    if (isZip(head)) return 'zip';
    if (isSf2(head)) return 'sf2';
    if (isWav(head)) return 'wav';
    if (isAiff(head)) return 'aiff';
  }
  if (ext === 'zip') return 'zip';
  if (ext === 'wav' || ext === 'wave') return 'wav';
  if (ext === 'aif' || ext === 'aiff' || ext === 'aifc') return 'aiff';
  if (ext === 'sf2') return 'sf2';
  if (ext === 'sfz') return 'sfz';
  if (ENCODED_EXTENSIONS.includes(ext)) return 'encoded';
  if (STYLE_EXTENSIONS.includes(ext)) return 'style';
  if (ext === 'pad') return 'pad';
  if (ext === 'rgt') return 'registration';
  if (ext === 'ppi' || ext === 'cpi' || ext === 'cqi' || ext === 'pqi') return 'locked';
  // Expansion Manager's pack data: .cpf is encrypted for one keyboard (Yamaha's manual), .ppf is a pack project.
  if (ext === 'ppf' || ext === 'cpf') return 'project';
  if (ext === 'uvn') return 'voice';
  if (IGNORED.test(ext) || path.split('/').pop()?.startsWith('.')) return 'ignore';
  return 'unknown';
}

/**
 * WAV files stored whole inside a container that isn't encrypted (an
 * Expansion Manager project saved without protection, for instance): every
 * complete "RIFF…WAVE" with a format chunk. Encrypted data never has one.
 */
export function embeddedWavs(bytes: Uint8Array, limit = 4000): Uint8Array[] {
  const out: Uint8Array[] = [];
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let p = 0; p + 12 <= bytes.length && out.length < limit; p++) {
    if (bytes[p] !== 0x52 || bytes[p + 1] !== 0x49 || bytes[p + 2] !== 0x46 || bytes[p + 3] !== 0x46) continue;
    if (bytes[p + 8] !== 0x57 || bytes[p + 9] !== 0x41 || bytes[p + 10] !== 0x56 || bytes[p + 11] !== 0x45) continue;
    const size = v.getUint32(p + 4, true);
    if (size < 36 || p + 8 + size > bytes.length) continue;
    // A format chunk right inside it, as every WAV writer puts it.
    if (bytes[p + 12] !== 0x66 || bytes[p + 13] !== 0x6d || bytes[p + 14] !== 0x74) continue;
    out.push(bytes.subarray(p, p + 8 + size));
    p += 8 + size - 1;
  }
  return out;
}
