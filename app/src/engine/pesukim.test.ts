import { describe, expect, it, test } from 'vitest';
import {
  addWord,
  pasukName,
  latinFont,
  backWord,
  barChunks,
  barLayout,
  barScale,
  barRange,
  defaultPesukim,
  glossesOf,
  goTo,
  isNow,
  MAX_ADDED,
  nextWord,
  shownText,
  soundAndMeaning,
  standardPesukim,
  withFixedMeanings,
  wordsOf,
} from './pesukim';
import { TWELVE_PESUKIM } from './pesukimText';

describe('the 12 Pesukim', () => {
  it('come filled in, the three lines word for word', () => {
    expect(TWELVE_PESUKIM).toHaveLength(12);
    TWELVE_PESUKIM.forEach((p) => {
      const n = wordsOf(p.text).length;
      expect(wordsOf(p.translit).length, p.translit).toBe(n);
      expect(glossesOf(p.english).length, p.english).toBe(n);
    });
    expect(defaultPesukim().pesukim[1]!.text).toContain('שְׁמַע');
    expect(defaultPesukim().look.mode).toBe('bar');
  });

  it('keep "G-d" whole while hyphens join other words', () => {
    expect(glossesOf('Hear, O-Israel: G-d is-our-G-d')).toEqual(['Hear,', 'O Israel', 'G-d', 'is our G-d']);
  });

  it('show a long pasuk in stretches that hold every word once', () => {
    for (const p of TWELVE_PESUKIM) {
      const chunks = barChunks({ child: '', ...p });
      expect(chunks[0]![0]).toBe(0);
      expect(chunks.at(-1)![1]).toBe(wordsOf(p.text).length);
      chunks.slice(1).forEach(([a], i) => expect(a).toBe(chunks[i]![1]));
    }
    expect(barChunks({ child: '', ...TWELVE_PESUKIM[11]! }).length).toBeGreaterThan(1);
  });

  it("put the child's name before their pasuk only", () => {
    const p = defaultPesukim();
    p.pesukim[0]!.text = 'a b';
    p.pesukim[1]!.child = 'Chaya';
    p.pesukim[1]!.text = 'c d';
    nextWord(p, 1);
    nextWord(p, 2);
    expect(p.place).toMatchObject({ pasuk: 1, word: 0, intro: true });
    nextWord(p, 3);
    expect(p.place).toMatchObject({ pasuk: 1, word: 0, intro: false });
    backWord(p, 4);
    expect(p.place.intro).toBe(true);
    backWord(p, 5);
    expect(p.place).toMatchObject({ pasuk: 0, word: 1, intro: false });
    goTo(p, 1, 0, 6);
    expect(p.place.intro).toBe(true);
    goTo(p, 1, 0, 7);
    expect(p.place.intro).toBe(false);
  });
});

describe('the bar', () => {
  it('shows one word at a time, or the line when chosen for the event', () => {
    const p = defaultPesukim();
    p.place.word = 2;
    expect(barRange(p)).toEqual([2, 3]);
    p.look.barWords = 'line';
    const [a, b] = barRange(p);
    expect(a).toBeLessThanOrEqual(2);
    expect(b).toBeGreaterThan(3);
    p.look.barWords = 'one';
    p.place.whole = true;
    expect(barRange(p)[0]).toBe(0);
  });

  it('is half size to start, and its size can be changed (within limits)', () => {
    const look = defaultPesukim().look;
    expect(barScale(look)).toBe(0.5);
    const half = barLayout(look);
    const big = barLayout({ ...look, barSize: 100 });
    expect(big.he).toBeCloseTo(half.he * 2);
    expect(big.h).toBeCloseTo(half.h * 2);
    // Always half the screen wide, whatever the size.
    expect(big.left).toBe(half.left);
    expect(177.8 - half.left - half.right).toBeCloseTo(177.8 / 2);
    expect(barScale({ ...look, barSize: 5 })).toBe(0.25);
    expect(barScale({ ...look, barSize: 400 })).toBe(1);
  });
});

describe('word meanings', () => {
  it('every word of the 12 Pesukim has its meaning', () => {
    for (const p of TWELVE_PESUKIM) expect(p.english.split(' ').filter((w) => w === '_').length, p.translit).toBeLessThanOrEqual(1);
    expect(TWELVE_PESUKIM[3]!.english).toMatch(/^All Israel there-is to-them a-share/);
  });

  it('Pesukim made with an earlier version get the meanings they were missing', () => {
    const old = standardPesukim().map((p, i) => (i === 3 ? { ...p, english: p.english.replace('there-is to-them', 'have _') } : p));
    const fixed = withFixedMeanings(old)!;
    expect(fixed[3]!.english).toBe(TWELVE_PESUKIM[3]!.english);
    expect(withFixedMeanings(fixed)).toBeNull();
  });
});

test('add next word: words said together show together, Next moves past them, Back takes one off', () => {
  const p = defaultPesukim();
  const he = wordsOf(p.pesukim[0]!.text);
  const tr = wordsOf(p.pesukim[0]!.translit);
  expect(addWord(p, 1)).toBe(true);
  expect(shownText(p).text).toBe(he.slice(0, 2).join(' '));
  expect(soundAndMeaning(p, false).sound).toBe(tr.slice(0, 2).join(' '));
  expect(barRange(p)).toEqual([0, 2]);
  expect(isNow(p.place, 1) && !isNow(p.place, 2)).toBe(true);
  addWord(p, 2);
  addWord(p, 3);
  expect(addWord(p, 4)).toBe(false);
  expect(p.place.added).toBe(MAX_ADDED);
  backWord(p, 5);
  expect([p.place.word, p.place.added]).toEqual([0, MAX_ADDED - 1]);
  // Words 0 to MAX_ADDED - 1 were said together: Next goes to the word after them.
  nextWord(p, 6);
  expect([p.place.word, p.place.added]).toEqual([MAX_ADDED, 0]);
  expect(shownText(p).text).toBe(he[MAX_ADDED]);
  // Not with the whole pasuk, the name or the words hidden.
  p.place.whole = true;
  expect(addWord(p, 7)).toBe(false);
});

test('each pasuk is named by its first words', () => {
  const p = defaultPesukim();
  const names = p.pesukim.map((x, i) => pasukName(x, i + 1));
  expect(names[0]).toBe('Torah tzivah');
  expect(names[3]).toBe('Kol Yisrael');
  expect(pasukName({ child: '', text: '', translit: '', english: '', translation: '' }, 5)).toBe('Pasuk 5');
});

test('no colons on screen, and the words stay the same in number', () => {
  expect(wordsOf('שֶׁנֶּאֱמַר: וְעַמֵּךְ')).toEqual(['שֶׁנֶּאֱמַר', 'וְעַמֵּךְ']);
  expect(wordsOf("shene'emar: ve'ameich")).toEqual(["shene'emar", "ve'ameich"]);
});

test('the chosen font is used for every word, with a plain font for letters it lacks', () => {
  const p = defaultPesukim();
  p.look.font = 'David Libre';
  expect(latinFont(p.look)).toBe('"David Libre", "Segoe UI", system-ui, sans-serif');
});
