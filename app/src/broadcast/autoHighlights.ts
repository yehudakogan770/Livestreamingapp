// Automatic highlights: Lumora watches the show and keeps the moments worth
// seeing again by itself. A moment is the room getting loud all at once
// (cheering, applause, a big laugh), the live chat suddenly busy, or a viewer's
// support (a Super Chat, a raid). Everything is measured on this computer.

/** What one look at the show sees. */
export interface Sample {
  /** When, ms. */
  at: number;
  /** The Stream mix's loudness over the last 400 ms, LUFS (-Infinity: silence). */
  momentary: number;
  /** Chat messages that arrived since the last sample. */
  chat: number;
  /** Support that arrived since the last sample (Super Chats, new members, raids…), with what it was. */
  support?: string;
}

export type MomentKind = 'loud' | 'chat' | 'support';

export interface Moment {
  at: number;
  kind: MomentKind;
  /** For the mark in the recording, e.g. "Crowd", "Chat", "Super Chat". */
  label: string;
}

export interface Tuning {
  /** How much louder than usual counts, LU. */
  louder: number;
  /** Quieter than this is never a moment, LUFS (a silent room getting a little noise). */
  floor: number;
  /** How long it must stay loud, ms. */
  hold: number;
  /** Messages in the last `chatWindow` that count, at least. */
  chatMin: number;
  /** And this many times the usual pace. */
  chatTimes: number;
  chatWindow: number;
  /** No two moments closer than this, ms (one cheer is one highlight). */
  gap: number;
  /** How long "usual" looks back, ms. */
  history: number;
}

export const TUNING: Tuning = {
  louder: 8,
  floor: -32,
  hold: 1200,
  chatMin: 8,
  chatTimes: 3,
  chatWindow: 10_000,
  gap: 45_000,
  history: 120_000,
};

const median = (xs: number[]): number => {
  if (!xs.length) return -Infinity;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** Watches samples and says when a moment happens. */
export class HighlightPicker {
  private samples: Sample[] = [];
  private loudSince: number | null = null;
  private last = -Infinity;

  constructor(private readonly tuning: Tuning = TUNING) {}

  /** Adds a sample; a moment if this one makes it. */
  push(s: Sample): Moment | null {
    const t = this.tuning;
    const before = this.samples.filter((x) => x.at >= s.at - t.history);
    this.samples = [...before, s];
    const moment = this.look(s, before);
    if (!moment || s.at - this.last < t.gap) return null;
    this.last = s.at;
    this.loudSince = null;
    return moment;
  }

  private look(s: Sample, before: Sample[]): Moment | null {
    const t = this.tuning;
    if (s.support) return { at: s.at, kind: 'support', label: s.support };
    // Loud: well above the usual level, for long enough. Only once there is a usual level.
    const heard = before.filter((x) => Number.isFinite(x.momentary)).map((x) => x.momentary);
    const enough = before.length && s.at - before[0]!.at >= 20_000 && heard.length >= 10;
    const usual = median(heard);
    const loud = enough && Number.isFinite(s.momentary) && s.momentary >= t.floor && s.momentary - Math.max(usual, t.floor - t.louder) >= t.louder;
    if (loud) {
      this.loudSince ??= s.at;
      if (s.at - this.loudSince >= t.hold) return { at: this.loudSince, kind: 'loud', label: 'Crowd' };
    } else {
      this.loudSince = null;
    }
    // Chat: many messages at once, several times the usual pace.
    const recent = [...before, s].filter((x) => x.at > s.at - t.chatWindow).reduce((n, x) => n + x.chat, 0);
    const older = before.filter((x) => x.at <= s.at - t.chatWindow);
    if (recent >= t.chatMin) {
      const span = older.length ? s.at - t.chatWindow - older[0]!.at : 0;
      const pace = span > 0 ? (older.reduce((n, x) => n + x.chat, 0) / span) * t.chatWindow : 0;
      if (recent >= pace * t.chatTimes) return { at: s.at - t.chatWindow / 2, kind: 'chat', label: 'Chat' };
    }
    return null;
  }
}

/** How many seconds before the moment a highlight keeps (the build-up), and after it, so far. */
export const BEFORE_S = 15;
export const AFTER_S = 5;
