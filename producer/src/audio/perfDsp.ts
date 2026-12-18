// The performance pads' sound (play/perfFx.ts): beat repeat, tape stop and
// gate on the whole mix, as plain sample math. It runs on the audio thread
// (an AudioWorklet made from this very function's text, so everything is
// inside it with nothing from outside) and in the tests.
//
// Times are frames on the audio clock (the worklet's currentFrame), so a
// repeat or a gate starts exactly on the beat the page worked out.
//
// - Beat repeat: from its start frame the mix plays on as it is for one
//   slice (1/4 … 1/32 of a note) while the slice is kept, then the slice
//   repeats until let go. A new rate while repeating cuts the repeating
//   sound again (it keeps what is heard, so 1/8 then 1/16 stutters faster).
// - Tape stop: the mix slows to a stop over its length, as a turntable or
//   tape losing power, then silence until let go.
// - Gate: the mix cut on and off in time (1/8, 1/16, 1/32), the gaps on the
//   beat's off parts.
// Every switch is faded over a few milliseconds, so nothing clicks.

export type PerfMessage =
  | { type: 'repeat'; on: true; at: number; len: number }
  | { type: 'repeat'; on: false }
  | { type: 'tape'; on: true; at: number; len: number }
  | { type: 'tape'; on: false }
  | { type: 'gate'; on: true; origin: number; period: number; duty: number }
  | { type: 'gate'; on: false }
  | { type: 'off' };

export interface PerfProcessor {
  set(m: PerfMessage): void;
  /** Process `n` frames of L and R in place; `frame` is the clock frame of the first. */
  process(L: Float32Array, R: Float32Array, n: number, frame: number): void;
  /** True while any effect changes the sound. */
  busy(): boolean;
}

export interface PerfDsp {
  makePerf(sampleRate: number): PerfProcessor;
}

export function perfDsp(): PerfDsp {
  function makePerf(sampleRate: number): PerfProcessor {
    // The last ~11 s of the mix (tape stop reads back from it).
    const N = 1 << 19;
    const ringL = new Float32Array(N);
    const ringR = new Float32Array(N);
    const MASK = N - 1;
    // Beat repeat: up to two slices at once (the one repeating, and a new rate cutting it again).
    const MAX_SLICE = Math.ceil(sampleRate * 2.5);
    const pool = [
      { L: new Float32Array(MAX_SLICE), R: new Float32Array(MAX_SLICE), used: false },
      { L: new Float32Array(MAX_SLICE), R: new Float32Array(MAX_SLICE), used: false },
    ];
    type Stage = { at: number; len: number; buf: (typeof pool)[number] };
    let stages: Stage[] = [];
    let pending: { at: number; len: number } | null = null;
    let repMix = 0;
    let repOn = false;
    const FADE = 64;
    const RELEASE = 1 / 128;

    let tape: { at: number; len: number; rp: number; started: boolean } | null = null;
    let tapeOn = false;
    let tapeMix = 0;

    let gate: { origin: number; period: number; duty: number } | null = null;
    let gateGain = 1;
    const gateK = 1 - Math.exp(-1 / (0.0015 * sampleRate));

    function set(m: PerfMessage) {
      if (m.type === 'off') {
        repOn = false;
        pending = null;
        tapeOn = false;
        gate = null;
        return;
      }
      if (m.type === 'repeat') {
        if (m.on) {
          repOn = true;
          pending = { at: Math.round(m.at), len: Math.max(16, Math.min(MAX_SLICE, Math.round(m.len))) };
        } else {
          repOn = false;
          pending = null;
        }
      } else if (m.type === 'tape') {
        if (m.on) {
          tapeOn = true;
          tape = { at: Math.round(m.at), len: Math.max(64, Math.min(N - 4096, Math.round(m.len))), rp: 0, started: false };
        } else tapeOn = false;
      } else if (m.type === 'gate') {
        gate = m.on ? { origin: Math.round(m.origin), period: Math.max(8, Math.round(m.period)), duty: Math.max(0.05, Math.min(0.95, m.duty)) } : null;
      }
    }

    function startPending(f: number) {
      if (!pending || f < pending.at) return;
      // A third slice waits until the second no longer needs the first.
      if (stages.length >= 2) return;
      const buf = pool.find((b) => !b.used);
      if (!buf) return;
      buf.used = true;
      stages.push({ at: f, len: pending.len, buf });
      pending = null;
    }

    function process(L: Float32Array, R: Float32Array, n: number, frame: number) {
      for (let i = 0; i < n; i++) {
        const f = frame + i;
        let l = L[i]!;
        let r = R[i]!;
        const w = f & MASK;
        ringL[w] = l;
        ringR[w] = r;

        // ---- Tape stop
        if (tape && f >= tape.at) {
          if (!tape.started) {
            tape.started = true;
            tape.rp = f;
          }
          if (tapeOn) tapeMix = 1;
          const left = 1 - (f - tape.at) / tape.len;
          const rate = left > 0 ? left * left : 0;
          let tl = 0;
          let tr = 0;
          if (rate > 0 && f - tape.rp < N - 2048) {
            const p = tape.rp;
            const i0 = Math.floor(p);
            const fr = p - i0;
            const a = i0 & MASK;
            const b = (i0 + 1) & MASK;
            tl = ringL[a]! + (ringL[b]! - ringL[a]!) * fr;
            tr = ringR[a]! + (ringR[b]! - ringR[a]!) * fr;
            tape.rp += rate;
          }
          if (!tapeOn) {
            tapeMix -= RELEASE / 2;
            if (tapeMix <= 0) {
              tapeMix = 0;
              tape = null;
            }
          }
          l = l * (1 - tapeMix) + tl * tapeMix;
          r = r * (1 - tapeMix) + tr * tapeMix;
        }

        // ---- Beat repeat
        startPending(f);
        if (stages.length) {
          if (repOn) repMix = 1;
          let sl = l;
          let sr = r;
          for (const s of stages) {
            const t = f - s.at;
            const phase = t % s.len;
            if (t < s.len) {
              // The first round plays on as it is and is kept.
              s.buf.L[phase] = sl;
              s.buf.R[phase] = sr;
            } else {
              const env = Math.min(1, phase / FADE, (s.len - phase) / FADE);
              sl = s.buf.L[phase]! * env;
              sr = s.buf.R[phase]! * env;
            }
          }
          // A newer slice repeating on its own no longer needs the ones under it.
          const top = stages[stages.length - 1]!;
          if (stages.length > 1 && f - top.at >= top.len) {
            for (let k = 0; k < stages.length - 1; k++) stages[k]!.buf.used = false;
            stages = [top];
          }
          if (!repOn) {
            repMix -= RELEASE;
            if (repMix <= 0) {
              repMix = 0;
              for (const s of stages) s.buf.used = false;
              stages = [];
            }
          }
          l = l * (1 - repMix) + sl * repMix;
          r = r * (1 - repMix) + sr * repMix;
        }

        // ---- Gate
        let target = 1;
        if (gate) {
          const ph = (((f - gate.origin) % gate.period) + gate.period) % gate.period;
          target = ph < gate.duty * gate.period ? 1 : 0;
        }
        if (gate || gateGain < 1) {
          gateGain += (target - gateGain) * gateK;
          if (!gate && gateGain > 0.9999) gateGain = 1;
          l *= gateGain;
          r *= gateGain;
        }

        L[i] = l;
        R[i] = r;
      }
    }

    return {
      set,
      process,
      busy: () => stages.length > 0 || !!pending || !!tape || !!gate || gateGain < 1,
    };
  }
  return { makePerf };
}
