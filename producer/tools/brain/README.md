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
| `stems/*.py` | Train and measure the stem splitter (Python with NumPy and SciPy, and PyTorch on the CPU for `train_stems_torch.py`; see below). |
| `drums/*` | Train the drum-step and bass-step models that read a song's drums and bass from its stems (see the end). |
| `chords/*` | Train and measure the chord model that reads a song's chords and key (see the end). |
| `notes/*` | Train and measure Audio to notes (a clip's melody, chords or drums into notes; see the end). |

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

## The stem splitter (`brain/stems`)

"Split stems" splits a song into drums, bass and everything else, on the
device. The training tools are Python (NumPy, SciPy, ffmpeg and, from the
second version, PyTorch on the CPU), because the
model learns from hours of made-up mixes; the app runs the same steps in
TypeScript (`splitStems.ts`), and the two give the same result to the third
decimal (checked on test mixes).

### How it splits

1. The song's spectrum: 2048-point frames every 512 samples at 44.1 kHz,
   left and right.
2. For each frame, the level of the mid (left plus right) in 256 bands (mel
   spaced, each at least one bin wide: single bins up to about 2.3 kHz;
   the model file says how many), at 11 moments around it (−16 to +16
   frames; the model file says which), how much of each band is in the sides, and the average level
   over ±32 frames (about ±0.4 s). Levels are against the whole song's
   average, so loudness doesn't matter.
3. The network: 3,328 numbers → 512 → 384 → 4 × 256: for each band, its
   answer for drums, bass, vocals and other. The app runs it eight frames
   at a time, four outputs for four frames in each pass.
4. The head (third version): small convolutions over frames and bands
   (3 × 3 kernels, 6 → 12 → 12 → 12 → 4 channels, dilated 1, 2, 4 and 1
   frames in time, so each band sees ±8 frames and ±4 bands). Its inputs are
   the network's four answers, the band's level and its side share; its
   output is added to the network's answers. A second, wider head (24
   channels, the same shape) does the same on the lowest 32 bands only (up
   to about 690 Hz), where a kick and a bass share the same bins. Then, for
   each band, the answers are made into shares that add up to 1 (softmax).
   The app runs the heads on tiles of 256 frames, with the 8 frames either
   side that they read.
5. Each bin gets its share from the two nearest bands; each stem is the
   song's own sound times its share, turned back into sound. So the stems
   add back up to the song exactly.

The file (`weights/stems.bin`) is 2.4 MB (8-bit weights for the network,
32-bit for the heads, which are 65 KB). The app splits a 3-minute song in
about 33 s on a 4-core cloud machine (Node, `bench.ts`; the Worker runs the
same code): the network about 16 s, the heads about 11 s, the spectra and
the stems about 6 s. That was 44.5 s (24, 13 and 8 s) before these, which
give exactly the same stems, sample for sample:

- The network works out four outputs for four frames at a time (each
  weight and input read serves four sums), on 64-bit inputs laid out frame
  by frame within each input; each sum still adds its inputs in the same
  order and is rounded to 32 bits as before.
- The heads' 3 x 3 convolutions read each band once as they slide along it.
- The FFT keeps each stage's twiddles in a row, does the first stage
  without multiplying and the short stages one twiddle at a time.

The second version takes about 32 s (before those). `parity_stems.py`
and `parity.ts` check the app against the
Python tools on test mixes (each stem within 56 dB or better of the Python
one; near-silent stems, below -50 dB, are left out of that, as 16-bit
output limits them).

### Learned from

Made-up songs, played with the app's own recorded sounds
(`docs/producer-samples`, decoded by `decode_samples.py`) by
`make_mixes.py`:

- 12 kinds of beat (house, techno, trance, trap, drum & bass, dubstep, pop,
  rock, hip hop, dembow, garage, ballad) at their tempos, with fills and
  random percussion; kit hits sometimes swapped for one-shots from the pool.
- Bass lines (roots, off-beats, eighths, long 808 notes, walking,
  syncopated) on the app's basses, sometimes driven for grit.
- One to three other parts: pads, stabs, piano comping, arpeggios, leads,
  low strings or brass, sometimes rain or crowd noise, with reverb.
- Vocals: a sung-voice synth (vowels, vibrato, slides, consonants) or the
  app's choir and voice sounds, with reverb. `VOICES=2` adds the many kinds
  of voice of `voices.py` (see "Vocals you can trust" below).
- Random levels, EQ, panning and kick sidechain ducking; sometimes a stem is
  left out.

About 12,000 mixes (2,000 of 8 s and 10,000 of 4 s), 3.4 million frames.
The Dec 18 model was that first model with its context widened from ±8 to
±16 frames (the new frames start with no weight, so it starts exactly where
it was), trained 3 more epochs (learning rate 1e-4) on 2,000 new 8 s mixes.

The second version (Dec 31) is new, with 256 bands, trained
with PyTorch (`train_stems_torch.py`, the same network and loss; the
targets kept as 8-bit shares to fit in memory) in three rounds, each on
about 2.5 million frames of fresh mixes (`STEM_BANDS=256`):

1. 14 epochs planned on 4,600 plain mixes and 1,000 produced ones (4–8 s);
   memory ran out after epoch 8, which was kept.
2. 8 epochs on from there (learning rate 5e-4, cosine) on plain mixes only
   (one batch of 1,000 6 s mixes new).
3. 6 epochs (3e-4) on 2,400 new plain mixes, and 5 more (2e-4) on 2,800
   newer ones; its weights are the average of those two.

Each round started from the one before with new mixes; going on with the
same mixes no longer helped (the held-out loss stopped falling).

The third version (Dec 31, `train_stems_v3.py`) keeps that network and adds
the heads after it (step 4 above). It trains on windows of 64 frames (the
network runs on 80 of them, for the heads' ±8), 16 windows a batch, with the
network going on at a lower learning rate than the heads and the same loss.
The heads' last layers start at zero, so training starts exactly at the
second version. Rounds, each on fresh mixes (about 2.2 million frames: 8 s
and 4 s plain mixes and a sixth of 6 s produced ones, `NO_PRODUCE` off for
those), each starting from the one before:

1. The main head alone (`HC=12`), 8 epochs (heads 1e-3, network 1e-4).
2. 6 more on new mixes (5e-4 and 2e-4).
3. The low head added (`LOW_BANDS=32 LC=24`), 5 epochs (5e-4 and 1e-4).
4. 5 more on new mixes (4e-4 and 1e-4).
5. 5 more on new mixes (3e-4 and 1e-4; 2.5 million frames, the produced
   mixes of round 4 kept, so about 30% produced); the shipped weights are
   the average of rounds 4 and 5.

About 4 minutes an epoch on 4 cores. Where the error was before the low
head: about 70% of the drums' and 68% of the bass's error was below 250 Hz,
in the same bins (kick against bass), which is why the low head is there.
The masks come out of the heads already sharper, so less sharpening is
needed (drums 1.5, bass 1.0, the rest 1.25; 1.25 for the drums measured
6.59 on the plain test mixes and 7.03 on the mastered ones).

`make_mixes.py` can also make the mixes more like finished songs
(`produce()`: 808 kicks on the drums, saturated or roomy drums, saturated
music, and a bus compressor and hard limiter on the whole mix, each as a gain
over time so the stems still add up). `NO_PRODUCE=1` turns it off for
training mixes; `PRODUCE_TEST=1` makes a second, mastered test set. Tried
and not kept (all measured on the test mixes):

- Training on with the produced mixes: drums 4.9, bass 5.0 (and on the
  mastered test set no better), so the 808 kicks and the limiter made the
  bass worse. The Dec 18 model learned from plain mixes only.
- Training from scratch with the loss weighted by power (`WPOW`) and by each
  stem's loudness (`SPOW`, as SDR counts): no better than the plain loss
  after the same training.
- A stereo Wiener filter on the masks (`WIENER_ALPHAS`): +0.05 dB drums and
  +0.5 dB everything else on the plain test mixes, but 0.1 dB worse drums on
  the mastered ones, so the app doesn't use it.
Training (`train_stems.py`): Adam, dropout 0.2, and random EQ on the input
(the same EQ on every instrument leaves their shares the same).
`train_stems_torch.py` does the same with batches of 1,024, dropout 0.1 and
a one-cycle learning rate (cosine when going on from a model), about 100 s
an epoch of 2.5 million frames on 4 cores.

One sound or kit in six is kept out of training; the 60 test mixes
(`eval_stems.py`) use only those.

### Measured (held out)

Median SDR (dB) over the 60 test mixes; the file keeps these numbers
(`meta.sdr`). The masks are sharpened in the app (each share to a power:
1.5 for drums, 1.0 for bass, 1.25 for the rest, then adding up to 1 again),
which measured best together on both test sets (1.75/1.25 for all: drums
5.69, bass 6.78, everything else 12.13 on the plain mixes, but worse on the
mastered ones).

| | Drums | Bass | Vocals | Other | Vocals and other together |
|---|---|---|---|---|---|
| The third version (as shipped, Dec 31: the network and its heads) | 6.55 | 7.69 | 10.23 | 7.44 | 12.92 |
| The second version (8-bit, Dec 31, 256 bands) | 5.71 | 6.75 | 7.46 | 6.14 | 12.09 |
| The Dec 18 model (96 bands) | 5.36 | 6.01 | 7.38 | 4.84 | 10.85 |
| The first model (8-bit) | 5.0 | 5.6 | 7.4 | 4.7 | 10.8 |
| Plain DSP: harmonic/percussive split, low band for bass | 0.7 | 2.8 | – | 0.1 | 7.8 |
| The ideal 256-band masks (from the true stems) | 9.66 | 10.97 | 13.63 | 11.14 | 15.60 |
| The ideal 96-band masks | 8.64 | 9.79 | 12.10 | 9.86 | 14.27 |

On 60 mastered test mixes (`PRODUCE_TEST=1`):

| | Drums | Bass | Vocals | Other | Vocals and other together |
|---|---|---|---|---|---|
| The third version (Dec 31) | 7.24 | 5.94 | 8.97 | 7.09 | 12.17 |
| The second version (Dec 31) | 6.35 | 4.97 | 7.46 | 5.89 | 11.44 |
| The Dec 18 model | 5.65 | 3.89 | 6.97 | 4.99 | 10.14 |
| The first model | 5.66 | 3.96 | – | – | 10.07 |

Finer bands raise the ceiling only a little (256 bands: drums 9.7; 384: 9.7),
so most of the gap to the ideal masks is the network, not the bands. Tried
and not kept: the Dec 18 model's masks averaged with the new ones (no
better than the new model alone).

The third version's rounds on the plain test mixes (drums, bass, vocals and
other together; drums sharpened 1.25): the main head 6.14, 7.11, 12.53;
round 2 6.13, 7.39, 12.57; with the low head 6.52, 7.43, 12.70; round 4
6.64, 7.61, 12.81; round 5 6.53, 7.64, 13.02; rounds 4 and 5 averaged 6.59,
7.69, 12.95. Averaging rounds 1 and 2 was no better than round 2. Each new
round's first epoch made the held-out loss worse before it got better (the
learning rate starts high again), and the held-out loss stopped falling
after about 4 epochs on the same mixes: fresh mixes are what helped.

The app offers Drums, Bass and Everything else. Vocals stay hidden: the
model learned voices only from the sung-voice synth and the choir sounds.

### Vocals you can trust, and keys and guitar (Jan 1: tried, not shipped)

The bar for showing a Vocals stem: at least 10 dB median on held-out voices,
on plain and on mastered mixes, with drums, bass and everything else no
worse. Not met, so the app is unchanged (the third version, as above).

`voices.py` makes far more varied voices than the first synth, all
synthesized (no recordings): a glottal source (harmonics with a tilt,
jitter, shimmer and breath noise pulsed with each cycle) through five moving
formants, a singer's formant and a nose; consonant bursts and hiss (s, sh,
ch, f, t, k, p, d), nasals, h, breaths between phrases. What they sing is a
score of syllables: sung lines (vibrato, scoops, slides, runs, legato),
hard-tuned lines, rap and talk (speech rhythm and falling pitch), EDM vocal
chops (short syllables re-pitched to the scale, gated, stuttered, some
reversed, some an octave up), doubles, harmonies a third or fifth away and
ad-libs, then a vocal chain (high-pass, saturation, sometimes a telephone
sound, tempo delay throws; reverb as before). Held-out voices: the test
mixes sing other vowels, and their formant size, vibrato rate, tilt and
breath come from the gaps between the training ranges.

Two held-out sets of 80 mixes with those voices (vocals in 90% of them),
plain and mastered (`VOICES=2 VOCAL_P=0.9 TEST_SEED=30000000`, `TEST_NAME`
`testv` and `testv_m`). Median SDR (dB), plain / mastered:

| | Drums | Bass | Vocals | Vocals and other together |
|---|---|---|---|---|
| The third version (as shipped) | 6.71 / 7.37 | 6.94 / 5.64 | 3.40 / 2.91 | 12.30 / 11.78 |
| Trained on the new voices (rounds 2–4 averaged) | 6.69 / 7.19 | 6.76 / 5.28 | 6.54 / 5.02 | 12.94 / 11.77 |
| The ideal 256-band masks | 10.67 / 10.98 | 10.28 / 9.10 | 13.68 / 12.36 | 16.29 / 15.61 |

So the shipped model's 10.2 dB on the first synth's voices said little:
on voices it never heard it gets 3.4. Training on the new voices
(`train_stems_v3.py` from the third version, four rounds of about 1.15
million frames of fresh mixes each, 3–4 epochs a round, the heads at
4e-4 and the network at 1e-4 or 2e-4; from round 3, 60% of the training
vocals from `voices.py` and the rest the first synth and the choir sounds,
85% and the choir sounds before; `VOCAL_P=0.7`) doubled that, but it levelled off at about 6.5 and
5: far from 10. The same models on the first test sets (plain / mastered):
drums 6.62 / 7.37, bass 7.71 / 5.73, everything else 12.74 / 11.91, a
little worse than the third version (6.55 / 7.24, 7.69 / 5.94, 12.92 /
12.17), so they are not shipped either. Also tried: each round alone
(vocals 6.4–6.7 and 4.5–4.9, the other stems up and down by 0.2–0.5 dB
from round to round), the vocals' masks sharpened less (1.0: +0.2 dB) or more (no better), and the
third version and a new round averaged half and half (the first test sets
nearly as before, vocals 5.0 / 3.9). Quiet vocals are the hard part: with
the vocals 10 dB or more under the mix most score under 4 dB. A bigger
network or a real multitrack set is what's next.

Piano/keys and guitar as split-outs of everything else: not trained, as
even the ideal 256-band masks only reach a median of 7.4 dB for keys and
9.9 dB for guitar (`ceiling_parts.py`, 40 held-out mixes, each with a keys
and a guitar part among its other parts), and the learned masks land about
3 dB under the ideal ones for every stem so far: keys would come out near 4
dB, under the 6 dB bar. Finer bands barely move the ceiling (see above).

### A separate vocal network (Jan 1, later: tried, not shipped)

The next try (`train_vocals.py`): the third version left as it is, and a
separate vocal network after it, a small U-Net over time and frequency
(256 bands and every frame, pooled to 128, 64 and 32 bands at half, a
quarter and an eighth of the frames; it reads about ±56 frames and ±56
bands around each band, where the third version's head reads ±8 and ±4).
Its input per band: the level, side share and long average and the third
version's four shares; it says each band's vocals share, and drums, bass
and other keep their shares of the rest (so the four stems still add up to
the song). The loss is each window's error over its vocals' weight, so
quiet vocals count as much as loud ones. Made-up mixes in rounds of about
1.45 million frames (`VOICES=2 VOCAL_P=0.8`, 8 s and 4 s plain mixes and
6 s produced ones: a third produced in rounds 1–2, half in round 3):

1. Channels 12, 16, 32 and 48 (at 256, 128, 64 and 32 bands), 10 epochs
   (learning rate 2e-3, cosine).
2. 10 more on new mixes (1.5e-3).
3. Widened to 16, 24, 48 and 64 (starting with the same answers), 8 more
   on new mixes (1.2e-3). About 340 s an epoch on 4 cores.

First, where the split can go (the best possible masks from the true
stems, median SDR, dB, plain / mastered held-out voice sets):

| | Vocals |
|---|---|
| The third version's "vocals and other" split in two perfectly (drums and bass as they are) | 11.23 / 9.36 |
| A perfect vocals share per band, the rest as above | 13.68 / 12.36 |
| A perfect share per FFT bin for every stem (finer than the bands) | 13.79 / 12.56 (40 mixes) |

So splitting only the third version's "vocals and other" can never reach
10 dB on mastered mixes, which is why the vocal network takes its share of
the whole band; and finer frequency barely helps (so the 256 bands are not
what holds vocals back).

Measured (median SDR, dB; "other" is everything else once vocals are
apart):

| Set | | Drums | Bass | Vocals | Other | Vocals and other together |
|---|---|---|---|---|---|---|
| Held-out voices, plain | The third version | 6.71 | 6.94 | 3.40 | 4.41 | 12.30 |
| | Round 1 | 6.76 | 6.93 | 7.89 | 6.53 | 12.81 |
| | Round 2 | 6.90 | 6.91 | 8.39 | 6.54 | 12.82 |
| | Round 3 (wider) | 6.88 | 6.96 | 8.70 | 6.77 | 12.91 |
| Held-out voices, mastered | The third version | 7.37 | 5.64 | 2.91 | 5.09 | 11.78 |
| | Round 1 | 7.42 | 5.80 | 5.90 | 6.63 | 12.06 |
| | Round 2 | 7.40 | 5.81 | 6.57 | 6.65 | 12.02 |
| | Round 3 (wider) | 7.43 | 5.82 | 6.82 | 6.87 | 12.02 |
| First test set, plain | The third version | 6.55 | 7.69 | 10.23 | 7.44 | 12.92 |
| | Round 2 | 6.59 | 7.66 | 11.18 | 7.68 | 12.92 |
| | Round 3 (wider) | 6.58 | 7.67 | 11.20 | 7.61 | 12.95 |
| First test set, mastered | The third version | 7.24 | 5.94 | 8.97 | 7.09 | 12.17 |
| | Round 2 | 7.16 | 5.94 | 9.96 | 7.53 | 12.17 |
| | Round 3 (wider) | 7.07 | 5.95 | 9.84 | 7.32 | 12.17 |

Better than the first try (6.54 / 5.02) and better on everything else,
but still far under the 10 dB bar on both held-out sets, and the drums on
the first mastered set drop 0.1–0.2 dB; so nothing changed in the app. Sharpening the vocals' share
(1.25) moves it by under 0.15 dB. By how loud the vocals are against the
whole mix (round 3, plain / mastered): 10 dB or more under, 2.7 / 2.8 dB
(11 and 24 mixes); 5–10 dB under, 7.3 / 7.2; closer than 5 dB, 9.9 / 9.8.
So even loud vocals only just reach 10, and quiet ones are where it fails.
Each round still added 0.3–0.5 dB, with the training and held-out losses
level (no overfitting), so it is not finished learning, but it is not
close either.

Speed and size: the vocal network adds 19.6 s to a 3-minute song at round
1–2's size (54.6 s in all, over the 50 s budget) and 37 s at round 3's
(72.3 s); the file would grow by about 0.4 and 0.8 MB. The app side is
written and checked against Python (`vocal-net-app.patch`: `stemModel.ts`
runs the network, `splitStems.ts` only when vocals are asked for apart
from everything else, so "Make a beat from a song", which asks only for
drums and bass, is unchanged; the stems agree with Python to 54 dB or
better), but not applied. Next: more rounds and a faster network (the
time budget is already used up), features the bands can't show (pitch and
harmonicity per frame, made from the audio in `make_mixes.py`), or real
multitracks with a clean license; with the current design a 10 dB median
on mastered mixes needs the vocals within 2.4 dB of perfect masks, where
every learned stem here lands 3–4 dB under.

### Pitch inputs and a faster vocal network (Jan 1, later still: tried, not shipped)

The third try at vocals, from the round-2 network (channels 12, 16, 32 and
48; 8.39 / 6.57), on one new round of about 1.6 million frames
(`VOICES=2 VOCAL_P=0.8`: 800 8 s and 1,400 4 s plain mixes, 1,200 6 s
produced ones, `SEED=53000000`):

- Pitch inputs (`PITCH=1`, `pitch_feats`): per frame, the strongest pitch
  from 80 to 1000 Hz on a quarter-tone grid, by a harmonic comb over the
  bands that are single FFT bins (up to about 2.3 kHz): up to 12 harmonics
  of the level's fourth root, each 0.85 of the one below, minus the same
  sum halfway between them. Three more inputs per band: that frame's
  harmonicity, the pitch, and how close the band sits to one of its
  harmonics (times the harmonicity). It follows a sung line with vibrato
  and costs under a second on a 3-minute song.
- Half the frame rate (`HALF=1`): pairs of frames averaged in, each answer
  used for both, so the network costs about half.
- Trained for a set time (`END_AT`, the learning rate's cosine over it),
  learning rate 5e-4, one thread each, three at once: A (pitch, half rate,
  after 9 half-epochs at 1e-3: 21 more half-epochs), B (pitch, full rate,
  10 half-epochs) and C (the same as B with the pitch inputs zeroed: the
  control).

Measured (median SDR, dB):

| Set | | Drums | Bass | Vocals | Other | Vocals and other together |
|---|---|---|---|---|---|---|
| Held-out voices, plain | Round 2 (the start) | 6.90 | 6.91 | 8.39 | 6.54 | 12.82 |
| | A: pitch, half rate | 6.87 | 6.90 | 8.58 | 6.65 | 12.79 |
| | B: pitch | 6.93 | 6.96 | 8.52 | 6.73 | 12.83 |
| | C: no pitch (control) | 6.90 | 6.96 | 8.53 | 6.68 | 12.82 |
| Held-out voices, mastered | Round 2 | 7.40 | 5.81 | 6.57 | 6.65 | 12.02 |
| | A | 7.44 | 5.79 | 6.41 | 6.86 | 12.04 |
| | B | 7.41 | 5.85 | 6.69 | 6.86 | 12.05 |
| | C | 7.41 | 5.85 | 6.70 | 6.85 | 12.06 |
| First test set, plain | Round 2 | 6.59 | 7.66 | 11.18 | 7.68 | 12.92 |
| | A | 6.58 | 7.67 | 11.02 | 7.61 | 12.93 |
| | B | 6.58 | 7.66 | 11.03 | 7.68 | 12.93 |
| | C | 6.58 | 7.66 | 11.13 | 7.66 | 12.93 |
| First test set, mastered | Round 2 | 7.16 | 5.94 | 9.96 | 7.53 | 12.17 |
| | A | 7.18 | 5.94 | 10.06 | 7.26 | 12.15 |
| | B | 7.14 | 5.95 | 10.04 | 7.53 | 12.17 |
| | C | 7.15 | 5.94 | 10.04 | 7.55 | 12.17 |

(The third version alone: 6.55, 7.69, 10.23, 7.44, 12.92 on the first
plain set and 7.24, 5.94, 8.97, 7.09, 12.17 mastered, so the drums there
still drop 0.06–0.10 dB.)

So the pitch inputs add nothing (B and C within 0.02 dB everywhere: the
network already reads what the comb finds from the single-bin bands), half
the frame rate costs about 0.3 dB on mastered mixes, and another round of
the same network moves vocals by about 0.1 dB, where the wider round-3
network reached 8.70 / 6.82. Nothing changed in the app.

Speed and size: at half the frame rate the vocal network adds about 10–12 s
to a 3-minute song (46.2 s in all with vocals against 33.8 s without, on
the same busy 4-core machine; the 50 s budget holds), and about 0.4 MB to
the file (2.81 MB). `vocal-net-app.patch` now reads `pitch` and `half` from
the file's `meta.vocals` (the stems agree with Python to 67 dB or better on
3 test mixes). Next: the same design is stuck about 3.5 dB short on
mastered mixes, so what helps has to be new information or a new kind of
model, not more of this: real multitracks with a clean license (the
made-up voices may not teach what real singing sounds like through a
master bus), phase or stereo cues per bin (the bands keep only level and
side share), or a model that reads the spectrum at finer time and
frequency for vocals alone (the learned stems land 3–4 dB under perfect
band masks, and vocals need to be within 2.4).

`make_groove_songs.py` and `groove-eval.ts` score "Make a beat from a
song" on 24 test songs with known grooves (F1 per sixteenth; `STEM_BIN`
scores another model file):

| | Kick | Snare/clap | Hi-hats | Bass | Tempo right |
|---|---|---|---|---|---|
| The whole song | 0.64 | 0.35 | 0.68 | 0.47 | 20 of 24 |
| Third version, step models and the meter (the app, Jan 1; see below) | 0.94 | 0.90 | 0.95 | 0.96 | 22 |
| Third version, read by the step models (later Dec 31; see below) | 0.86 | 0.79 | 0.93 | 0.90 | 20 |
| Third version, drums stem alone, step models | 0.86 | 0.79 | 0.93 | 0.55 | 20 |
| Third version: drums stem (read by rules) | 0.74 | 0.33 | 0.80 | 0.49 | 20 |
| Third version: drums and bass stems (read by rules) | 0.74 | 0.33 | 0.80 | 0.51 | 20 |
| Second version: drums stem | 0.72 | 0.34 | 0.77 | 0.49 | 20 |
| Second version: drums and bass stems | 0.72 | 0.34 | 0.77 | 0.45 | 20 |

The Dec 18 model's drums stem gave 0.75 and 0.77 (kick, hats), and its bass
stem read the bass worse (0.37). With the third version the bass reads a
little better from the bass stem, so the app now reads it from there
(`readSong.ts`). (The round-3 weights gave kick 0.76, snare/clap 0.36 and
hats 0.79 but bass 0.47 from the bass stem: the drum numbers move by a few
hundredths between close models.)

### Run it

```bash
python3 producer/tools/brain/stems/decode_samples.py <cache>             # ~4 min, 2.2 GB
CLIP_S=8 python3 producer/tools/brain/stems/make_mixes.py <cache> <data> 2000 60
CLIP_S=4 SEED=100000 TRAIN_NAME=train2 python3 producer/tools/brain/stems/make_mixes.py <cache> <data> 5000 0
H1=384 H2=256 python3 producer/tools/brain/stems/train_stems.py <data> 10
# then on more mixes (SEED=300000, TRAIN_NAME=train3), going on from it:
H1=384 H2=256 INIT=<data>/model.npz LR=5e-4 TRAIN_FILES=train2,train3 python3 producer/tools/brain/stems/train_stems.py <data> 6
ALPHA=1.5 ALPHAS=1.0,1.5 python3 producer/tools/brain/stems/eval_stems.py <data> --write
# the Dec 18 model: the context widened and trained on from the first one, on plain mixes
CLIP_S=8 SEED=500000 NO_PRODUCE=1 TRAIN_NAME=trainc python3 producer/tools/brain/stems/make_mixes.py <cache> <data> 2000 0
export STEM_OFFSETS=-16,-8,-4,-2,-1,0,1,2,4,8,16
H1=384 H2=256 INIT_BIN=<first stems.bin> LR=1e-4 TRAIN_FILES=trainc python3 producer/tools/brain/stems/train_stems.py <data> 3
ALPHA=1.75:1.25:1.25:1.25 ALPHAS=1.5,1.75:1.25:1.25:1.25 python3 producer/tools/brain/stems/eval_stems.py <data> --write
# the second version (Dec 31): 256 bands, PyTorch, rounds of fresh mixes (each about 2.5M frames)
export STEM_BANDS=256 STEM_OFFSETS=-16,-8,-4,-2,-1,0,1,2,4,8,16
CLIP_S=8 SEED=1000000 NO_PRODUCE=1 TRAIN_NAME=train_a python3 producer/tools/brain/stems/make_mixes.py <cache> <data> 1200 0
#   (and train_b: CLIP_S=4 SEED=2000000 2400; train_c: CLIP_S=6 SEED=3000000 1000 produced; train_d: CLIP_S=4 SEED=4000000 1000)
H1=512 H2=384 MODEL=<data>/m1.npz python3 producer/tools/brain/stems/train_stems_torch.py <data> 14
#   (train_e: CLIP_S=6 SEED=5000000 1000)
INIT=<data>/m1.npz LR=5e-4 TRAIN_FILES=train_a,train_b,train_d,train_e MODEL=<data>/m2.npz python3 producer/tools/brain/stems/train_stems_torch.py <data> 8
#   (train_f: CLIP_S=8 SEED=6000000 1200; train_g: CLIP_S=4 SEED=7000000 1200)
INIT=<data>/m2.npz LR=3e-4 TRAIN_FILES=train_b,train_e,train_f,train_g MODEL=<data>/m3.npz python3 producer/tools/brain/stems/train_stems_torch.py <data> 6
#   (train_h: CLIP_S=8 SEED=8000000 1200; train_i: CLIP_S=4 SEED=9000000 1600)
INIT=<data>/m3.npz LR=2e-4 TRAIN_FILES=train_f,train_g,train_h,train_i MODEL=<data>/m4.npz python3 producer/tools/brain/stems/train_stems_torch.py <data> 5
#   then average m3 and m4 (every tensor; the input scaling is the same) into <data>/m34.npz
MODEL=<data>/m34.npz ALPHA=1.5:1.0:1.25:1.25 ALPHAS=1.5:1.0:1.25:1.25 python3 producer/tools/brain/stems/eval_stems.py <data> --write
# the third version (Dec 31): the heads after that network, rounds of fresh mixes (each about 2.2M frames)
#   (train_a: CLIP_S=8 SEED=11000000 1200 NO_PRODUCE=1; train_b: CLIP_S=4 SEED=12000000 2400 NO_PRODUCE=1; train_c: CLIP_S=6 SEED=13000000 600 produced)
INIT_BIN=producer/src/brain/weights/stems.bin MODEL=<data>/r1.npz python3 producer/tools/brain/stems/train_stems_v3.py <data> 8
#   (train_d/e/f: the same with SEED=14000000, 15000000, 16000000)
INIT=<data>/r1.npz TRAIN_FILES=train_d,train_e,train_f LR=5e-4 LR_MLP=2e-4 SEED=2 MODEL=<data>/r2.npz python3 producer/tools/brain/stems/train_stems_v3.py <data> 6
#   (train_g/h/i: 1500 8 s, 2400 4 s, 700 6 s produced; SEED=17000000, 18000000, 19000000)
export LOW_BANDS=32 LC=24
INIT=<data>/r2.npz TRAIN_FILES=train_g,train_h,train_i LR=5e-4 LR_MLP=1e-4 SEED=3 MODEL=<data>/r3.npz python3 producer/tools/brain/stems/train_stems_v3.py <data> 5
#   (train_j/k/l: the same with SEED=20000000, 21000000, 22000000)
INIT=<data>/r3.npz TRAIN_FILES=train_j,train_k,train_l LR=4e-4 LR_MLP=1e-4 SEED=4 MODEL=<data>/r4.npz python3 producer/tools/brain/stems/train_stems_v3.py <data> 5
#   (train_m/n/o: the same with SEED=23000000, 24000000, 25000000)
INIT=<data>/r4.npz TRAIN_FILES=train_l,train_m,train_n,train_o LR=3e-4 LR_MLP=1e-4 SEED=5 MODEL=<data>/r5.npz python3 producer/tools/brain/stems/train_stems_v3.py <data> 5
#   then average r4 and r5 (every tensor but mean, std, dil and low_bands) into <data>/r45.npz
MODEL=<data>/r45.npz ALPHA=1.5:1.0:1.25:1.25 ALPHAS=1.5:1.0:1.25:1.25 python3 producer/tools/brain/stems/eval_stems.py <data> --write
unset STEM_BANDS STEM_OFFSETS LOW_BANDS LC
# vocals from many kinds of voice (Jan 1, not shipped): the held-out voice sets, then rounds of fresh mixes
export STEM_BANDS=256 STEM_OFFSETS=-16,-8,-4,-2,-1,0,1,2,4,8,16 LOW_BANDS=32 LC=24
CLIP_S=8 VOICES=2 VOCAL_P=0.9 TEST_SEED=30000000 TEST_NAME=testv python3 producer/tools/brain/stems/make_mixes.py <cache> <data> 0 80
#   (and testv_m: the same with PRODUCE_TEST=1; each round r: 600 8 s and 1200 4 s plain mixes, 700 6 s produced ones,
#    VOICES=2 VOCAL_P=0.7 SEED=40000000+100000*r, TRAIN_NAME train_a/b/c, into <round dir>)
INIT_BIN=producer/src/brain/weights/stems.bin LR=4e-4 LR_MLP=2e-4 MODEL=<data>/m1.npz python3 producer/tools/brain/stems/train_stems_v3.py <round dir> 4
MODEL=<data>/m1.npz MODEL_ONLY=1 TEST=testv ALPHAS=1.5:1.0:1.25:1.25 python3 producer/tools/brain/stems/eval_stems.py <data>
unset STEM_BANDS STEM_OFFSETS LOW_BANDS LC
STEM_BANDS=256 python3 producer/tools/brain/stems/ceiling_parts.py <cache> 40   # the keys and guitar ceiling
# the separate vocal network (Jan 1, later; not shipped): rounds of about 1.45M frames into <round dir> (STEM_BANDS=256 ...,
#   VOICES=2 VOCAL_P=0.8: CLIP_S=8 NO_PRODUCE=1 800, CLIP_S=4 NO_PRODUCE=1 1400, CLIP_S=6 produced 900; round 3: 600, 1000, 1400;
#   SEED=50000000, 51000000, 52000000), then (the inputs are made once into the round dir; its train_*.npz can then go)
FLOOR=0.05 LR=2e-3 VCH=12,16,32,48 MODEL=<data>/v1.npz python3 producer/tools/brain/stems/train_vocals.py <round 1> 10
FLOOR=0.05 LR=1.5e-3 VCH=12,16,32,48 INIT=<data>/v1.npz MODEL=<data>/v2.npz python3 producer/tools/brain/stems/train_vocals.py <round 2> 10
FLOOR=0.05 LR=1.2e-3 VCH=16,24,48,64 INIT=<data>/v2.npz MODEL=<data>/v3.npz python3 producer/tools/brain/stems/train_vocals.py <round 3> 8
IDEAL=1 VCH=16,24,48,64 MODEL=<data>/v3.npz python3 producer/tools/brain/stems/train_vocals.py --eval <data> testv,testv_m,test,test_m
#   a model file with it (write_bin in train_vocals.py), the app side (git apply producer/tools/brain/stems/vocal-net-app.patch),
#   then parity_stems.py / parity.ts with BIN= / STEM_BIN=, and bench.ts with STEM_VOCALS=1
# pitch inputs and half the frame rate (Jan 1, later still; not shipped): one round of about 1.6M frames into <round 4>
#   (800 8 s, 1400 4 s plain, 1200 6 s produced; SEED=53000000, VOICES=2 VOCAL_P=0.8), then (END_AT: a clock time)
PITCH=1 HALF=1 FLOOR=0.05 VCH=12,16,32,48 EPOCH_FRAC=0.5 LR=5e-4 END_AT=<time> INIT=<data>/v2.npz MODEL=<data>/vA.npz python3 producer/tools/brain/stems/train_vocals.py <round 4> 200
#   (B: PITCH=1 HALF=0; C: the same with ZERO_PITCH=1; --eval with the same PITCH / HALF)
# measure a model file as it is (it says its own bands and frames); check the app against Python
BIN=producer/src/brain/weights/stems.bin python3 producer/tools/brain/stems/eval_stems.py <data>
python3 producer/tools/brain/stems/parity_stems.py <data> <dir> 3
node --experimental-transform-types --no-warnings --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/stems/parity.ts <dir> 3
# how long the app takes on a 3-minute song (STEM_BIN=<file> for another model)
node --experimental-transform-types --no-warnings --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/stems/bench.ts 180
```

The made-up mixes take about 8 GB (96 bands) or 3 GB per 1,000 8 s mixes
(256 bands; about 2 GB since Jan 1, when `make_mixes.py` started keeping the
shares as 8-bit as training does); delete them when done. `PROCS` sets how
many processes make them (4). Training the 256-band model takes about
10 GB of memory for 2.5 million frames: make mixes while it isn't running.

## The drum-step and bass-step models (`brain/sounds/drumSteps.ts`, `bassSteps.ts`)

"Make a beat from a song" reads the song's drums and bass from the stems
(above). These two small models say what starts on each 16th of the found
beat grid. The tools are in `producer/tools/brain/drums`.

### Input

- **Drum steps** (54 numbers a step, from the drums stem): in eight bands
  (30–90 Hz, 90–180, 180–400, 400–1k, 1–2.5k, 2.5–5k, 5–8k, 8–11k), each
  band's biggest rise near the step, its level just before the attack and
  1, 4, 8 and 14 frames (12, 46, 93 and 163 ms) after it; how noise-like the
  1–4 kHz mids are just after; and where the step is in its beat. Levels are
  logs against the song's own loud level in each band (its 99th
  percentile), so loudness and EQ matter less.
- **Bass steps** (14 numbers, from the bass stem): how much the lowest 20
  FFT bins (about 20–430 Hz) rise near the step; the low end's level before
  and 1, 3, 6 and 10 frames after; how much its shape changes across the
  step (a new note); the drum model's kick chance there (a kick bleeds into
  the bass stem); and where the step is in its beat.

### Model

Inputs → 32 → 32 → answers (ReLU, then a chance for each answer): kick,
snare or clap, closed hat, open hat for the drums; a note starting for the
bass. The weights are TypeScript files (`drumStepsWeights.ts`, 27 KB;
`bassStepsWeights.ts`, 14 KB), so the song reader's Worker needs nothing
loaded. A hit is read at a chance over 0.5; the bar's groove is then the
usual one (a hit where most bars have one), and snare or clap is still told
apart by the drum's body, as before. A stem that is all but silent (below
5% of the song's level) is read by the rules instead.

The beat grid is also lined up with the drums stem now (it was the whole
song): that alone lifted the kick from 0.74 to 0.81.

### Learned from

`make_step_songs.py`: 400 songs of 20 s, each one repeating drum bar and
bass bar with the steps written down (the kinds of beat, kits, basses and
other parts of `make_mixes.py`, with the sounds kept for training; a third
made loud like a mastered song). `step-data.ts` splits them with the app's
splitter and reads the steps on the true grid, three times each, moved by up
to ±15 ms and stretched by up to ±0.2% as a found grid can be (194,000
steps). `train_steps.py` trains each (PyTorch, AdamW, a minute) and keeps
the epoch with the lowest loss on 48 held-out songs (held-out sounds, 30 s).

### Accuracy (held out)

Per step, on the held-out songs' true grid: kick 0.91, snare/clap 0.93,
closed hat 0.88, open hat 0.74, bass 0.90 (F1). In the app, on the 24
groove test songs (`stems/groove-eval.ts`, table above) and on the 48
held-out songs (rules → step models): kick 0.76 → 0.86, snare/clap 0.45 →
0.85, hi-hats 0.76 → 0.93, bass 0.43 → 0.84, tempo 40 of 48 both. Most of
what was left was the tempo read at half or double (a slow ballad's
half-time feel) and the bar's first beat a step or two off: the meter
(below) is for those.

Tried and not kept: finding the tempo from the drums stem (or the drums
stem and the song together): one more right on the held-out songs, one
fewer on the 24.

### Run it

```bash
python3 producer/tools/brain/stems/decode_samples.py <cache>
CLIP_S=20 python3 producer/tools/brain/drums/make_step_songs.py <cache> <train> 0 400 train
CLIP_S=30 python3 producer/tools/brain/drums/make_step_songs.py <cache> <held> 0 48 test 40000000
node --experimental-transform-types --no-warnings --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/drums/step-data.ts <train> 400 <data>/train 3
node --experimental-transform-types --no-warnings --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/drums/step-data.ts <held> 48 <data>/held 1
python3 producer/tools/brain/drums/train_steps.py drums <data>/train <data>/held
# again with the new drum model (the bass model reads its kick chance), then the bass model
node --experimental-transform-types --no-warnings --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/drums/step-data.ts <train> 400 <data>/train 3
node --experimental-transform-types --no-warnings --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/drums/step-data.ts <held> 48 <data>/held 1
python3 producer/tools/brain/drums/train_steps.py bass <data>/train <data>/held
# score the app on the groove test songs (and the held-out step songs: <held> 48)
python3 producer/tools/brain/stems/make_groove_songs.py <cache> <groove> 24
node --experimental-transform-types --no-warnings --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/stems/groove-eval.ts <groove> 24
# the harder test songs, the swung ones and the meter's training songs
python3 producer/tools/brain/stems/make_real_groove_songs.py <cache> <real> 48
SWING=1 python3 producer/tools/brain/stems/make_real_groove_songs.py <cache> <swing> 24 test 70000000
python3 producer/tools/brain/stems/make_real_groove_songs.py <cache> <train1> 240 train 60000000
#   (and 4 x 40 more with TEMPOS=60,180, seeds 61000000, 61001000, 61002000, 61003000)
node --experimental-transform-types --no-warnings --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/stems/groove-eval.ts <real> 48
# the meter: split the training songs (groove-eval.ts keeps the stems; FROM=<i> runs a part), then
node --experimental-transform-types --no-warnings --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/drums/meter-data.ts <train1> 240 <data>/m1.json
python3 producer/tools/brain/drums/train_meter.py <data>/m1.json <data>/m2.json ...
```

The first `step-data.ts` run splits the 400 songs (about 25 minutes; the
stems are kept next to the songs, so the second run takes a minute). The
songs and stems take about 3 GB: delete them when done. The groove test
songs keep their split stems next to them (`<i>.drums22`, `<i>.bass22`), so
scoring again takes about a second a song; the 400 meter training songs
are about 6 GB.

## The meter (`brain/sounds/meter.ts`)

With the drums stem, two small learned scores settle the song's meter from
what the drum-step model hears (Jan 1):

- **Tempo.** The tempo found first, its half, its double, two thirds and
  three halves are each read again: beats tracked, 16ths laid out, the
  drum-step model run on them. Each gets a score from 25 numbers: how
  likely a kick, a snare or clap and a hat are at each place in the beat
  (in all and at the likeliest place), a kick and a back beat a beat, how
  they change from beat to beat and every other beat, the tempo (and its
  square), how well its pulse fits the attacks, and the drum numbers again
  times the tempo (what is usual changes with the tempo). The highest wins.
- **Where the bars start**, to the 16th: each of the 16 ways is scored from
  15 numbers: the kick's and the back beat's chances on the bar's first
  16th, its middle, beats 2 and 4, the other 8ths and the other 16ths; the
  hats on the beats, the 8ths between and the other 16ths; and how much the
  chords change on the bar's first 16th and on its other beats (two beats
  after against two before, from pitch frames wholly on their side). When
  the winner is a 16th or two off a beat, the beats move onto it.
- **Swing.** Where the off-beat 16ths land is read from the drums stem (a
  peak of its own, at least 8 of them, and at least half of those found
  between 35% and 80% of the pair). When the song swings, the steps are
  read again on the swung 16ths, so swung hits land on their step; a section
  with too few off-beat hits takes the song's swing. The made beat plays
  that swing (`fromSong.ts`).

The weights (`meterWeights.ts`, 40 numbers) come from `train_meter.py`:
softmax and cross-entropy over each song's choices, a little weight decay,
trained on 400 songs of `stems/make_real_groove_songs.py` with the sounds
kept for training (240 at 70–175 BPM, 160 at 60–180), read by
`drums/meter-data.ts`. 5-fold held out: the right tempo 99.0% (the first
reading alone: 89.7%), the right bar start 97.5%. Adding three halves and
two thirds put the right tempo among the choices for 397 of the 400 songs
(233 of 240 with half and double only). It costs about 0.1 s on a
3-minute song.

### The harder test songs

`stems/make_real_groove_songs.py` makes songs more like real ones: 45 s
with a verse, a breakdown (drums and bass out, a snare build into the drop)
and a drop; a fill at the end of every 4 or 8 bars; swung 16ths (55–66%)
on half the house, garage, techno, pop, hip hop, ballad and dembow songs;
70–175 BPM with half-time trap and dubstep and drum & bass; the song
starting anywhere in its first bar; about a third mastered loud. The
drop's groove is the answer. 48 of them (held-out sounds), and 24 more all
swung (`SWING=1`, each with off-beat 16ths to hear it on). `groove-eval.ts`
also scores the bar's first beat (a bar line read within a third of a 16th
of a true one, with the tempo right) and the swing (within 0.03).

| | Kick | Snare/clap | Hi-hats | Bass | Tempo | Bar start | Swing |
|---|---|---|---|---|---|---|---|
| **48 harder songs**, before (step models, Dec 31) | 0.76 | 0.72 | 0.90 | 0.72 | 36 of 48 (8 double, 4 half) | 28 | 42 |
| 48 harder songs, with the meter | 0.96 | 0.92 | 0.94 | 0.95 | 46 (2 double) | 46 | 46 |
| **24 swung songs**, before | 0.86 | 0.87 | 0.92 | 0.90 | 19 of 24 (5 double) | 16 | 7 |
| 24 swung songs, with the meter | 0.96 | 0.92 | 0.94 | 0.97 | 23 (1 double) | 23 | 20 |
| **24 groove test songs**, before | 0.86 | 0.79 | 0.93 | 0.90 | 20 of 24 (3 double, 1 half) | 14 | 24 |
| 24 groove test songs, with the meter | 0.94 | 0.90 | 0.95 | 0.96 | 22 (2 double) | 20 | 24 |
| **48 held-out step songs**, before | 0.86 | 0.85 | 0.93 | 0.84 | 40 of 48 (4 double, 2 half) | 28 | 44 |
| 48 held-out step songs, with the meter | 0.95 | 0.97 | 0.95 | 0.95 | 47 (1 double) | 46 | 48 |

The swing was off by 0.07 on average on the swung songs before (the
readings were thrown off by the next beat's attack and read straight);
now 0.02. What is left: slow ballads (64–74 BPM) read at double tempo,
whose half-time feel at 130–148 sounds like trap; a dembow beat's bar
start a beat early (its kicks are the same on every beat); and a few swung
songs read straight when only one or two drums play the off-beat 16ths.
Tried: the chord change read from the beat before and after (as before)
in place of frames wholly on each side: about the same on the test songs,
but it put the bar start half a beat late on a plain test loop (a pitch
frame hears 0.19 s either side).

The commands are under the step models' "Run it" above.

## The chord model (`brain/sounds/chords.ts`)

"Make a beat from a song" reads the chord on every beat and the key from
those chords (Jan 1; diminished and half-diminished chords, held notes
and the phrase start added the same day). The tools are in
`producer/tools/brain/chords`.

### Input

- The music without the drums and bass: the song less the drums and bass
  stems (the stems add back up to the song). A song that wasn't split (over
  10 minutes) is read whole.
- Pitch frames at 11,025 Hz: 4096-point FFT every 1024 samples (93 ms);
  each spectral peak counts for its pitch class (the square root of its
  level, less when it lies between two notes): the music from 100 Hz to
  4.2 kHz, the bass stem from 30 to 300 Hz.
- For each found beat, from all the frames between it and the next: the
  music's 12 pitch classes and the bass's 12, each as shares that add up
  to 1, and the two levels (logs against the song's loud beats); then the
  music's held notes, twice: each pitch class's lowest share over the
  beat's frames, and its level where it sounds in two frames running (a
  lead's passing note comes and goes inside the beat, the chord under it
  stays): 50 numbers.

### Model

- For each of the 12 roots, the 50 numbers turned so that the root comes
  first → 32 → 32 → 8 kinds (major, minor, 7, maj7, m7, dim, m7b5, sus4),
  the same weights for every root; a softmax over the 96 chords.
- The chord sequence: Viterbi over the beats. A change costs 1 (log) on a
  bar line, 1.5 on the bar's third beat and 5 on its second and fourth; a
  chord outside the key costs 0.5.
- The key: each of the 24 keys is scored from 11 numbers (time on its
  tonic chord, on the chords a fourth and a fifth up, on its other chords
  and outside it; how many 4-bar phrases start on its tonic, counted from
  the first bar and again from the bar where most of the found sections
  start; the first and last chord; how the song's notes fit its Krumhansl
  profile; minor or not), the highest wins. A loop such as Am F C G is the
  same loop as C G Am F: where the song's phrases start tells A minor from
  C major, so the key is read once the song's sections are found. The
  chords are read once without a key, the key from them, the chords again
  with the key, and the key again.
- The weights are a TypeScript file (`chordWeights.ts`, 27 KB), so the song
  reader's Worker needs nothing loaded. It reads about as fast as before
(the pitch frames take most of the time: about 0.6 s on a 3-minute song).
- Each bar keeps its chord on its first beat, plus the changes inside it;
  `fromSong.ts` writes them the way the Song plays them ("F G", "C . . G7"),
  with the key's sharps or flats ("G# minor" with E, F# and B).

### Learned from

`make_chord_songs.py`: made-up songs of 30 s with the training sounds
(built like `make_real_groove_songs.py`'s: a verse, a breakdown
without drums and bass and a drop, fills, swing on some, starting anywhere
in a bar, a third mastered loud), in major (40%) and minor keys with EDM
progressions, sevenths on about a third, sus4 chords (some resolving on
beat 3), chords of two bars, two a bar, a bar of three beats and one, or
pushed an 8th early; played by one to three of pads, stabs, piano
comping, plucked arpeggios (voicings turned and doubled), often a lead
melody (chord notes on the beats, scale notes between) and sometimes a sung
line; the bass on each chord's root. With `MORE=1` (400 of the 480
training songs) also: progressions with ii° or iiø in minor and vii° in
major (iiø when the song plays sevenths), a diminished chord passing a half
step below the next chord on some, and leads that hold notes outside the
chord over the beat (suspensions and passing notes) on 60% of the leads.
The 48 test songs are made without it, exactly as before. `chord-data.ts`
reads the songs as the app does (split with the app's splitter, the app's
beats, bars and sections) and labels each found beat with the true chord
at its middle. `train_chords.py` trains the network (PyTorch, AdamW, 40
epochs, the epoch with the lowest held-out loss kept), fits the key's
weights (a softmax over the 24 keys, on chords read without and with a
key), then picks the Viterbi's costs on 160 held-out songs (80 with
`MORE=1`, 80 without).

### Accuracy

On the 160 held-out training-sound songs, on the found beats: the whole
chord 84.9% (the network alone, each beat on its own: 80.1%), the root
94.7%, the key 94%. On the 48 test songs (held-out sounds, 45 s,
`chord-eval.ts`; every true beat, the chords as the made Song plays them):

| | Key right | Root | Root and major/minor | Whole chord | Quality where the root is right | Chord changes F1 (P, R) |
|---|---|---|---|---|---|---|
| Before: a chord a bar from the whole song's pitch | 37 of 48 (43 with the same notes) | 75.0% | 68.6% | 44.0% | 58.7% | 0.755 (88%, 66%) |
| The chord model (Jan 1, first) | 43 (46) | 93.5% | 92.2% | 86.9% | 92.9% | 0.895 (91%, 88%) |
| The chord model now | 47 (48) | 93.8% | 92.3% | 87.4% | 93.2% | 0.895 (90%, 89%) |
| The chord model (first), the whole song (no stems) | 41 (45) | 89.0% | 85.5% | 76.8% | 86.3% | 0.810 |
| The chord model now, the whole song (no stems) | 43 (46) | 88.9% | 85.7% | 78.9% | 88.8% | 0.829 (84%, 82%) |

By kind of song, the whole chord first → now: sevenths 77.1% → 79.0%,
minor 87.0% → 87.4%, major 86.7% → 87.5%, mixed rhythms 80.8% → 86.8%.
Where the root is right but the kind is not, in beats (first → now): m7
read as minor 68 → 42, minor read as m7 52 → 35, 7 read as major 30 → 40,
major read as 7 33 → 36, sus4 read as major 35 → 45. One key is still
read as its relative major (before: 3 of the 5 wrong keys were).

On 16 more test songs made with `MORE=1` (diminished and half-diminished
chords, leads with notes outside the chord; held-out sounds, 45 s):

| 16 songs with diminished chords | Key right | Root | Root and major/minor | Whole chord | Quality where the root is right | Chord changes F1 |
|---|---|---|---|---|---|---|
| The chord model (first) | 13 of 16 (15) | 85.7% | 84.8% | 74.2% | 86.6% | 0.910 |
| The chord model now | 15 (16) | 92.3% | 91.4% | 85.5% | 92.6% | 0.924 |

Before, a dim chord with its root right was read as minor on 34 beats and
an m7b5 as m7 or minor on 20 (the model had no m7b5); now on none.

Without stems the meter also has only the whole song, so the bar start is
right on 31 of 48 instead of 45, and the chords move with it.

Tried and not kept (on the held-out songs): each beat also reading the
beats before and after it (each beat alone got better, 80.8% → 81.9%, but
after the Viterbi no better: 86.3% → 85.8%, both on 160 training songs);
the music above 500 Hz as 12 more inputs (85.6% against 86.3%, the same
songs); a hidden layer of 64 (86.4% against 86.7%), and of 48 with the
held notes (83.7% against 82.5% on 80 held-out songs, but 86.4% on the
test songs); training on all 560 songs with 80 held out (86.3% on the test
songs); the key looking for
the tonic at the found sections' starts in place of every 4th bar (the
same on the held-out songs, a little worse on the training songs). Only
the 26 numbers of before, or those and the lowest shares (no frame-to-frame
notes), on 80 training songs: 79.6% and 80.3% against 81.3% with all 50.

### Run it

```bash
python3 producer/tools/brain/stems/decode_samples.py <cache>
python3 producer/tools/brain/chords/make_chord_songs.py <cache> <test> 48 test
MORE=1 python3 producer/tools/brain/chords/make_chord_songs.py <cache> <testdim> 16 test 81000000
# 8 x 80 training songs of 30 s: seeds 90000000, 90001000, ... 90007000,
# with MORE=1 for 0 to 5, without for 6 and 7
CLIP_S=30 MORE=1 python3 producer/tools/brain/chords/make_chord_songs.py <cache> <train0> 80 train 90000000
node --experimental-transform-types --no-warnings --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/chords/chord-data.ts <train0> 80 <data>/train0.json
#   (the same for train1 ... train7; the stems are kept next to the songs)
# held out: train2 and train7 in one file
python3 -c "import json,sys; json.dump(json.load(open(sys.argv[1])) + json.load(open(sys.argv[2])), open(sys.argv[3], 'w'))" <data>/train2.json <data>/train7.json <data>/held.json
python3 producer/tools/brain/chords/train_chords.py <data>/held.json <data>/train0.json <data>/train1.json <data>/train3.json <data>/train4.json <data>/train5.json <data>/train6.json
node --experimental-transform-types --no-warnings --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/chords/chord-eval.ts <test> 48
```

Splitting the 48 test songs takes about 7 minutes the first time, then
scoring takes about 40 s (`VERBOSE=1` prints each song and which chord
kinds were mixed up). The 640 training songs and their stems take about
9 GB: delete them when done.

## Audio to notes (`brain/notes`)

"Convert to notes" on an audio clip (`ui/ToNotes.tsx`, `app/toNotes.ts`)
reads it in a Worker (`jobs.ts`, `worker.ts`) through `read.ts`:

- **Melody** (`melody.ts`): the clip at 11 025 Hz, a YIN pitch reading every
  10 ms (44 ms window, 50–2000 Hz). The period is the first dip whose
  interpolated depth is under 0.2 (else the deepest), so a high note between
  two whole lags is not read an octave low. The readings go through a
  Viterbi path over the semitones and silence (a reading's cost grows with
  its distance from the semitone, softened past 1.5 semitones so vibrato and
  scoops stay on one note), then runs become notes: same-pitch runs split by
  a short gap are joined unless a note starts there, short runs at the edge
  of a longer one (scoops) are absorbed, and a run is split where the onset
  model hears a new attack with a dip in level (a note played twice).
- **The onset model** (`onsetWeights.ts`): a small network, 91 inputs -> 32
  -> 16 -> "a note starts here", ReLU, a sigmoid; about 3 500 weights. Its
  inputs around each reading (11 readings from -60 to +60 ms): the level in
  6 bands (60–5000 Hz, against the clip's loud level), the overall level and
  the change of pitch, plus the clarity, level and voicing of the reading
  itself. It runs with `stepModelChances` (the drum-step models' runner).
- **Chords** (`harmony.ts`): the chord model (`chords.ts`) on the clip's
  beats, with the key the clip fits when the song has none; a run of beats on
  one chord is one chord, with a bass note when the bass is clearly another
  chord tone.
- **Drums** (`drums.ts`): the drum-step model (`drumSteps.ts`) on the song's
  16ths (`songAnalysis.internals.stepHits`), each hit moved to its attack
  (within 35 ms), on the keys 36, 38, 39, 42, 46 and 75.

- **Drums or notes?** (`soundKind.ts`): a median-filter harmonic /
  percussive split of the spectrogram (150 Hz–5 kHz, the middle 30 s at
  most, by magnitude). The steady share says "tonal" (≥ 0.70), "drums"
  (≤ 0.45) or "mixed"; the dialog suggests another mode when the chosen one
  doesn't suit. On the app's own sounds: melodies and chords on 13
  instruments 0.72–0.92 (supersaw chords 0.69 and a synth bass's chords
  0.56 are "mixed"), drum loops on 8 kits 0.25–0.43. Set by hand on those
  numbers, not learned.

### Learned from

`make_note_clips.py` renders clips from the app's own sounds (the decoded
sample cache of the stem tools), 10 s each, of seven kinds: lead synth
lines, solo instruments (flute, sax, trumpet, violin, piano, guitar and the
like), a made-up singer (a glottal pulse through vowel formants, vibrato, a
scoop into each note, breath and consonants between some notes), humming,
whistling, chord parts (piano, organ, guitar, strings or pads; held, comped
or arpeggiated) and drum loops on the held-out kits. The sounds are split into learn and test
sounds as the stem tools split them, so the test clips use sounds the onset
model never heard. Two-note sounds (the lead in fifths) and section sounds
(a sax or string section) are left out: they are not one note at a time.

The onset model learned from 160 clips of each melody kind (seed 60000000,
8 493 note starts in 102 029 readings), and was stopped on 30 more of each
from other seeds (70000000); the held-out loss was 0.035, F1 per reading
0.923. PyTorch on the CPU, about a minute.

### Measured (held out)

30 test clips of each kind (seed 50000000, test sounds only), read as the
app reads them, on the clip's true beat grid (`notes-eval.ts`):

| Kind | Note F1 | Precision | Recall | Notes on pitch | Readings on pitch |
|---|---:|---:|---:|---:|---:|
| Lead synth lines | 0.908 | 0.906 | 0.910 | 99.4% | 97.9% |
| Solo instruments | 0.855 | 0.867 | 0.843 | 97.2% | 93.7% |
| Sung | 0.970 | 0.964 | 0.977 | 97.7% | 93.7% |
| Hummed | 0.931 | 0.911 | 0.951 | 95.3% | 89.1% |
| Whistled | 1.000 | 1.000 | 1.000 | 100% | 100% |

A note is right when it starts within 50 ms of a true note of the same
pitch. "Readings on pitch" counts the 10 ms readings inside true notes that
are within half a semitone of the written note, so vibrato and scoops count
against it.

Chords (476 beats): the whole chord on 75.0%, the root on 87.4%. Most misses
are a seventh chord read as its triad (min7 as min, maj7 as maj) and a minor
chord read as its relative major; arpeggiated harpsichord is the hardest.
Drums, F1 per 16th: kick 0.930, snare or clap 0.898, hi-hats 0.912 (the
drum-step model's own held-out numbers, per step on the drum stem of full
songs, are 0.91, 0.93 and 0.88).

Speed: 2 100 s of test audio in 44.5 s on one core (melody about 28 ms per
second of audio, chords and drums less).

Tried and not kept: choosing twice the period when its dip is much deeper
(fixes some octave-low readings on bright leads, but broke more on the solo
instruments); a half-period check on the raw difference (no gain); YIN
thresholds of 0.12 and 0.3 (mixed; 0.2 kept); splitting notes on level dips
alone, without the onset model (lead F1 0.74, solo 0.75).

### Run it

```bash
python3 producer/tools/brain/stems/decode_samples.py <cache>
python3 producer/tools/brain/notes/make_note_clips.py <cache> <test> 30            # test sounds, seed 50000000
python3 producer/tools/brain/notes/make_note_clips.py <cache> <train> 160 60000000 train
python3 producer/tools/brain/notes/make_note_clips.py <cache> <val> 30 70000000 train
node --experimental-transform-types --no-warnings --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/notes/onset-data.ts <train> 160 <data>/train
node --experimental-transform-types --no-warnings --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/notes/onset-data.ts <val> 30 <data>/val
python3 producer/tools/brain/notes/train_onsets.py <data>/train <data>/val
node --experimental-transform-types --no-warnings --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/notes/notes-eval.ts <test> 30
```

`KINDS=sung,hum` scores some kinds only, `VERBOSE=1` prints every clip. The
clips take about 1 GB: delete them when done.

## Replace drums (`brain/notes/drumReplace.ts`)

"Replace drums" on an audio clip (`ui/ReplaceDrums.tsx`, `app/drumReplace.ts`)
finds each kick, snare or clap and hat hit with no grid: onsets from the
drum-step model's eight bands, the drum-step model read at each one (its
beat-position inputs averaged over the four), then each hit's start found to
the sample in its own band, filtered forward and back. Nothing is trained for
it; the model's thresholds per row (kick 0.5, snare 0.3, hats 0.5) were set
on one set of loops and measured on another (`docs/PRODUCER.md`, "Replace
drums").

### Run it

```bash
python3 producer/tools/brain/drums/make_replace_loops.py <tune> 28 7
python3 producer/tools/brain/drums/make_replace_loops.py <test> 28 11
node --experimental-transform-types --no-warnings --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/drums/replace-eval.ts <test>
```

The loops are played with the app's recorded and EDM kits (ffmpeg decodes
them) at 88–174 BPM, straight and swung, and each is also mastered (+12 dB
into a limiter). About 50 MB; takes about 10 s to make and 10 s to measure.
