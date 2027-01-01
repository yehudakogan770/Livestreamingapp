// The song's audio tracks, played along with the song: each clip is
// scheduled on the audio clock against the song's start (SongTiming from
// the transport), so it lines up with the parts through every tempo change.
// Each track has its own volume and pan; clips have their gain and fades.
// An edit while playing (a clip moved, a track muted) is heard at once.
// Warped and transposed clips play their stretched audio (warpBuffers.ts).

import type { AudioTrack } from '../model';
import { automateClip, clipPlays, faderGain, songTime, type ClipPlay } from '../app/audioTracks';
import { clipBuffer, loadClipBuffer } from './warpBuffers';
import { transport, type SongTiming } from './transport';
import { masterBus } from './masterBus';
import { sidechainBus } from '../audio/vocoder/bus';
import { vocoderHiddenAudio } from '../app/vocoderRoutes';

/** Seconds ahead a clip is started (the audio clock needs a moment). */
const LEAD = 0.03;

interface Strip {
  /** Before the fader: the clips go in here, and a vocoder listening to this track hears it. */
  pre: GainNode;
  gain: GainNode;
  pan: StereoPannerNode | null;
}

interface Playing {
  src: AudioBufferSourceNode;
  gain: GainNode;
}

class AudioPlayback {
  private strips = new Map<string, Strip>();
  private playing: Playing[] = [];
  private timing: SongTiming | null = null;
  /** What was scheduled (clips and start), to tell an edit that moves the audio from one that doesn't. */
  private key = '';
  /** Clips whose audio was still loading: scheduled once it is in. */
  private waiting = 0;

  constructor() {
    transport.onSongTiming((t) => this.follow(t));
  }

  private strip(ctx: AudioContext, track: AudioTrack): Strip {
    let s = this.strips.get(track.id);
    if (!s || s.gain.context !== ctx) {
      const pre = ctx.createGain();
      const gain = ctx.createGain();
      pre.connect(gain);
      pre.connect(sidechainBus(ctx, `audio:${track.id}`));
      const pan = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
      // Into the master bus with the parts: mastered and measured together.
      const out = masterBus.input(ctx);
      if (pan) gain.connect(pan).connect(out);
      else gain.connect(out);
      s = { pre, gain, pan };
      this.strips.set(track.id, s);
    }
    return s;
  }

  /** Each track's volume and pan, set smoothly (a fader moved while playing). */
  private mix(t: SongTiming) {
    const now = t.ctx.currentTime;
    // A track heard only through a vocoder still plays into it, with its fader closed.
    const hidden = vocoderHiddenAudio(t.style);
    for (const track of t.style.audioTracks ?? []) {
      const s = this.strip(t.ctx, track);
      s.gain.gain.setTargetAtTime(hidden.has(track.id) ? 0 : faderGain(track.volume), now, 0.015);
      s.pan?.pan.setTargetAtTime(Math.max(-1, Math.min(1, track.pan)), now, 0.015);
    }
  }

  private follow(t: SongTiming | null) {
    if (!t) {
      this.stopAll(this.timing?.ctx.currentTime ?? 0);
      this.timing = null;
      this.key = '';
      return;
    }
    this.mix(t);
    const time = songTime(t.style, t.song);
    const plays = clipPlays(t.style, time, 0);
    if (t.next) {
      // A loop's next pass: what plays now rings on; the whole song's clips again from its start.
      this.timing = t;
      this.schedule(t, plays, 0);
      return;
    }
    const key = `${t.start.toFixed(4)}|${t.loop}|${plays.map((p) => `${p.clip}:${p.audio}:${p.track}:${p.at.toFixed(4)}:${p.from.toFixed(4)}:${p.length.toFixed(4)}:${p.gain.toFixed(4)}:${p.fadeIn}:${p.fadeOut}:${p.render?.key ?? ''}`).join(',')}`;
    if (key === this.key && this.timing?.ctx === t.ctx) {
      this.timing = t;
      return;
    }
    const now = t.ctx.currentTime;
    const restart = this.timing !== null && this.key !== '';
    this.stopAll(now + (restart ? LEAD : 0));
    this.timing = t;
    this.key = key;
    // From where the song is now (or where it starts, during a count-in).
    const from = Math.max(t.from, now + LEAD - t.start);
    this.schedule(t, plays, from);
  }

  /** Start `plays` (song seconds from `from` on) against `t`'s start. Audio not loaded yet starts when it is. */
  private schedule(t: SongTiming, plays: ClipPlay[], from: number) {
    const tracks = new Map((t.style.audioTracks ?? []).map((x) => [x.id, x]));
    const end = t.loop ? t.length : Infinity;
    const token = ++this.waiting;
    for (const p0 of plays) {
      if (p0.at + p0.length <= from || p0.at >= end) continue;
      const skip = Math.max(0, from - p0.at);
      const p: ClipPlay = { ...p0, at: p0.at + skip, from: p0.from + skip, length: Math.min(p0.length - skip, end - p0.at - skip), skipped: p0.skipped + skip };
      const track = tracks.get(p.track);
      if (!track) continue;
      const start = (buffer: AudioBuffer) => {
        if (this.timing !== t && !(t.next && this.timing?.start === t.start)) return;
        const ctx = t.ctx;
        let when = t.start + p.at;
        let offset = p.from;
        let length = p.length;
        let skipped = p.skipped;
        // Arrived late (loaded just now): join in where the song is.
        const now = ctx.currentTime + LEAD;
        if (when < now) {
          const late = now - when;
          if (late >= length) return;
          when = now;
          offset += late;
          length -= late;
          skipped += late;
        }
        if (offset >= buffer.duration) return;
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        const gain = ctx.createGain();
        automateClip(gain.gain, { ...p, length, skipped }, when);
        src.connect(gain).connect(this.strip(ctx, track).pre);
        src.start(when, offset, Math.min(length, buffer.duration - offset));
        const item = { src, gain };
        this.playing.push(item);
        src.onended = () => {
          gain.disconnect();
          this.playing = this.playing.filter((x) => x !== item);
        };
      };
      const have = clipBuffer(p);
      if (have) start(have);
      else
        void loadClipBuffer(p).then((b) => {
          if (b && token === this.waiting) start(b);
        });
    }
  }

  private stopAll(when: number) {
    for (const { src, gain } of this.playing) {
      try {
        // A very short fade, so nothing clicks.
        gain.gain.cancelScheduledValues(when);
        gain.gain.setTargetAtTime(0, when, 0.004);
        src.stop(when + 0.03);
      } catch {
        // Already stopped.
      }
    }
    this.playing = [];
    this.waiting++;
  }
}

let player: AudioPlayback | null = null;

/** Start following the song with its audio tracks (once, when the Song view opens). */
export function startAudioPlayback() {
  player ??= new AudioPlayback();
}
