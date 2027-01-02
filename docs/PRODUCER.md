# Lumora Producer — the music and beats app

The owner's request, word for word, is in
`handoff-files/owner-notes/2026-12-06-handwritten-notes.md` ("Lumora Producer").
On 2026-12-08 the owner said: **"Make the full music app."** The notes ask for
the website version first ("so I can start using it right away, but make sure
I will not lose the stuff I made before it was finished"), then tablet and
computer apps that share the same library through the account.

Code: `producer/` (web app, built into `docs/producer`, served at
lumoraproduction.com/producer). `npm run producer:dev`, `npm run producer:build`
(commit `docs/producer`).

| Folder                  | What                                                                                                                                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `producer/src/model.ts` | The style: sections × 8 parts, notes in ticks (PPQ 480), source chord CMaj7                                                                                                                             |
| `producer/src/audio/`   | Sound engine (Web Audio, recorded sound packs)                                                                                                                                                          |
| `producer/src/theory/`  | Chord detection, the arranger's chord following (NTR/NTT), quantize, strums, guitar voicings, snare build-ups, starter beats                                                                            |
| `producer/src/formats/` | MIDI read/write, Yamaha style file (.sty, SFF1 + CASM) read/write, WAV, `.lumbeat` projects (with repair)                                                                                               |
| `producer/src/play/`    | Transport (look-ahead scheduling on the audio clock, keyboard-like section changes, loop recording) and input (Web MIDI keyboard, computer keys)                                                        |
| `producer/src/store/`   | The open style with undo; the library in IndexedDB (autosave, kept for good, 20 earlier versions per style)                                                                                             |
| `producer/src/app/`     | Files (save as / open), starting styles by kind of music, "Make parts for me", "Describe a beat" (`describe.ts`, `beatProfiles.ts`), "Make sections for me" (`variations.ts`), Humanize (`humanize.ts`) |
| `producer/src/ui/`      | Library, Make (sections, color-coded parts, note/drum editor, piano, drum pads, guitar strum, chord buttons), Play live                                                                                 |
| `producer/src/brain/`   | Make a beat from a song: reads tempo, key, chords, drum groove, bass, energy and parts on the device (`sounds/songAnalysis.ts`, in a Worker) and builds a whole style (`fromSong.ts`). Check a file with `producer/tools/brain/read-song.ts` |

## Made for you (2026-12-11)

- **Describe a beat** (library): a few words ("festival EDM 128 bpm big drop in
  A minor", "dark trap 140 with 808", "deep house groovy") are read by rules on
  the device, offline, into kind of beat, tempo, key and scale, mood, energy,
  sounds and song shape; each shows as a setting to change, then a whole style
  is made (all sections, synth presets and EDM kits, a song in the key). Knows
  big room, progressive house, future bass, dubstep, trance, hardstyle, tech
  house, deep house, melodic techno, afro house, techno and every starter style.
- **Make sections for me** (Make): Main B–D from Main A (busier each time, same
  sounds), Fill A–D and Break fitted to their Mains, Intro A–C and Ending A–C.
  Sections with notes are only replaced when chosen, with a warning; one Undo.
- **Humanize** (Make): timing and velocity by amount, drum-aware (kick tight,
  hats freest), with downbeat/backbeat accents; for a part, a section or all.

## Stages

**Stage 1 — website, usable now (2026-12-08).** Style creator with all 15
Yamaha sections and 8 parts; loop recording with count-in, metronome,
overdub, tidy timing; note and drum editors; on-screen piano, drum pads,
guitar strum (records as normal notes with their real length) and chord
buttons; a USB keyboard through Web MIDI (Chrome/Edge); the arranger follows
the left hand's chords; Play live with intro / fills at the bar line / ending;
built-in synthesized sounds (EDM kits with risers, impacts, DJ-style FX,
snare build-ups; saw brass, "nah" voice, plucks, dark/bend bass, piano-like
synths, pads…); starting styles for 9 kinds of music and "Make parts for me";
save as Yamaha style (.sty), MIDI, WAV, backup project; open .sty, .mid and
projects; works offline; everything saved on the device as you go.

**Stage 2a — phones, tablets, full beats, the keyboard screen (2026-12-08).**
Works by touch on phones and tablets (two-row top bar with "More", one bar
at a time in the editor, finger scrolling, drum pads by group, the piano
sized to the screen, installable from the browser). A drum kit drawn as one
to play (snare rim, open/closed hat, ride bell). A Mix page (volume, pan,
reverb per part). Song: the whole beat from start to finish (parts and a
chord per bar), played and exported as WAV or MIDI (`app/song.ts`). The
Keyboard screen: the Style Creator laid out like the instrument (style
buttons with lamps, ACMP, sync start, start/stop; Basic, Assembly, Groove,
Channel and Parameter pages; 61 keys with the chord area), with a "keyboard
screen" look (`ui/Creator.tsx`, edits in `app/creator.ts`). Sign-in and sync
of the library through the Lumora account (`store/cloud.ts`, `store/sync.ts`,
`supabase/update-13-producer.sql` — the owner runs it once).

**Mixer effects (Dec 11).** Each part's strip on the Mix page has insert
effects (3-band EQ with low and high cut, drive, compressor) and a send to
one shared tempo delay (1/4, dotted 1/8, 1/8, 1/16; feedback, filter,
ping-pong); the sidechain pump ducks any part from the kick of the drum
parts (or from any chosen part) with amount, attack, hold, release or a
length synced to the beat, and four curves; the master has an EQ, a glue
compressor and a level meter before the limiter. Presets: EDM pump, Punchy
drums, Wide pad, Tight bass, Gritty lead, Vocal clean; Club master, Gentle
glue. Playing, WAV and stems use the same chain (`audio/channelFx.ts`, data
and math in `audio/mixFx.ts`, page `ui/Mixer.tsx`); project files keep it,
the .sty leaves it out.

**Mastering, reference and resample (Dec 18).** Mix page, master strip.
*Mastering*: one click on a preset (EDM loud −8, Clean −12, Warm −11,
Streaming −14 LUFS) measures the song and masters it to its target: EQ,
glue compressor, stereo width with mono bass, an optional soft clipper and a
look-ahead limiter with a true-peak ceiling (4× oversampled). Loudness is
measured to ITU BS.1770-4 / EBU R128 (integrated, short-term, range, true
peak). It plays live through an AudioWorklet with readings and gain
reduction, has a Mastered/Original A/B (same loudness), and WAV/MP3 of the
song and sections are mastered exactly to target (stems stay unmastered).
Code: `audio/mastering/` (DSP, fitting, worker), `play/masterBus.ts`,
`ui/Mastering.tsx`. *Reference*: open a finished song (kept on the device
only, in IndexedDB, never uploaded or put in the project); switch Mix and
Reference at the same loudness, jump to its loudest part, and compare
loudness, true peak, range and lows/mids/highs (`app/masterTools.ts`).
*Resample*: from the master strip, a part's tools or the Song page, render a
part or the whole mix, of a section or the whole song, with effects baked in
or dry, to a new audio track at the right bar (optionally muting the
original) or into the Sampler (`app/resample.ts`, `ui/Resample.tsx`).

**Stage 2 — account and sharing.** Done: sign-in (the Lumora account), library
synced across devices. Still to do: owner/admin view of
everything made (the notes ask that sounds people make go to the admin
library — needs a privacy notice), public library, comments, chats.

**Stage 2b (Dec 8) — recorded sounds and full styles.** Every sound is a
recording: 188 General MIDI sounds and kits (MuseScore General, MIT), a
15-sound EDM pack and 31 studio sounds (Salamander Grand, VSCO 2 CE,
Karoryfer, VCSL); lossless packs for Yamaha Expansion Manager. 30 complete
starter styles (Intro 1–3, Main A–D, Fill A–D, Break, Ending 1–3, all 8
parts, balanced loudness, master limiter). The Keyboard view is the
PSR-SX720 Style Creator. Thumb-sized keys and pads on phones, a chosen sound
for each drum key, offline sound download, export progress.

**Stage 3 — real sounds.** Sampled instruments (multi-velocity) instead of only
synthesis; the sound maker (sampling a recording, slicing, layering,
envelopes, filters); recording voices into sounds; export of sounds as a
Yamaha expansion pack (.ppf through Yamaha Expansion Manager — the pack
format must be checked on the owner's PSR-SX720).

**Stage 4 — songs and arranging.** Song mode (sections and chords on a
timeline), audio tracks (done: record from the microphone or open WAV/MP3/
OGG/FLAC files onto rows under the parts; clips move, trim, split, fade and
snap to bar or beat, with takes, gain, volume, pan, mute and solo; kept on
the device and carried inside the .lumbeat project file; in the song's WAV,
MP3 and parts exports), MP3 export (192 or 320 kbps), splitting a recording into its instruments (stem
separation), writing out sheet music for a band, Korg and other keyboards'
formats, importing projects from other apps.

**Musical helpers (2026-12-11).** Arpeggiator per part (up, down, up and
down, random, as played, chord; 1/4–1/32 with dotted and triplet steps,
1–4 octaves, gate, swing, latch), played live on the keys and while
recording (locked to the beat while the style plays), on Play live's right
hand, and "Arpeggiate" in the note editor, which writes real notes
(`theory/arp.ts`, `play/liveArp.ts`). Scale lock: a key and one of 17 scales
shades the editor's rows, can snap notes drawn or moved, and can fold the
piano to the scale's notes (`theory/scales.ts`). Chord progressions by mood
(EDM anthem vi–IV–I–V, trance, future bass, dark, deep house, reggaeton…)
in any key fill a song part's chords or are written as chord and bass notes
into a section (`theory/progressions.ts`). Groove and swing per part or for
the whole style (swing 50–75% on 8ths or 16ths, MPC 54–66%, shuffles, laid
back, push, dembow), heard while playing and in sound files; "Apply to
notes" writes it into the notes for .sty and MIDI files (`theory/groove.ts`).
All of it is Lumora's own data in the style (`.lumbeat`, library, sync).

**Stage 5 — apps.** Tablet and Windows apps from the same code (Tauri, like
Photo/Titler), with an update button, no automatic updates, and an undo for
updates (the owner's rule for all apps).

**Stage 6 — AI beat helper** for the owner only (tell it the beat you want;
needs an API key kept on a server, never in the app).

**Automation and build-ups (Dec 11).** An automation lane under the note
and drum editor (button next to the velocity lane): volume (on top of the
fader, written to MIDI files as Expression, CC11), pan, low-pass, high-pass,
resonance, an extra reverb send, a drum part's pitch, and a Sound Designer
sound's macros. Pencil, line and curve tools, points on the grid; lanes are
per section like notes, and Song mode plays each part's. The same events go
on the audio clock when playing and when making WAV files and parts
(`audio/automation.ts`, `app/automation.ts`; the engine only adds the
filters, gain, pan and send in front of a track's fader when it has
automation). A `.sty` file leaves automation out. "Build-up…" in the section
bar writes an EDM build-up (`app/buildup.ts`): high-pass sweep and reverb
wash on chosen parts, a snare roll from quarters to 32nds with rising
velocity, pitch and volume, a riser (the kit's, or any sound by
`riserSoundId`), silence on the last beat and an impact with a crash on the
1 of the drop section.

**Effect automation (2027-01-02).** The automation lane also moves the
part's effects, listed under each effect's name while it is on: the
Shaper's depth, smooth, filter amount, cutoff, pan and split; the Vocoder's
dry/wet, formant, band width, attack, release and output; the Multiband's
depth; the Transient shaper's attack and sustain; and, for a granular sound,
its position, spray, size, density, pitch spray, spread and reverse (on the
sound itself, as its macros are: every note adds the lane's change from the
knob). A lane covers the knob's own range (straight, or in octaves for
frequencies and times), and a section without one plays the knob. Each
knob is an AudioParam of its effect's worklet (`audio/fxAutomation.ts`;
AUTO_OFF while no lane moves it, so the knob rules), scheduled by the same
code live and in files; the effects glide to each new value over about
4 ms (the split, formant and band width a block at a time, smooth redraws
the curve in 0.1 ms steps), so a jump in a lane never clicks. A Shaper
whose depth starts at 0 stays in the path when it has lanes. "Build-up…"
makes a swept part's Shaper pump harder into the drop (its depth rises
from the knob to full; a switch in the dialog). Tests:
`audio/fxAutomation.test.ts` (no clicks, live against a file in pieces, the
worklet against the plain code, old projects unchanged) and
`e2e/producer-automation-fx.mjs` (1440 × 900 and 1024 × 768). The Pump's
"Ducks from" list now says "Part removed (no pumping)" when its part is
gone, as the Shaper's does.

**Sampler (2026-12-11).** Sample your own sounds and slice recordings, like an
MPC, Simpler or Slicex (`ui/Sampler.tsx`, `audio/sampling/`,
`app/samplerSounds.ts`; in the top bar, the More sheet, Voice Selection's
"Sample a sound" and My sounds' "Open in Sampler"). Record from a microphone
or line input (level meter, clip lamp, count-in) or open/drop a WAV, AIFF,
MP3, Ogg or FLAC file; waveform editor with zoom, trim, fades (three shapes),
gain, normalize, reverse, trim silence, zero-crossing snap and root key
detection (YIN). Slice by transients (sensitivity), equal parts (2-32), a beat
grid (BPM, step, "Fit tempo") or markers by hand; audition each slice, pads
(4 banks of 16, computer keys 1-4/Q-R/A-F/Z-V, USB keyboard). "Name by sound"
hears each slice with the sound model (`audio/sampling/hear.ts`) and names it
(Kick, Snare 2...) on the drum key a beat uses for it. Keep it as an
Instrument (root key, key range, loop with baked crossfade and "Find loop",
ADSR, low/high/band pass filter with velocity) or a Kit (each slice on a drum
key, named; usable per key through KeySound). Both are "My sounds" kept in
IndexedDB with the original recording and the whole edit, so they open again
in the Sampler; never uploaded. They play in parts, songs, WAV/stem renders
and keyboard packs like imported sounds; the Sampler also writes its own
keyboard pack (WAVs with `smpl`/`inst` chunks) and the edited WAV.

## Drum rolls, note repeat, 808 glide and layered keys (2026-12-18)

- **Drum roll:** the Roll button in the drum editor sets the rate (1/8, 1/16,
  1/32, each straight or triplet) and a velocity ramp (Swell, Flat, Fade,
  between Softest and Hardest). Turn on "Paint rolls" and drag along a drum's
  row, or choose hits and press "Roll chosen" to fill between them. Step edit
  on a drum part has a Roll setting too.
- **Note repeat:** the Repeat button and rate beside the pads. While it is on,
  holding a pad, a drum on the kit, a drum key on the computer keyboard or a
  MIDI key repeats it locked to the beat, and recording keeps every hit.
- **808 glide:** the Glide button in the note editor (bass and other pitched
  parts). Part glide makes the part one note at a time: overlapping notes
  slide, at the part's time. A note's own slide (5 ms to 1.5 s) slides into
  the next note even across a gap. Heard live and in WAV, MP3 and stem files;
  MIDI out plays each pitch the slide reaches. A keyboard style or MIDI file
  can't slide, so it gets plain notes, each held to the next.
- **Layered drum keys:** up to two extra sounds on a drum key, each with its
  own level, tune (±24 semitones) and delay (up to 100 ms). Set them under
  Layers in the key's sound window (pads' "Choose sounds", or right-click a
  drum's name in the drum editor). They play in the app and in sound files;
  the keyboard style plays the main sound, and the export menu says so.

## Shortcuts, command search, version history, templates and favorites (2026-12-18)

- **Command search:** Ctrl+K (Cmd+K on a Mac or iPad), the search button in
  the top bar and the library, or "Search commands" under More on a touch
  screen. Type a few letters of anything the app does (Mixer, Sampler, Loops
  & FX, Humanize, Build-up, Add a part to the song, every Save as file, a
  section or a part by name) and press Enter; each command shows its
  shortcut, and the last ones used come first (`app/commands.ts`,
  `ui/appCommands.ts`, `ui/CommandSearch.tsx`). Screens add their own while
  they show (the note editor's), and a command for another screen switches
  to it first (`app/requests.ts`).
- **Shortcuts sheet:** press ? (or "Keyboard shortcuts" under More). Space
  plays and stops, Shift+R records, Ctrl+Z / Ctrl+Shift+Z (Ctrl+Y) undo and
  redo, Ctrl+S saves and keeps a version, Ctrl+Shift+S opens Save as,
  Ctrl+Shift+H History, Alt+1–5 the screens and the library, [ and ] the
  sections, Alt+Up/Down the parts, Alt+M the Mixer, Alt+N the editor; in the
  note editor = and − zoom across (new zoom buttons too), Shift with them
  the rows, plus the editor's own copy, paste, duplicate, delete, nudge and
  quantize keys. None is a letter the computer keys play notes on, and they
  wait while you type in a box.
- **Mixing, resampling and editor commands:** the search also opens
  Mastering (Alt+Shift+M) and masters with a preset ("Master: EDM loud",
  Clean, Warm, Streaming), Compare with a reference track, Resample the
  chosen part (Alt+R), the section's mix (Alt+Shift+R) or the whole song,
  turns Note repeat on and off (Alt+P), and opens the editor's Drum roll
  (Alt+L, drum parts), Glide (Alt+G, other parts) and a drum key's Layers
  (the chosen note's key, else the one played most). The drum key's sound
  window stars its kit (kept with the Sound picker's favorites) and lists
  starred kits first.
- **Version history:** a copy of the open style is kept on the device
  (IndexedDB `lumora-producer-history`, never uploaded) on Ctrl+S and after
  saving a file, after every 3 minutes of edits, when it is opened and
  closed, and before a restore; at most 50 a style (saved ones kept longest).
  The History dialog (More, Ctrl+Shift+H, or History on a style in the
  library) lists them with the library's own earlier versions, the time and
  what changed ("Tempo 124 → 128; Bass: 8 notes added"); a version shows its
  sections and parts, can be heard, restored (one Undo brings back what you
  had) or saved as a copy (`app/history.ts`, `store/history.ts`,
  `ui/History.tsx`).
- **Templates:** "New from a template" (library, More, search) has House 124,
  Future bass 150, Dubstep 140, Trap 140 and Techno 132, each a whole style
  with an intro, build-up, drop, break and ending laid out in Song. "Save as
  template" keeps the open style as your own, with its notes or as a layout
  only (IndexedDB `lumora-producer-templates`; recordings are left out)
  (`app/templates.ts`, `store/templates.ts`, `ui/Templates.tsx`).
- **Favorites:** star sounds and kits (Voice Selection's Favorites tab),
  loops and FX (a Favorites filter in Loops & FX), your styles (an All /
  Favorites switch in the library), starting styles (listed first under
  Favorites) and templates (listed first). Kept on the device
  (`store/favorites.ts`).
## Clips view, song templates and the Jam recorder (2026-12-18)

- **Clips view:** Song page, Timeline / Clips switch. Sections are blocks on
  a timeline with a lane per part: drag a pattern chip onto the song, drag a
  block to move it (Alt or Ctrl drag copies), drag its right edge to resize,
  or type a chain ("I A A B A x2 F B E"). Each lane clip can be turned off,
  play another section or play only some bars (drag its edges). Blocks keep
  their chords, tempo and audio clips; play, WAV, MP3, stems and MIDI all
  follow the clips exactly (`app/clips.ts`, lanes in `SongPart.lanes`, read by
  `songNotes` and `songSpans`). The Timeline view shows the same song.
- **Song template:** "Song template…" lays out intro, build, drop, break,
  build, drop and outro from your own sections for house, future bass,
  dubstep, trap or techno: the quietest Main for the intro and break, the
  busiest for the drops, parts resting where the genre rests them, chords in
  the song's key, and a build-up section (made with the build-up tools when
  the style has none) before each drop. One undo step
  (`app/arrangeTemplates.ts`).
- **Jam:** the Jam button in Play live. Play along (chords, section and fill
  changes, notes on the keys or MIDI); End Jam then turns the performance into
  song blocks with chords and the played notes on their own song tracks, to
  fix in the Clips view (quantize, transpose, level). `app/jam.ts`,
  `play/jam.ts`, `app/songTracks.ts`. Pressed while the style plays, the Jam
  starts at the next section.

## Capture, note tools, FX pads and keep-and-reroll (2026-12-18)

- **Capture:** Producer always listens to what you play (computer keys,
  on-screen keys and pads, a MIDI keyboard, Play live's hands), recording or
  not. Capture (top bar, Play live, or Alt+C) turns the last take into notes
  in the part you choose: it finds the loop length (1 to 16 bars), places the
  last full round on the bar grid, tidies the timing if you like, repeats it
  to fill the section and lengthens the section when the loop is longer. One
  undo step. Played while stopped, it is timed from the first note at the
  style's tempo (`app/capture.ts`, `play/capture.ts`).
- **Ghost notes:** the note editor's Ghost button shows other parts faintly
  behind the part you edit; choose which, and switch to one with Edit.
- **Note tools:** the note editor's Tools button: chop, split, legato,
  strum (up, down, turn about), flam, randomize velocity and timing within
  limits, fill a scale run, invert (in key when Scale lock is on) and
  reverse. They work on the chosen notes, or all; each is one undo step
  (`app/noteTools.ts`).
- **FX pads:** in Make (FX pads tab) and Play live (FX pads tab): beat
  repeat 1/4 to 1/32, gate, low-pass and high-pass sweeps, tape stop, reverb
  throw and echo throw, on the whole mix, locked to the beat. Hold a pad, or
  switch on Latch. With "Write to automation", sweeps and reverb throws
  played while a section loops are written into every part's automation
  (one undo step); the rest play live only (`play/perfFx.ts`,
  `play/perfPads.ts`, `audio/perfDsp.ts`, `app/perfAutomation.ts`).
- **Keep and reroll:** a beat made by Describe a beat or a built-in template
  opens Keep and reroll: keep the parts you like and reroll the rest. Each
  rerolled part gets another take (pattern, voicing and sound, unless you
  keep the sounds) from a beat of the same family and feel, in the same key
  and song; a take never leaves a part silent where it played. Back undoes
  a roll. Also in the command search (`app/reroll.ts`).

## Multi Pads, practice and registration banks (2026-12-18)

- **Multi Pads:** Multi Pads… (command search, or Edit pads… on Play live's
  Pads tab). Four pads, each made from bars of a part or from a loop of the
  library, with a name, a sound, Once or Repeat, Chord Match and a level.
  Pads play in Play live (Pads tab, or "Play Multi Pad 1–4" in command
  search): they start on the next beat while the style plays, a repeating pad
  stops when pressed again, Chord Match follows the left-hand chord. Saved
  with the style (`app/multiPad.ts`, `play/multiPad.ts`).
- **.pad files:** "Open a pad bank (.pad)…" reads a bank saved on the
  keyboard (pad names, Chord Match, Repeat, notes and voices).
  "Save for the keyboard (.pad)" turns on only after the user opened a bank
  saved on their own keyboard: Lumora learns that bank's layout (resolution,
  track order, text events, channels, voice and setup events) and writes the
  same layout with the new pads (`formats/multipad.ts`,
  `store/padLayout.ts`). Confirmed from the published Tyros/PSR
  descriptions: a format-1 SMF with a text track ("CM", "RP", pad names) and
  one track per pad. Not confirmed for the PSR-SX720 (its exact header bytes,
  resolution and prefix), which is why the writer copies a real bank instead
  of inventing one; a bank it can't safely copy (system exclusive, a prefix,
  unknown events) is read but not learned.
- **Practice chords:** Practice… on Play live's Play tab, or command search.
  The song, a progression in any key or typed chords, the chord chart of the
  section, a count-in, the chord now and next, where the left hand plays it
  (keys, fingers 5–1 and the computer keys) on the on-screen keyboard, what
  you hold, and a score (on time, late, missed, best run). "Wait for me"
  stops at each chord until it is played (computer keys, on-screen keys or
  MIDI). `app/practice.ts`, `ui/Practice.tsx`.
- **Registration banks (.rgt):** confirmed and checked byte for byte on 670
  real Tyros banks: the container ("SpfF"/"RGST" header, eight registrations
  with their names, "FEnd"). Lumora reads a bank to list its registration
  names when one is dropped on Import sounds (`formats/rgt.ts`). Hidden until
  confirmed: writing banks for the PSR-SX720/SX920/Genos (their header bytes
  and the settings inside each registration differ by model and are not
  published) and Playlist (.upl) export (format not published). A bank and a
  playlist saved on the owner's SX720 would let both be finished.

## Warping, transpose and Fit to bars (2026-12-18)

- **Warp** (Song, an audio clip's panel, or "Warp the chosen audio clip" in
  command search): the clip's tempo and first downbeat are read on the
  device with the beat tracker of "Make a beat from a song" (a loop cut to
  whole bars gets its exact tempo; a recording that drifts gets a warp marker
  on each bar), the downbeat goes to the nearest bar line, and from then on
  the clip's beats play on the song's beats, through every tempo change, in
  playback and in WAV, MP3 and stem export. Type the clip's tempo to
  override what was read, ÷2 and ×2 for a reading off by an octave, Read
  tempo to read it again. Warp markers show along the top of the chosen
  clip: drag one to fix the timing (on the 16ths while snapping),
  double-click the clip to add one, a marker to take it away. Trim, split,
  move, takes and undo all keep the audio on its beats.
- **Modes:** Beats (the audio cut at each hit and every ~1/16, each piece
  at its own speed, gaps filled by looping the piece's tail: hits exactly as
  recorded), Tones (a phase vocoder with a long window and phase locking:
  bass, pads, vocals) and Complex (a shorter window, with the stretch moved
  away from every hit so transients stay whole: full mixes).
- **Transpose** any audio clip in semitones and cents without changing its
  length (windowed-sinc resampling after the stretch).
- **Fit to bars** (Sampler, Sample panel): the kept part stretched to 1 beat
  … 16 bars at the song's tempo, fades, loop and slice markers moved with it.
- The stretching runs in a Worker (`audio/stretch/`: `stretch.ts`,
  `tempo.ts`, `jobs.ts`); the stretched audio is kept in memory by what it
  was made from (`play/warpBuffers.ts`), so moving a clip within one tempo
  reuses it. Warp maths in `app/warp.ts` and `app/audioTracks.ts`; panel
  `ui/WarpControls.tsx`. Checked by tests: exact lengths, pitch within
  2 cents, hits on time within 1.5 ms with nothing smeared ahead of them
  (Beats and Complex), every hit within 2 ms of its beat through a song
  tempo change. A 3-minute stereo song takes about 5 s to warp in Complex or
  Tones (well under a second in Beats); the clip shows its progress.

## Session players, Chord Looper and MIDI song to style (2026-12-18)

- **Session players** (Make, Players… in the section's bar; Song, a part's
  Players; Alt+Y): a Drummer, Bass player, Keys player or Synth player on
  any part, in a style (House, Techno, Future bass, Dubstep, Trap, Pop,
  Ballad) and a way of playing (four on the floor, half-time, rolling or
  offbeat bass, 808, stabs, chops, arps, acid lines and more; "As the style
  plays" picks one). An XY pad sets Simple to Complex and Soft to Loud, a
  slider the fills and variation, and the bass can follow the kick drum
  (it plays again when the drummer changes). The part is written over the
  source chord, so it follows the left hand live and the song's chords, and
  plays again the moment a control moves (one Undo step per drag). The same
  settings always play the same part; New take plays them another way.
  Settings are kept per section; Every section puts the player in all of
  them (simplest in Main A, busiest in Main D, fills in the fills, a thinner
  intro, a final hit in the ending). Commit to notes keeps the notes for
  hand editing; parts with a player show a tag in Make. Engine
  `app/players.ts`, window `ui/Players.tsx`.
- **Chord Looper and Section Reset** (Play live, Play tab; Alt+O and Alt+B):
  as on the PSR-SX720 and Genos. Press Chord Looper and the chords you play
  are recorded from the next bar line (or from the start of the style);
  press again and they loop from the bar line, leaving the left hand free.
  In Setup it can record a set 1, 2, 4 or 8 bars instead, and Clear loop
  forgets it. Chord changes are kept on the nearest beat, and the loop's
  chords reach the transport ahead of time so notes play in them on the
  beat. Section Reset starts the section (and the loop) again from bar 1.
  `play/chordLooper.ts`, `play/looper.ts`, `ui/Looper.tsx`.
- **MIDI song to style** (Library, or command search): open a standard MIDI
  file; each channel is guessed as drums, bass, chords, held chords (pad),
  a phrase, or the tune (left out), and can be changed. The song's chords
  are read per half bar and its sections are found from markers, or from
  4-bar phrases with the same instruments and energy; each gets Intro, Main
  A–D or Ending (the louder, the later the Main). Making the style converts
  every chord-following note to the source chord (CMaj7) so it plays back
  as the song had it, cuts each Main to a 2, 4 or 8-bar loop, takes each
  fill from the bar before its Main, and makes the missing sections from
  these. `app/midiSong.ts`, `ui/MidiSong.tsx`.
- Tests: `app/players.test.ts`, `play/chordLooper.test.ts`,
  `app/midiSong.test.ts` (28 tests, a few seconds).

## Mega Voice guitars, clip grid and vocal tuning (2026-12-18)

- **Mega Voice guitars** (Players… → Guitar player on a Chord or Phrase
  part; command search "Guitar player"): a guitar part written for Yamaha's
  Mega Voice guitars, whose velocity picks the way of playing (1–60 open
  soft to hard, 61–75 dead, 76–90 muted, 91–105 hammer-on, 106–120 slide,
  121–127 harmonics) and whose keys above B5 are strum, fret, slide and
  body noises. Patterns: Strum (down and up strokes, ghost mutes, fret noise
  before chord changes), Arpeggio (picked chord tones with hammer-ons), Power
  chords (palm-muted eighths, slides into changes) and Funk mutes (scratches
  and stabs); fills, intros and endings get crescendo strums, runs that end
  in a slide, harmonics and body knocks. Five Mega guitars (Steel, Nylon,
  Clean, Overdrive, Distortion) play the same zones in the app (bank MSB 8),
  so the part sounds as it will on the keyboard; the noise keys are never
  transposed by the chord, humanize and groove keep each note in its zone,
  and the exported style uses Yamaha's Guitar chord rule (stroke or arpeggio
  table). `theory/megaVoice.ts`, `app/guitarPlayer.ts`,
  `audio/megaGuitar.ts`.
- **Clip grid** (Play live, Sections | Clip grid; command search "Clip
  grid"): a column for each part, a row (scene) for each section. Tap a clip
  to play that part's notes of that section, a scene to launch its whole
  row, a column's stop button or an empty slot to stop that part; everything
  starts at the next bar line and loops its own section, so parts of
  different lengths keep their own loops. Start launches the last scene (or
  Main A). Record to song keeps what was launched, bar by bar with the
  chords played, and adds it to the song as blocks with a lane per part (a
  part playing another section, coming in partway through its loop, or
  resting), shown and edited in Song and Clips. `play/clipGrid.ts`,
  `app/clipRecord.ts`, `ui/ClipGrid.tsx`.
- **Follow actions** (clip grid, Follow actions, or right-click a clip or a
  scene; command search "Follow actions"): what plays after a clip or a
  scene, as in Ableton Live: after its length or 1–32 bars, counted from the
  bar line it was launched on, Stop, Play again, Next, Previous, First, Last
  (of the column's clips, or of the scenes), Any (random, it too) or Other
  (random, not it), with a chance between two actions (A and B, as Live's
  A/B chance) and Legato (the clip launched carries on from the same place in
  the bar count). They launch at their bar line exactly as a tap would, a tap
  waiting in the column wins, and a scene's action wins over its clips'.
  Record to song keeps the clips that actually played. Clips and scenes with
  one show an arrow, and the one playing counts down the bars left. Saved
  with the style (`Section.follow`, `Section.clipFollow`; older projects load
  without them), undoable. `play/clipGrid.ts` (follow, followTarget),
  `ui/ClipGrid.tsx` (FollowBar), `play/clipFollow.test.ts`,
  `e2e/producer-follow.mjs` (desktop 1440 × 900 and iPad 1024 × 768).
- **Vocal pitch correction** (Song, an audio clip's Tune; command search
  "Tune", "Hard-tune"): pulls every sung note to the nearest note of a key
  and scale (the style's Scale lock key at first). Speed runs from Hard
  (every note snapped at once, the hard-tuned sound) to Natural (slides and
  vibrato kept); Amount sets how far; presets Hard, Tight and Natural. The
  pitch is read with YIN and moved with PSOLA, which keeps the voice's
  formants; breaths and consonants stay as recorded. It runs on its own
  thread with the clip's warping and transpose (tuned to the key the
  transpose lands in), and is heard in playback and every export.
  `audio/tune/`, `app/tune.ts`, `ui/TuneControls.tsx`.
- Tests: `app/guitarPlayer.test.ts`, `audio/megaGuitar.test.ts`,
  `play/clipGrid.test.ts`, `play/clipFollow.test.ts`,
  `audio/tune/tune.test.ts`, `app/tune.test.ts` (45 tests, a few seconds).

## Stem splitter (2026-12-18)

- **Split stems…** (the audio tracks' bar on Song, Stems… in the Sampler,
  command search): open or drop a song and it is split on the device into
  **Drums**, **Bass** and **Everything else**, with progress and Cancel.
  Listen to each, add all three as audio tracks (one track each, from the
  song's start), open one in the Sampler to chop and play, or save it as a
  WAV. The song is never uploaded. `brain/stems/`, `ui/SplitStems.tsx`.
- **Lumora's own model** (`brain/weights/stems.bin`, 2.4 MB; third version,
  Dec 31): a mask network on 256 frequency bands (one FFT bin each up to
  about 2.3 kHz) with ±16 frames of context, the side (stereo) share and a
  long average, then a small convolutional head that looks at a patch of
  time and frequency around each band (±8 frames, ±4 bands) and corrects
  the network's shares, and a wider second head on the lowest 32 bands (up
  to about 690 Hz), where a kick and a bass share the same bins. Trained here
  with PyTorch on made-up mixes played with the app's own sounds and a
  sung-voice synth, in rounds with fresh mixes each time (about 23,000 new
  mixes for the heads; `producer/tools/brain/stems`, details in its README).
  The masks are sharpened a little (drums 1.5, bass 1.0, the rest 1.25). No
  downloaded weights, no outside data. A 3-minute song splits in about 33 s
  (measured in Node on a 4-core cloud machine; a Worker runs the same code;
  44.5 s before the speed-up of late Dec 31, which gives exactly the same
  stems).
- **Measured** on 60 held-out test mixes that use only sounds and kits the
  model never learned from (median SDR, dB; higher is better):

  | | Drums | Bass | Everything else | Vocals (hidden) |
  |---|---|---|---|---|
  | Lumora's model (as shipped, third version, Dec 31) | 6.6 | 7.7 | 12.9 | 10.2 |
  | The second version (earlier Dec 31) | 5.7 | 6.8 | 12.1 | 7.5 |
  | The Dec 18 model | 5.4 | 6.0 | 10.9 | 7.4 |
  | Plain DSP (harmonic/percussive split, low band for bass) | 0.7 | 2.8 | 7.8 | – |
  | Best possible with 256-band masks (from the true stems) | 9.7 | 11.0 | 15.6 | 13.6 |

  On 60 more test mixes made loud and glued like a mastered song (bus
  compression, a hard limiter, saturated and roomy drums, 808 kicks), the
  third version is better on every stem too: drums 7.2 (second version 6.4,
  Dec 18 5.7), bass 5.9 (5.0, 3.9), everything else 12.2 (11.4, 10.1). Bass
  still drops most when a song is mastered loud.

  "Make a beat from a song" reads the drum groove from the drums stem and
  the bass line from the bass stem. Now two small models of
  Lumora's own say what starts on each 16th: the **drum-step model** (kick,
  snare or clap, closed hat, open hat; it reads the attack and the ring in
  eight bands around the step) and the **bass-step model** (a bass note
  starting; it reads how the low end rises and changes note, and whether a
  kick is there). The beat grid is also lined up with the drums stem now.
  Trained here on 400 made-up songs played with the app's own kits and
  basses and split with this splitter (`producer/tools/brain/drums`). On 24
  test songs with known grooves, played only with held-out sounds (F1 per
  sixteenth):

  | | Kick | Snare/clap | Hi-hats | Bass | Tempo right |
  |---|---|---|---|---|---|
  | The whole song | 0.64 | 0.35 | 0.68 | 0.47 | 20 of 24 |
  | Stems, read by rules (Dec 31) | 0.74 | 0.33 | 0.80 | 0.51 | 20 |
  | Stems, read by the step models (later Dec 31) | 0.86 | 0.79 | 0.93 | 0.90 | 20 |
  | Step models and the meter (Jan 1) | 0.94 | 0.90 | 0.95 | 0.96 | 22 |

  On 48 more held-out songs (a third mastered loud) the step models read
  kick 0.86, snare/clap 0.85, hi-hats 0.93 and bass 0.84 (rules: 0.76, 0.45,
  0.76, 0.43), the tempo right on 40; with the meter 0.95, 0.97, 0.95 and
  0.95, the tempo right on 47.

  **The meter (Jan 1).** All those test songs repeat one straight bar from
  the bar's first beat, so harder ones were made too: a verse, a breakdown
  and a drop, a fill every 4 or 8 bars, swung 16ths (55–66%), 70–175 BPM
  with half-time trap and dubstep and drum & bass, the song starting
  anywhere in a bar, a third mastered loud. On those, the tempo was read at
  double or half on 12 of 48, the bar's first beat off (a beat or half a
  beat) on 20, and no swing was ever read. Now two small learned scores
  (`brain/sounds/meter.ts`) choose, from what the drum-step model hears on
  the 16ths of each reading, which of the tempo, its half, double, two
  thirds and three halves the beat is (how busy the kick, back beat and
  hats are a beat, and what is usual at that tempo), and which 16th the
  bars start on (kick, back beat and hats by place in the bar, and where
  the chords change). The swing is read from the drums stem, the steps are
  read again on the swung 16ths, and the made beat plays that swing.
  Trained on 400 more made-up songs with the training sounds.

  | Held-out test songs | Kick | Snare/clap | Hi-hats | Bass | Tempo right | Bar start right | Swing right (±0.03) |
  |---|---|---|---|---|---|---|---|
  | 48 harder songs: before | 0.76 | 0.72 | 0.90 | 0.72 | 36 of 48 | 28 | 42 |
  | 48 harder songs: with the meter | 0.96 | 0.92 | 0.94 | 0.95 | 46 | 46 | 46 |
  | 24 swung songs: before | 0.86 | 0.87 | 0.92 | 0.90 | 19 of 24 | 16 | 7 |
  | 24 swung songs: with the meter | 0.96 | 0.92 | 0.94 | 0.97 | 23 | 23 | 20 |
  | The 24 groove songs: bar start and swing, before → now | | | | | | 14 → 20 | 24 → 24 |
  | The 48 held-out songs: bar start and swing, before → now | | | | | | 28 → 46 | 44 → 48 |

  What is left: slow ballads (64–74 BPM) are still read at double tempo
  (their half-time feel sounds like trap at 130–148; Half and Double next
  to the tempo fix those), a dembow beat's bar can start a beat early, and
  a song that swings only one or two drums may be read straight. Reading a
  3-minute song takes about 0.1 s longer.

  **Key and chords (Jan 1).** The chords drive the made style's chord, pad
  and arpeggio parts (the Song plays the song's chords bar by bar), so they
  are now read by a model of Lumora's own too (`brain/sounds/chords.ts`):
  it hears the music without the drums and bass (the song less those two
  stems) and the bass stem's own notes, beat by beat on the found beats,
  across the whole beat, with the notes held through the beat counted
  apart (so a lead's passing note weighs less than the chord under it); a
  small network, the same for every root, scores each beat against 96
  chords (12 roots; major, minor, 7, maj7, m7, dim, m7b5, sus4); the
  likeliest chord sequence is then chosen (Viterbi), changing freely on
  bar lines, less on the bar's middle and hardly between, and the key is
  read from the chords (how long the song stays on each chord of a key,
  whether its phrases start and end on its tonic, and how its notes fit
  the key), once the song's parts are found: a loop like Am F C G is the
  same loop as C G Am F, and where the phrases start tells A minor from C
  major. A bar whose chord changes inside it is written the way the Song
  plays it ("F G" for a change on beat 3, "C . . G7" for one on beat 4),
  and every chord is written with the key's sharps or flats ("G# minor"
  with E, F# and B; "F minor" with Db). Trained on 480 made-up songs with
  the training sounds (400 of them with diminished and half-diminished
  chords and leads that hold notes outside the chord). Measured on 48 new
  test songs with known chords (`producer/tools/brain/chords`): 45 s with
  a verse, a breakdown and a drop, major and minor keys, EDM progressions
  (i–VI–III–VII, I–V–vi–IV and others), sevenths, sus4 chords that
  resolve, chords that last two bars, change on the bar's third beat or
  come an 8th early, played as pads, stabs, piano, plucked arpeggios, a
  lead and a sung line, a third mastered loud, only with held-out sounds.
  Scored on every beat, as the made Song plays it:

  | 48 chord test songs | Key right | Chord root | Root and major/minor | Whole chord | Chord changes (F1, within half a beat) |
  |---|---|---|---|---|---|
  | Before (a chord a bar, from the whole song) | 37 of 48 (43 with the same notes) | 75.0% | 68.6% | 44.0% | 0.76 |
  | Lumora's chord model (Jan 1, first) | 43 (46) | 93.5% | 92.2% | 86.9% | 0.90 |
  | Lumora's chord model now | 47 (48) | 93.8% | 92.3% | 87.4% | 0.90 |

  By kind of song, the whole chord before → first model → now: sevenths
  52% → 77% → 79%, chords pushed an 8th early 43% → 87% → 86.5%, two
  chords a bar 38% → 88% → 87%, mastered loud 48% → 91% → 91%. On 16 more
  test songs with diminished and half-diminished chords (ii°, iiø, vii°
  and passing dim chords) and leads with notes outside the chord: whole
  chord 74.2% → 85.5%, root 85.7% → 92.3%, key 13 → 15 of 16; no dim or
  m7b5 chord with its root right is read as another kind any more (before:
  54 beats). A song too long to split (over 10 minutes) is read from the
  whole song: 88.9% of roots and 78.9% of whole chords on the same test
  songs (was 89.0% and 76.8%). The drums, bass, tempo, bar start and swing
  are read exactly as before (the groove test songs give the same
  numbers). What is left: sevenths are still the hardest (79% of whole
  chords in the songs that use them; sus4 chords are sometimes read as the
  major chord they resolve to), one key of the 48 is still read as its
  relative major or minor, and chords follow the found bar lines, so a bar
  start read a beat off moves them too. There is no reading of the song's
  lead melody or hook yet: the made style plays its own. Reading the
  chords takes about 0.6 s on a 3-minute song. The reading shows its
  progress and can be stopped (Cancel, or closing the window stops it at
  once); everything heavy runs in Workers, so the page stays smooth even
  on a long song. A file that is too short or silent gets a clear message
  instead of a made-up reading, and a dembow beat with a kick on every
  beat is heard as reggaeton or moombahton, not four on the floor.
- **Honest limits:** vocals are not offered as their own stem: the model only
  heard made-up singing, so its 10.2 dB says nothing about real singers; they
  stay in Everything else. On voices it never heard (Jan 1: a new voice
  synth with many kinds of singer, rap, talk, chops, doubles and harmonies,
  held-out voice settings) it gets only 3.4 dB plain and 2.9 dB mastered;
  trained on the new voices it reached about 6.5 and 5, far under the 10 dB
  on both that showing Vocals needs, and a little worse on the other stems,
  so the app keeps the third version. A separate vocal network after the
  third version (a small U-Net over time and frequency, later Jan 1)
  reached 8.7 and 6.8, still under the bar (quiet vocals score under 3 dB),
  and would make a 3-minute split take 55–72 s, so it is not in the app
  either. A third try (pitch and harmonicity inputs per frame, and the
  vocal network at half the frame rate so a 3-minute split stays under
  50 s) reached 8.6 and 6.4 at the faster speed; the pitch inputs added
  nothing, so it is not in the app either (details in
  `producer/tools/brain/README.md`). The numbers are on made-up mixes (no real
  multitrack songs with a clean license were reachable here); heavily
  mastered real songs will bleed more. At 6–8 dB the drums and bass are
  good for chopping hits and loops and for remixing, not studio-clean: some
  of the other instruments come through quietly. A kick and a bass on the
  same low notes (an 808 that is both) split between the two; an 808 kick
  counts as drums in training, and the low head was added for exactly that
  overlap, but below 250 Hz is still where about 70% of the drums' and the
  bass's error is. Mastered mixes with 808 kicks were a sixth of the heads'
  training mixes (a third in the last round).
  The training mixes come from `make_mixes.py` only: the audio library's
  rendered loops need the browser's sound engine, so they are not in them
  yet. The stems
  add back up to the song exactly. Songs are split up to 10 minutes.

## Sheet music and Ketron styles (2026-12-18)

- **Sheet music** (Save as… → Sheet music…; command search "Sheet music",
  "Print sheet music", "MusicXML"): any part of a section, or of the whole
  song as the keyboard plays it, as notation on a white page. Treble, bass or
  grand staff (Auto picks from the notes' range), a drum staff for drum parts
  (kick and pedal hi-hat stems down, the rest stems up, x heads for cymbals),
  or "Chords only" for a lead sheet with slashes. Key and time signature
  (6/8 and other compound meters beamed in threes), chord symbols over each
  change, a boxed mark at each section, bar numbers, ties, rests and beams
  by the beat, accidentals spelled for the key. Quantize is Auto (the
  coarsest grid that keeps the rhythm) or 1/4 to 1/32. A cursor follows
  playback; in the song, clicking a bar plays from it. Print or save PDF
  uses the browser's print dialog (Letter and A4); MusicXML opens in
  MuseScore, Finale, Sibelius, Dorico and Logic. The glyphs are drawn by
  Lumora, so there is no music font to load and it works offline.
  `theory/sheet.ts`, `app/sheetSource.ts`, `ui/sheetDraw.ts`,
  `ui/Sheet.tsx`, `formats/musicxml.ts`.
- **Ketron styles** (Open, or command search "Ketron"): a Ketron `.KST`
  (SD-series, Midjay, EVENT user styles) opens as a style: Arranger A–D →
  Main A–D, Fill A–D, Intro 1–3, Ending 1–3 and the Break; bass, chord,
  guitar, pad, drum and phrase channels → Lumora's parts with their volume,
  pan and reverb; written over C major, like Yamaha's CMaj7 source. It saves
  as a Yamaha `.sty` from there. Checked on 15 public Ketron styles (12 SD
  factory styles and 3 EVENT user styles): every section and note comes
  across, and the `.sty` round trip keeps every note. EVENT styles play
  their arrangements from audio, so only their intros, endings and break
  open (the app says so). Minor and seventh takes (empty in every file seen)
  and extra breaks are left out with a note. `formats/kst.ts`.
- Not shipped: Korg Pa styles (`.STY` in SET folders, `.BKS`) and Ketron
  `.PRS`. No public description of the formats and no sample files could be
  found to check a reader against, so they stay out until one can be.
- Tests: `theory/sheet.test.ts`, `ui/sheetDraw.test.ts`,
  `formats/musicxml.test.ts`, `formats/kst.test.ts` (22 tests, a few
  seconds; set `KST_DIR` to a folder of `.KST` files to also read real
  ones).

## Audio loops and one-shots, and Play live on a phone held sideways (2026-12-18)

- **Audio loops and one-shots** (Loops & FX → Audio; the Sampler's
  "Loops…"; command search "Audio loops and one-shots"): 189 sounds, 143
  loops (36 drum loops, 12 top loops, 24 bass, 23 chords and pads, 12 arps,
  12 leads, 12 vocal-style chops, 12 risers) and 46 one-shots (12 kicks, 6
  snares, 6 claps, 8 hi-hats, 6 808s, 8 impacts), across the 12 kinds of
  music. Each has its kind of music, BPM, key (or the 808's note), type and
  the kit or sound it was made from. They are rendered as audio from the
  app's own kits, synths, Sound Designer sounds and effects (saturation,
  sidechain from a ghost kick, delay, reverb and mastering-style glue to a
  set loudness; one-shots trimmed and peaked at −1 dBFS), and the library
  says so: they are not recordings of musicians, so they are free to use in
  anything. Nothing is stored in `docs/`: each is rendered on the device the
  first time it is played or added (2–4 s for a loop, well under a second
  for a one-shot) and kept in the audio store (IndexedDB), about 2 MB for a
  4-bar loop. A loop is rendered twice through and the second pass kept, so
  its reverb and delay tails wrap round with no seam.
- They preview at the song's tempo and moved to its key (or "As made"),
  starting on the next bar. "Add to song" (or a drag onto an audio track or
  New track) puts warped clips on an audio track from a chosen bar, 1 to 16
  times; they follow the song's tempo and tempo changes and are transposed
  to its key (a minor loop in a major song goes to the relative minor).
  "Open in Sampler" / a drop on Sampler loads one, as heard, to chop and
  play from the pads; Save WAV saves it as a 24-bit WAV.
- **Play live on a phone held sideways:** with the clip grid, or the Multi
  Pads tab, on a short screen, the keys are put away (said once in a
  message) so the grid has room, and the Keys button brings back compact
  keys under the grid (the FX pads take their own height). This choice is
  kept apart from the keys' setting for Sections. Command search "Play live:
  show or hide the keys". Computers and tablets are unchanged.
- `library/audio/audioCatalog.ts`, `audioRender.ts`, `audioPlace.ts`,
  `audioUse.ts`, `libraryAudio.ts`, `ui/AudioLibrary.tsx`,
  `ui/libraryParts.tsx`, `ui/Live.tsx`.
- Tests: `library/audio/*.test.ts`, `ui/AudioLibrary.test.tsx`,
  `ui/LivePadKeys.test.tsx` (21 tests, about 4 seconds).
- Limits: no live-recorded instruments (guitar, real vocals); vocal-style
  chops are sung-sound synth patches. Rendered items stay in the audio store
  until the browser's data is cleared.

## Follow the keyboard, MIDI learn and Smart Chord (2027-01-01)

- **Follow the keyboard (MIDI clock in):** More → Keyboard over MIDI →
  "Follow the keyboard", or command search "Follow the keyboard's tempo".
  The keyboard's MIDI clock sets the style's tempo (read from a straight line
  fitted through the last two beats of clocks, so USB jitter of a few
  milliseconds moves nothing; whole BPM, a run of changes is one undo step),
  its START/STOP starts and stops Lumora on the first clock after Start (Play
  live: the Main chosen last; Make: the section shown; Song: the song), and
  Continue goes on from the Song Position Pointer (the song from that bar).
  Every sixteenth note the bar lines are nudged to meet the keyboard's
  (a big gap at once, a small drift half at a time), so the two stay
  together. One device's clock is followed at a time; a clock that stops for
  1.5 s shows as lost. The tempo in the top bar reads "Keyboard" while it
  follows ("Keyboard (no clock)" while waiting), and Tap tempo is off.
  Sending the clock and following one never go together: turning one on
  turns the other off, and no clock is sent while following (no loop).
  **Sections are not followed:** Yamaha's style section messages are
  system exclusive, which needs a stronger browser permission, and the
  exact numbers the PSR-SX720 sends could not be confirmed, so this was
  left out rather than guessed.
- **MIDI learn:** right-click a learnable control (or turn on Learn: More →
  MIDI learn, or command search "MIDI learn"; every learnable control is
  outlined, mapped ones solid), then move a knob, slider, pad or button on
  any MIDI device. Learnable: section buttons, Start / Stop and Stop now
  (Play live), the FX pads, the Mix page's volume, left–right, reverb, mute
  and solo (by part; Make's mutes and solos too), Play live's Right 1, Right
  2 and Left volumes, and the Sound Designer's four macros (while it is
  open). Knobs take a CC, absolute or from an endless encoder (three common
  ways of sending steps); buttons take a note, a CC (64 and up: pressed) or a
  Program Change, while held or toggle (FX pads default to while held,
  mutes to toggle). Soft takeover (on by default) keeps a knob from jumping
  a value until it reaches the one on the screen, and again after the mouse
  moved it. Mappings are kept on this device (not in the project), per MIDI
  device, and listed in the Mappings panel (change how each reads its
  control, remove, clear a device or all, Undo remove). Changes to the style
  go through the normal undo, a knob's turn as one step. The sustain pedal
  (CC 64) is never learned and stays the sustain; a mapped note does not
  also play.
- **Smart Chord:** a Chord Fingering type (Play live → Setup). Choose the
  key, major or minor, and the kind of music (Pop & Rock, EDM, Jazz,
  Simple); one key in the left hand plays that note's chord in the key (C
  major, Jazz: D plays Dm7, G plays G7, B plays Bm7b5; EDM: added ninths,
  minor sevenths and a sus4 on the fifth, no dominant sevenths), notes
  outside the key play the chords songs usually borrow (the flat seventh,
  flat sixth and so on), and three or more keys that make a chord play it.
  The chord shows in the chord display, the Chord Looper records it, Practice
  reads it, and Registration Memory keeps the setting.
- `play/clockIn.ts`, `play/follow.ts`, `play/midiLearn.ts`,
  `play/learnTargets.ts`, `play/actions.ts`, `theory/smartChord.ts`,
  `ui/MidiLearn.tsx`, `ui/midiLearn.css`, and changes in `play/input.ts`,
  `play/transport.ts` (`followBeat`), `play/midiOut.ts`, `ui/Live.tsx`,
  `ui/LiveConsole.tsx`, `ui/TopBar.tsx`, `ui/MidiOutSettings.tsx`,
  `ui/Mixer.tsx`, `ui/Make.tsx`, `ui/PerfPads.tsx`, `ui/SoundDesigner.tsx`,
  `ui/appCommands.ts`.
- Tests: `play/clockIn.test.ts` (tempo, jitter, tempo change, Start, Stop,
  Continue with song position, one device at a time, a lost clock, lining
  up the beat), `play/midiLearn.test.ts` (learning, per device, CC 64 kept,
  encoders, soft takeover, toggle and while held, notes, CCs and programs,
  remove and undo, no clock loop, the input path),
  `theory/smartChord.test.ts` (the chord tables, keys, Play live, the Chord
  Looper); 35 tests, about 2 seconds. In a browser: `e2e/producer-midi.mjs`
  (a fake PSR-SX720 over Web MIDI; Smart Chord, learn by right-click and in
  Learn mode, soft takeover, the Mappings panel, following the clock, Start
  and Stop; no overlap or overflow at 1440 × 900 and 1024 × 768).
## Multiband compressor, transient shaper and Capture audio (2027-01-01)

- **Multiband compressor** (Mix page: a part's Multiband slot, and the
  master's; the Sound Designer's FX rack, "Add effect"): three bands split by
  Linkwitz-Riley crossovers (24 dB/octave, Low/mid and Mid/high adjustable;
  the bands add back up flat), each squashed from above (near-limiting) and
  lifted from below (quiet detail up to +24 dB, nothing lifted out of
  silence), as Xfer's OTT and Live's Multiband Dynamics do. Depth, Time
  (the detectors' speed, 10–400%), Upward, Downward, In and Out, and each
  band's gain. A fast detector beside each band's own catches a hit after a
  quiet stretch, so the lift never lets a kick through loud. Presets: OTT,
  Gentle glue, Bright lift, Tight low (the OTT preset keeps a mix at about
  −20 dBFS RMS level, squashing louder ones). The panel draws each band's
  level in against level out.
- **Transient shaper** (a part's Transient slot, first in its chain; the FX
  rack): Attack and Sustain (−100% to +100%) and Output. Four envelope
  followers compared in dB, so the same hit played softer or louder is
  shaped the same; a new hit ends the lifted ring of the one before.
  Presets: Punchy kick, Snappy snare, Tighten, Room. The panel draws a hit
  before and after.
- Both run on the audio thread (an AudioWorklet made from the very text of
  `audio/dynamics/dsp.ts`), while playing and in every OfflineAudioContext
  that draws a WAV, MP3, stems or a keyboard sample pack, so the file sounds
  as it played (a test runs the worklet's text block by block and checks it
  sample for sample against the plain code). Kept in project files; left out
  of the .sty (the keyboard can't play them; checked by a test).
- **Capture audio** (the waveform button beside Capture in Make and Play
  live; Alt+Shift+C; command search): the master output is always kept for
  the last 30, 60 or 120 seconds (setting in its window; 60 by default), in
  a 16-bit ring on the audio thread (about 11 MB for a minute; a
  ScriptProcessor where there is no AudioWorklet). While stopped and silent
  for a second it rests and keeps nothing. The window shows the played part
  (silence before and after trimmed); when the transport was playing it is
  lined up with the bars (starts and ends on bar lines, so it drops onto the
  grid in time). "Add to a new audio track" puts it on a new audio track (at
  the song bar it was played at in song mode, else bar 1; one undo step),
  or "Save WAV". Nothing is uploaded.
- Commands: "Multiband compressor (OTT) on this part", "Transient shaper on
  this part", "Master multiband compressor", a command per preset
  ("Multiband: OTT on this part", "Transient shaper: Punchy kick on this
  part"…), "Capture audio: keep what I just heard…".
- CPU (headless Chromium in the cloud container, 4 cores): a 16-part House
  beat, 64.5 s long, drawn offline: 9.9–10.0 s with no multiband, 13.2–13.6
  s with the OTT preset on 4 parts and the master (in one piece on one
  thread: 7.9 s against 10.6 s). Each multiband costs about 1% of one core
  while playing; the transient shaper less. A silent part's effect rests.
- `audio/dynamics/dsp.ts`, `settings.ts`, `node.ts`, `audio/channelFx.ts`,
  `audio/synth/fxchain.ts`, `ui/DynamicsPanels.tsx`, `play/retro.ts`,
  `app/retroAudio.ts`, `ui/CaptureAudio.tsx`, `play/transport.ts`
  (`barGrid`).
- Tests: `audio/dynamics/dynamics.test.ts` (bands sum flat, the LR4
  identity, compression curves up and down, attack and sustain change the
  hit's start and ring, level-independence, the ring's wraparound and rest,
  the worklet against the plain code), `app/retroAudio.test.ts` (trim, bar
  alignment, padding), `formats/projectMixer.test.ts` (project round trip,
  .sty unchanged).
- Limits: the master multiband, like the master EQ and glue, is on the
  parts (the song's audio tracks join after it). Band thresholds are fixed
  (OTT's); Depth, Upward, Downward and the band gains set how hard it
  works. No live gain-reduction meters yet.

## Rhythm and chord generators, step order and chord names (2027-01-01)

- **Rhythm generator (Euclidean):** the note editor's Generate button (the
  circle of dots), More → "Rhythm generator…", or command search "Rhythm
  generator". Choose a drum key (or a note on other parts), the steps
  (1–32), hits and rotation, the rate (1/8, 1/8 triplet, 1/16, 1/16
  triplet, 1/32), the velocity and an accented velocity (on each turn's
  first hit, on the beat, or none), and whether it fills the whole section
  or the bars shown. The pattern shows as a row of steps, the hits are
  outlined in the editor before anything is written, and Listen plays the
  first bar through the part's sound. Write replaces that key's notes in
  the range (or adds to them) as one undo step. The spreading is
  Bjorklund's algorithm, which gives Toussaint's traditional rhythms
  (E(3,8) the tresillo, E(5,8) the cinquillo, E(7,12) the bell pattern).
- **Chord shapes** (Live 12's Stacks and Shapes): the Generate button's
  Chord shapes tab, or command search "Chord shapes". Chords from a
  progression in a key (the 27 built-in progressions, starting in Scale
  lock's key), the song's chords for this section (its first song part
  that plays it, changes inside a bar kept), or the source chord (the
  parts keep following the left hand). Shapes: Triad and 7th chord (close,
  each moving to the nearest inversion of the one before), Open (root, 5th,
  10th, its own 7th), Spread (two and a half octaves, with its tension),
  Stabs (tight and high, the top note doubled below) and the Supersaw stack
  (root and octaves, fifths, the 3rd high). A slash chord's bass always
  sounds lowest. Rhythms: held, quarter notes, pumping 8ths, off-beat
  stabs, 3-3-2 and trance 16ths. With Scale lock every note is kept to the
  scale. Outlined before writing, Listen plays two bars; Write is one undo
  step and (by default, for a progression or the song's chords) sets the
  part to play as written.
- **Step order** (Logic 12.2's playback modes): the Step order button (two
  arrows), More → "Step order…", or command search "Step order". Forward,
  Reverse (each bar's steps last to first), Ping-pong (forward to the last
  step and back, across the bars), Shuffle (every step once a bar, mixed),
  Wander (from the first step, one step forward or back at a time) and
  Random (any step, some twice), on 1/8, 1/16 or 1/32 steps, per part (any
  part; made for drum and step parts). A note keeps its place inside its
  step. The notes stay as written in the editor; while the panel is open the
  editor outlines where they play. Shuffle, Wander and Random come from the
  part's take number (New take picks another) and the bar's number only, so
  a bar plays the same way on every pass, in the song and in the sound
  files. **The keyboard can't play a step order, so .sty and MIDI
  files get the notes as they play** (a style saved with a step order on
  has the reordered notes in it; Forward gives the written notes back).
  Kept in the project file; the version history names "Step order changed".
- **Chord name in the note editor:** with two or more notes chosen, the
  note editor's bar shows their chord; while the section plays and nothing
  is chosen, the chord under the playhead (this part's notes, else those of
  all the parts heard but the drums, as written). Read the way the
  keyboard's Fingered On Bass does, so an inversion shows as a slash chord
  (C/E) and a chord over another bass note too (D7/C); a power chord reads
  C5. Spelled in Scale lock's key (sharps in sharp keys, flats in flat
  keys, the usual borrowed chords as their degrees: Bb in D major, E/G# in
  A minor); with no Scale lock, as chord charts spell (Db Eb F# Ab Bb).
- `theory/euclid.ts`, `theory/shapes.ts`, `theory/chordLabel.ts`,
  `app/stepOrder.ts`, `ui/Generators.tsx`, and changes in `ui/PianoRoll.tsx`,
  `ui/perform.css`, `ui/appCommands.ts`, `model.ts` (`Track.order`),
  `play/transport.ts`, `app/song.ts` (`songNotes`), `app/files.ts`
  (`sectionNotes`), `formats/midi.ts` (`trackNoteEvents`, which .sty uses
  too), `formats/project.ts`, `app/history.ts`.
- Tests: `theory/euclid.test.ts` (23 of Toussaint's patterns, rotation,
  accents, writing), `theory/shapes.test.ts` (each shape, voice leading,
  slash basses, Scale lock, rhythms), `theory/chordLabel.test.ts` (chords,
  inversions, slash chords, power chords, spelling in keys),
  `app/stepOrder.test.ts` (each order, the same take every time, the song,
  sound files, MIDI and .sty files writing what plays, the project file).
  In a browser: `e2e/producer-generators.mjs` (the rhythm generator, step
  order and chord shapes from command search, the chosen notes' chord and
  the chord under the playhead; no overlap or overflow at 1440 × 900 and
  1024 × 768).

## Help assistant, Describe an effect and One Knob effects (2027-01-01)

- **Help assistant** (command search, Ctrl+K; or "Ask how to do something…"
  in command search, which opens it with questions to try): type a question
  ("how do I sidechain the bass", "make the kick punchier", "export to my
  keyboard") and a short answer shows above the commands: a title, two to
  five numbered steps, and, where a command does it, a button for it ("Do
  it", "Pump on this part", "Save as .sty"). The answer's command is listed
  first, so Enter does it (a command typed by its own name still comes
  first). Close runners-up show under "Also". Shortcuts in the steps show as
  ⌘ and ⌥ on a Mac or iPad. A command name alone ("mixer") shows no answer.
- The answers: 85 entries written for the app (`app/helpKb.ts`), covering
  starting a beat (Describe a beat, templates, a beat from a song, stems,
  Make parts for me, keep and reroll), writing (record, Capture and Capture
  audio, the editor, quantize, humanize and swing, drum rolls, note repeat,
  808 glide, layered keys, note tools, ghost notes, the generators, step
  order, Scale lock and the arpeggiator, session and guitar players),
  sections and the song (Make sections for me, build-ups, Song, templates,
  Clips view, tempo), sounds (choosing one, Sound Designer, Sampler, audio
  loops, FX, imports, audio tracks, warp and tune), mixing (Mixer, sidechain,
  punch, OTT, EQ, compressor, drive, Describe an effect, One Knob, mastering,
  reference, resample, automation, mute and solo), saving out (.sty for the
  PSR-SX720, WAV and MP3, stems, MIDI, backup, opening files, MIDI song to
  style, Ketron, sheet music, Multi Pads, version history, templates) and
  playing live (Play live, Registration Memory, the USB keyboard, following
  its clock, MIDI learn, Smart Chord, Chord Looper, FX pads, the clip grid
  and follow actions, Jam, Practice, the Keyboard screen), plus offline use,
  shortcuts, undo, the metronome and the account.
- How it finds them (`app/helpSearch.ts`): BM25 over each entry's title (the
  most weight), the ways people ask, its other words and its steps (the
  least), with pairs of words as terms too ("tape stop"); about 200
  synonyms and slang words folded into the app's words ("ducking" and
  "sidechained" to pump, "bounce" to export, "PSR" and "Genos" to the
  keyboard and .sty, "OTT", "autotune", "FL Studio"); endings cut back
  ("punchier" to punchy, "chopped" to chop); and typing slips forgiven
  (the nearest word the entries use, one letter off, two in long words:
  "qauntize", "mastring", "sidechian"). A question that matches too little
  shows no answer rather than a wrong one. All on the device.
- **Measured** (`app/helpSearch.test.ts`): 118 test questions worded apart
  from the entries (slang, slips, other ways to say it): right answer first
  for 93.2%, in the top three for 100%. 40 more written after the search
  was finished and never tuned on: first for 92.5%, top three 100%. Both
  sets were written by the same author as the entries, so real questions
  will do somewhat worse. 0.1 ms a question in Node (the limit was 20 ms).
- **Describe an effect** (command search "Describe an effect…", the One Knob
  tab's Describe…, the master's Describe…): type the sound ("wide
  shimmering reverb", "crunchy lo-fi", "tight punchy drums", "dark pumping
  pad", "old telephone", "dub delay") and see what was understood and the
  chain it makes, line by line ("Transient shaper: attack +70%", "EQ: low cut
  380 Hz, high cut 3.2 kHz", "Sidechain pump from the kick: 90%", "Reverb
  send 55%"). The words name the part ("…on the bass", "…pad") or the
  master, or pick it. Listen puts it on while the section plays, and new
  words change what is heard; Apply keeps it as one undo step; Cancel (or
  Escape) puts everything back. Effects the words don't name stay as they
  are, and everything can be changed afterward on the Mix page.
- It is made only of the Mix page's own effects: the transient shaper, the
  EQ (low and high cut as the filter, shelves and the bell), drive,
  compressor, multiband (OTT), the sidechain pump and the delay and reverb
  sends; on the master, its EQ, glue compressor and multiband (reverb,
  delay, pump and drive are a part's, and the window says so). The words
  (about 230, with "very", "a bit", "no", "less" and typing slips) become
  fifteen qualities (punch, warmth, space, pump, air, lo-fi, crush, squash,
  dark, tight, echo, width, thin, weight, glue), and each quality moves
  several settings (`app/fxWords.ts`, `audio/oneKnob.ts`). "Wide" is reverb
  and the ping-pong delay: there is no stereo widener on a part.
- **One Knob effects** (the Mix page: a part's One Knob slot and tab; command
  search "One Knob effects on this part"): Punch (transient attack, a
  slow-attack compressor), Warmth (soft drive, fuller lows, a gentler top),
  Space (reverb and a little delay), Pump (the sidechain pump), Air (a
  high shelf, a clean low end), Lo-fi (band-limited, a little grit), Crush
  (heavy drive) and Squash (the multiband compressor). They are a layer over
  the part's own settings: at 0 a knob changes nothing, the Mix page's
  settings stay as set, and the knobs are added when the part plays, in
  WAV, MP3 and stems and in the sidechain (`trackMix`). Knobs that share a
  setting add up. Kept in the project file (`TrackFx.knobs`), left out of the
  .sty. Each knob can be MIDI-learned like the mixer's other controls (right
  click it; target `knob.<part>.<punch…>`), a turn is one undo step.
- Also: "Sidechain pump on this part" and "EQ on this part" commands (with the
  drums chosen, the pump goes on the bass), and the multiband and transient
  commands now switch Make to its Mix tab first.
- `app/helpKb.ts`, `app/helpSearch.ts`, `app/fxWords.ts`,
  `audio/oneKnob.ts`, `ui/CommandSearch.tsx`, `ui/DescribeFx.tsx`,
  `ui/OneKnobs.tsx`, `ui/describeFx.css`, and changes in `ui/Mixer.tsx`,
  `ui/appCommands.ts`, `ui/dialogs.ts`, `ui/DialogHost.tsx`,
  `play/learnTargets.ts`, `play/transport.ts`, `app/files.ts`,
  `audio/mixFx.ts`, `model.ts`.
- Tests: `app/helpSearch.test.ts` (the two question sets, speed, no answer
  for unrelated questions), `app/fxWords.test.ts` (46 phrases, amounts,
  "no" and "less", part and master targets, what is kept, ranges and the file
  round trip, One Knob layering), `ui/DescribeFx.test.tsx` (the answer and
  Enter, Do it, Ask mode, every answer's command exists, Apply and Undo,
  Listen and Cancel, the master, a MIDI-learned knob); about 1 second. In a
  browser: `e2e/producer-fx-help.mjs` (questions, One Knob, Describe an
  effect on a part and the master; no overlap or overflow at 1440 × 900 and
  1024 × 768).
- Limits: the answers are written by hand, so a feature added later needs its
  entry; a question about something the app does not do gets no answer. No
  stereo width, bitcrusher or pitch-shifted "shimmer" on a part, so "wide",
  "bitcrushed" and "shimmering" are made of reverb, delay, drive, EQ and
  band-limiting.

## Convert audio to notes (2027-01-01)

Audio to MIDI, as in Logic, Live, FL and Melodyne: any audio clip on the
song (a recorded take, an opened sound file, a stem from the splitter) can be
read into notes. Right-click the clip (or **To notes…** in the clip's row
below the song, or command search: "convert melody to notes") and choose:

- **Melody**: one note at a time (sung, hummed or whistled, a lead synth, a
  solo instrument). Pitch is tracked every 10 ms (YIN with the first deep
  enough dip, so high notes are not read an octave low), the readings joined
  into notes along the likeliest path of semitones and silence (vibrato and
  scoops stay one note), and a small learned onset model splits a note played
  twice on the same pitch and puts each start on its attack.
- **Chords**: the chord model of "Make a beat from a song" (`chords.ts`),
  read on every beat of the song's grid, written as close voicings with the
  bass note under them (slash chords kept).
- **Drums**: the drum-step model (`drumSteps.ts`) on the song's 16ths: kick,
  snare, clap, closed and open hats and percussion on the drum part's keys
  (36, 38, 39, 42, 46, 75), each hit at its attack.

The dialog reads the clip in a Worker (nothing is uploaded; it works offline)
and shows the notes before anything is written: a piano roll (or drum rows)
over the clip's bars, the note count and the chords found. Options: quantize
(as played, 1/8, 1/16, 1/32), snap to the scale (the song's scale lock, or
else the key the notes fit), octave, and the bass note for chords. **Listen**
plays the notes over the clip. **Write notes** writes them in one undo step
to:

- **A new row over the song** (melody and chords): played as heard, not
  fitted to the chords, with a lead or piano sound; the rows show in the
  Clips view, which opens.
- **A part of a section**: from the section's first bar, replacing the
  part's notes there or adding to them, and lengthening the section when the
  notes run past its end. Drums go to a part (Rhythm 1 by default).

When the clip doesn't suit the mode, the dialog says so above the preview
("This clip sounds like a melody, not drums. Try Melody or Chords.", or
"This clip sounds like drums, not a melody. Try Drums.") with one-click
buttons, and Write notes is no longer the main button. The check is a quick
harmonic / percussive split (`brain/notes/soundKind.ts`): on the app's own
sounds, lines and chords on 13 instruments read 0.72–0.92 steady, drum loops
on 8 kits 0.25–0.43; a clip in between (drums under chords) gets no advice.

The clip's timing follows the song: warped clips are read on the song's
grid, and the clip's transpose moves the notes with it.

Measured on 30 clips of each kind made from the app's own sounds that the
models never learned from (the voice is a made-up singer with vibrato,
scoops and breaths), the same way the app reads a clip:

| Kind | Note F1 (start ±50 ms, exact pitch) | Notes on pitch |
|---|---:|---:|
| Lead synth lines | 0.908 | 99.4% |
| Solo instruments (flute, sax, violin, guitar, …) | 0.855 | 97.2% |
| Sung | 0.970 | 97.7% |
| Hummed | 0.931 | 95.3% |
| Whistled | 1.000 | 100% |

Chords: the whole chord right on 75.0% of beats, the root on 87.4% (476
beats; most misses are a seventh chord read as its triad). Drums, F1 per
16th: kick 0.930, snare or clap 0.898, hi-hats 0.912. A minute of audio
reads in about 1.5 s. Details and how to run it: `producer/tools/brain/README.md`
("Audio to notes").

Limits: Melody reads one note at a time (a chord or a doubled lead reads as
its strongest note); a hummed line in a loud mix reads best from the vocal
stem. Chords are read on the beat, so chords that change faster than a beat
are merged.

Tests: `brain/notes/notes.test.ts` (pitch, melody, same-pitch repeats, key,
drums and chords), `app/toNotes.test.ts` (placing, quantize, scale,
voicings, drum keys, writing to a row or a part), and in a browser
`e2e/producer-to-notes.mjs` (a WAV of known notes opened on the song, read
from the clip's right-click menu, all three modes, written to a new row and
undone; drums on that melody and a melody on a drum loop show the advice,
and one click switches; no overlap or overflow at 1440 × 900 and
1024 × 768).

## Edit pitch: note-by-note pitch editing (2027-01-01)

As Melodyne, Logic's Flex Pitch and FL Studio's NewTone do, for a line of
one note at a time (a vocal, a lead, a solo instrument). Choose the audio
clip on Song and press **Edit pitch…** in its row (or command search: "edit
pitch"). The clip is read on the device in a Worker: where notes start and
end comes from the melody reader of "Convert audio to notes" (YIN, the
Viterbi path over semitones and the onset model), each note's pitch from the
same 10 ms readings the render moves it by, so a note drawn at a pitch is
heard there.

The editor is a piano-roll grid over the clip (seconds ruler, note names on
the left, the key's notes shaded lighter: the song's Scale lock, or else the
key the notes fit). Each note is a blob at the pitch it is heard at, the
pitch line drawn through it (where a note was moved, its old place is a
dashed outline and the line as recorded is drawn faint).

- **Move**: drag a note up or down, whole semitones; with Alt, by cents.
  The arrow keys move the chosen notes (Alt: 5 cents); −1 / +1 buttons too.
- **Resize, split, join**: drag a note's ends (a neighbor it touches gives
  way); double-click to split it there (or **Split** at the playhead, for a
  tablet); **Join** puts chosen notes that follow one another into one.
- **Per note**: **Center** 0–100% pulls the note to the middle of its
  semitone, **Drift** 0–200% its slow wander (0% straight), **Vibrato**
  0–200% its vibrato, **Keep formants** (on: the voice keeps its character;
  off: it moves with the pitch, as a sampler does).
- **Many at once**: shift-click or drag a box around notes (Ctrl+A for
  all); **Snap to scale** moves them to the nearest note of the key,
  centered; **Straighten drift** takes the slow wander out and keeps the
  vibrato; **Reset** takes the edits off. With no note chosen, they apply to
  every note.
- **Play** (Space) plays the clip from the playhead (click the ruler or an
  empty place to set it); **Bypass** hears the recording as it was, switching
  while it plays, with the edits kept.

Every change is one undo step and is saved with the clip (the recording is
never changed; the edits belong to the take they were read from, so another
take is heard as recorded). The edited audio is made on its own thread before
Tune and the stretcher, so it is what plays in the song, follows warping and
transpose, and is in every export; the clip's row says "pitch edited".

How a note is moved: inside each edited note, the readings are split into
its slow drift (a moving average over about 190 ms) and its vibrato (the
rest), each scaled by its amount, and the note's middle is put where the
edits say. The correction moves from one note to the next over about 20 ms,
drift and vibrato changes fade in and out over 30 ms at a note's ends, and
the voice is moved with Tune's TD-PSOLA (one slice per period, laid closer
together or further apart; with formants off each slice is read faster or
slower). Notes not changed, and breaths, "s" sounds and silence, are kept
exactly as recorded.

Measured on made-up sung lines (a pulse voice through two formants, with and
without vibrato and glides between notes): a note moved +2 semitones lands
within 2 cents of the target, read by the melody reader's own YIN (−1.3 to
+0.6 cents); −2, +5, −7, +12 and +0.5 semitones within 2 cents too; the notes
either side stay within 5 cents of where they were. No clicks: the largest
sample-to-sample step within 10 ms of a moved note's ends is no larger than
inside the note or anywhere in the recording (also with noise between the
notes). Moving the notes takes about 85 ms per 10 s of audio (mono or
stereo, 44.1 kHz) and reading the notes about 0.2 s per 10 s.

Limits: one note at a time (a chord or a doubled vocal is not split into
notes); a note's timing is not moved (no Quantize timing yet: the stretcher
is not yet made to move part of a note on its own); loudness and sibilants
are not edited per note.

Tests: `audio/tune/pitchEdit.test.ts` (reading the notes, ±semitones and
cents on pitch, Center, Drift and Vibrato, formants kept or moved, no clicks
with noise between notes, unchanged notes left bit for bit, the time per
10 s), `app/pitchEdit.test.ts` (moving, snapping, splitting, joining,
resizing, the render key, Bypass, another take, saving and mending), and in
a browser `e2e/producer-pitch-edit.mjs` (a WAV of a sung line opened on the
song, Edit pitch from the clip's row: 8 notes read, one dragged up two
semitones with the mouse, the arrow keys, Split, a box around all, Snap to scale,
Straighten drift, Bypass, Play and undo; no overlap or overflow at
1440 × 900 and 1024 × 768).

## Replace drums (2027-01-01)

A drum replacer, as Logic's Drum Replacer and Slate Trigger are, with
Ableton's "Convert drums to new MIDI track" as the third choice. Choose a drum
clip on Song (a loop, or the drums stem from Split stems) and press **Replace
drums…** in its row (also on the clip's right-click menu, and in command
search: "drum replacer"). The clip is read on the device in a Worker (nothing
is uploaded; it works offline):

1. **Where something starts**: the peaks of the rise of eight bands together
   (the drum-step model's bands), frame by frame (about 11.6 ms), anywhere in
   the clip: hits off the 16th grid (swing, pushes, flams a frame apart) are
   found as they are.
2. **What it is**: the drum-step model (`drumSteps.ts`, trained on the app's
   kits) read at each of those moments, its place-in-the-beat inputs averaged
   out. It hears kick, snare or clap and hat at once, so a hat on a snare is
   both. Two helpers learn from the clip itself: a kick under a snare when the
   lows rise as on the clip's clear kicks, and quiet ghost notes shaped like
   its clear snares.
3. **Exactly when**: each hit's own band (under 1 kHz for a kick, over 1 kHz
   for a snare, over 6 kHz for a hat), filtered forward and back (no delay),
   at the clip's own rate: the sample where the band stands out most over the
   moment before it (over the tail of the hit before, too).
4. **How loud**: the band's peak, in dB under the row's loudest hit; the
   velocity follows it (the loudest 127, about 3 velocity steps a dB).

The dialog shows the hits on a small timeline, a lane per row (Kick, Snare /
clap, Hats) over the song's beats and bars: taller is louder, and the row's
threshold is a line across its lane; hits over it play, the ones under it are
dimmed. Each row has an on switch, the count of hits that play, a **kit**
(any drum kit of the app, from the usual sound picker; the song's own kit to
start), a **sound** of that kit (kick or kick 2; snare, snare 2, clap or side
stick; closed, pedal or open hat, ride or shaker: an open hat read on a
closed-hat row plays the kit's open hat), a **Threshold** (−48 to 0 dB) and a
**Level**. Then:

- **Replace**: a row over the song per drum row, playing its kit's sound on
  each hit to the tick (480 a beat: under half a millisecond at any usual
  tempo), with the hit's velocity; the clip is muted (it stays on its track,
  nothing is lost).
- **Layer**: the same rows under the clip, which keeps playing; each row's
  **Mix** sets how loud its new sound is under it.
- **Write notes**: the hits on a drum part of a section (General MIDI keys:
  36, 38 or 39 for a clap, 42 or 46), as played or quantized to 1/8, 1/16 or
  1/32, as Convert to notes does.

**Listen** plays the result from the clip's first bar (the clip under it for
Layer and Write notes). Each choice is one undo step. The new rows are rows
over the song (the Clips view opens to show them), so they play in the song,
follow its tempo changes and a warped clip's beats, and are in every export
(WAV, MP3, the song's parts, MIDI). When the clip doesn't sound like drums,
the dialog says so (the same check as Convert to notes): "This clip sounds
like notes, not drums…", or, for drums under other sounds, to split it into
stems first.

Measured on drum loops played with the app's own kits (the 26 recorded kits
and the 25 EDM kits, one repeating bar, 10 s each, at 88, 100, 124, 128, 140,
150 and 174 BPM, straight and swung by 12% and 25% of a 16th, each 16th
pushed or pulled about 3 ms, velocities 35–127 with ghost snares, open hats
choked by the next hat), and the same loops mastered (+12 dB into a 5 ms
look-ahead limiter and a soft clip). The thresholds were set on one set of
28 loops; these are another 28 made with another seed
(`producer/tools/brain/drums/make_replace_loops.py` and `replace-eval.ts`):
timing error is how far each hit found is from where its sound starts in the
loop; a hit counts as found within 30 ms.

| Row | Timing, median | Timing, 95% | Missed | Extra |
|---|---:|---:|---:|---:|
| Kick | 0.42 ms | 2.2 ms | 5.9% | 3.2% |
| Snare or clap | 0.41 ms | 2.2 ms | 26.7% (backbeats 6.1%) | 0.4% |
| Hats | 1.3 ms | 4.9 ms | 9.5% | 6.9% |
| *Mastered:* kick | 0.39 ms | 0.8 ms | 9.2% | 2.9% |
| *Mastered:* snare or clap | 0.41 ms | 1.8 ms | 19.5% (backbeats 2.7%) | 6.8% |
| *Mastered:* hats | 1.3 ms | 7.3 ms | 9.3% | 10.0% |

Most missed snares are ghost notes (played under velocity 80, about 20 dB
down, often on a hat): 60 of 164 are found (83 mastered); the backbeats are
found 94–97% of the time. The recorded kits' hats start with about 1.3 ms of
quiet noise before their highs, which is where the 1.3 ms median comes from
(it is the same on every hit, so the groove is kept). Extra hats are mostly
the second burst of a clap or a snare's bright tail; a row's threshold takes
them out. Reading takes about 0.17 s per 10 s of audio (44.1 kHz).

Limits: three rows (kick, snare or clap, hats): toms, cymbals and
percussion are not read; a loop with other instruments in it reads best as
the drums stem; the new sounds are placed to the tick, not to the sample.

Tests: `brain/notes/drumReplace.test.ts` (a made-up loop at two tempos,
swung and pushed off the grid: each row found with its timing, soft hits
lower; notes told from drums; an onset after a loud tail),
`app/drumReplace.test.ts` (thresholds, ticks and velocities, open hats,
Replace and Layer in one change, rows at their levels, heard in the song
within half a millisecond, no room, written to a part as played or
quantized), the help search and command tests, and in a browser
`e2e/producer-replace-drums.mjs` (a drum loop opened on the song, Replace
drums from the clip's row: 16 kicks and 8 snares read, a threshold moved,
Layer and Write notes, Replace adds three rows and mutes the clip, one undo
takes them away; a melody clip is warned about; no overlap or overflow at
1440 × 900 and 1024 × 768).

## Granular engine in the Sound Designer (2027-01-01)

As Ableton's Granulator, Arturia Pigments' sample engine and FL Studio's
Granulizer do: any sound played as many short pieces ("grains") at once, for
pads, textures, risers, vocal-chop stutters and atmospheres. Open the Sound
Designer's **Grains** tab (beside Sub and Noise) and turn **Grains on**, or
pick a preset under **Presets → Granular** (command search: "granular").

- **The sound**: an app sound (synth presets of the library played as a held
  note, a chord or a phrase, always there offline; four recorded vocal and
  pad sounds of the bank), the song's own audio (clips, recordings, stems),
  **Load file** (WAV, MP3, OGG, FLAC), or **Record** (a microphone or line
  input, up to 20 seconds). Up to 20 seconds of it is used. The waveform
  shows the play position (click or drag it) and the spray around it.
- **Knobs**: Level, Position, Scan (−2 to 2 × the sound's own speed),
  Spray (random start, share of the sound), Size 5–500 ms, Density 1–100
  grains a second, Transpose, Pitch rnd (random pitch per grain, up to two
  octaves either way), Spread (stereo), Reverse (share of grains played
  backward). **Shape** smooth (raised cosine) or sharp (2.5 ms edges, flat
  middle); **Pitch** follows the key, keeps formants (grains two periods
  long start once a period, so the note's pitch comes from their rate and
  the sound's tone color stays), or stays fixed; **Snap** puts the random
  pitch on semitones, octaves, fifths, or the major, minor or pentatonic
  scale over the note; **Freeze** holds the play position.
- **Modulation**: every knob is a target of the matrix (drag an envelope,
  LFO, macro, velocity, key, mod wheel or random onto it); the grains go
  through the filter, envelopes, FX rack and macros like the oscillators,
  which still play beside them. Every knob and Freeze can be MIDI-learned
  (right-click it) while the Sound Designer is open. Knob changes are heard
  on held notes.
- **Presets** (14, made from the app's sounds): Glass Cloud, Choir Haze,
  Frozen Horizon, Reverse Bloom (pads), Vocal Stutter, Chop Shop (vocal
  chops), Formant Voice (lead), Glitch Stutter, Bell Dust, Kalimba Rain
  (textures), Grain Riser, Shimmer Rise (risers), Space Drift, Desert Air
  (atmospheres). Each has four macros (Position, Size, Density, Spray, or its own).
- **Saved and exported**: a granular sound is a "My sounds" patch like any
  other, so it plays in parts, songs and Live; the project file carries it,
  and the audio of a file, clip or recording it uses. WAV and MP3 exports
  and the **Keyboard sample pack** (Yamaha Expansion Manager) render it with
  the same code that plays live.

How it runs: each note is one AudioWorklet node (the grain code is sent to
the audio thread as text, as the multiband compressor's is, so the tests,
the file renders and live playing run the very same code); the sound's
samples are put on the audio thread once per audio context. A note plays at
most 64 grains (an older grain fades out over 2 ms to make room). Every grain
starts and ends at zero through its window, so there are no clicks: a steady
sound played as 5–500 ms grains, smooth or sharp, moves at most 8% of full
scale from one sample to the next, and a sample pack made in Chromium has no
step larger than 8 times the sound's own steps around it. Grains pitched up
read a copy of the sound filtered and halved in rate (up to an eighth), so
they don't alias. Speed, measured on this container (4-core Xeon): 8 notes at
50 grains a second of 150 ms render 45 times faster than real time, 8 notes
at the most (100 grains a second of 500 ms, two octaves up) 8.5 times.

Limits: one sound per patch; grains read with linear interpolation; no
per-grain filter, no grain rate synced to the beat (an LFO synced to the
tempo can move the position on the beat); the play position isn't shown
moving while notes play; a file, clip or recording stays on the device when
the style syncs through the account (the project file carries it).

Tests: `audio/synth/grain.test.ts` (no clicks smooth or sharp, a sine stays a
sine, the key's octave, keep formants, snapping, the grain cap and freeze,
the speed, the worklet text against the plain code), `audio/synth/grainPresets.test.ts`
(14 presets from app sounds, each sounds under full scale and reads back the
same, the matrix's targets), `app/grainProject.test.ts` (every setting and
the sound's own audio in a project file, presets opened as a copy,
Randomize, help search), and in a browser `e2e/producer-granular.mjs`
(command search opens Glass Cloud on the Grains tab, the waveform, the knobs
and their MIDI learn marks, the sound picker, turning Size, clicking the
waveform, notes held, the preset browser, a keyboard sample pack with sound
in every file and no clicks; no overlap or overflow at 1440 × 900 and
1024 × 768).

## Vocoder and talk box (2027-01-01)

A channel vocoder on any part, in the Mix page's effect tabs (Vocoder, between
Multiband and Pump) and on each strip's slots. The part is the **carrier**
(the sound that sings); the **modulator** (the voice) is another part, an
audio track, or the live mic.

- **Modulator:** a part (its sound still plays unless **Modulator heard** is
  off, then it only drives the vocoder), an audio track (pre-fader, so the
  track's own fader and "Modulator heard" only change what is heard), or
  **Live mic** (asks for the microphone once; echo cancel, noise suppression
  and auto gain are off so the voice stays whole). The mic is heard while
  playing; to keep it in files, record it to an audio track and choose that
  track.
- **Carrier:** Part (the part's own sound), Saw or Noise (built in, following
  the part's notes), or Chord (a saw for each note the part plays, up to 8).
  **Between notes** holds a note (C2–C4) so the voice always sings,
  or stays silent.
- **Knobs:** Bands (8–40), Low and High (60 Hz–1 kHz, 2–16 kHz), Width,
  Formant (±12 semitones: moves the carrier's bands against the voice's, for
  a smaller or bigger voice), Attack and Release (how fast bands follow the
  voice), Unvoiced (S and T sounds passed above 4.5 kHz), S as noise (those
  sounds as noise or as the voice's own highs), Enhance (evens the carrier's
  bands so a dark pad still speaks clearly), Spread (bands alternate left and
  right), Dry/wet and Output. Every knob is MIDI-learnable (right-click,
  "MIDI learn"), named "<Part> vocoder <knob>".
- **Presets:** Robot voice, French house chords, Whisper pad, Choir, Formant
  lead, Classic 16-band, Hi-def 40, Dark monster, Tiny voice, Gated chop;
  talk box set: Talk box, Talk box funk, Talk box chords (narrow bands,
  formant up, a saw carrier, like a tube in the mouth).
- **Commands:** "Vocoder on this part", "Vocoder: Robot voice on this part",
  "Talk box on this part" (when a drum part is chosen, they go on the first
  part that plays notes). Describe an effect understands vocoder, robot voice,
  talk box, choir vocoder and similar words.
- **Files:** the same code runs in the live AudioWorklet and in every render
  (WAV, MP3, stems, scope), so exports sound as heard. In stems, a part used
  as a modulator is kept playing (silent if "Modulator heard" is off) so the
  vocoded stem still has its voice.

**Measured** (`producer/src/audio/vocoder/vocoder.test.ts`, speech-like test
voices made of vowel formants and hiss): band-envelope correlation between
the voice and the vocoded sound 0.81 (default), 0.81 (chord carrier), 0.82
(Robot voice, French house chords, Talk box), 0.87 (Gated chop), 0.80 (a
second voice); every preset within 6 dB of the voice's level; silent without
a voice; no clicks at note starts, knob moves or band-count changes (click
score 6.3, below the voice's own onsets; a plain click scores 13.6); 40 bands
about 28–35 times faster than real time in Node; the worklet equals the plain
code sample for sample in an OfflineAudioContext. Screen checks at 1440×900
and 1024×768 (no overlap or overflow; the effect tabs sit a little
tighter below 1140 px wide).

## Balance my mix: an on-device mix assistant (2027-01-02)

As iZotope Neutron's Mix Assistant does, inside the app and on the device.
Open it from the master strip's **Balance** button on the Mix page (or the
master's Balance tab, or command search: "Balance my mix").

- Pick the **focus** part (the lead by default) and a **style**: Club (kick
  and bass up front, a firm pump, pads well under), Radio (the lead or vocal
  forward, the low end a little lower) or Chill (softer low end, pads and
  chords closer, a gentle pump). Press **Balance my mix**.
- Each part is drawn on its own, offline and without the master limiter,
  over the busiest Main section repeated to about 8 bars, and measured
  (`app/balance.ts`): loudness (integrated LUFS, gated, the mastering
  meter's), the spectrum in third-octave bands, crest factor, stereo width
  and correlation, the strongest frequency between 40 and 120 Hz, and the
  40–120 Hz spectrum frame by frame (for masking).
- Target balance against the drums (dB), Club / Radio / Chill: bass −1 / −3
  / −3, the focus −2 / −0.5 / −2, other phrases −7 / −6 / −7, chords −9 /
  −8 / −6, percussion −9 / −10 / −11, pads −12 / −11 / −7; the other melodic
  parts 1 dB further under a melodic focus. Without drums, the bass is the
  anchor.
- What it proposes, using only the Mix page's own effects: **volume** per
  part; **pan** (drums, bass and the focus to the center, a part panned past
  L30/R30 back to L20/R20, two centered chord parts spread to L15 and R15);
  a **low cut** on parts that aren't drums or bass where they have real low
  content (percussion 120 Hz, chords and pad 150, phrases 200; three
  quarters of that for Chill; the focus gets a gentler 80 Hz cut, a lead
  none); a **dip in the bass** at the kick's own low frequency (−3, −2.5 or
  −2 dB, Q 2.5) when the bass sits on the kick; a **presence dip** (3 kHz)
  on pads and chords under a melodic focus; and the **pump** from the kick
  on the bass (when they hit together) and the pad (when it clashes, and
  always for Club). A part whose EQ is bypassed with settings of its own is
  left out of EQ moves; a part already pumping keeps its pump.
- The parts whose pan or pump changes are drawn again with the change (an
  EQ change alone is worked out on the part as drawn, with the same
  filters), so their volumes land exactly; then the parts are added up at
  their new volumes to keep the mix's peaks 1 dB under −6 dBFS before
  mastering (drum kits vary their hits a little each time, so a mix drawn
  whole peaks a little differently; with the master's glue or multiband on,
  the mix is drawn whole instead). Everything comes down together if it
  peaks higher. No fader goes past full: with nothing locked,
  everything comes down together instead.
- The list shows each part's level against the drums now, after and its
  target, with a checkbox for each change and why. **Lock** keeps a part as
  it is (kept in the project; the others are set against the locked ones);
  muted parts are left out. **Listen** plays the section and switches
  **Before** and **After** at the same loudness (the louder turned down to
  the quieter, on the master bus); unchecking a change is heard at once.
  **Apply** keeps the checked changes as one undo step.
- Measured in Chromium (`e2e/producer-balance.mjs`) on beats made from the
  five templates with every part's volume moved at random by up to ±12 dB
  and panned at random (10 beats, each style three or four times), every
  part drawn again after Balance: the worst part was 9.4–29.9 dB off its
  target before and 0.0–0.4 dB after (all within ±2 dB); the mix peaked
  at −6.6 to −7.5 dBFS (never over −6); the kick–bass overlap went down on
  every beat (120 → 102%, 200 → 149%, 226 → 190%, 117 → 88%, 99 → 87%,
  119 → 109%, 200 → 133%, 230 → 185%, 117 → 99%, 98 → 84%: 8–34% less).
  Time to analyze: 14–19 s for the 8-bar window (17 s on average), 25 s for
  a 16-bar window, in headless Chromium on a 4-core cloud machine (drawing
  each part takes about 0.9 s; drawing several at once was no faster). The
  overlap measure is the bass's 40–120 Hz level where and when the kick
  sounds, against its own average there (100%: as loud under the kick as
  anywhere).
- Tests: `app/balance.test.ts` (measuring made-up signals: loudness, the
  kick's frequency, crest and width; the masking measure; EQ level changes;
  the window; on a template with made-up parts at random levels, every part
  within ±2 dB of its target for all three styles with faders in range; the
  low-end moves; focus and styles; locked and muted parts untouched;
  measured levels, headroom trim, unchecked changes; the lock in project
  files), and `e2e/producer-balance.mjs` (the measurements above, then the
  panel at 1440 × 900 and 1024 × 768: run, uncheck, Listen Before/After,
  Apply, one Undo; no overlap or overflow).
- Limits: it sets levels for the busiest section only (quieter sections
  keep their own balance from the faders); it balances against fixed
  targets by role (part slot), not by what each sound is, so a bass sound on
  a Pad part is treated as a pad (its low cut is skipped when most of it is
  low); the headroom check is of that section, not the whole song.

## Shaper: drawn volume shapes in time (2027-01-01)

As Xfer's LFOTool, Cableguys' ShaperBox and Nicky Romero's Kickstart do: a
curve you draw, in time with the song, that shapes a part's volume (and, if
asked, a low-pass filter's cutoff and its left-right place). Open a part's
**Shaper** on the Mix page (its slot on the strip, or the Shaper tab), or
command search "Shaper on this part" / "Shaper: Trance gate 1/16 on this part".

- **Drawing** (the Sound Designer's envelope look: white points, the part's
  color, a light fill): click to add a point on the grid (Shift: off it),
  drag points, drag the hollow handle in the middle of a line to bend it
  (tension), double-click a point to remove it. **Steps** paints flat steps
  on the grid (gates). **Flip**, **Reverse**, **Clear**. While the style or
  song plays, a line moves along the curve where the sound is.
- **Length** 1/4 bar to 4 bars; **Grid** 1/4 to 1/32 and triplets (1/4t to
  1/32t); **Restart**: with the song (it loops in time), every beat, every
  bar, or on a part's notes (the kick of the drum parts, or any part: the
  curve starts at each note and holds its end until the next).
- **Knobs** (each MIDI-learnable, right-click): Depth (how far the volume
  follows), Smooth 0–10 ms (anti-click), Filter (how far a low-pass cutoff
  follows) and Cutoff (its lowest point), Left–right, and Split with the
  **Band**: the whole sound, **Lows only** (a sidechain that leaves the
  highs alone) or **Highs only** (a 24 dB/octave Linkwitz-Riley split; the
  two bands add back up to the same level at every frequency).
- **16 presets**: Classic pump 1/4, Hard duck, Soft duck, Half-time pump,
  Trance gate 1/16, Stutter gate, Swing gate, Rise, Chop 1/8, Dotted 3/16,
  Triplet gate, Reverse swell, Wobble filter 1/8, Dub pan, Tremolo,
  Off-beat bounce (each one a command too, except Stutter gate: "stutter"
  stays the FX pads' beat repeat in the search).
- **Describe an effect** understands "gate", "trance gate", "stutter gate",
  "chop", "tremolo", "wobble", "half time pump", "hard duck", "soft duck",
  "swell", "dub pan" (the Shaper with that preset) and "no gate" (off);
  plain "pump" and "duck" stay the sidechain pump.
- Last in the part's chain (after the Pump). Kept in project files (repaired
  on opening; a trigger part whose id changes is followed), played in songs
  and Live, and in every WAV, MP3 and stem export.

How it runs: the Shaper's sample code is one function sent as text to the
audio thread (it joins the multiband compressor's AudioWorklet), so the
tests, live playing and every exported file run the very same code. The
song's place reaches it as AudioParam events, which land on the exact frame
live and in a file: on every beat the transport (and a file, a beat at a
time as it draws) marks the quarter note and how many frames before it the
beat fell; between marks the place runs on from the last one counted in
whole frames. The curve is drawn into a table whenever it or the tempo
changes, smoothed by a centered average (no lag: the curve is known ahead);
a jump the table can't see (a retrigger) is ramped over the same time.
Measured (`audio/shaper/shaper.test.ts`, 48 kHz): the gain follows the drawn
curve within 0.016 dB at the middle of every 1/32 note (all 16 presets, 1 ms
smoothing, 128 and 174 BPM; the bound is 0.5 dB); with 1 ms smoothing a
220 Hz sine through the trance gate or a note-retriggered hard duck never
steps more than 0.036 from one sample to the next (the sine alone steps
0.029; the bound is 0.052, and without smoothing the gate steps 0.25); 0
samples of drift over 64 bars at 128 and 174 BPM (with beat marks and with
none); the heaviest setting (filter and band split on) runs 90 times faster
than real time in Node. In Chromium (`e2e/producer-shaper.mjs`) the pad's
WAV from "Each part as its own file" is gated in time (the quietest 2 ms in
each quarter second far under the loudest) with no clicks.

Limits: one curve per part (volume, filter and left-right follow the same
curve); the filter is a low-pass only; lengths are whole parts of a bar (no
3/16-long curve: Dotted 3/16 is a bar with the dotted rhythm in it); the
moving line shows only while a style or song plays (not for notes played by
hand); the master has no Shaper.

Tests: `audio/shaper/shaper.test.ts` (the curve, 16 presets, repair, the grid,
accuracy, clicks, drift, note retrigger, the bands, filter and left-right,
speed, the worklet text against the plain code, Describe an effect), and in
a browser `e2e/producer-shaper.mjs` (command search opens the Shaper with a
preset; 16 presets, the curve, six MIDI-learnable knobs; a point added,
steps painted, the line moving while playing; the pad's exported stem gated
with no clicks; no overlap or overflow at 1440 × 900 and 1024 × 768).

## Not yet checked on real hardware

- The .sty file on the PSR-SX720 (the format follows the published SFF1
  documentation; the CASM chord rules are the part most likely to need a fix).
- Web MIDI with the PSR-SX720 over USB (standard USB-MIDI; should work in
  Chrome and Edge).
- Mega Voice guitars: the zones follow Yamaha's published Mega Voice map;
  the noise keys (C6 up), the bank (MSB 8) and whether the PSR-SX720 leaves
  the noise keys untransposed under the Guitar chord rule need a check on
  the keyboard.
- Follow the keyboard: that the PSR-SX720 sends MIDI clock, Start and Stop
  over USB when its style plays (it is a setting in the keyboard's MIDI
  pages; the exact page needs checking), how closely the beat lines up by
  ear (USB and audio latency differ between computers), and whether its song
  player sends Song Position Pointer with Continue.
- MIDI learn with the PSR-SX720's own controls: which of its knobs, sliders
  and buttons send MIDI at all (the sliders and assignable buttons may only
  work inside the keyboard), and a pad controller's encoders (which of the
  three encoder ways it uses).

## Queued by the owner (Dec 11, paused for usage limits)

In progress, saved on `claude/wip-agent-*` branches: mixer effects with
sidechain, sampler/slicer, audio tracks + MP3, build-ups/automation,
arpeggiator/scale lock/chord progressions/groove, variations/fills/humanize
+ "Describe a beat" (first), loop and FX library, Lumora's own on-device AI
(learns words, reads sounds, learns beats; "Make a beat from a song" is its
headline feature).

Then, all approved:
1. Pattern chain / clip view (playlist of patterns). Done.
2. Drum roll / note repeat on pads (1/8–1/32, tempo-synced). Done.
3. 808 glide (slide between notes). Done.
4. Resample any part or the whole beat into a new sound. Done.
5. Layered drum keys (2–3 sounds per key). Done.
6. One-click mastering (streaming, YouTube, club presets). Done.
7. Reference track compare at matched loudness. Done.
8. Arrangement templates (EDM song layout from your sections). Done.
9. Live jam recorder (record playing with the style, fix afterwards). Done.
10. Yamaha registration and playlist export. Done in part: registration banks
    are read; writing banks and playlists for the SX720 is hidden until a
    bank and a playlist saved on it confirm the format.
11. Yamaha Multi Pad maker (.pad). Done.
12. Templates and favorites. Done.
13. Shortcuts sheet and quick command search. Done.
14. Version history for every beat. Done.
15. Practice/learn mode (chords and fingering as the style plays). Done.
Skipped by the owner: Yamaha Expansion pack export via Expansion Manager.

## Researched next (Dec 18)

From the competitor research of 2026-12-18 (`docs/COMPETITORS-PRODUCER.md`):
what FL Studio, Ableton Live, Logic Pro, BandLab, Splice, Koala, Maschine,
MPC, Yamaha's tools, Band-in-a-Box and the arranger style editors have that
Lumora Producer still lacks, ranked for an EDM producer on a PSR-SX720. Size:
S about a day, M a few days, L a week or more.

1. **Stem splitter** (L, done Dec 18 for drums, bass and everything else;
   vocals still to come): split a finished song into drums, bass, vocals and
   other on the device. FL, Live, Logic, BandLab, Maschine, MPC and
   Band-in-a-Box all have it now; it feeds the Sampler (chop a vocal) and
   makes "Make a beat from a song" hear each instrument cleanly.
2. **Warping / time-stretch** (L): audio tracks, recorded loops and
   acapellas stretched to the song's tempo and tempo changes, with pitch kept
   (and pitch shift without tempo change). Every DAW has it. Done (see
   "Warping, transpose and Fit to bars").
3. **Multi Pad maker** (M): write Yamaha Multi Pads (`.pad`) from a part, a
   loop or a riser, so EDM hits and phrases play from the keyboard's pads
   (owner's queue, item 11).
4. **Registration and playlist export** (M): save Play live's Registration
   Memory and the set list as `.rgt` and a playlist for the keyboard (owner's
   queue, item 10).
5. **Capture MIDI** (S): keep the last minutes played on the keys or pads
   without pressing record, and drop them into the part. Live, Logic, FL
   and MPC have it. Done.
6. **Ghost notes and piano-roll tools** (S): show the other parts faintly in
   the note editor (click one to switch part), plus "chop", "strum" and
   "flip" helpers as in FL's piano roll. Done (switch part from the Ghost
   notes panel).
7. **Performance pads** (M): stutter, beat repeat, filter sweep, tape stop
   and gate on pads in Play live and while recording, locked to the beat, as
   on Koala, Maschine and MPC. Done.
8. **Mega Voice guitars** (M): write guitar parts that use the keyboard's
   Mega Voice velocity layers (strum, mute, slide, noises), with a guitar
   pattern picker, so exported styles sound like Yamaha's own. Done (see
   "Mega Voice guitars, clip grid and vocal tuning").
9. **Recorded loop and one-shot library** (M): vocal chops, top loops and
   one-shots in key and tempo (needs 2 for loops), beside today's note loops
   and FX. Splice, BandLab and FL Loop Starter are built on this. Done as an
   audio library rendered from Lumora's own sounds (see "Audio loops and
   one-shots, and Play live on a phone held sideways").
10. **Session players** (M): an intensity and complexity control per part,
    and "play like" choices (four-on-the-floor, half-time, rolling bass) that
    rewrite the part while it follows the chords, as Logic's Drummer, Bass,
    Keyboard and Synth Players do. Done (see "Session players, Chord Looper
    and MIDI song to style").
11. **MIDI song to style** (M): split a MIDI song's sections into Main A–D,
    fills, intro and ending, as Yamaha's MIDI Song to Style and Korg Pa do.
    Done.
12. **Clip launching grid** (M): a grid of section and part clips to launch
    live, with follow actions, as in Live, Logic Live Loops, Maschine and MPC
    3.6. Done (bar-quantized clips and scenes, recorded into the song, and
    follow actions for clips and scenes with A/B chance and Legato; see "Mega
    Voice guitars, clip grid and vocal tuning").
13. **Song starter: keep and reroll** (S): Describe a beat and templates
    already start a whole idea; add locking a part and rerolling the others,
    as Splice Stacks and BandLab SongStarter do. Done.
14. **Vocal pitch correction** (M): an AutoPitch-style effect on audio
    tracks (key and scale from the style), as BandLab, FL and Logic have.
    Done.
15. **Chord Looper and Section Reset** (S): the PSR-SX720's live helpers in
    Play live: record a chord loop to play over, and jump back to the
    downbeat. Done.
16. **Practice and learn mode** (M): chords and fingering shown as the style
    plays (owner's queue, item 15).
17. **Korg and Ketron style import** (L): open Korg Pa and Ketron styles and
    save them as Yamaha `.sty`; only VArranger-type editors do this today,
    and the formats are not published. Ketron `.KST` done (see "Sheet music
    and Ketron styles"); Korg Pa and Ketron `.PRS` wait for format details
    and sample files to check against.
18. **Collaboration** (L): share a link, comment on a bar, and work on one
    project with another person, as BandLab does (needs a privacy notice).
19. **Sheet music and lead sheets** (M): print a song's chords and melody,
    as Band-in-a-Box and Logic do. Done (any part, print or PDF, and
    MusicXML).
20. **Plugins in the Windows app** (L): host VST3 instruments and effects
    (the Studio app's `crates/vst3-host` could be reused).

## Researched next (Jan 1, 2027)

A fresh look at FL Studio 2026, Ableton Live 12.4, Logic Pro 12, BandLab,
Suno Studio, Maschine 3, MPC 3, Serato Studio, Band-in-a-Box 2026, Korg Pa5X
and the Genos2 V2 update, checked against the code. All run on the device
with no server. Collaboration and VST3 still wait on the owner.

1. **Vocal stem and more stems** (L): vocals, then guitar and piano. Tried
   Jan 1, not shipped. A new voice synth (`voices.py`: formants that move
   through vowels and consonants, breath, vibrato, scoops, doubles,
   harmonies, hard tuning, rap and talk, EDM chops, delay throws; no
   recordings) and two held-out sets of 80 mixes sung with other voice
   settings. The shipped model gets 3.4 dB on vocals there (plain) and 2.9
   (mastered); trained on the new voices, 6.5 and 5.0 (drums 6.7 and 7.2,
   bass 6.8 and 5.3, everything else 12.9 and 11.8), under the 10 dB on
   both that showing Vocals needs, and 0.2–0.3 dB worse on the first test
   sets' bass (mastered) and everything else, so nothing changed in the
   app. A second try (later Jan 1): a separate vocal network, a small U-Net
   over time and frequency after the third version, reached 8.7 and 6.8
   (vocals 10 dB or more under the mix: under 3), the other stems as good
   or better except the first mastered set's drums (0.2 dB worse), and it
   would add 20–37 s to a 3-minute split; not shipped either. Even perfect
   masks reach only 13.7 and 12.4 dB there, so the bar needs the vocals
   within about 2.4 dB of perfect on mastered mixes. Piano/keys and guitar: even perfect 256-band masks reach only
   7.4 dB (keys) and 9.9 dB (guitar) on held-out mixes, and the model
   lands about 3 dB under those, so keys can't reach the 6 dB bar with
   this design; not trained. A third try (later Jan 1): pitch and
   harmonicity inputs per frame (a harmonic comb from 80 to 1000 Hz) and
   the vocal network at half the frame rate: 8.6 and 6.4 with a 3-minute
   split at about 46 s, under the 50 s budget; with the pitch inputs
   zeroed the full-rate network scores the same (8.5 and 6.7 both ways),
   so they add nothing, and another round moves vocals about 0.1 dB. Not
   shipped. Next: this design is stuck about 3.5 dB short on mastered
   mixes, so what helps has to be new information or a new kind of model:
   real multitracks with a clean license, phase or stereo cues per bin, or
   a vocals model that reads the spectrum at finer time and frequency.
2. **Audio to MIDI** (M): a sung or hummed melody, beatbox or solo into notes.
   Done (see "Convert audio to notes").
3. **Multiband "OTT" compressor and transient shaper** (S–M). Done (see
   "Multiband compressor, transient shaper and Capture audio").
4. **Follow the keyboard: MIDI clock in** (S): tempo, Start/Stop and
   sections from the SX720. Done for the tempo, Start, Stop, Continue and
   song position; sections are not followed (see "Follow the keyboard, MIDI
   learn and Smart Chord").
5. **MIDI learn** (S–M): the keyboard's sliders, knobs and buttons, or a pad
   controller, drive macros, the mixer, FX pads and sections. Done.
6. **Help assistant** (M): ask how to do something and get the steps, offline.
   Done: 85 answers; right answer first for 93% of 118 test questions and
   in the top three for all of them, 0.1 ms a question (see "Help assistant,
   Describe an effect and One Knob effects").
7. **Retrospective audio recording** (S): keep the last minute of sound.
   Done (Capture audio).
8. **Smart Chord** (S): one finger plays chords that fit a key and kind of
   music, as on Genos2 V2. Done.
9. **Rhythm and chord generators, step playback modes** (S–M): Euclidean
   rhythms, chord shapes, Wander/Shuffle/Random order. Done (see "Rhythm and
   chord generators, step order and chord names").
10. **Describe an effect in words, one-knob effects** (M). Done: 46 test
    phrases give the right chain; eight One Knob effects, MIDI-learnable.
11. **Note-by-note pitch editing** (L): Melodyne-style notes on audio.
    Done for pitch (see "Edit pitch: note-by-note pitch editing"); a note's
    timing is not moved yet.
12. **Chord name in the piano roll** (S): the chord under the playhead.
    Done (the chosen notes' chord too).
