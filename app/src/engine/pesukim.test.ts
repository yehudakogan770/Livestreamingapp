import { describe, expect, it, test } from 'vitest';
import {
  introScale,
  kidsOf,
  namesOf,
  schoolsOf,
  MAX_MORE_CHILDREN,
  repairPesukim,
  addWord,
  englishFor,
  senseOf,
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
  meaningsFor,
} from './pesukim';
import { OLD_ENGLISH, PHRASES, SENSE, TWELVE_PESUKIM } from './pesukimText';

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
      const chunks = barChunks({ child: '', school: '', more: [], videoBefore: null, ...p });
      expect(chunks[0]![0]).toBe(0);
      expect(chunks.at(-1)![1]).toBe(wordsOf(p.text).length);
      chunks.slice(1).forEach(([a], i) => expect(a).toBe(chunks[i]![1]));
    }
    expect(barChunks({ child: '', school: '', more: [], videoBefore: null, ...TWELVE_PESUKIM[11]! }).length).toBeGreaterThan(1);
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
    // Bigger words also make the bar wider.
    expect(big.left).toBeLessThan(half.left);
    expect(barScale({ ...look, barSize: 5 })).toBe(0.25);
    expect(barScale({ ...look, barSize: 400 })).toBe(1);
  });
});

describe('word meanings', () => {
  it('every word of the 12 Pesukim has its meaning', () => {
    for (const p of TWELVE_PESUKIM) expect(p.english.split(' ').filter((w) => w === '_').length, p.translit).toBeLessThanOrEqual(1);
    expect(TWELVE_PESUKIM[3]!.english).toMatch(/^All Israel there-is for-them a-share/);
  });

  it('a show saved with the commas and periods gets just the words, keeping the child', () => {
    const old = {
      child: 'Levi',
      school: '',
      more: [],
      text: 'שְׁמַע יִשְׂרָאֵל, ה׳ אֱלֹקֵינוּ, ה׳ אֶחָד.',
      translit: 'Shema Yisrael, Hashem Elokeinu, Hashem Echad.',
      english: 'Hear, O-Israel: G-d is-our-G-d, G-d is-One.',
      translation: 'Hear, O Israel: G-d is our G-d, G-d is One.',
      videoBefore: null,
    };
    const [p] = withFixedMeanings([old])!;
    expect(p).toEqual({ ...old, text: TWELVE_PESUKIM[1]!.text, translit: TWELVE_PESUKIM[1]!.translit, english: TWELVE_PESUKIM[1]!.english });
    // A pasuk typed in by hand is left as it is.
    expect(withFixedMeanings([{ ...old, text: 'מִשֶּׁלִּי, שֶׁלִּי.' }])).toBeNull();
  });

  it('the words are just the words: no commas, periods or end-of-pasuk marks', () => {
    const n = (s: string) => s.split(' ').length;
    for (const p of TWELVE_PESUKIM) {
      for (const line of [p.text, p.translit, p.english]) expect(line, p.translit).not.toMatch(/[,.:;׃׀—–!?]/);
      expect([n(p.translit), n(p.english)], p.translit).toEqual([n(p.text), n(p.text)]);
    }
  });

  it('Pesukim made with an earlier version get the meanings they were missing', () => {
    // The first version (a word with no meaning) and the one after it both become today's.
    const old = standardPesukim().map((p, i) => ({
      ...p,
      english: i === 3 ? OLD_ENGLISH[3]!.replace('there-is to-them', 'have _') : OLD_ENGLISH[i]!,
    }));
    const fixed = withFixedMeanings(old)!;
    fixed.forEach((p, i) => expect(p.english).toBe(TWELVE_PESUKIM[i]!.english));
    expect(withFixedMeanings(fixed)).toBeNull();
    // A pasuk typed in by hand keeps its own meanings.
    expect(
      withFixedMeanings([{ child: '', school: '', more: [], text: 'שלום', translit: 'Shalom', english: 'Peace', translation: '', videoBefore: null }]),
    ).toBeNull();
  });

  it('words said together read as plain English', () => {
    const p = defaultPesukim();
    // "Torah tzivah lanu Moshe": not "The Torah commanded us Moshe".
    p.place.added = 3;
    expect(soundAndMeaning(p, false).meaning).toBe('The Torah that Moshe commanded us');
    const en = meaningsFor(p.pesukim[0]!, 0, 4);
    expect(en.slice(0, 4)).toEqual(['The Torah that Moshe commanded us', '', '', '']);
    // Words with no meaning of their own together: each word's meaning.
    expect(meaningsFor(p.pesukim[7]!, 1, 3).slice(1, 3)).toEqual(['to your children', 'and speak']);
    // One word: the run of words it is part of, in proper English.
    p.place.added = 0;
    expect(soundAndMeaning(p, false).meaning).toBe('The Torah that Moshe commanded us');
    // Every meaning of words together is for words that are there.
    PHRASES.forEach((list, i) => {
      const n = wordsOf(TWELVE_PESUKIM[i]!.text).length;
      for (const [a, z, t] of list) {
        expect(a < z - 1 && z <= n && t.trim().length > 0, `${i + 1}: ${a}-${z}`).toBe(true);
        expect(z - a, `${i + 1}: ${a}-${z}`).toBeLessThanOrEqual(MAX_ADDED + 1);
      }
    });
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
  expect(pasukName({ child: '', school: '', more: [], text: '', translit: '', english: '', translation: '', videoBefore: null }, 5)).toBe('Pasuk 5');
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

describe('the twelve in proper English', () => {
  it('cover every word of each pasuk, in order, with no gaps', () => {
    SENSE.forEach((runs, n) => {
      const words = wordsOf(TWELVE_PESUKIM[n]!.text).length;
      let at = 0;
      for (const [from, to, text] of runs) {
        expect(from, `pasuk ${n + 1}`).toBe(at);
        expect(to).toBeGreaterThan(from);
        expect(text.trim()).not.toBe('');
        at = to;
      }
      expect(at, `pasuk ${n + 1}`).toBe(words);
    });
  });

  it('show the run being said, so a word like אֶת is never left without English', () => {
    const p = standardPesukim([], [])[2]!;
    // "liros es atzmo": see himself, on the word being said.
    const at = (word: number) =>
      englishFor(p, word, word + 1, { pasuk: 2, word, whole: false, blank: false, intro: false, changedAt: 0, added: 0, started: true }, false);
    expect(at(6)[6]).toBe('see himself');
    expect(at(0)[0]).toBe('In every generation');
    // A line of the pasuk: each run once, the one being said on the word being said.
    const line = englishFor(p, 0, 8, { pasuk: 2, word: 6, whole: false, blank: false, intro: false, changedAt: 0, added: 0, started: true }, true);
    expect(line.filter(Boolean)).toEqual(['In every generation', 'a person must', 'see himself']);
    expect(line[6]).toBe('see himself');
  });

  it('a pasuk typed in, or with its word meanings changed, shows them word by word', () => {
    const p = { ...standardPesukim([], [])[6]!, english: 'In-the-beginning made G-d _ the-heavens and the-earth' };
    expect(senseOf(p)).toBeNull();
  });
});

describe('several children and their schools', () => {
  const p = {
    child: ' Mendel ',
    school: 'Oak Hill',
    more: [
      { name: 'Chaya', school: 'Oak Hill' },
      { name: '', school: 'No name, left out' },
      { name: 'Levi', school: 'Bais Yaakov' },
    ],
  };

  it('name every child in order, and each school once', () => {
    expect(kidsOf(p).map((k) => k.name)).toEqual(['Mendel', 'Chaya', 'Levi']);
    expect(namesOf(p)).toBe('Mendel, Chaya and Levi');
    expect(namesOf({ child: 'Mendel', school: '', more: [{ name: 'Chaya', school: '' }] })).toBe('Mendel and Chaya');
    expect(namesOf({ child: '', school: 'Oak Hill', more: [] })).toBe('');
    expect(schoolsOf(p)).toBe('Oak Hill · Bais Yaakov');
    // A show saved before schools still reads.
    expect(namesOf({ child: 'Dovid' } as never)).toBe('Dovid');
  });

  it('make the names smaller under a school line', () => {
    expect(introScale('Oak Hill')).toBeLessThan(introScale(''));
  });

  it('bring up the names before the pasuk when only a later child is typed', () => {
    const d = defaultPesukim();
    d.pesukim = standardPesukim();
    d.look.showName = true;
    d.pesukim[1]!.more = [{ name: 'Chaya', school: '' }];
    d.place = { ...d.place, pasuk: 0, word: wordsOf(d.pesukim[0]!.text).length - 1 };
    nextWord(d, 1);
    expect(d.place).toMatchObject({ pasuk: 1, intro: true });
  });

  it('keep the names and schools when the twelve are filled in again, and clean them up', () => {
    const list = standardPesukim([{ child: 'Mendel', school: 'Oak Hill', more: [{ name: 'Chaya', school: '' }] }]);
    expect(list[0]).toMatchObject({ child: 'Mendel', school: 'Oak Hill', more: [{ name: 'Chaya', school: '' }] });
    const d = defaultPesukim();
    d.pesukim = list;
    d.pesukim[0]!.more = [...Array(12)].map(() => ({ name: '  a   b ', school: '' })).concat([{ name: '', school: '' }]);
    repairPesukim(d);
    expect(d.pesukim[0]!.more).toHaveLength(MAX_MORE_CHILDREN);
    expect(d.pesukim[0]!.more[0]!.name).toBe('a b');
  });
});
