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

## The sound model (`brain/sounds/soundModel.ts`)

`train-sounds.ts` trains it on the app's own recorded sounds in `docs/producer-samples`. It needs ffmpeg and takes about 2 minutes. The features of each file are cached in the system's temp folder.

### Input

- 129 numbers per sound, measured over its first 1.5 s:
  - the mel spectrum where it sounds, at its start, and how much it changes;
  - how it fades;
  - how noisy it is, and its brightness;
  - how pitched it is, its first 10 harmonics, and how high it plays;
  - how fast it starts.
- Loudness is left out.

### Model

- 129 → 64 → 32 → 17 kinds.
- The 32 numbers in the middle say what a sound sounds like. They power "Sounds like this": the 193 built-in recorded sounds are in an index in the file.
- The file is 31 KB.

### The 17 kinds

| Group | Kinds |
|---|---|
| Drums | kick, snare, clap, hi-hat, open hat or cymbal, tom, percussion |
| Notes | piano, electric piano, organ, guitar, bass, strings, pad or choir, brass, woodwind, synth |

### Learned from

- Labels come from:
  - each sound's category in the bank;
  - the General MIDI key of each kit hit;
  - the names in the one-shot pool.
- About 6,000 sounds in all.
- One sound or hit in five is kept back for testing. All its notes and velocity layers are kept back together.

### Accuracy (held out)

| | Right |
|---|---|
| Drum hits (726) | 93.5% |
| Single notes (618) | 61.7% |
| Whole instruments, three notes heard together (50) | 72.0% |
| Drum or not (1,344) | 98.3% |

Melodic sounds are the hard part: there are only about 200 recorded instruments to learn from.

So when sounds are imported, a sound is only tagged when:
- its name doesn't already say what it is;
- the model is at least 60% sure.

A lone hit only becomes a drum at 80% sure, and only for a clear drum: never "percussion". Every tag shows as "Sounds like …" and can be changed.

## The beat model (`brain/beats`)

### What it counts

- For each drum role (kick, snare, clap, hat, open hat, cymbal, tom, percussion) and each sixteenth of the bar, it counts how hard the hit is: none, soft, medium or hard.
- Each count is taken in context. The contexts go from broad to exact:
  1. the role;
  2. plus its place in the bar;
  3. plus the hit just before it, and whether the kick plays on that step;
  4. plus the two hits before it.
- Each exact context is counted over the broader one before it (back-off), so a rare context still gets a sensible answer.

### What it learns from

- **Its starting knowledge:** every starter style, plus every EDM kind of beat that Describe a beat makes. It builds this on the device in about half a second the first time. There is no file to ship.
- **On the device:** the person's saved styles from the library. That means the styles changed after they were made, newest first, up to 60.
- **The open style itself:** it counts too, so "More like this" stays close to the song.

### In the app

"Vary…" in the section header changes that section's drums:

| Button | What it does |
|---|---|
| More like this | Draws about a quarter of the steps again; keeps the hits it is sure of. |
| Less busy | Takes out about 30% of the hits, the least likely and least important first. The kick and snare it is sure of stay. |
| Busier | Adds about 30% more hits where the model most expects them (hats and percussion first). |
| Hit harder | Plays every hit harder, and the beats hardest. |
| Sound like my beats | Writes each bar again from the person's own beats: the likeliest of 12 tries, about as busy as the bar was. |

Notes that sit off the grid (triplets, swing) are always left as they were. Every change is one undo step.
