import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { packModel, unpackModel } from '../pack';
import { features, marked } from './features';
import { loadWordModel, predict } from './model';
import { readLabels } from './labels';
import { memoryWordStore, setWordStore, taughtWords, teachWord, forgetWord, loadTaughtWords } from './personal';
import { understand, understandBeat } from './understand';
import { handSplit } from '../../../tools/brain/words-corpus';

const model = loadWordModel(new Uint8Array(readFileSync(resolve(__dirname, '../weights/words.bin'))));

describe('word features', () => {
  it('marks what a "no" turns around, up to a break', () => {
    const m = marked('no vocals, with piano');
    expect(m.find((x) => x.w === 'vocals')!.neg).toBe(true);
    expect(m.find((x) => x.w === 'piano')!.neg).toBe(false);
    expect(marked('without any real drums').find((x) => x.w === 'drums')!.neg).toBe(true);
  });
  it('gives the same features for the same words', () => {
    const a = features('Dark Trap 140');
    const b = features('dark trap 140');
    expect([...a.idx]).toEqual([...b.idx]);
  });
});

describe('model file', () => {
  it('packs and unpacks', () => {
    const data = Float32Array.from({ length: 12 }, (_, i) => i / 7 - 0.5);
    const bytes = packModel({ hello: 1 }, { a: { shape: [3, 4], data }, b: { shape: [2], data: new Float32Array([1, 2]) } }, ['a']);
    const { meta, tensors } = unpackModel<{ hello: number }>(bytes);
    expect(meta.hello).toBe(1);
    expect([...tensors.b!.data]).toEqual([1, 2]);
    tensors.a!.data.forEach((v, i) => expect(v).toBeCloseTo(data[i]!, 2));
  });
});

describe('word model', () => {
  const read = (t: string) => readLabels(model.heads, predict(model, t)).labels;

  it('reads slang, typing slips and words run together', () => {
    expect(read('dubsetp with filthy wubs').genre).toBe('d-dubstep');
    expect(read('progresive hous with plucks').genre).toBe('d-progressive-house');
    expect(read('drumnbass rolling').genre).toBe('dnb');
    expect(read('techhouse bumpin').genre).toBe('d-tech-house');
  });

  it('reads "no …" as a sound not wanted', () => {
    const l = read('deep house without vocals');
    expect(l.not).toContain('vocal-chop');
    expect(l.want ?? []).not.toContain('vocal-chop');
  });

  it('reads most held-out hand-written requests right', () => {
    const { test } = handSplit();
    const right = test.filter((e) => (read(e.text).genre ?? '') === (e.labels.genre ?? '')).length;
    expect(right / test.length).toBeGreaterThan(0.85);
  });

  it('keeps its own accuracy numbers', () => {
    expect(model.meta.eval?.['gen.genre']).toBeGreaterThan(0.9);
  });
});

describe('understandBeat', () => {
  it('fills in what the rules missed', () => {
    const r = understandBeat('dubsetp banger', model);
    expect(r.brief.genre).toBe('d-dubstep');
    expect(r.heard.genre).toBe(true);
  });

  it('keeps a kind of beat the rules found by name', () => {
    expect(understandBeat('deep house groovy', model).brief.genre).toBe('d-deep-house');
    expect(understandBeat('festival EDM 128 bpm big drop in A minor', model).brief).toMatchObject({ genre: 'd-big-room', tempo: 128, root: 9, scale: 'minor' });
  });

  it('takes out sounds asked to be left out', () => {
    const r = understandBeat('tech house, no vocals, with piano', model);
    expect(r.brief.instruments).not.toContain('vocal-chop');
    expect(r.brief.instruments).toContain('piano');
  });

  it('turns off the drop when asked', () => {
    expect(understandBeat('big room no drop', model).brief.bigDrop).toBe(false);
  });

  it('lists words it does not know, and not the ones it does', () => {
    const r = understandBeat('dark trap with zorbly pads for my set', model);
    expect(r.unknown).toContain('zorbly');
    expect(r.unknown).not.toContain('dark');
    expect(r.unknown).not.toContain('my');
  });

  it('works without the model (rules only)', () => {
    const r = understandBeat('dark trap 140 with 808', null);
    expect(r.brief).toMatchObject({ genre: 'trap', tempo: 140 });
    expect(r.brief.instruments).toContain('808');
  });
});

describe('teaching a word', () => {
  it('changes what a request means, and is kept on the device', async () => {
    setWordStore(memoryWordStore());
    await loadTaughtWords();
    expect(understandBeat('zorbly beat', model).brief.genre).not.toBe('d-afro-house');
    await teachWord({ word: 'Zorbly', genre: 'd-afro-house' });
    expect(taughtWords().map((t) => t.word)).toEqual(['zorbly']);
    const r = understandBeat('zorbly beat', model, taughtWords());
    expect(r.brief.genre).toBe('d-afro-house');
    expect(r.unknown).not.toContain('zorbly');

    await teachWord({ word: 'shimmer', instrument: 'bells' });
    expect(understandBeat('house with shimmer', model, taughtWords()).brief.instruments).toContain('bells');
    expect(understand('house, no shimmer', model, taughtWords()).labels.not).toContain('bells');

    await teachWord({ word: 'stomper', energy: 5 });
    expect(understandBeat('techno stomper', model, taughtWords()).brief.energy).toBe(5);

    await forgetWord('zorbly');
    expect(understandBeat('zorbly beat', model, taughtWords()).brief.genre).not.toBe('d-afro-house');
    setWordStore(null);
  });
});
