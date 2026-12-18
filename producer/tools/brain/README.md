# Lumora Producer's own models

Everything here is trained in plain TypeScript and ships with the app, so it
runs on the device. There is no outside service, no API key and nothing to
download later. The app's code is in `producer/src/brain/`.

Run any tool with the loader, from the repository root. It lets Node run the
app's TypeScript as it is:

```bash
node --experimental-transform-types --no-warnings \
  --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/<tool>.ts
```

| Tool | What it does |
|---|---|
| `read-song.ts <file>` | Prints what "Make a beat from a song" hears in a song: tempo, key, chords, sections and the drum rows. It needs ffmpeg. |
| `train-words.ts` | Trains the word model behind "Describe a beat" and writes `producer/src/brain/weights/words.bin`. Takes about 90 s. |

## The word model (`brain/words`)

### Input

- Each request is turned into hashed features in 8192 slots:
  - its words;
  - 3- and 4-letter pieces of each word, so typing slips and words run together still read;
  - pairs of words.
- Words after "no", "without" or "don't want" are marked as turned around. A comma or "but" ends that.

### Model

- A table of 64 numbers per slot.
- Two layers of 64.
- One output per label:

| Question | Answer |
|---|---|
| Kind of beat | One of 41, or none |
| Energy | 1–5, or none |
| Tempo word | Faster, slower, or none |
| Scale | Minor, major, or none |
| Moods | Any of 6 |
| Sounds wanted | Any of 23 |
| Sounds not wanted | Any of 23 |
| Song shape | Any of: half-time, big drop, build-up, no intro, no ending |

The file is 576 KB. The big tables are stored as 8-bit values with a scale per row.

### Learned from

- 60,000 made-up requests (`words-corpus.ts`). They are built from:
  - the names people use, including slang ("tekno", "riddim", "drumnbass");
  - typing slips;
  - "no …" phrasings;
  - filler words, and made-up words that mean nothing.
- 138 requests written by hand. Two in three of them are learned from (12 times over); one in three is kept back for testing.

### Reading a request in the app (`understand.ts`)

1. The rules in `app/describe.ts` read first. They stay exact about tempo, key and named kinds of beat.
2. The model fills in what the rules missed, by adding the plain words for its answers and reading again.
3. The model corrects the rules where they are wrong: "no vocals" takes vocals out, and "no drop" turns the drop off.
4. Words the model never learned are not passed to it, so it can't guess from how they look. They are offered under "Teach a word".
5. Taught words are kept in IndexedDB on the device and come before everything else.

### Accuracy

These are held-out results, measured on the 8-bit model as shipped. The trainer also stores them in the file (`meta.eval`).

| | 5,000 made-up requests (another seed) | 46 hand-written requests |
|---|---|---|
| Kind of beat (top 1, incl. none) | 96.0% | 95.7% |
| Kind of beat, where one was named | 96.8% | 95.5% |
| Energy | 97.2% | 93.5% |
| Tempo word | 99.3% | 97.8% |
| Scale | 99.4% | 100% |
| Moods (F1) | 96.7% | 88.4% |
| Sounds wanted (F1) | 93.4% | 96.6% |
| Sounds not wanted (F1) | 83.5% | 85.7% |
| Song shape (F1) | 99.0% | 94.7% |
| Every label right | 77.0% | 71.7% |

These numbers are for the model alone. In the app, the rules are added on top, so exact names, tempos and keys are always read right.
