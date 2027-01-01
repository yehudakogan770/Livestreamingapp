// The vocoder's modulators (sidechains), by key, one bus per audio context:
// 'part:<track id>' (a part's sound, taken before its effects and fader),
// 'audio:<audio track id>' (an audio track's clips, before its fader) and
// 'mic' (the live microphone). Whatever feeds a key connects into its bus;
// each vocoder using that key listens to it. A bus nothing feeds is silent.

const buses = new WeakMap<BaseAudioContext, Map<string, GainNode>>();

/** The bus of modulator `key` on `ctx` (made on first use). */
export function sidechainBus(ctx: BaseAudioContext, key: string): GainNode {
  let m = buses.get(ctx);
  if (!m) buses.set(ctx, (m = new Map()));
  let g = m.get(key);
  if (!g) {
    g = ctx.createGain();
    g.channelCount = 2;
    g.channelCountMode = 'explicit';
    m.set(key, g);
  }
  return g;
}

/** The bus of `key` on `ctx` if one was made (no vocoder has asked for it otherwise). */
export function sidechainBusIf(ctx: BaseAudioContext, key: string): GainNode | undefined {
  return buses.get(ctx)?.get(key);
}

// ---- The live mic ----------------------------------------------------------------------

type MicState = { status: 'off' | 'asking' | 'on' | 'failed'; error?: string };
let mic: { ctx: AudioContext; stream: MediaStream; source: MediaStreamAudioSourceNode } | null = null;
let micState: MicState = { status: 'off' };
const listeners = new Set<() => void>();

function setMic(s: MicState) {
  micState = s;
  for (const l of listeners) l();
}

/** Where the mic stands (for the Vocoder panel). */
export function micStatus(): MicState {
  return micState;
}

export function onMicStatus(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/**
 * Open the microphone into `ctx`'s 'mic' bus (once; a live context only:
 * a file can't hear the mic, so record it to an audio track to keep it).
 */
export async function openMic(ctx: BaseAudioContext): Promise<void> {
  if (!('baseLatency' in ctx)) return;
  if (mic?.ctx === ctx || micState.status === 'asking') return;
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    setMic({ status: 'failed', error: 'This browser can’t use a microphone. Use Chrome or Edge, or the desktop app.' });
    return;
  }
  setMic({ status: 'asking' });
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      // A vocoder wants the voice as it is: no voice-call processing (it would pump and color the bands).
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    closeMic();
    const live = ctx as AudioContext;
    const source = live.createMediaStreamSource(stream);
    source.connect(sidechainBus(live, 'mic'));
    mic = { ctx: live, stream, source };
    setMic({ status: 'on' });
  } catch (e) {
    const name = (e as { name?: string } | null)?.name ?? '';
    setMic({
      status: 'failed',
      error:
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'Lumora Producer isn’t allowed to use the microphone. Allow it in the browser’s site settings (or Windows privacy settings) and try again.'
          : name === 'NotFoundError'
            ? 'No microphone was found.'
            : 'The microphone could not be opened.',
    });
  }
}

/** Let go of the mic (no vocoder listens to it any more). */
export function closeMic() {
  if (!mic) return;
  try {
    mic.source.disconnect();
  } catch {
    // Already disconnected.
  }
  for (const t of mic.stream.getTracks()) t.stop();
  mic = null;
  if (micState.status === 'on') setMic({ status: 'off' });
}
