# Lumora Variations: where they come from

The Variations pack is made by `producer/tools/make-variations.py` from Lumora's own sound packs: nothing in
it is newly recorded, and nothing comes from another product's samples. Each voice is a layer or a
variation of sounds already in the app (their lossless masters), changed by the script: pitched,
equalized, compressed, chorus, vibrato, rotary speaker, overdrive, detuned reeds, breath noise, faded,
looped, leveled, converted to 16-bit and encoded to MP3. The drum kits are new combinations of the pieces
of the existing kits (the same files). So each voice is a derived work of its sources, under their licenses:

- **Salamander Grand Piano V3, by Alexander Holm: CC BY 3.0** (Creative Commons Attribution 3.0 Unported,
  https://creativecommons.org/licenses/by/3.0/). The voices made from the Concert Grand (Bright Grand,
  Warm Grand, Rock Piano, Octave Grand, Grand & Strings, Grand & Pad, Grand & Choir) are made from the
  Salamander Grand Piano V3 by Alexander Holm, a Yamaha C5 grand
  (https://archive.org/details/SalamanderGrandPianoV3), used from the SFZ edition at
  https://github.com/sfzinstruments/SalamanderGrandPiano (commit `3382bf9496bba2486f5ab0de55a264d1dfc38404`),
  and changed as described above. Credit: "Salamander Grand Piano V3 by Alexander Holm, CC BY 3.0".
- **MuseScore General: MIT license** (parts public domain or CC0), the General MIDI bank of
  `producer/tools/make-samples.py`; its license is `LICENSE.txt` beside these files.
- **Public domain (CC0 1.0)**, https://creativecommons.org/publicdomain/zero/1.0/ : VS Chamber Orchestra:
  Community Edition (VSCO 2 CE) and the Versilian Community Sample Library (VCSL), by Versilian Studios;
  the Karoryfer Lecolds libraries (Big Rusty Drums, Growlybass, Meatbass, Weresax, Bear Sax, Shinyguitar,
  Emilyguitar). Repositories and commits: `PRO-CREDITS.md`.
- **Lumora's EDM pack**: synthesized by Lumora in `producer/tools/make-edm.py` (see `EDM-CREDITS.md`).

| Voice | Made from | How | Sources and licenses |
|---|---|---|---|
| Bright Grand (`s-var-grand-bright`) | Concert Grand | brighter (treble and presence lift, low cut), light compression | Salamander Grand Piano V3, Alexander Holm (CC BY 3.0) |
| Warm Grand (`s-var-grand-warm`) | Concert Grand | warmer (low-mid lift, treble cut) | Salamander Grand Piano V3, Alexander Holm (CC BY 3.0) |
| Rock Piano (`s-var-grand-rock`) | Concert Grand | bright and compressed, shorter decay | Salamander Grand Piano V3, Alexander Holm (CC BY 3.0) |
| Octave Grand (`s-var-grand-octave`) | Concert Grand | each note with the octave above | Salamander Grand Piano V3, Alexander Holm (CC BY 3.0) |
| Grand & Strings (`s-var-grand-strings`) | Concert Grand, Studio Strings | layer | Salamander Grand Piano V3, Alexander Holm (CC BY 3.0); VSCO 2 CE (CC0) |
| Grand & Pad (`s-var-grand-pad`) | Concert Grand, EDM Warm Pad | layer | Salamander Grand Piano V3, Alexander Holm (CC BY 3.0); Lumora EDM pack (Lumora's own synthesis) |
| Grand & Choir (`s-var-grand-choir`) | Concert Grand, Choir Aah | layer | Salamander Grand Piano V3, Alexander Holm (CC BY 3.0); MuseScore General (MIT) |
| EP & Strings (`s-var-ep-strings`) | Electric Piano, Studio Strings | layer, chorus on the piano | MuseScore General (MIT); VSCO 2 CE (CC0) |
| EP & Pad (`s-var-ep-pad`) | FM Electric Piano, EDM Warm Pad | layer, chorus on the piano | MuseScore General (MIT); Lumora EDM pack (Lumora's own synthesis) |
| Vibes & EP (`s-var-vibes-ep`) | Electric Piano, Studio Vibraphone | layer | MuseScore General (MIT); VCSL (CC0) |
| Bright Tine EP (`s-var-ep-bright`) | Electric Piano | brighter, compressed, chorus | MuseScore General (MIT) |
| Swing Organ Fast (`s-var-organ-swing`) | Jazz Organ | rotary speaker, fast | MuseScore General (MIT) |
| Gospel Organ Slow (`s-var-organ-gospel`) | Drawbar Organ | rotary speaker, slow | MuseScore General (MIT) |
| Rock Organ Rotor (`s-var-organ-rock-rotor`) | Rock Organ | overdrive and rotary speaker, fast | MuseScore General (MIT) |
| Theater Organ (`s-var-organ-theater`) | Drawbar Organ, Soft Pipe Organ | layer with an octave above, tremulant | MuseScore General (MIT); VCSL (CC0) |
| Grand Pipe Organ (`s-var-organ-grand-pipe`) | Concert Pipe Organ | the octave below and above added | VCSL (CC0) |
| Musette Accordion (`s-var-musette`) | Accordion | three reeds: in tune, sharp and flat | MuseScore General (MIT) |
| Master Accordion (`s-var-accordion-master`) | Accordion | reeds an octave below and above added | MuseScore General (MIT) |
| Tango Bandoneon (`s-var-accordion-tango`) | Bandoneon | the octave below added | MuseScore General (MIT) |
| Harmonica & Accordion (`s-var-harmonica-accordion`) | Chromatic Harmonica, Italian Accordion | layer | VCSL (CC0); MuseScore General (MIT) |
| Nylon & Strings (`s-var-nylon-strings`) | Nylon Guitar, Studio Strings | layer | MuseScore General (MIT); VSCO 2 CE (CC0) |
| Octave Jazz Guitar (`s-var-guitar-octave`) | Archtop Guitar | each note with the octave above | Karoryfer Lecolds (CC0) |
| Chorus Clean Guitar (`s-var-guitar-chorus`) | Studio Clean Guitar | compressed, chorus | Karoryfer Lecolds (CC0) |
| Twelve-String & Steel (`s-var-guitar-12-bright`) | 12-String Guitar, Steel Guitar | layer | MuseScore General (MIT) |
| Smooth Fretless (`s-var-bass-fretless`) | Studio Finger Bass | softer attack, mid resonance, chorus | Karoryfer Lecolds (CC0) |
| Punch Finger Bass (`s-var-bass-punch`) | Studio Finger Bass | equalized and compressed | Karoryfer Lecolds (CC0) |
| Upright & Finger Bass (`s-var-bass-upright-finger`) | Upright Bass, Studio Finger Bass | layer | Karoryfer Lecolds (CC0) |
| Octave Strings (`s-var-strings-octave`) | Studio Strings | each note with the octave above | VSCO 2 CE (CC0) |
| Slow Studio Strings (`s-var-strings-slow`) | Studio Strings | slow attack | VSCO 2 CE (CC0) |
| Strings & Brass (`s-var-strings-brass`) | Studio Strings, Studio Brass | layer | VSCO 2 CE (CC0) |
| Choir & Strings (`s-var-strings-choir`) | Studio Strings, Choir Aah | layer | VSCO 2 CE (CC0); MuseScore General (MIT) |
| Lush Synth Strings (`s-var-strings-synth`) | Synth Strings, Studio Strings | layer | MuseScore General (MIT); VSCO 2 CE (CC0) |
| Full Orchestra (`s-var-orchestra-tutti`) | Studio Strings, Studio Brass, Studio French Horn, Studio Flute | layer | VSCO 2 CE (CC0) |
| Pizzicato & Harp (`s-var-pizz-harp`) | Studio Pizzicato, Concert Harp | layer | VSCO 2 CE (CC0); VCSL (CC0) |
| Mixed Choir (`s-var-choir-mixed`) | Choir Aah, Choir Ooh | layer | MuseScore General (MIT) |
| Choir Pad (`s-var-choir-pad`) | Choir Aah, EDM Warm Pad | layer, slow attack | MuseScore General (MIT); Lumora EDM pack (Lumora's own synthesis) |
| Big Brass (`s-var-brass-big`) | Studio Brass, Studio Trombone, Studio French Horn | layer | VSCO 2 CE (CC0) |
| Mellow Brass (`s-var-brass-mellow`) | Studio Brass, Studio French Horn | soft layers, treble cut | VSCO 2 CE (CC0) |
| Trumpet Section (`s-var-trumpet-section`) | Studio Trumpet | two trumpets (detuned, a little apart) | VSCO 2 CE (CC0) |
| Trumpet & Sax (`s-var-trumpet-sax`) | Studio Trumpet, Studio Alto Sax | layer | VSCO 2 CE (CC0); Karoryfer Lecolds (CC0) |
| Sax Section (`s-var-sax-section`) | Studio Alto Sax, Studio Tenor Sax, Studio Baritone Sax | layer | Karoryfer Lecolds (CC0); VCSL (CC0) |
| Flute & Clarinet (`s-var-flute-clarinet`) | Studio Flute, Studio Clarinet | layer | VSCO 2 CE (CC0) |
| Nay Flute (`s-var-nay`) | Studio Flute | breath noise, vibrato, equalized | VSCO 2 CE (CC0) |
| Marimba & Vibes (`s-var-marimba-vibes`) | Studio Marimba, Studio Vibraphone | layer | VCSL (CC0) |
| Kanun (`s-var-kanun`) | Concert Harp | three courses (detuned), brighter, shorter | VCSL (CC0) |
| Koto & Harp (`s-var-koto-harp`) | Koto, Concert Harp | layer | MuseScore General (MIT); VCSL (CC0) |
| Dark Warm Pad (`s-var-pad-dark`) | EDM Warm Pad | darker | Lumora EDM pack (Lumora's own synthesis) |
| Bright Air Pad (`s-var-pad-bright`) | Airy Pad, Supersaw Pad | layer, brighter, wider | Lumora EDM pack (Lumora's own synthesis) |
| Strings Pad (`s-var-pad-strings`) | EDM Warm Pad, Studio Strings | layer | Lumora EDM pack (Lumora's own synthesis); VSCO 2 CE (CC0) |
| Synth & Real Brass (`s-var-synth-brass-real`) | Saw Brass, Studio Brass | layer | Lumora EDM pack (Lumora's own synthesis); VSCO 2 CE (CC0) |
| Pop Kit (`s-var-kit-pop`) | Studio Kit, Power Kit, Standard Kit | pieces of these kits | Karoryfer Lecolds (CC0); MuseScore General (MIT) |
| Ballad Kit (`s-var-kit-ballad`) | Studio Kit, Studio Brush Kit, Standard Kit | pieces of these kits | Karoryfer Lecolds (CC0); MuseScore General (MIT) |
| Latin Kit (`s-var-kit-latin`) | Studio Kit, Darbuka Kit, Standard Kit | pieces of these kits | Karoryfer Lecolds (CC0); VCSL (CC0); MuseScore General (MIT) |
| Party Kit (`s-var-kit-party`) | Studio Kit, Darbuka Kit, Standard Kit | pieces of these kits | Karoryfer Lecolds (CC0); VCSL (CC0); MuseScore General (MIT) |
