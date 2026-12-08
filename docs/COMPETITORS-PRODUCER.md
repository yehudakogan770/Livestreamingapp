# Lumora Producer and its competitors

What the beat makers, mobile music apps and arranger-style tools people
compare offer in December 2026, how Lumora Producer compares, and where it
is honestly behind. Marks for other products are as their public material
describes them (vendor pages, manuals and release notes), and may miss
features sold as add-ons or in higher editions. Lumora Producer's marks are
for what ships and is tested today (`producer/src/**/*.test.ts` and the
screen checks); anything not good enough yet is hidden in the app and marked
❌ here.

✅ has it ◐ partly, or another way ❌ does not

## The tools

| Short name | Product                     | What it is                                                                                 |
| ---------- | --------------------------- | ------------------------------------------------------------------------------------------ |
| BandLab    | BandLab (web, iOS, Android) | Free online DAW with a social network, loops and collaboration                             |
| FLM        | FL Studio Mobile            | Image-Line's DAW for phones and tablets, paid                                              |
| GB         | GarageBand for iOS          | Apple's free DAW on iPhone and iPad (Smart Instruments, Drummer, Live Loops)               |
| Koala      | Koala Sampler               | Sampler and beat maker for phones and tablets, paid                                        |
| Yamaha     | Yamaha's own tools          | The Style Creator inside the PSR-SX/Genos keyboards, Rhythm Pad, Yamaha Expansion Manager  |
| BiaB       | Band-in-a-Box 2026          | PG Music's arranger: type chords, get a full band; StyleMaker for its own styles; paid     |
| SWXT       | Style Works XT              | Windows editor for Yamaha style files (CASM, section and channel editing), paid            |
| **Lumora** | **Lumora Producer**         | Free web app (installable, works offline) for beats and Yamaha styles, phones to computers |

## Summary

|                          | Count |
| ------------------------ | ----- |
| ✅ Lumora has it         | 37    |
| ◐ Partly, or another way | 2     |
| ❌ Not yet               | 12    |

Built in this round (now ✅): a velocity lane under the note and drum
editors (drag one bar, sweep across many, or scale the chosen notes
together), selection editing (box select, press-and-hold on touch, copy,
cut, paste, duplicate, move on the grid, transpose by semitone or octave,
nudge, quantize to any keyboard size with strength, humanize timing and
velocity, each one undo step, with keyboard shortcuts), every chord type the
keyboard plays in a grouped chord picker with slash bass notes, two chords
in a bar (the change on beat 3), typing chord names, and pasting a whole
chord chart (`| C | Am | F G | G7 |`) into a song part.

## Feature matrix

| Feature                                                                     | BandLab | FLM | GB  | Koala | Yamaha | BiaB | SWXT | **Lumora** |
| --------------------------------------------------------------------------- | :-----: | :-: | :-: | :---: | :----: | :--: | :--: | :--------: |
| **Where it runs**                                                           |         |     |     |       |        |      |      |            |
| Phones                                                                      |   ✅    | ✅  | ✅  |  ✅   |   ❌   |  ◐   |  ❌  |     ✅     |
| Tablets                                                                     |   ✅    | ✅  | ✅  |  ✅   |   ❌   |  ◐   |  ❌  |     ✅     |
| Computers (any browser)                                                     |   ✅    | ❌  | ❌  |  ❌   |   ❌   |  ❌  |  ❌  |     ✅     |
| Works offline                                                               |    ◐    | ✅  | ✅  |  ✅   |   ✅   |  ✅  |  ✅  |     ✅     |
| Free                                                                        |   ✅    | ❌  | ✅  |  ❌   |   ✅   |  ❌  |  ❌  |     ✅     |
| Library kept on the device, earlier versions of each project                |    ◐    |  ◐  |  ◐  |   ◐   |   ❌   |  ◐   |  ❌  |     ✅     |
| Library synced across devices through an account                            |   ✅    |  ◐  |  ◐  |  ❌   |   ❌   |  ❌  |  ❌  |     ✅     |
| **Sounds**                                                                  |         |     |     |       |        |      |      |            |
| Recorded instruments and drum kits built in                                 |   ✅    | ✅  | ✅  |   ◐   |   ✅   |  ✅  |  ❌  |     ✅     |
| General MIDI set (all 128 sounds and kits) plus studio and EDM sounds       |   ❌    |  ◐  | ❌  |  ❌   |   ✅   |  ✅  |  ❌  |     ✅     |
| A different sound on any single drum key                                    |    ◐    | ✅  | ❌  |  ✅   |   ◐    |  ❌  |  ❌  |     ✅     |
| Sample your own sounds, slice a recording                                   |    ◐    | ✅  |  ◐  |  ✅   |   ◐    |  ❌  |  ❌  |     ❌     |
| Effects per track (EQ, compressor, delay) and automation                    |   ✅    | ✅  | ✅  |  ✅   |   ◐    |  ◐   |  ❌  |     ◐      |
| Recorded audio tracks (voice, guitar)                                       |   ✅    | ✅  | ✅  |  ✅   |   ◐    |  ✅  |  ❌  |     ❌     |
| Large loop and sample library                                               |   ✅    | ✅  | ✅  |   ◐   |   ❌   |  ✅  |  ❌  |     ❌     |
| **Making beats and parts**                                                  |         |     |     |       |        |      |      |            |
| Piano roll for instruments, drum grid by named drum                         |   ✅    | ✅  | ✅  |   ◐   |   ❌   |  ◐   |  ◐   |     ✅     |
| Velocity lane: drag one, sweep many, scale chosen notes                     |    ◐    | ✅  |  ◐  |  ❌   |   ❌   |  ◐   |  ◐   |     ✅     |
| Box select, copy, paste, duplicate, transpose, nudge, one undo step each    |   ✅    | ✅  |  ◐  |   ◐   |   ❌   |  ◐   |  ◐   |     ✅     |
| Quantize (straight, triplet, swing; strength) and humanize                  |    ◐    | ✅  |  ◐  |  ✅   |   ✅   |  ◐   |  ◐   |     ✅     |
| Loop recording with count-in, overdub and tidy timing                       |   ✅    | ✅  | ✅  |  ✅   |   ✅   |  ❌  |  ❌  |     ✅     |
| On-screen piano, drum pads, a drawn drum kit, guitar strum, chord buttons   |    ◐    |  ◐  | ✅  |   ◐   |   ❌   |  ❌  |  ❌  |     ✅     |
| A USB/Bluetooth MIDI keyboard as input                                      |   ✅    | ✅  | ✅  |  ✅   |   ✅   |  ✅  |  ❌  |     ✅     |
| Starter beats for 30 kinds of music, and parts made for you                 |    ◐    |  ◐  | ✅  |  ❌   |   ◐    |  ✅  |  ❌  |     ✅     |
| **Styles for an arranger keyboard**                                         |         |     |     |       |        |      |      |            |
| All 15 style sections (Intro 1–3, Main A–D, Fills, Break, Ending 1–3)       |   ❌    | ❌  | ❌  |  ❌   |   ✅   |  ❌  |  ✅  |     ✅     |
| 8 parts following the left hand's chord (NTR/NTT, CMaj7 source)             |   ❌    | ❌  |  ◐  |  ❌   |   ✅   |  ✅  |  ✅  |     ✅     |
| SFF settings: High Key, Note Limit, retrigger, drum setup                   |   ❌    | ❌  | ❌  |  ❌   |   ✅   |  ❌  |  ✅  |     ✅     |
| Style Creator pages as on the keyboard (Basic, Assembly, Channel, SFF Edit) |   ❌    | ❌  | ❌  |  ❌   |   ✅   |  ❌  |  ◐   |     ✅     |
| Chord reading: Fingered, On Bass, Single Finger, AI Fingered                |   ❌    | ❌  | ❌  |  ❌   |   ✅   |  ❌  |  ❌  |     ✅     |
| Every Yamaha chord type (34) plus slash chords                              |   ❌    | ❌  |  ◐  |  ❌   |   ✅   |  ✅  |  ✅  |     ✅     |
| Saves a Yamaha style (.sty with CASM) for the keyboard                      |   ❌    | ❌  | ❌  |  ❌   |   ✅   |  ❌  |  ✅  |     ✅     |
| Opens Yamaha styles (.sty)                                                  |   ❌    | ❌  | ❌  |  ❌   |   ✅   |  ◐   |  ✅  |     ✅     |
| Sounds chosen to match a chosen keyboard model on export                    |   ❌    | ❌  | ❌  |  ❌   |   ✅   |  ❌  |  ◐   |     ✅     |
| Sound packs for Yamaha Expansion Manager                                    |   ❌    | ❌  | ❌  |  ❌   |   ✅   |  ❌  |  ❌  |     ◐      |
| Other keyboards' formats (Korg, Roland, Ketron)                             |   ❌    | ❌  | ❌  |  ❌   |   ❌   |  ◐   |  ❌  |     ❌     |
| **Songs**                                                                   |         |     |     |       |        |      |      |            |
| Song timeline built from sections                                           |   ✅    | ✅  | ✅  |  ✅   |   ◐    |  ✅  |  ❌  |     ✅     |
| A chord for every bar, all parts following it                               |   ❌    | ❌  |  ◐  |  ❌   |   ◐    |  ✅  |  ❌  |     ✅     |
| Two chords in a bar (and more, on beats)                                    |   ❌    | ❌  | ❌  |  ❌   |   ◐    |  ✅  |  ❌  |     ✅     |
| Type chord names, paste a chord chart                                       |   ❌    | ❌  | ❌  |  ❌   |   ❌   |  ✅  |  ❌  |     ✅     |
| Tempo changes inside the song                                               |   ✅    | ✅  |  ◐  |  ❌   |   ✅   |  ✅  |  ❌  |     ❌     |
| Sheet music / lead sheet                                                    |   ❌    | ❌  | ❌  |  ❌   |   ◐    |  ✅  |  ❌  |     ❌     |
| Real-player audio tracks and soloists generated from chords                 |   ❌    | ❌  |  ◐  |  ❌   |   ❌   |  ✅  |  ❌  |     ❌     |
| **Playing live**                                                            |         |     |     |       |        |      |      |            |
| Play a style like the keyboard: intro, fills at the bar line, break, ending |   ❌    | ❌  |  ◐  |  ❌   |   ✅   |  ◐   |  ◐   |     ✅     |
| Sync start, tap tempo, split point, left-hand chords                        |   ❌    | ❌  | ❌  |  ❌   |   ✅   |  ❌  |  ❌  |     ✅     |
| Clip launching / live loops                                                 |    ◐    | ❌  | ✅  |  ✅   |   ❌   |  ❌  |  ❌  |     ❌     |
| **Export and sharing**                                                      |         |     |     |       |        |      |      |            |
| MIDI file                                                                   |   ✅    | ✅  | ❌  |   ◐   |   ✅   |  ✅  |  ✅  |     ✅     |
| WAV in high quality (48 kHz, 24-bit)                                        |   ✅    | ✅  |  ◐  |  ✅   |   ◐    |  ✅  |  ❌  |     ✅     |
| Each part as its own WAV (stems)                                            |   ✅    | ✅  | ❌  |  ✅   |   ❌   |  ✅  |  ❌  |     ✅     |
| MP3 / AAC                                                                   |   ✅    | ✅  | ✅  |  ✅   |   ❌   |  ✅  |  ❌  |     ❌     |
| Project backup file to open on another device                               |   ✅    | ✅  | ✅  |  ✅   |   ◐    |  ✅  |  ✅  |     ✅     |
| Publish, comment, collaborate on one project                                |   ✅    | ❌  |  ◐  |  ❌   |   ❌   |  ❌  |  ❌  |     ❌     |
| Stem separation (split a finished song into instruments)                    |   ✅    | ❌  | ❌  |  ✅   |   ❌   |  ◐   |  ❌  |     ❌     |
| Mastering                                                                   |   ✅    |  ◐  | ❌  |  ❌   |   ❌   |  ❌  |  ❌  |     ❌     |

Marks explained where they are not obvious:

- **Yamaha, phones:** the Style Creator is only on the keyboard; Yamaha's
  phone apps (Rhythm Pad, Smart Pianist) play but do not write styles.
- **Lumora, effects:** a shared reverb, volume and pan per part and a master
  limiter; no per-track EQ, compressor or automation yet.
- **Lumora, Expansion Manager packs:** lossless sound packs are built with
  `producer/tools`, and installed through Yamaha Expansion Manager; there is
  no button for it in the app yet.
- **BiaB, phones and tablets:** the iPad and iPhone apps play songs made on
  the computer, with fewer editing tools.
- **GB, chords:** Smart Instruments and Drummer follow a chord strip, but
  there are no arranger styles and no chord track for the whole song.

## Gaps, most important first

1. **Tempo changes inside a song** (a slower intro, a faster last chorus):
   needs a tempo for each song part, honored by the player and the exports.
2. **Recorded audio tracks** (singing or a guitar over the beat).
3. **Effects per part** (EQ, compressor, delay) and **automation**.
4. **Sampling** your own sounds and slicing a recording, as Koala and FLM do.
5. **MP3 export** for quick sharing.
6. **Sheet music** and **lead sheets** from a song, as Band-in-a-Box prints.
7. **Expansion Manager packs** from a button in the app (they are built by
   tools today).
8. **Other keyboards' formats** (Korg, Roland, Ketron) and **stem
   separation**.

## What Lumora Producer has that none of them do together

- A real Yamaha style (all 15 sections, 8 parts, CASM) made on a phone,
  tablet or computer, saved for the PSR-SX720 and played back with the same
  chord following, chord reading and SFF settings the keyboard uses.
- The keyboard's Style Creator pages on the screen, and a modern editor
  (piano roll, velocity lane, selection editing) for the same style.
- A whole song with a chord in every bar, two in a bar where the chart has
  them, pasted from a chord chart, then exported as a WAV, stems or MIDI.
- Free, with no account needed, and it works offline.
