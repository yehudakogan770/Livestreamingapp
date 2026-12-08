import { describe, expect, it } from 'vitest';
import { readAiff } from './aiff';
import { categoryForProgram, categoryFromName } from './categories';
import { analyzeFiles } from './importer';
import { drumKeyFor, keyOf, midpointRanges, noteName, noteNumber, pickNaming, readName } from './noteNames';
import { pcmChannels, toPcm16 } from './pcm';
import { embeddedWavs, fileKind, LOCKED_MESSAGE } from './route';
import { readSf2, writeSf2 } from './sf2';
import { readSfz, sfzKey } from './sfz';
import { aiffOf, fileOf, hzOf, sine, wavOf } from './testFiles';
import { keyRange, layerCount, SoundFileError, type Instrument } from './types';
import { readWav, writeInstrumentWav } from './wavRead';
import { inflateRaw, isZip, readZip, writeZip } from './zip';

const RATE = 22050;

describe('note names', () => {
  it('reads Yamaha (C3 = 60) and scientific (C4 = 60) names, sharps and flats', () => {
    expect(noteNumber('C', '', 3, 'yamaha')).toBe(60);
    expect(noteNumber('C', '', 4, 'scientific')).toBe(60);
    expect(noteNumber('A', '#', 2, 'yamaha')).toBe(58);
    expect(noteNumber('D', 'b', 4, 'yamaha')).toBe(73);
    expect(noteNumber('C', '', -2, 'yamaha')).toBe(0);
    expect(noteNumber('C', '', -2, 'scientific')).toBeNull();
    expect(noteNumber('G', '', 8, 'yamaha')).toBe(127);
    expect(noteNumber('A', '', 8, 'yamaha')).toBeNull();
    expect(noteName(60)).toBe('C3');
    expect(noteName(60, 'scientific')).toBe('C4');
    expect(noteName(21)).toBe('A-1');
  });

  it('finds the note, number and velocity in file names', () => {
    const a = readName('Piano/piano_C3_v80.wav');
    expect(a.note).toEqual({ letter: 'C', accidental: '', octave: 3 });
    expect(a.velocity).toBe(80);
    expect(a.stem).toBe('piano');
    const b = readName('Grand Piano/021-A-1-v040.wav');
    expect(keyOf(b, 'yamaha')).toBe(21);
    expect(b.number).toBe(21);
    expect(b.velocity).toBe(40);
    const c = readName('Strings A#2 ff.aif');
    expect(keyOf(c, 'yamaha')).toBe(58);
    expect(c.velocity).toBe(112);
    expect(keyOf(readName('Db4.wav'), 'scientific')).toBe(61);
    expect(keyOf(readName('060.wav'), 'yamaha')).toBe(60);
    expect(readName('Bass_E1_rr2.wav').take).toBe(2);
    // Words with note letters inside them are not notes.
    expect(readName('Bright Pad.wav').note).toBeUndefined();
    expect(readName('Kick.wav').note).toBeUndefined();
  });

  it('chooses the naming from the evidence and the range', () => {
    // "060-C3": the number says Yamaha.
    expect(pickNaming([{ hints: readName('060-C3.wav') }])).toBe('yamaha');
    // A recorded root of 60 for "C4" says scientific.
    expect(pickNaming([{ hints: readName('Piano C4.wav'), root: 60 }])).toBe('scientific');
    // A full piano named A0…C8 only fits scientific naming.
    const sci = ['A0', 'C2', 'C4', 'C6', 'C8'].map((n) => ({ hints: readName(`Piano ${n}.wav`) }));
    expect(pickNaming(sci)).toBe('scientific');
    const yam = ['A-1', 'C1', 'C3', 'C5', 'C7'].map((n) => ({ hints: readName(`Piano ${n}.wav`) }));
    expect(pickNaming(yam)).toBe('yamaha');
    // Nothing tells them apart: Yamaha.
    expect(pickNaming([{ hints: readName('Bass E1.wav') }, { hints: readName('Bass E2.wav') }])).toBe('yamaha');
  });

  it('names drums', () => {
    expect(drumKeyFor('Kick.wav')).toBe(36);
    expect(drumKeyFor('SnareDrum 2')).toBe(38);
    expect(drumKeyFor('Open HiHat')).toBe(46);
    expect(drumKeyFor('closed_hh')).toBe(42);
    expect(drumKeyFor('Crash')).toBe(49);
    expect(drumKeyFor('Floor Tom')).toBe(43);
    expect(drumKeyFor('Strings')).toBeUndefined();
  });

  it('splits ranges at midpoints like the keyboard packs', () => {
    expect(midpointRanges([21, 24, 27], 0, 127)).toEqual([
      [0, 22],
      [23, 25],
      [26, 127],
    ]);
    expect(midpointRanges([40, 80, 118], 1, 127)).toEqual([
      [1, 60],
      [61, 99],
      [100, 127],
    ]);
  });
});

describe('WAV', () => {
  it('reads the smpl root and loop and the inst ranges (as Lumora packs write them)', () => {
    const pcm = sine(hzOf(60), RATE, 2000);
    const w = readWav(writeInstrumentWav(pcm, 1, RATE, { root: 60, lo: 55, hi: 66, vlo: 1, vhi: 80, loop: [500, 1500] }));
    expect(w.pcm.frames).toBe(2000);
    expect(w.pcm.rate).toBe(RATE);
    expect(w.root).toBe(60);
    expect(w.loop).toEqual([500, 1500]);
    expect(w.inst).toMatchObject({ root: 60, lo: 55, hi: 66, vlo: 1, vhi: 80 });
    expect(Array.from(w.pcm.data.subarray(0, 50))).toEqual(Array.from(pcm.subarray(0, 50)));
  });

  it('reads 24-bit, float and 8-bit files', () => {
    const x = new Float64Array([0, 0.5, -0.5, 0.25, -1, 0.999]);
    for (const kind of ['s24', 'f32', 'u8'] as const) {
      const w = readWav(wavOf(x, 44100, kind));
      expect(w.pcm.frames).toBe(6);
      const tol = kind === 'u8' ? 300 : 2;
      expect(Math.abs(w.pcm.data[1]! - 16384)).toBeLessThan(tol);
      expect(Math.abs(w.pcm.data[2]! + 16384)).toBeLessThan(tol);
    }
  });

  it('rejects broken files cleanly', () => {
    expect(() => readWav(new Uint8Array(4))).toThrow(SoundFileError);
    expect(() => readWav(new TextEncoder().encode('RIFF\0\0\0\0WAVEjunkjunk'))).toThrow(SoundFileError);
    const ok = writeInstrumentWav(sine(440, RATE, 100), 1, RATE);
    // Cut off in the middle of the samples: still reads what is there.
    expect(readWav(ok.subarray(0, 44 + 100)).pcm.frames).toBe(50);
    // A format chunk that doesn't add up.
    const bad = ok.slice();
    new DataView(bad.buffer).setUint16(32, 7, true);
    expect(() => readWav(bad)).toThrow(SoundFileError);
    // A compressed WAV (ADPCM).
    const adpcm = ok.slice();
    new DataView(adpcm.buffer).setUint16(20, 2, true);
    expect(() => readWav(adpcm)).toThrow(/compressed/);
  });

  it('16-bit conversion clamps and pans', () => {
    const p = toPcm16(new Uint8Array(new Float32Array([2, -2, 0.5]).buffer), 'f32', 1, 44100, true);
    expect(Array.from(p.data)).toEqual([32767, -32768, 16384]);
    const [l, r] = pcmChannels(p, 0, 3, 1, 1);
    expect(Math.abs(l![2]!)).toBeLessThan(1e-6);
    expect(r![2]).toBeCloseTo(0.5, 3);
    expect(() => toPcm16(new Uint8Array(8), 's16', 0, 44100, true)).toThrow(SoundFileError);
    expect(() => toPcm16(new Uint8Array(8), 's16', 1, 10, true)).toThrow(SoundFileError);
  });
});

describe('AIFF', () => {
  it('reads samples, the base note and the sustain loop from its markers', () => {
    const pcm = sine(hzOf(57), 44100, 3000);
    const a = readAiff(aiffOf(pcm, 44100, 57, [1000, 2500]));
    expect(a.pcm.rate).toBe(44100);
    expect(a.pcm.frames).toBe(3000);
    expect(a.root).toBe(57);
    expect(a.loop).toEqual([1000, 2500]);
    expect(Array.from(a.pcm.data.subarray(0, 20))).toEqual(Array.from(pcm.subarray(0, 20)));
  });

  it('rejects broken files', () => {
    expect(() => readAiff(new TextEncoder().encode('FORM\0\0\0\x04AIFF'))).toThrow(SoundFileError);
  });
});

/** A SoundFont with a two-zone piano (one zone looped) and a drum kit. */
function testFont(): Uint8Array {
  const low = sine(hzOf(48), RATE, 4000);
  const high = sine(hzOf(72), RATE, 4000);
  const kick = sine(60, RATE, 2000, 0.9);
  const snare = sine(200, RATE, 2000, 0.6);
  return writeSf2(
    [
      {
        name: 'Test Piano',
        program: 0,
        bank: 0,
        zones: [
          { sample: 0, lo: 0, hi: 59, loop: true, release: 0.5 },
          { sample: 1, lo: 60, hi: 127, vlo: 1, vhi: 127, attenuation: 60, pan: -250 },
        ],
      },
      {
        name: 'Test Kit',
        program: 0,
        bank: 128,
        zones: [
          { sample: 2, lo: 36, hi: 36, root: 36 },
          { sample: 3, lo: 38, hi: 38, root: 38 },
        ],
      },
    ],
    [
      { name: 'low', data: low, rate: RATE, pitch: 48, loop: [1000, 3000] },
      { name: 'high', data: high, rate: RATE, pitch: 72 },
      { name: 'kick', data: kick, rate: RATE, pitch: 60 },
      { name: 'snare', data: snare, rate: RATE, pitch: 60 },
    ],
  );
}

describe('SoundFont 2', () => {
  it('reads every preset as an instrument, drum presets as kits', () => {
    const font = readSf2(testFont(), 'test.sf2');
    expect(font.name).toBe('Test Font');
    expect(font.instruments).toHaveLength(2);
    const [piano, kit] = font.instruments as [Instrument, Instrument];
    expect(piano.name).toBe('Test Piano');
    expect(piano.drums).toBe(false);
    expect(piano.category).toBe('Piano');
    expect(piano.regions).toHaveLength(2);
    const [r0, r1] = piano.regions;
    expect(r0).toMatchObject({ lo: 0, hi: 59, root: 48, loop: [1000, 3000] });
    expect(r0!.release).toBeCloseTo(0.5, 2);
    expect(r1).toMatchObject({ lo: 60, hi: 127, root: 72 });
    // 60 centibels at 0.4 → 2.4 dB down; pan −250 = halfway left.
    expect(r1!.gain).toBeCloseTo(Math.pow(10, -2.4 / 20), 3);
    expect(r1!.pan).toBeCloseTo(-0.5, 3);
    expect(piano.samples[r0!.sample]).toMatchObject({ kind: 'pcm', frames: 4000, rate: RATE });
    expect(kit.drums).toBe(true);
    expect(kit.category).toBe('Perc & Drum');
    expect(kit.regions.map((r) => [r.lo, r.hi, r.root])).toEqual([
      [36, 36, 36],
      [38, 38, 38],
    ]);
    expect(keyRange(kit)).toEqual([36, 38]);
  });

  it('joins linked left and right samples into one stereo sample', () => {
    const l = sine(440, RATE, 1000);
    const r = sine(440, RATE, 1000, 0.25);
    const bytes = writeSf2(
      [
        {
          name: 'Stereo',
          program: 48,
          bank: 0,
          zones: [
            { sample: 0, lo: 0, hi: 127, pan: -500 },
            { sample: 1, lo: 0, hi: 127, pan: 500 },
          ],
        },
      ],
      [
        { name: 'L', data: l, rate: RATE, pitch: 69, type: 4, link: 1 },
        { name: 'R', data: r, rate: RATE, pitch: 69, type: 2, link: 0 },
      ],
    );
    const [inst] = readSf2(bytes).instruments;
    expect(inst!.regions).toHaveLength(1);
    expect(inst!.samples[0]).toMatchObject({ channels: 2, frames: 1000 });
    expect(inst!.category).toBe('Strings');
  });

  it('rejects damaged files cleanly', () => {
    const good = testFont();
    expect(() => readSf2(new Uint8Array(12))).toThrow(SoundFileError);
    expect(() => readSf2(good.subarray(0, good.length - 100))).toThrow(SoundFileError);
    // A preset pointing at an instrument that isn't there.
    const bad = writeSf2(
      [{ name: 'X', program: 0, bank: 0, zones: [{ sample: 9, lo: 0, hi: 127 }] }],
      [{ name: 's', data: sine(440, RATE, 100), rate: RATE, pitch: 69 }],
    );
    expect(() => readSf2(bad)).toThrow(SoundFileError);
    // Random bytes after a valid header.
    const junk = good.slice();
    for (let i = 200; i < junk.length; i += 7) junk[i] = (i * 31) & 0xff;
    try {
      readSf2(junk);
    } catch (e) {
      expect(e).toBeInstanceOf(SoundFileError);
    }
  });

  it('categories from programs and names', () => {
    expect(categoryForProgram(4, false)).toBe('E.Piano');
    expect(categoryForProgram(21, false)).toBe('Accordion');
    expect(categoryForProgram(33, false)).toBe('Bass');
    expect(categoryForProgram(0, true)).toBe('Perc & Drum');
    expect(categoryFromName('Warm Strings')).toBe('Strings');
    expect(categoryFromName('Oud Solo')).toBe('World');
  });
});

describe('SFZ', () => {
  it('reads regions with inheritance, note names, loops and defines', () => {
    const s = readSfz(`
      // a comment
      <control> default_path=samples/
      #define $VOL -6
      <global> ampeg_release=0.7
      <group> lovel=1 hivel=64 volume=$VOL
      <region> sample=Piano C3.wav lokey=c3 hikey=e3 pitch_keycenter=d3
      <region> sample=low\\b.wav key=36 loop_mode=loop_continuous loop_start=10 loop_end=99
      <group> lovel=65 hivel=127
      <region> sample=hard.wav lokey=48 hikey=52 pitch_keycenter=50 tune=-50 transpose=1
      <region> sample=rel.wav trigger=release
      <region> sample=rr.wav seq_position=2
    `);
    expect(s.regions).toHaveLength(3);
    const [a, b, c] = s.regions;
    expect(a).toMatchObject({ sample: 'samples/Piano C3.wav', lo: 48, hi: 52, root: 50, vlo: 1, vhi: 64, volumeDb: -6, release: 0.7 });
    expect(b).toMatchObject({ sample: 'samples/low/b.wav', lo: 36, hi: 36, root: 36, loopMode: 'loop_continuous', loopStart: 10, loopEnd: 100 });
    expect(c).toMatchObject({ vlo: 65, vhi: 127, tune: 50 });
    expect(s.warnings.join(' ')).toMatch(/2 release, round-robin/);
    expect(sfzKey('c#4')).toBe(61);
    expect(sfzKey('60')).toBe(60);
  });

  it('rejects files with no regions', () => {
    expect(() => readSfz('<group> lovel=1')).toThrow(SoundFileError);
    expect(() => readSfz('<region> lokey=1')).toThrow(SoundFileError);
  });
});

describe('zip', () => {
  it('lists and reads stored files', async () => {
    const z = writeZip([
      { path: 'Pack/a.wav', data: new Uint8Array([1, 2, 3]) },
      { path: '__MACOSX/Pack/._a.wav', data: new Uint8Array([9]) },
    ]);
    expect(isZip(z)).toBe(true);
    const entries = readZip(z);
    expect(entries.map((e) => e.path)).toEqual(['Pack/a.wav']);
    expect(Array.from(await entries[0]!.bytes())).toEqual([1, 2, 3]);
  });

  it('unpacks deflated data', async () => {
    const CS = (globalThis as { CompressionStream?: typeof CompressionStream }).CompressionStream;
    expect(CS).toBeDefined();
    if (!CS) return;
    const raw = new TextEncoder().encode('hello hello hello hello');
    const cs = new CS('deflate-raw');
    const w = cs.writable.getWriter();
    void w.write(raw);
    void w.close();
    const packed = new Uint8Array(await new Response(cs.readable).arrayBuffer());
    expect(new TextDecoder().decode(await inflateRaw(packed, 1000))).toBe('hello hello hello hello');
    await expect(inflateRaw(packed, 5)).rejects.toThrow(SoundFileError);
    await expect(inflateRaw(new Uint8Array([0xff, 0xff, 0xff]), 1000)).rejects.toThrow(SoundFileError);
  });

  it('rejects damaged zips', () => {
    const z = writeZip([{ path: 'a.txt', data: new Uint8Array(10) }]);
    expect(() => readZip(z.subarray(0, z.length - 10))).toThrow(SoundFileError);
    expect(() => readZip(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]))).toThrow(SoundFileError);
  });
});

describe('Yamaha files', () => {
  it('knows each kind', () => {
    expect(fileKind('Pack.ppi')).toBe('locked');
    expect(fileKind('Pack.cpi')).toBe('locked');
    expect(fileKind('Pack.ppf')).toBe('project');
    expect(fileKind('Pack.cpf')).toBe('project');
    expect(fileKind('My.uvn')).toBe('voice');
    expect(fileKind('Bank.rgt')).toBe('registration');
    expect(fileKind('Pads.pad')).toBe('pad');
    for (const e of ['sty', 'prs', 'sst', 'fps', 'bcs', 'pst', 'pcs']) expect(fileKind(`x.${e}`)).toBe('style');
    expect(fileKind('readme.txt')).toBe('ignore');
    // The bytes win over the name.
    expect(fileKind('guid-1234', writeZip([]))).toBe('zip');
  });

  it('finds whole WAV files inside an unprotected container, and none in other data', () => {
    const w = writeInstrumentWav(sine(440, RATE, 100), 1, RATE, { root: 69, lo: 60, hi: 72, vlo: 1, vhi: 127 });
    const box = new Uint8Array(100 + w.length * 2 + 50);
    box.set(w, 100);
    box.set(w, 100 + w.length + 20);
    expect(embeddedWavs(box)).toHaveLength(2);
    const noise = new Uint8Array(5000).map((_, i) => (i * 131 + 7) & 0xff);
    expect(embeddedWavs(noise)).toHaveLength(0);
  });
});

describe('importing chosen files', () => {
  const wav = (midi: number, vel?: number, meta?: Parameters<typeof writeInstrumentWav>[3]) =>
    writeInstrumentWav(sine(hzOf(midi), RATE, 1000, vel ? vel / 160 : 0.5), 1, RATE, meta);

  it('a folder named by note and velocity becomes a multisample with midpoint zones', async () => {
    const files = [
      fileOf('Piano/piano_C2_v40.wav', wav(48, 40)),
      fileOf('Piano/piano_C2_v100.wav', wav(48, 100)),
      fileOf('Piano/piano_C3_v40.wav', wav(60, 40)),
      fileOf('Piano/piano_C3_v100.wav', wav(60, 100)),
      fileOf('Piano/piano_C4_v100.wav', wav(72, 100)),
    ];
    const res = await analyzeFiles(files);
    expect(res.skipped).toEqual([]);
    expect(res.instruments).toHaveLength(1);
    const inst = res.instruments[0]!;
    expect(inst.name).toBe('Piano');
    expect(inst.category).toBe('Piano');
    expect(inst.drums).toBe(false);
    expect(inst.naming).toBe('yamaha');
    const z = (lo: number) => inst.regions.filter((r) => r.lo === lo).map((r) => [r.lo, r.hi, r.vlo, r.vhi, r.root]);
    expect(z(0)).toEqual([
      [0, 54, 1, 70, 48],
      [0, 54, 71, 127, 48],
    ]);
    expect(z(55)).toEqual([
      [55, 66, 1, 70, 60],
      [55, 66, 71, 127, 60],
    ]);
    expect(z(67)).toEqual([[67, 127, 1, 127, 72]]);
    expect(layerCount(inst)).toBe(2);
    // Flipped to C4 = middle C, every key an octave lower.
    const flipped = inst.flipped!();
    expect(flipped.naming).toBe('scientific');
    expect(flipped.regions.map((r) => r.root).sort((a, b) => a - b)[0]).toBe(36);
  });

  it('files with inst chunks keep their ranges; Lumora drum packs come back as kits', async () => {
    const files = [36, 38, 42, 46].map((k) =>
      fileOf(`Standard Kit/${String(k).padStart(3, '0')}-x-v100.wav`, wav(k, 100, { root: k, lo: k, hi: k, vlo: 1, vhi: 127 })),
    );
    const res = await analyzeFiles(files);
    const kit = res.instruments[0]!;
    expect(kit.drums).toBe(true);
    expect(kit.regions.map((r) => r.lo)).toEqual([36, 38, 42, 46]);
  });

  it('drum names go on their keys', async () => {
    const files = ['Kick.wav', 'Snare.wav', 'Closed HiHat.wav', 'Crash.wav', 'Kick 2.wav'].map((n) => fileOf(`My Kit/${n}`, wav(40)));
    const res = await analyzeFiles(files);
    expect(res.instruments).toHaveLength(1);
    const kit = res.instruments[0]!;
    expect(kit.drums).toBe(true);
    const keys = kit.regions.map((r) => r.lo).sort((a, b) => a - b);
    expect(keys).toEqual([35, 36, 38, 42, 49]);
  });

  it('a single file is a pitched instrument from its smpl root, else from C3', async () => {
    const res = await analyzeFiles([fileOf('Lead.wav', wav(64, undefined, { root: 64, lo: 0, hi: 127, vlo: 1, vhi: 127 })), fileOf('Pad.wav', wav(60))]);
    const lead = res.instruments.find((i) => i.name === 'Lead')!;
    const pad = res.instruments.find((i) => i.name === 'Pad')!;
    expect(lead.regions[0]!.root).toBe(64);
    expect(pad.regions[0]).toMatchObject({ lo: 0, hi: 127, root: 60 });
    expect(pad.category).toBe('Choir & Pad');
  });

  it('an SFZ takes the audio files it names, the rest stay their own', async () => {
    const sfz =
      '<region> sample=s/low.wav lokey=0 hikey=59 pitch_keycenter=48\n<region> sample=s/high.wav lokey=60 hikey=127 pitch_keycenter=72\n<region> sample=s/missing.wav key=1';
    const res = await analyzeFiles([fileOf('Inst/Keys.sfz', sfz), fileOf('Inst/s/low.wav', wav(48)), fileOf('Inst/s/high.wav', wav(72))]);
    expect(res.instruments).toHaveLength(1);
    expect(res.instruments[0]!.name).toBe('Keys');
    expect(res.instruments[0]!.regions).toHaveLength(2);
    expect(res.notes.join(' ')).toMatch(/1 region left out/);
    const alone = await analyzeFiles([fileOf('Keys.sfz', sfz)]);
    expect(alone.skipped[0]!.reason).toMatch(/Choose its whole folder/);
  });

  it('opens zips, SoundFonts and AIFF inside them, finds styles, and explains Yamaha packs', async () => {
    const midi = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0]);
    const zip = writeZip([
      { path: 'Pack/Font.sf2', data: testFont() },
      { path: 'Pack/Organ/Organ C3.aif', data: aiffOf(sine(hzOf(60), 44100, 2000), 44100, 60, [500, 1500]) },
      { path: 'Pack/Styles/Pop.sty', data: midi },
      { path: 'Pack/Styles/Pop.pcs', data: midi },
      { path: 'Pack/Install.ppi', data: new Uint8Array(100) },
      { path: 'Pack/Bank.rgt', data: new Uint8Array(100) },
      { path: 'Pack/readme.txt', data: new Uint8Array(10) },
    ]);
    const res = await analyzeFiles([fileOf('Store pack.zip', zip)]);
    expect(res.instruments.map((i) => i.name).sort()).toEqual(['Organ', 'Test Kit', 'Test Piano']);
    expect(res.instruments.find((i) => i.name === 'Organ')!.regions[0]!.loop).toEqual([500, 1500]);
    expect(res.styles.map((s) => s.path)).toEqual(['Store pack/Pack/Styles/Pop.sty', 'Store pack/Pack/Styles/Pop.pcs']);
    expect(res.skipped.find((s) => s.path.endsWith('.ppi'))!.reason).toBe(LOCKED_MESSAGE);
    expect(res.skipped.find((s) => s.path.endsWith('.rgt'))!.reason).toMatch(/Registration banks/);
    expect(res.skipped.some((s) => s.path.endsWith('.txt'))).toBe(false);
  });

  it('extracts WAV files from an unprotected Expansion Manager project; a locked one gets the message', async () => {
    const w = writeInstrumentWav(sine(440, RATE, 100), 1, RATE, { root: 69, lo: 0, hi: 127, vlo: 1, vhi: 127 });
    const box = new Uint8Array(64 + w.length);
    box.set(w, 64);
    const open = await analyzeFiles([fileOf('Voice.ppf', box)]);
    expect(open.instruments).toHaveLength(1);
    expect(open.instruments[0]!.regions[0]!.root).toBe(69);
    const locked = await analyzeFiles([fileOf('Voice.cpf', new Uint8Array(500).fill(0x5a))]);
    expect(locked.instruments).toHaveLength(0);
    expect(locked.skipped[0]!.reason).toBe(LOCKED_MESSAGE);
    const proj = await analyzeFiles([fileOf('Voice.ppf', new Uint8Array(500).fill(0x5a))]);
    expect(proj.skipped[0]!.reason).toMatch(/Expansion Manager project/);
  });

  it('bad files are listed, never thrown', async () => {
    const res = await analyzeFiles([
      fileOf('a.wav', new Uint8Array([1, 2, 3])),
      fileOf('b.sf2', new TextEncoder().encode('RIFF....sfbk')),
      fileOf('c.xyz', new Uint8Array(20)),
    ]);
    expect(res.instruments).toEqual([]);
    expect(res.skipped).toHaveLength(3);
  });
});
