# Lumora Producer and its competitors

What the DAWs, beat makers, sample tools and arranger-keyboard tools an EDM
producer with a Yamaha arranger would compare offer in December 2026, how
Lumora Producer compares, and where it is honestly behind. Researched again on
2026-12-18 after the Dec 17–18 additions (sampler, loops and FX, mixer and
sidechain, automation and build-ups, mastering, reference compare, resample,
drum rolls, note repeat, 808 glide, layered drum keys, Clips view, song
templates, Jam recorder, command search, version history, templates and
favorites, and the on-device AI).

Marks for other products are as their public material describes them (vendor
pages, manuals, release notes and reviews), and may miss features sold as
add-ons or in higher editions; a mark with a paid add-on or a top edition is
still ✅, and the notes say so where it matters. Lumora Producer's marks are
for what ships and is tested today (`producer/src/**/*.test.ts` and the screen
checks); anything not good enough yet is hidden in the app and marked ❌ here.

✅ has it ◐ partly, or another way ❌ does not

## The tools

| Short name | Product                               | What it is                                                                                                                       |
| ---------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| FL         | FL Studio 2025 (and FL Studio Mobile) | Image-Line's DAW: Channel Rack, piano roll, Loop Starter, stem separation, Gopher help assistant; paid                           |
| Live       | Ableton Live 12.3 (Suite)             | Session/Arrangement DAW: MIDI generators and transformations, scale awareness, stem separation, Splice browser; paid             |
| Logic      | Logic Pro 12 (Mac and iPad)           | Apple's DAW: Session Players (Drummer, Bass, Keyboard, Synth), Chord ID, Stem Splitter, Mastering Assistant; paid                |
| BandLab    | BandLab (web, iOS, Android)           | Free online DAW with SongStarter, Splitter, AutoPitch, Sampler, free mastering and collaboration                                 |
| Splice     | Splice (Create / Stacks, Splice app)  | Sample subscription; Create builds "Stacks" of matching loops in key and tempo; paid                                             |
| Koala      | Koala Sampler                         | Sampler and beat maker for phones and tablets (now also a Mac plugin); paid                                                      |
| Maschine   | Maschine 3 (Native Instruments)       | Pad-based beat maker software with hardware; stem separation (iZotope), user chords; paid                                        |
| MPC        | Akai MPC 3.x (desktop and standalone) | Sampler and sequencer; clip launching (3.6), stems (paid Pro Pack), retrospective record; paid                                   |
| Yamaha     | Yamaha's own tools                    | Style Creator and Multi Pad Creator on the PSR-SX720, Yamaha Expansion Manager, MIDI Song to Style, Chord Tracker, Smart Pianist |
| BiaB       | Band-in-a-Box 2025                    | PG Music's arranger: type chords, get RealTracks; Audio Chord Wizard, Stem Splitter, StyleMaker; paid                            |
| Editors    | Arranger style editors                | Style Works XT, StyleMagic, VArranger (reads Yamaha, Korg, Ketron, Roland styles); paid                                          |
| Korg/Ket   | Korg Pa / Ketron tools                | On-keyboard style record and edit on Korg Pa5X and Ketron EVENT, and Pa Manager on the computer                                  |
| **Lumora** | **Lumora Producer**                   | Free web app and Windows app (works offline) for EDM beats and Yamaha styles                                                     |

## Summary

|                          | Count |
| ------------------------ | ----- |
| ✅ Lumora has it         | 72    |
| ◐ Partly, or another way | 4     |
| ❌ Not yet               | 3     |

Since the last table (Dec 11), these moved to ✅: per-part effects and
automation, sampling and slicing, recorded audio tracks, MP3, tempo changes in
a song, mastering, reference compare, resample, drum rolls and note repeat,
808 glide, layered drum keys, pattern chains (Clips view), song templates, the
Jam recorder, command search and version history, the on-device AI
(describe a beat, make a beat from a song, teach a word, sounds like this,
vary the drums), warping, Session players, MIDI song to style, the Chord
Looper and Section Reset, Mega Voice guitar parts, the clip launching grid
and vocal pitch correction, and sheet music. Opening Korg and Ketron styles
moved to ◐ (Ketron `.KST` opens; Korg Pa does not yet).

## Feature matrix

| Feature                                                                      | FL  | Live | Logic | BandLab | Splice | Koala | Maschine | MPC | Yamaha | BiaB | Editors | Korg/Ket | **Lumora** |
| ---------------------------------------------------------------------------- | :-: | :--: | :---: | :-----: | :----: | :---: | :------: | :-: | :----: | :--: | :-----: | :------: | :--------: |
| **Where it runs**                                                            |     |      |       |         |        |       |          |     |        |      |         |          |            |
| In a web browser, nothing to install                                         | ❌  |  ❌  |  ❌   |   ✅    |   ◐    |  ❌   |    ❌    | ❌  |   ❌   |  ❌  |   ❌    |    ❌    |     ✅     |
| Windows computer app                                                         | ✅  |  ✅  |  ❌   |    ◐    |   ✅   |  ❌   |    ✅    | ✅  |   ✅   |  ✅  |   ✅    |    ✅    |     ✅     |
| Tablets and phones                                                           |  ◐  |  ◐   |   ◐   |   ✅    |   ✅   |  ✅   |    ❌    |  ◐  |   ◐    |  ◐   |   ❌    |    ❌    |     ✅     |
| Works offline                                                                | ✅  |  ✅  |  ✅   |    ◐    |   ◐    |  ✅   |    ✅    | ✅  |   ✅   |  ✅  |   ✅    |    ✅    |     ✅     |
| Free                                                                         | ❌  |  ❌  |  ❌   |   ✅    |   ❌   |  ❌   |    ❌    |  ◐  |   ✅   |  ❌  |   ❌    |    ◐     |     ✅     |
| Library synced through an account, earlier versions of each project          |  ◐  |  ◐   |   ◐   |   ✅    |   ◐    |  ❌   |    ❌    | ❌  |   ❌   |  ❌  |   ❌    |    ❌    |     ✅     |
| **Sounds and samples**                                                       |     |      |       |         |        |       |          |     |        |      |         |          |            |
| Recorded instruments and drum kits built in                                  | ✅  |  ✅  |  ✅   |   ✅    |   ✅   |   ◐   |    ✅    | ✅  |   ✅   |  ✅  |   ❌    |    ✅    |     ✅     |
| Synth with wavetables and macros                                             | ✅  |  ✅  |  ✅   |    ◐    |   ◐    |  ❌   |    ✅    | ✅  |   ◐    |  ❌  |   ❌    |    ◐     |     ✅     |
| Granular synth: any sound played as grains, modulated, saved, exported      | ✅  |  ✅  |  ✅   |   ❌    |   ❌   |  ❌   |    ◐     |  ◐  |   ❌   |  ❌  |   ❌    |    ❌    |     ✅     |
| Sample your own sounds, slice a recording, keep it as an instrument or kit   | ✅  |  ✅  |  ✅   |   ✅    |   ❌   |  ✅   |    ✅    | ✅  |   ◐    |  ❌  |   ❌    |    ◐     |     ✅     |
| Layer 2–3 sounds on one drum key                                             | ✅  |  ✅  |  ✅   |   ❌    |   ❌   |   ◐   |    ✅    | ✅  |   ❌   |  ❌  |   ❌    |    ❌    |     ✅     |
| Loop and FX library                                                          | ✅  |  ✅  |  ✅   |   ✅    |   ✅   |   ◐   |    ✅    | ✅  |   ◐    |  ✅  |   ❌    |    ◐     |     ✅     |
| Loops follow the song's key and chords                                       |  ◐  |  ◐   |  ✅   |    ◐    |   ✅   |  ❌   |    ◐     |  ◐  |   ✅   |  ✅  |   ✅    |    ✅    |     ✅     |
| Audio stretched to the song's tempo (warping)                                | ✅  |  ✅  |  ✅   |   ✅    |   ✅   |  ✅   |    ✅    | ✅  |   ◐    |  ✅  |   ❌    |    ◐     |     ✅     |
| Split a finished song into stems                                             | ✅  |  ✅  |  ✅   |   ✅    |   ❌   |  ✅   |    ✅    | ✅  |   ❌   |  ✅  |   ❌    |    ❌    |     ◐    |
| Audio to MIDI (a melody, chords or drums from audio into notes)              | ✅  |  ✅  |  ✅   |   ❌    |   ❌   |  ❌   |    ❌    |  ◐  |   ❌   |  ◐   |   ❌    |    ❌    |     ✅     |
| Replace or layer a drum recording's hits with a kit (drum replacer)          | ❌  |  ◐   |  ✅   |   ❌    |   ❌   |  ❌   |    ❌    |  ◐  |   ❌   |  ❌  |   ❌    |    ❌    |     ✅     |
| Find sounds like this one, tag your own sounds                               | ✅  |  ✅  |   ◐   |    ◐    |   ✅   |  ❌   |    ◐     | ❌  |   ❌   |  ❌  |   ❌    |    ❌    |     ✅     |
| Plugins (VST3/AU)                                                            | ✅  |  ✅  |  ✅   |   ❌    |   ◐    |   ◐   |    ✅    | ✅  |   ❌   |  ✅  |   ❌    |    ❌    |     ❌     |
| **Making beats and parts**                                                   |     |      |       |         |        |       |          |     |        |      |         |          |            |
| Piano roll and drum grid, velocity lane, selection editing                   | ✅  |  ✅  |  ✅   |   ✅    |   ❌   |   ◐   |    ✅    | ✅  |   ◐    |  ◐   |    ◐    |    ◐     |     ✅     |
| Other parts shown faintly in the piano roll (ghost notes)                    | ✅  |  ✅  |  ✅   |   ❌    |   ❌   |  ❌   |    ❌    |  ◐  |   ❌   |  ❌  |   ❌    |    ❌    |     ✅    |
| Scale lock, chord progressions, arpeggiator, groove and swing                | ✅  |  ✅  |  ✅   |    ◐    |   ❌   |   ◐   |    ✅    | ✅  |   ◐    |  ✅  |   ❌    |    ◐     |     ✅     |
| Generate and transform notes (new variations, fills, humanize)               |  ◐  |  ✅  |   ◐   |   ❌    |   ◐    |  ❌   |    ◐     |  ◐  |   ❌   |  ✅  |   ❌    |    ❌    |     ✅     |
| Euclidean rhythm and chord-shape generators, previewed before writing        |  ◐  |  ✅  |   ◐   |   ❌    |   ❌   |  ❌   |    ◐     | ❌  |   ❌   |  ◐   |   ❌    |    ❌    |     ✅     |
| Step playback order per part (reverse, ping-pong, shuffle, random)           |  ◐  |  ◐   |  ✅   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ❌   |  ❌  |   ❌    |    ❌    |     ✅     |
| Chord name of the chosen notes and under the playhead                        |  ◐  |  ◐   |  ✅   |   ❌    |   ❌   |  ❌   |    ◐     | ❌  |   ◐    |  ✅  |   ❌    |    ❌    |     ✅     |
| Drum rolls and note repeat on pads                                           | ✅  |  ✅  |   ◐   |   ❌    |   ❌   |  ✅   |    ✅    | ✅  |   ❌   |  ❌  |   ❌    |    ❌    |     ✅     |
| 808 glide between notes                                                      | ✅  |  ✅  |   ◐   |    ◐    |   ❌   |  ❌   |    ✅    | ✅  |   ❌   |  ❌  |   ❌    |    ❌    |     ✅     |
| Capture MIDI (keep what you just played without pressing record)             | ✅  |  ✅  |  ✅   |   ❌    |   ❌   |  ❌   |    ❌    | ✅  |   ❌   |  ❌  |   ❌    |    ❌    |     ✅    |
| Loop recording with count-in and overdub; a USB/Bluetooth MIDI keyboard      | ✅  |  ✅  |  ✅   |   ✅    |   ❌   |  ✅   |    ✅    | ✅  |   ✅   |  ✅  |   ❌    |    ✅    |     ✅     |
| Performance FX pads (stutter, beat repeat, filter, tape stop)                |  ◐  |  ✅  |   ◐   |   ❌    |   ❌   |  ✅   |    ✅    | ✅  |   ❌   |  ❌  |   ❌    |    ❌    |     ✅     |
| **Help from the app**                                                        |     |      |       |         |        |       |          |     |        |      |         |          |            |
| Song or loop starter (a whole idea from a few choices)                       | ✅  |  ◐   |   ◐   |   ✅    |   ✅   |  ❌   |    ◐     | ❌  |   ◐    |  ✅  |   ❌    |    ❌    |     ✅     |
| Describe a beat in words and get it                                          | ❌  |  ❌  |  ❌   |    ◐    |   ◐    |  ❌   |    ❌    | ❌  |   ❌   |  ◐   |   ❌    |    ❌    |     ✅     |
| Chords (and a beat) read from an audio song                                  | ❌  |  ◐   |  ✅   |    ◐    |   ◐    |  ❌   |    ❌    | ❌  |   ✅   |  ✅  |   ❌    |    ❌    |     ✅     |
| Players that follow a chord track with intensity and complexity controls     | ❌  |  ❌  |  ✅   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ◐    |  ✅  |   ❌    |    ◐     |     ✅     |
| Real-player audio parts (recorded musicians following your chords)           | ❌  |  ❌  |   ◐   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ◐    |  ✅  |   ❌    |    ❌    |     ❌     |
| Search every command; shortcuts sheet                                        | ✅  |  ◐   |   ◐   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ❌   |  ❌  |   ❌    |    ❌    |     ✅     |
| Help assistant that answers questions about the app                          | ✅  |  ❌  |  ❌   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ❌   |  ❌  |   ❌    |    ❌    |     ✅     |
| **Mixing and finishing**                                                     |     |      |       |         |        |       |          |     |        |      |         |          |            |
| Effects per part (EQ, compressor, delay), sidechain pump                     | ✅  |  ✅  |  ✅   |   ✅    |   ❌   |  ✅   |    ✅    | ✅  |   ◐    |  ◐   |   ❌    |    ◐     |     ✅     |
| Drawn volume shaper in time (gates, pump, tremolo), lows only, kick retrigger | ✅  |  ✅  |  ◐   |    ❌    |   ❌   |   ◐   |    ◐     |  ◐  |   ❌   |  ❌  |   ❌    |    ❌    |     ✅     |
| Multiband upward and downward compressor (OTT style), transient shaper        | ✅  |  ✅  |  ✅   |   ❌    |   ❌   |  ❌   |    ◐     | ✅  |   ❌   |  ❌  |   ❌    |    ❌    |     ✅     |
| Vocoder and talk box on a part (voice from a part, an audio track or the mic) | ✅  |  ✅  |  ✅   |    ◐    |   ❌   |   ◐   |    ❌    | ❌  |   ◐    |  ❌  |   ❌    |    ❌    |     ✅     |
| Describe an effect in words and get an effect chain                          | ❌  |  ❌  |  ❌   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ❌   |  ❌  |   ❌    |    ❌    |     ✅     |
| One-knob effects (one control moves several settings), MIDI-learnable        |  ◐  |  ✅  |   ◐   |   ❌    |   ❌   |   ◐   |    ◐     |  ◐  |   ❌   |  ❌  |   ❌    |    ❌    |     ✅     |
| Capture audio (keep the last minute of sound without pressing record)       |  ◐  |  ❌  |  ❌   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ❌   |  ❌  |   ❌    |    ❌    |     ✅     |
| Automation and EDM build-ups                                                 | ✅  |  ✅  |  ✅   |   ✅    |   ❌   |   ◐   |    ✅    | ✅  |   ❌   |  ◐   |   ❌    |    ❌    |     ✅     |
| Recorded audio tracks (voice, guitar)                                        | ✅  |  ✅  |  ✅   |   ✅    |   ❌   |  ✅   |    ✅    | ✅  |   ◐    |  ✅  |   ❌    |    ◐     |     ✅     |
| Vocal pitch correction                                                       | ✅  |  ❌  |  ✅   |   ✅    |   ❌   |   ◐   |    ❌    |  ◐  |   ❌   |  ❌  |   ❌    |    ◐     |     ✅     |
| Note-by-note pitch editing (move, center, drift and vibrato per note)        | ✅  |  ❌  |  ✅   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ❌   |  ❌  |   ❌    |    ❌    |     ✅     |
| One-click mastering to a loudness target                                     |  ◐  |  ❌  |  ✅   |   ✅    |   ❌   |  ❌   |    ❌    | ❌  |   ❌   |  ❌  |   ❌    |    ❌    |     ✅     |
| Mix assistant: levels, pan, EQ and pump proposed per part from listening     | ❌  |  ❌  |  ❌   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ❌   |  ❌  |   ❌    |    ❌    |     ✅     |
| Compare with a reference song at matched loudness                            | ❌  |  ❌  |  ❌   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ❌   |  ❌  |   ❌    |    ❌    |     ✅     |
| Resample a part or the mix into a new sound                                  | ✅  |  ✅  |  ✅   |    ◐    |   ❌   |  ✅   |    ✅    | ✅  |   ❌   |  ◐   |   ❌    |    ❌    |     ✅     |
| **Songs and playing live**                                                   |     |      |       |         |        |       |          |     |        |      |         |          |            |
| Song timeline from sections, pattern chains                                  | ✅  |  ✅  |  ✅   |   ✅    |   ◐    |  ✅   |    ✅    | ✅  |   ◐    |  ✅  |   ❌    |    ◐     |     ✅     |
| EDM song layout from your own sections                                       |  ◐  |  ❌  |  ❌   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ❌   |  ◐   |   ❌    |    ❌    |     ✅     |
| A chord for every bar, two in a bar, paste a chord chart                     | ❌  |  ❌  |   ◐   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ◐    |  ✅  |   ❌    |    ◐     |     ✅     |
| Tempo changes inside the song                                                | ✅  |  ✅  |  ✅   |   ✅    |   ❌   |  ❌   |    ◐     | ✅  |   ✅   |  ✅  |   ❌    |    ✅    |     ✅     |
| Clip launching grid for live sets                                            |  ◐  |  ✅  |  ✅   |   ❌    |   ❌   |   ◐   |    ✅    | ✅  |   ❌   |  ❌  |   ❌    |    ❌    |     ✅     |
| Record a jam with the style, then fix it as song blocks                      |  ◐  |  ◐   |   ◐   |   ❌    |   ❌   |  ❌   |    ❌    |  ◐  |   ◐    |  ❌  |   ❌    |    ◐     |     ✅     |
| Sheet music and lead sheets                                                  | ❌  |  ❌  |  ✅   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ◐    |  ✅  |   ❌    |    ◐     |     ✅     |
| Collaborate on one project, comments, publish                                |  ◐  |  ❌  |  ❌   |   ✅    |   ❌   |  ❌   |    ❌    | ❌  |   ❌   |  ❌  |   ❌    |    ❌    |     ❌     |
| **Styles for an arranger keyboard**                                          |     |      |       |         |        |       |          |     |        |      |         |          |            |
| All 15 Yamaha style sections, 8 parts following the left hand (NTR/NTT)      | ❌  |  ❌  |  ❌   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ✅   |  ◐   |   ✅    |    ◐     |     ✅     |
| Style Creator pages as on the keyboard; SFF settings, drum setup             | ❌  |  ❌  |  ❌   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ✅   |  ❌  |    ◐    |    ❌    |     ✅     |
| Saves and opens Yamaha styles (.sty with CASM)                               | ❌  |  ❌  |  ❌   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ✅   |  ◐   |   ✅    |    ❌    |     ✅     |
| Turn a MIDI song into a style                                                | ❌  |  ❌  |  ❌   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ✅   |  ◐   |    ◐    |    ✅    |     ✅     |
| Sounds matched to the chosen keyboard model on export                        | ❌  |  ❌  |  ❌   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ✅   |  ❌  |    ◐    |    ✅    |     ✅     |
| Guitar parts written for Mega Voices (strums, mutes, slides, noises)         | ❌  |  ❌  |  ❌   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ✅   |  ❌  |    ◐    |    ◐     |     ✅     |
| Opens Korg Pa or Ketron styles                                               | ❌  |  ❌  |  ❌   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ❌   |  ◐   |   ✅    |    ✅    |     ◐      |
| Multi Pads (.pad) for the keyboard                                           | ❌  |  ❌  |  ❌   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ✅   |  ❌  |    ◐    |    ✅    |     ✅    |
| Registrations and playlists for the keyboard (.rgt)                          | ❌  |  ❌  |  ❌   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ✅   |  ❌  |    ◐    |    ✅    |     ◐      |
| Sound packs for Yamaha Expansion Manager                                     | ❌  |  ❌  |  ❌   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ✅   |  ❌  |   ❌    |    ❌    |     ◐      |
| Keyboard live helpers (Chord Looper, Section Reset)                          | ❌  |  ❌  |  ❌   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ✅   |  ❌  |   ❌    |    ◐     |     ✅     |
| Play a style like the keyboard: intro, fills, break, ending, sync start, OTS | ❌  |  ❌  |  ❌   |   ❌    |   ❌   |  ❌   |    ❌    | ❌  |   ✅   |  ◐   |    ◐    |    ✅    |     ✅     |
| Plays the real keyboard's sounds over MIDI                                   | ✅  |  ✅  |  ✅   |   ❌    |   ❌   |  ❌   |    ✅    | ✅  |   ✅   |  ✅  |    ◐    |    ✅    |     ✅     |
| Follows a keyboard's MIDI clock (tempo, Start and Stop, song position)       | ✅  |  ✅  |  ✅   |   ❌    |   ❌   |  ◐    |    ✅    | ✅  |   ✅   |  ◐   |    ❌   |    ✅    |     ✅     |
| MIDI learn for knobs, pads and encoders, with soft takeover                  | ✅  |  ✅  |  ✅   |   ◐     |   ❌   |  ◐    |    ✅    | ✅  |   ❌   |  ❌  |    ❌   |    ◐     |     ✅     |
| Smart Chord: one finger plays the chords of a key                            | ❌  |  ◐   |  ◐    |   ❌    |   ❌   |  ❌   |    ✅    | ◐   |   ✅   |  ❌  |    ❌   |    ◐     |     ✅     |
| **Export and sharing**                                                       |     |      |       |         |        |       |          |     |        |      |         |          |            |
| MIDI, WAV (48 kHz, 24-bit), MP3, each part as its own WAV                    | ✅  |  ✅  |  ✅   |   ✅    |   ◐    |  ✅   |    ✅    | ✅  |   ◐    |  ✅  |    ◐    |    ◐     |     ✅     |
| Project backup file to open on another device                                | ✅  |  ✅  |  ✅   |   ✅    |   ◐    |  ✅   |    ✅    | ✅  |   ◐    |  ✅  |   ✅    |    ✅    |     ✅     |

Marks explained where they are not obvious:

- **Drawn volume shaper:** FL Studio (Gross Beat and the Peak Controller in
  its top edition) and Ableton Live Suite (Shaper and LFO devices) draw a
  shape in time and retrigger it; Logic's Tremolo and Step FX, Koala's and
  Maschine's gate and tremolo effects and the MPC's gate are fixed shapes
  rather than a drawn curve (◐). Lumora's Shaper draws points with tension
  and steps, 16 presets, shapes only the lows or highs if asked, and
  restarts on the kick; its filter is a low-pass only.

- **Lumora, loop library:** the loops (12 kinds of EDM, drums to leads) are
  written as notes, so they follow the song's tempo and chords and can be
  edited, and the FX library has risers and impacts. Beside them, 189 audio
  loops and one-shots (drum, top, bass, chord, arp, lead, vocal-style and
  riser loops; kicks, snares, claps, hats, 808s, impacts) are rendered from
  Lumora's own sounds and effects, warp to the song's tempo and key, and go
  on audio tracks or into the Sampler. There are no live-recorded
  instruments or real vocals, as Splice's catalog has.
- **Lumora, warping:** audio clips warp to the song's tempo and tempo
  changes (tempo and beats read on the device, warp markers, Beats, Tones
  and Complex modes, transpose without changing length), and the Sampler
  fits a sample to N bars; sliced recordings also play from the Sampler's
  pads at any tempo.
- **Lumora, players that follow chords:** every style part follows the chord
  track the way the keyboard's do, and Session players (Drummer, Bass,
  Keys and Synth players) write a part in an EDM, pop or ballad style from an
  XY pad of Simple to Complex and Soft to Loud, a fills amount and
  follow-the-kick for the bass, playing again live as the controls move,
  per section, with Commit to notes, as Logic's Session Players do.
- **Lumora, clip launching:** Play live's clip grid has a column per part and
  a scene per section; clips and scenes launch at the next bar line, each
  column can be stopped, and the launches are recorded into the song as
  blocks with per-part lanes (Song and Clips views). There are no follow
  actions yet. Section buttons still switch sections like the keyboard.
- **Lumora, Mega Voice guitars:** a Guitar session player writes strums,
  arpeggios, power chords and funk mutes in the Mega Voice velocity zones
  (open, dead, muted, hammer-on, slide, harmonics) with strum, fret, slide
  and body noises on the keys above B5, plays them in the app with Mega
  guitar sounds that answer the same zones, and exports with Yamaha's Guitar
  chord rule.
- **Lumora, vocal pitch correction:** Tune on an audio clip pulls it to a key
  and scale with a Speed from hard-tuned to natural and an Amount, keeping
  the formants (PSOLA), on its own thread; heard in playback and exports.
- **Lumora, note-by-note pitch editing:** Edit pitch on an audio clip shows
  its notes as blobs with the pitch drawn through them, as Melodyne, Logic's
  Flex Pitch and FL Studio's NewTone do: drag a note to another semitone (or
  by cents), resize, split and join notes, and set each note's Center, Drift
  and Vibrato; Snap to scale and Straighten drift work on many notes at once,
  formants kept or moved, with Bypass to compare. Melodyne's polyphonic
  notes, its note timing tools and its amplitude and sibilant tools are not
  matched; NewTone and Flex Pitch move a note's timing too.
- **Lumora, keyboard over MIDI:** "Follow the keyboard" takes the tempo
  from the PSR-SX720's MIDI clock and starts and stops with its START/STOP
  (Continue goes on from the song position); the keyboard's section changes
  are not followed. MIDI learn maps any device's knobs, sliders, pads and
  buttons to the mixer, Play live's voices, FX pads, sections, Start and Stop
  and the Sound Designer's macros. Smart Chord follows the Genos2's: a key,
  major or minor, and Pop & Rock, EDM, Jazz or Simple.
- **Lumora, audio to MIDI:** an audio clip's melody (one note at a time),
  chords or drums are read into notes on the device, as Live's Convert
  Melody / Harmony / Drums to MIDI, and previewed before they are written to a
  new row or a part. Melody is one note at a time (Melodyne's polyphonic
  notes are not matched). MPC reads only drums into a pad sequence;
  Band-in-a-Box's Audio Chord Wizard reads chords only.
- **Lumora, replace drums:** a drum loop or drums stem's kick, snare or clap
  and hat hits are found to the sample with their loudness, shown per row
  with a threshold, and played by any of the app's kits (a kit and sound per
  row, velocity from loudness), replacing the clip (muted, kept) or layered
  under it with a mix per row, or written to a drum part, as Logic's Drum
  Replacer does. Live's Convert Drums to New MIDI Track and the MPC's audio
  to drum program read the hits into notes but have no per-row threshold or
  layer step. Only kick, snare or clap and hats are read (no toms or
  cymbals), and the new hits play to the tick (under half a millisecond at
  usual tempos), not to the sample.
- **Lumora, MIDI song to style:** a MIDI song's channels go to the style's
  parts (guessed, and changeable), its sections are found from markers or
  its phrases and become Intro, Main A–D and Ending, fills come from the bar
  before each Main, and every chord-following note is converted to the
  source chord, as Yamaha's MIDI Song to Style does; "Make a beat from a
  song" does the same from audio.
- **Lumora, registrations:** Registration Memory 1–8 and One Touch Settings
  work inside Play live; they are not saved as a keyboard `.rgt` file.
- **Vocoder (added 2027-01-01):** FL Studio has Vocodex, Live its Vocoder,
  Logic EVOC 20. BandLab has it only as the Robot preset in AutoPitch (◐);
  Koala has a vowel talk box effect, not a vocoder (◐); MPC and Maschine
  have no built-in vocoder that their effect lists show. Yamaha's Vocal
  Harmony has Vocoder modes and Synth Vocoder types on the keyboard's mic
  input (◐: on the keyboard, not in a style or a file). Lumora's vocoder
  runs on any part: the voice comes from another part, an audio track or
  the live mic; 8–40 bands, range, band width, formant ±12 semitones,
  attack and release, S and T sounds passed as noise or the voice's own
  highs, the part, a saw, noise or a saw chord of the part's notes as the
  carrier (with a held note between notes), enhance, dry/wet and stereo
  spread, 10 presets and 3 talk box presets, MIDI learn, the same sound in
  files. It has no per-band level editing or band freeze (Vocodex and EVOC
  have both), and the live mic is heard while playing but not kept in
  files until it is recorded to an audio track.
- **Granular (added 2027-01-01):** FL Studio has Fruity Granulizer, Live
  Suite Granulator III, Logic Alchemy's granular mode; Maschine and MPC
  only through their bundled instruments and plugins (◐). Lumora's engine
  plays one sound per patch (an app sound, a song's clip, recording or stem,
  a file, or a new recording) with position, scan, spray, size, density,
  smooth or sharp grains, key / keep formants / fixed pitch, pitch spray
  snapped to a scale, spread, reverse and freeze, every knob on the
  modulation matrix and MIDI learn, 14 presets. It has fewer grain shapes
  than Pigments or Granulator III (no per-grain filter or envelope
  drawing, no grain position sync to the beat) and reads grains with linear
  interpolation (pitched-up grains read a pre-filtered copy at half, a
  quarter or an eighth of the rate, so they don't alias).
- **Lumora, Expansion Manager:** the Sampler writes a keyboard sound pack
  (WAVs with loop points) to install through Yamaha Expansion Manager; there
  is no `.ppf` export (the owner skipped it).
- **Yamaha, tablets and phones:** the Style Creator is only on the keyboard;
  Chord Tracker and Smart Pianist read chords and play along but do not write
  styles.
- **Yamaha, warping:** Audio Styles and Audio Link Multi Pads follow tempo on
  the keyboard; Expansion Manager can turn REX files into styles.
- **Lumora, help assistant:** typing a question in command search ("how do I
  sidechain the bass") shows a short answer in numbered steps with "Do it"
  for the command that does it; it runs on the device, offline. FL Studio's
  Gopher answers questions too, but online, as a chat.
- **Lumora, effects in words:** "wide shimmering reverb" or "crunchy lo-fi"
  becomes a chain of the Mix page's own effects on a part or the master,
  heard before it is applied. One Knob effects (Punch, Warmth, Space, Pump,
  Air, Lo-fi, Crush, Squash) each move several settings, like the macro
  knobs of **Live**'s racks, **Logic**'s Smart Controls, **FL**'s Patcher
  macros, **Maschine**'s and **MPC**'s macro controls and **Koala**'s few-knob
  effects, but ready-made for each part.
- **Lumora, Balance my mix:** each part heard on the device, then volumes,
  pans, low cuts, a kick dip in the bass, a presence dip under the lead and
  the pump proposed against a Club, Radio or Chill target, with Before/After
  at the same loudness and one undo step. The nearest tool is iZotope
  Neutron's Mix Assistant (a paid plug-in, not in this table); **Logic**'s
  assistant is for mastering only (Mastering Assistant, the row above).
- **FL, mastering:** Maximus and the Emphasis limiter (All Plugins Edition),
  no one-click target. **Live** and **Maschine** have no mastering assistant.
- **MPC and Koala, stems:** MPC's stems need the paid Pro Pack (free with the
  MPC Live III).
- **Lumora, stems (◐):** drums, bass and everything else, on the device
  (median 6.6, 7.7 and 12.9 dB on held-out test mixes; 7.2, 5.9 and 12.2
  mastered). Logic, FL, Live and BandLab split out vocals too (Logic also
  guitar and piano); Lumora's vocals measured only 3.4 dB on
  held-out voices (6.5 after training on more varied made-up voices, Jan 1),
  under the 10 dB it needs to be offered, and keys can't reach 6 dB with
  its band masks (7.4 dB even with perfect masks), so neither is offered yet.
- **Live, capture:** Capture MIDI; **Logic**, Capture Recording; **FL**, Score
  Logger; **MPC**, Retrospective Record.
- **Logic, Session Players:** Drummer, Bass, Keyboard and (Logic 12) Synth
  Player follow the Chord Track; Chord ID reads chords from audio or MIDI.
- **Editors:** VArranger reads Yamaha, Korg, Ketron and Roland styles;
  StyleMagic and Style Works XT edit Yamaha styles with CASM.
- **Korg/Ket:** Korg Pa keyboards can turn a MIDI file into a style on the
  instrument; Pa Manager edits styles and exports them as MIDI.

## What Lumora Producer has that none of them do together

- A real Yamaha style (all 15 sections, 8 parts, CASM) made in a browser or
  the Windows app, with EDM tools a DAW has (sidechain, build-ups, 808 glide,
  drum rolls, mastering), saved for the PSR-SX720.
- Describe a beat in a few words, or open a song, and get a whole style on the
  device, offline, with no account; describe an effect and get the chain;
  ask how to do something and get the steps.
- A whole song with a chord in every bar, an EDM layout from your own
  sections, mastered to a loudness target and compared with a reference song.
- Free.

## Gaps

The ranked list of what to build next is in `docs/PRODUCER.md`, under
"Researched next (Dec 18)".

## Sources (checked 2026-12-18)

- FL Studio 2025: image-line.com/fl-studio-news/fl-studio-2025-whats-new-2,
  image-line.com/fl-studio-news/fl-studio-2025-2, FL Studio piano roll manual
  (ghost notes, scale shading).
- Ableton Live 12 and 12.3: ableton.com/en/blog/live-12-3-is-here,
  ableton.com/en/live/all-new-features, help.ableton.com Keys and Scales FAQ.
- Logic Pro 11 and 12: apple.com newsroom (May 2024, Session Players and Stem
  Splitter), support.apple.com Logic Pro 12 release notes, cdm.link Logic Pro
  12 hands-on (Synth Player, Chord ID).
- BandLab: App Store listing, blog.bandlab.com membership page, MusicTech on
  BandLab mastering.
- Splice: splice.com/blog (Create mode, Stacks from your own loop),
  splice.com/innovation/timeline.
- Koala Sampler: synthanatomy.com (plugins, Oct 2026), RouteNote (AUv3).
- Maschine 3: native-instruments.com/products/maschine-3, Sound On Sound,
  MusicRadar (3.1 user chords).
- MPC 3.6 and Force 3.5: synthanatomy.com (Oct 2025), Sound On Sound (MPC
  Live III), MusicRadar.
- Yamaha: PSR-SX720 product pages, Yamaha Expansion Manager owner's manual,
  PSR-SX920/SX720 Reference Manual, MIDI Song to Style, Chord Tracker and
  Smart Pianist pages.
- Band-in-a-Box 2025: pgmusic.com 2025 manuals (Stem Splitter, RealTracks).
- Style editors: VArranger (KVR), PSR Tutorial and Yamaha Musicians forums,
  Korg Pa Manager changelog, korg.com Pa5X.
