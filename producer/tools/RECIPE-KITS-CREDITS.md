# Lumora recipe drum kits: where the sounds come from

The 200 kits of the recipe kit library are made by `producer/tools/make-recipe-kits.py` as recipes (per key:
up to three layers, pitch, filters, drive, transient, envelope, compression and room) over a compact pool
of one-shots made by `producer/tools/make-kit-pool.py` (`docs/producer-samples/kit-pool`), plus the files of
the app's existing kits (the General MIDI kits, the Studio kits, the Variations kits and the EDM kits pack),
which the recipes reuse. No drum machine's sound chips or samples (ROMs) are used: the 808-, 909- and other
machine-style sounds are Lumora's own synthesis in that style, and no kit is named after a product.

The changes made to every recording: resampled to 44.1 kHz, trimmed to its hit, the tail faded, DC
removed, leveled, converted to 16-bit and encoded to MP3; the recipes then pitch, filter, saturate,
shape, layer and level them per key and velocity.

## Licenses

- **Lumora's own synthesis** (`syn-*` sources of the pool: kicks, snares, claps, hi-hats, cymbals, toms,
  rims and electronic percussion), made by `make-kit-pool.py`: free to use for anything.
- **Public domain (CC0 1.0)**, https://creativecommons.org/publicdomain/zero/1.0/ (no rights reserved, no
  attribution required, redistribution and commercial use allowed; credited anyway, with thanks):
  - the Versilian Community Sample Library (VCSL), Versilian Studios (Sam Gossner):
    https://github.com/sgossner/VCSL (commit `c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e`), license file
    `LICENSE`: CC0 1.0. The recordings used are listed below (the `rec-*` sources of the pool).
  - Big Rusty Drums, Karoryfer Lecolds (the Studio kits, `s-pro-kit*`, reused by the recipes):
    https://github.com/sfzinstruments/karoryfer.big-rusty-drums (commit
    `f07ce00df34a46b6b08375be56fe116cf15782bc`), license file `LICENSE`: CC0 1.0. See `PRO-CREDITS.md`.
  - the recordings of the EDM kits pack (`make-edm-kits.py`, reused by the recipes): see
    `EDM-KITS-CREDITS.md`.
- **MuseScore General: MIT license** (parts public domain or CC0): the General MIDI kits of
  `make-samples.py` (Standard, Room, Power, Jazz, Brush, Orchestra and Electronic kits), whose files the
  recipes reuse on some keys; its license is `LICENSE.txt` beside the packs' files.
- **Lumora Variations** kits (`s-var-kit-*`): new combinations of the kits above, see `VAR-CREDITS.md`.

## VCSL recordings in the kit pool

| Used for | Pool source | VCSL file |
|---|---|---|
| Snares | `rec-snare-modern1` | `Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_HitSN_v3_rr1_Mid.wav` |
| Snares | `rec-snare-modern1` | `Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_HitSN_v3_rr2_Mid.wav` |
| Snares | `rec-snare-modern1` | `Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_HitSN_v5_rr1_Mid.wav` |
| Snares | `rec-snare-modern1` | `Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_HitSN_v5_rr2_Mid.wav` |
| Snares | `rec-snare-modern1` | `Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_HitSN_v6_rr1_Mid.wav` |
| Snares | `rec-snare-modern1` | `Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_HitSN_v6_rr2_Mid.wav` |
| Snares | `rec-snare-modern1` | `Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_HitSN_v7_rr1_Mid.wav` |
| Snares | `rec-snare-modern1` | `Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_HitSN_v7_rr2_Mid.wav` |
| Snares | `rec-snare-modern1` | `Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_HitSN_v9_rr1_Mid.wav` |
| Snares | `rec-snare-modern1` | `Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_HitSN_v9_rr2_Mid.wav` |
| Snares | `rec-snare-modern1-off` | `Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_HitNS_v2_rr1_Mid.wav` |
| Snares | `rec-snare-modern1-off` | `Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_HitNS_v2_rr2_Mid.wav` |
| Snares | `rec-snare-modern1-off` | `Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_HitNS_v4_rr1_Mid.wav` |
| Snares | `rec-snare-modern1-off` | `Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_HitNS_v4_rr2_Mid.wav` |
| Snares | `rec-snare-modern1-off` | `Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_HitNS_v5_rr1_Mid.wav` |
| Snares | `rec-snare-modern1-off` | `Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_HitNS_v5_rr2_Mid.wav` |
| Snares | `rec-snare-modern1-off` | `Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_HitNS_v6_rr1_Mid.wav` |
| Snares | `rec-snare-modern1-off` | `Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_HitNS_v6_rr2_Mid.wav` |
| Snares | `rec-snare-modern2` | `Membranophones/Struck Membranophones/Snare Drum, Modern 2/Snare3M_HitSN_v2_rr1_Mid.wav` |
| Snares | `rec-snare-modern2` | `Membranophones/Struck Membranophones/Snare Drum, Modern 2/Snare3M_HitSN_v2_rr2_Mid.wav` |
| Snares | `rec-snare-modern2` | `Membranophones/Struck Membranophones/Snare Drum, Modern 2/Snare3M_HitSN_v3_rr1_Mid.wav` |
| Snares | `rec-snare-modern2` | `Membranophones/Struck Membranophones/Snare Drum, Modern 2/Snare3M_HitSN_v3_rr2_Mid.wav` |
| Snares | `rec-snare-modern2` | `Membranophones/Struck Membranophones/Snare Drum, Modern 2/Snare3M_HitSN_v4_rr1_Mid.wav` |
| Snares | `rec-snare-modern2` | `Membranophones/Struck Membranophones/Snare Drum, Modern 2/Snare3M_HitSN_v4_rr2_Mid.wav` |
| Snares | `rec-snare-modern2` | `Membranophones/Struck Membranophones/Snare Drum, Modern 2/Snare3M_HitSN_v5_rr1_Mid.wav` |
| Snares | `rec-snare-modern2` | `Membranophones/Struck Membranophones/Snare Drum, Modern 2/Snare3M_HitSN_v5_rr2_Mid.wav` |
| Snares | `rec-snare-modern3` | `Membranophones/Struck Membranophones/Snare Drum, Modern 3/Snare4_HitSN_v2_rr1_Mid.wav` |
| Snares | `rec-snare-modern3` | `Membranophones/Struck Membranophones/Snare Drum, Modern 3/Snare4_HitSN_v2_rr2_Mid.wav` |
| Snares | `rec-snare-modern3` | `Membranophones/Struck Membranophones/Snare Drum, Modern 3/Snare4_HitSN_v4_rr1_Mid.wav` |
| Snares | `rec-snare-modern3` | `Membranophones/Struck Membranophones/Snare Drum, Modern 3/Snare4_HitSN_v4_rr2_Mid.wav` |
| Snares | `rec-snare-modern3` | `Membranophones/Struck Membranophones/Snare Drum, Modern 3/Snare4_HitSN_v5_rr1_Mid.wav` |
| Snares | `rec-snare-modern3` | `Membranophones/Struck Membranophones/Snare Drum, Modern 3/Snare4_HitSN_v5_rr2_Mid.wav` |
| Snares | `rec-snare-rim3` | `Membranophones/Struck Membranophones/Snare Drum, Modern 3/Snare4_rimshot_v4_rr1_Mid.wav` |
| Snares | `rec-snare-rope-hi` | `Membranophones/Struck Membranophones/Snare Drum, Rope Tension/Hi/RopeSnare_hi_sn_Main_vl1_rr1.wav` |
| Snares | `rec-snare-rope-hi` | `Membranophones/Struck Membranophones/Snare Drum, Rope Tension/Hi/RopeSnare_hi_sn_Main_vl2_rr1.wav` |
| Snares | `rec-snare-rope-hi` | `Membranophones/Struck Membranophones/Snare Drum, Rope Tension/Hi/RopeSnare_hi_sn_Main_vl3_rr1.wav` |
| Snares | `rec-snare-rope-hi` | `Membranophones/Struck Membranophones/Snare Drum, Rope Tension/Hi/RopeSnare_hi_sn_Main_vl4_rr1.wav` |
| Snares | `rec-snare-rope-low` | `Membranophones/Struck Membranophones/Snare Drum, Rope Tension/Low/RopeSnare_low_tsn_Main_vl1_rr1.wav` |
| Snares | `rec-snare-rope-low` | `Membranophones/Struck Membranophones/Snare Drum, Rope Tension/Low/RopeSnare_low_tsn_Main_vl1_rr2.wav` |
| Snares | `rec-snare-rope-low` | `Membranophones/Struck Membranophones/Snare Drum, Rope Tension/Low/RopeSnare_low_tsn_Main_vl2_rr1.wav` |
| Snares | `rec-snare-rope-low` | `Membranophones/Struck Membranophones/Snare Drum, Rope Tension/Low/RopeSnare_low_tsn_Main_vl2_rr2.wav` |
| Snares | `rec-snare-rope-low` | `Membranophones/Struck Membranophones/Snare Drum, Rope Tension/Low/RopeSnare_low_tsn_Main_vl3_rr1.wav` |
| Snares | `rec-snare-rope-low` | `Membranophones/Struck Membranophones/Snare Drum, Rope Tension/Low/RopeSnare_low_tsn_Main_vl3_rr2.wav` |
| Side stick | `rec-side-stick` | `Membranophones/Struck Membranophones/Snare Drum, Modern 3/Snare4_Xstick_v2_rr1_Mid.wav` |
| Sticks | `rec-sticks` | `Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_stick_v1_rr1_Mid.wav` |
| Sticks | `rec-sticks` | `Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_stick_v1_rr2_Mid.wav` |
| Snares | `rec-snare-roll` | `Membranophones/Struck Membranophones/Snare Drum, Modern 3/Snare4_rollSN_v4_rr1_Mid.wav` |
| Kicks | `rec-kick-studio` | `Membranophones/Struck Membranophones/Bass Drum 1/BDrumNew_hit_v2_rr1_Sum.wav` |
| Kicks | `rec-kick-studio` | `Membranophones/Struck Membranophones/Bass Drum 1/BDrumNew_hit_v2_rr2_Sum.wav` |
| Kicks | `rec-kick-studio` | `Membranophones/Struck Membranophones/Bass Drum 1/BDrumNew_hit_v3_rr1_Sum.wav` |
| Kicks | `rec-kick-studio` | `Membranophones/Struck Membranophones/Bass Drum 1/BDrumNew_hit_v3_rr2_Sum.wav` |
| Kicks | `rec-kick-studio` | `Membranophones/Struck Membranophones/Bass Drum 1/BDrumNew_hit_v5_rr1_Sum.wav` |
| Kicks | `rec-kick-studio` | `Membranophones/Struck Membranophones/Bass Drum 1/BDrumNew_hit_v5_rr2_Sum.wav` |
| Kicks | `rec-kick-studio` | `Membranophones/Struck Membranophones/Bass Drum 1/BDrumNew_hit_v7_rr1_Sum.wav` |
| Kicks | `rec-kick-studio` | `Membranophones/Struck Membranophones/Bass Drum 1/BDrumNew_hit_v7_rr2_Sum.wav` |
| Kicks | `rec-kick-concert` | `Membranophones/Struck Membranophones/Bass Drum 2/bassdrum_hit_pp1.wav` |
| Kicks | `rec-kick-concert` | `Membranophones/Struck Membranophones/Bass Drum 2/bassdrum_hit_mp1.wav` |
| Kicks | `rec-kick-concert` | `Membranophones/Struck Membranophones/Bass Drum 2/bassdrum_hit_f.wav` |
| Kicks | `rec-kick-concert` | `Membranophones/Struck Membranophones/Bass Drum 2/bassdrum_hit_ff.wav` |
| Toms | `rec-tom-hi` | `Membranophones/Struck Membranophones/Tom 1/Stick/TomH_HitS_v2_rr1_Mid.wav` |
| Toms | `rec-tom-hi` | `Membranophones/Struck Membranophones/Tom 1/Stick/TomH_HitS_v2_rr2_Mid.wav` |
| Toms | `rec-tom-hi` | `Membranophones/Struck Membranophones/Tom 1/Stick/TomH_HitS_v3_rr1_Mid.wav` |
| Toms | `rec-tom-hi` | `Membranophones/Struck Membranophones/Tom 1/Stick/TomH_HitS_v3_rr2_Mid.wav` |
| Toms | `rec-tom-hi` | `Membranophones/Struck Membranophones/Tom 1/Stick/TomH_HitS_v4_rr1_Mid.wav` |
| Toms | `rec-tom-hi` | `Membranophones/Struck Membranophones/Tom 1/Stick/TomH_HitS_v4_rr2_Mid.wav` |
| Toms | `rec-tom-lo` | `Membranophones/Struck Membranophones/Tom 2/Stick/TomL_HitS_v2_rr1_Mid.wav` |
| Toms | `rec-tom-lo` | `Membranophones/Struck Membranophones/Tom 2/Stick/TomL_HitS_v2_rr2_Mid.wav` |
| Toms | `rec-tom-lo` | `Membranophones/Struck Membranophones/Tom 2/Stick/TomL_HitS_v3_rr1_Mid.wav` |
| Toms | `rec-tom-lo` | `Membranophones/Struck Membranophones/Tom 2/Stick/TomL_HitS_v3_rr2_Mid.wav` |
| Toms | `rec-tom-lo` | `Membranophones/Struck Membranophones/Tom 2/Stick/TomL_HitS_v4_rr1_Mid.wav` |
| Toms | `rec-tom-lo` | `Membranophones/Struck Membranophones/Tom 2/Stick/TomL_HitS_v4_rr2_Mid.wav` |
| Hi-hats | `rec-hat-closed` | `Idiophones/Struck Idiophones/Hi-Hat Cymbal/HiHat_HitC_v1_rr1_Mid.wav` |
| Hi-hats | `rec-hat-closed` | `Idiophones/Struck Idiophones/Hi-Hat Cymbal/HiHat_HitC_v1_rr2_Mid.wav` |
| Hi-hats | `rec-hat-closed` | `Idiophones/Struck Idiophones/Hi-Hat Cymbal/HiHat_HitC_v2_rr1_Mid.wav` |
| Hi-hats | `rec-hat-closed` | `Idiophones/Struck Idiophones/Hi-Hat Cymbal/HiHat_HitC_v2_rr2_Mid.wav` |
| Hi-hats | `rec-hat-closed` | `Idiophones/Struck Idiophones/Hi-Hat Cymbal/HiHat_HitC_v3_rr1_Mid.wav` |
| Hi-hats | `rec-hat-closed` | `Idiophones/Struck Idiophones/Hi-Hat Cymbal/HiHat_HitC_v3_rr2_Mid.wav` |
| Hi-hats | `rec-hat-closed` | `Idiophones/Struck Idiophones/Hi-Hat Cymbal/HiHat_HitC_v4_rr1_Mid.wav` |
| Hi-hats | `rec-hat-closed` | `Idiophones/Struck Idiophones/Hi-Hat Cymbal/HiHat_HitC_v4_rr2_Mid.wav` |
| Hi-hats | `rec-hat-pedal` | `Idiophones/Struck Idiophones/Hi-Hat Cymbal/HiHat_Close_rr1_Mid.wav` |
| Hi-hats | `rec-hat-pedal` | `Idiophones/Struck Idiophones/Hi-Hat Cymbal/HiHat_Close_rr2_Mid.wav` |
| Hi-hats | `rec-hat-open` | `Idiophones/Struck Idiophones/Hi-Hat Cymbal/HiHat_HitO_rr1_Mid.wav` |
| Hi-hats | `rec-hat-open` | `Idiophones/Struck Idiophones/Hi-Hat Cymbal/HiHat_HitO_rr2_Mid.wav` |
| Crash cymbals | `rec-crash-a` | `Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_hit_pp1.wav` |
| Crash cymbals | `rec-crash-a` | `Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_hit_mp1.wav` |
| Crash cymbals | `rec-crash-a` | `Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_hit_f1.wav` |
| Crash cymbals | `rec-crash-a` | `Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_hit_fff1.wav` |
| Crash cymbals | `rec-crash-b` | `Idiophones/Struck Idiophones/Suspended Cymbal 2/susCymb2_hit_pp1.wav` |
| Crash cymbals | `rec-crash-b` | `Idiophones/Struck Idiophones/Suspended Cymbal 2/susCymb2_hit_mp1.wav` |
| Crash cymbals | `rec-crash-b` | `Idiophones/Struck Idiophones/Suspended Cymbal 2/susCymb2_hit_mf1.wav` |
| Crash cymbals | `rec-crash-b` | `Idiophones/Struck Idiophones/Suspended Cymbal 2/susCymb2_hit_f1.wav` |
| Crash cymbals | `rec-crash-b` | `Idiophones/Struck Idiophones/Suspended Cymbal 2/susCymb2_hit_fff1.wav` |
| Ride cymbals | `rec-ride-stick-a` | `Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_hit_stick_pp1.wav` |
| Ride cymbals | `rec-ride-stick-a` | `Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_hit_stick_mp1.wav` |
| Ride cymbals | `rec-ride-stick-a` | `Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_hit_stick_f1.wav` |
| Ride cymbals | `rec-ride-stick-b` | `Idiophones/Struck Idiophones/Suspended Cymbal 2/susCymb2_hit_stick_pp1.wav` |
| Ride cymbals | `rec-ride-stick-b` | `Idiophones/Struck Idiophones/Suspended Cymbal 2/susCymb2_hit_stick_mp1.wav` |
| Ride cymbals | `rec-ride-stick-b` | `Idiophones/Struck Idiophones/Suspended Cymbal 2/susCymb2_hit_stick_mf1.wav` |
| Ride cymbals | `rec-ride-bell-a` | `Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_hit_bell_pp1.wav` |
| Ride cymbals | `rec-ride-bell-a` | `Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_hit_bell_mf1.wav` |
| Ride cymbals | `rec-ride-bell-a` | `Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_hit_bell_fff1.wav` |
| Ride cymbals | `rec-ride-bell-b` | `Idiophones/Struck Idiophones/Suspended Cymbal 2/susCymb2_hit_bell_p1.wav` |
| Ride cymbals | `rec-ride-bell-b` | `Idiophones/Struck Idiophones/Suspended Cymbal 2/susCymb2_hit_bell_f1.wav` |
| Crash cymbals | `rec-clash` | `Idiophones/Struck Idiophones/Clash Cymbals 1/cymbal_crash1_pp1.wav` |
| Crash cymbals | `rec-clash` | `Idiophones/Struck Idiophones/Clash Cymbals 1/cymbal_crash1_mp1.wav` |
| Crash cymbals | `rec-clash` | `Idiophones/Struck Idiophones/Clash Cymbals 1/cymbal_crash1_mf1.wav` |
| Crash cymbals | `rec-clash` | `Idiophones/Struck Idiophones/Clash Cymbals 1/cymbal_crash1_ff2.wav` |
| Crash cymbals | `rec-clash-short` | `Idiophones/Struck Idiophones/Clash Cymbals 1/cymbal_crash1_short1.wav` |
| Crash cymbals | `rec-clash-short` | `Idiophones/Struck Idiophones/Clash Cymbals 1/cymbal_crash1_short2.wav` |
| Gong (key 52/55 on some kits) | `rec-gong` | `Idiophones/Struck Idiophones/Gong 1/gong_p.wav` |
| Gong (key 52/55 on some kits) | `rec-gong` | `Idiophones/Struck Idiophones/Gong 1/gong_mf.wav` |
| Gong (key 52/55 on some kits) | `rec-gong` | `Idiophones/Struck Idiophones/Gong 1/gong_f.wav` |
| Finger cymbals | `rec-finger-cymbal` | `Idiophones/Struck Idiophones/Finger Cymbals/Fing_Cymb.wav` |
| Bongos | `rec-bongo-hi` | `Membranophones/Struck Membranophones/Bongos/BongoH_Hit1_v1_rr1_Mid.wav` |
| Bongos | `rec-bongo-hi` | `Membranophones/Struck Membranophones/Bongos/BongoH_Hit1_v1_rr2_Mid.wav` |
| Bongos | `rec-bongo-hi` | `Membranophones/Struck Membranophones/Bongos/BongoH_Hit1_v2_rr1_Mid.wav` |
| Bongos | `rec-bongo-hi` | `Membranophones/Struck Membranophones/Bongos/BongoH_Hit1_v2_rr2_Mid.wav` |
| Bongos | `rec-bongo-hi` | `Membranophones/Struck Membranophones/Bongos/BongoH_Hit1_v3_rr1_Mid.wav` |
| Bongos | `rec-bongo-hi` | `Membranophones/Struck Membranophones/Bongos/BongoH_Hit1_v3_rr2_Mid.wav` |
| Bongos | `rec-bongo-lo` | `Membranophones/Struck Membranophones/Bongos/BongoL_Hit1_v1_rr1_Mid.wav` |
| Bongos | `rec-bongo-lo` | `Membranophones/Struck Membranophones/Bongos/BongoL_Hit1_v1_rr2_Mid.wav` |
| Bongos | `rec-bongo-lo` | `Membranophones/Struck Membranophones/Bongos/BongoL_Hit1_v2_rr1_Mid.wav` |
| Bongos | `rec-bongo-lo` | `Membranophones/Struck Membranophones/Bongos/BongoL_Hit1_v2_rr2_Mid.wav` |
| Bongos | `rec-bongo-lo` | `Membranophones/Struck Membranophones/Bongos/BongoL_Hit1_v3_rr1_Mid.wav` |
| Bongos | `rec-bongo-lo` | `Membranophones/Struck Membranophones/Bongos/BongoL_Hit1_v3_rr2_Mid.wav` |
| Congas | `rec-conga-mute` | `Membranophones/Struck Membranophones/Conga/Quinto_HitFM1_v1_rr1_Sum.wav` |
| Congas | `rec-conga-mute` | `Membranophones/Struck Membranophones/Conga/Quinto_HitFM1_v1_rr2_Sum.wav` |
| Congas | `rec-conga-mute` | `Membranophones/Struck Membranophones/Conga/Quinto_HitFM1_v2_rr1_Sum.wav` |
| Congas | `rec-conga-mute` | `Membranophones/Struck Membranophones/Conga/Quinto_HitFM1_v2_rr2_Sum.wav` |
| Congas | `rec-conga-hi` | `Membranophones/Struck Membranophones/Conga/Quinto_HitN_v1_rr1_Sum.wav` |
| Congas | `rec-conga-hi` | `Membranophones/Struck Membranophones/Conga/Quinto_HitN_v1_rr2_Sum.wav` |
| Congas | `rec-conga-hi` | `Membranophones/Struck Membranophones/Conga/Quinto_HitN_v2_rr1_Sum.wav` |
| Congas | `rec-conga-hi` | `Membranophones/Struck Membranophones/Conga/Quinto_HitN_v2_rr2_Sum.wav` |
| Congas | `rec-conga-hi` | `Membranophones/Struck Membranophones/Conga/Quinto_HitN_v3_rr1_Sum.wav` |
| Congas | `rec-conga-hi` | `Membranophones/Struck Membranophones/Conga/Quinto_HitN_v3_rr2_Sum.wav` |
| Congas | `rec-conga-lo` | `Membranophones/Struck Membranophones/Conga/Tumba_HitN_v1_rr1_Sum.wav` |
| Congas | `rec-conga-lo` | `Membranophones/Struck Membranophones/Conga/Tumba_HitN_v1_rr2_Sum.wav` |
| Congas | `rec-conga-lo` | `Membranophones/Struck Membranophones/Conga/Tumba_HitN_v2_rr1_Sum.wav` |
| Congas | `rec-conga-lo` | `Membranophones/Struck Membranophones/Conga/Tumba_HitN_v2_rr2_Sum.wav` |
| Congas | `rec-conga-lo` | `Membranophones/Struck Membranophones/Conga/Tumba_HitN_v3_rr1_Sum.wav` |
| Congas | `rec-conga-lo` | `Membranophones/Struck Membranophones/Conga/Tumba_HitN_v3_rr2_Sum.wav` |
| Congas | `rec-conga-lo` | `Membranophones/Struck Membranophones/Conga/Tumba_HitN_v4_rr1_Sum.wav` |
| Congas | `rec-conga-lo` | `Membranophones/Struck Membranophones/Conga/Tumba_HitN_v4_rr2_Sum.wav` |
| Agogo | `rec-agogo-hi` | `Idiophones/Struck Idiophones/Agogo Bells/Agogo_High_v1_rr1_Mid.wav` |
| Agogo | `rec-agogo-hi` | `Idiophones/Struck Idiophones/Agogo Bells/Agogo_High_v2_rr1_Mid.wav` |
| Agogo | `rec-agogo-hi` | `Idiophones/Struck Idiophones/Agogo Bells/Agogo_High_v3_rr1_Mid.wav` |
| Agogo | `rec-agogo-lo` | `Idiophones/Struck Idiophones/Agogo Bells/Agogo_Low_v1_rr1_Mid.wav` |
| Agogo | `rec-agogo-lo` | `Idiophones/Struck Idiophones/Agogo Bells/Agogo_Low_v2_rr1_Mid.wav` |
| Cabasa | `rec-cabasa` | `Idiophones/Struck Idiophones/Cabasa/Cabasa1_Hit_rr1_Mid.wav` |
| Cabasa | `rec-cabasa` | `Idiophones/Struck Idiophones/Cabasa/Cabasa1_Hit_rr2_Mid.wav` |
| Shakers / maracas | `rec-shaker` | `Idiophones/Struck Idiophones/Shaker, Small/Mid_Shaker_Slap_rr1.wav` |
| Shakers / maracas | `rec-shaker` | `Idiophones/Struck Idiophones/Shaker, Small/Mid_Shaker_Slap_rr2.wav` |
| Shakers / maracas | `rec-shaker-large` | `Idiophones/Struck Idiophones/Shaker, Large/LShaker_Hit_rr1_Mid.wav` |
| Shakers / maracas | `rec-shaker-large` | `Idiophones/Struck Idiophones/Shaker, Large/LShaker_Hit_rr2_Mid.wav` |
| Whistles | `rec-whistle-short` | `Aerophones/Edge-blown Aerophones/Ball Whistle/Main_BallWhistle_Short-001.wav` |
| Whistles | `rec-whistle-long` | `Aerophones/Edge-blown Aerophones/Ball Whistle/Main_BallWhistle_Long-001.wav` |
| Guiro | `rec-guiro-short` | `Idiophones/Struck Idiophones/Guiro/Guiro_Hit_rr1_Mid.wav` |
| Guiro | `rec-guiro-long` | `Idiophones/Struck Idiophones/Guiro/Guiro_Slow_rr2_Mid.wav` |
| Claves | `rec-claves` | `Idiophones/Struck Idiophones/Claves/Claves1_Hit_v1_rr1_Mid.wav` |
| Claves | `rec-claves` | `Idiophones/Struck Idiophones/Claves/Claves1_Hit_v2_rr1_Mid.wav` |
| Claves | `rec-claves` | `Idiophones/Struck Idiophones/Claves/Claves1_Hit_v3_rr1_Mid.wav` |
| Wood blocks | `rec-woodblock-hi` | `Idiophones/Struck Idiophones/Woodblock/wood_click_pp_rr1.wav` |
| Wood blocks | `rec-woodblock-hi` | `Idiophones/Struck Idiophones/Woodblock/wood_click_mp.wav` |
| Wood blocks | `rec-woodblock-hi` | `Idiophones/Struck Idiophones/Woodblock/wood_click_ff.wav` |
| Wood blocks | `rec-woodblock-lo` | `Idiophones/Struck Idiophones/Woodblock/wood_click3_vl1.wav` |
| Wood blocks | `rec-woodblock-lo` | `Idiophones/Struck Idiophones/Woodblock/wood_click3_vl2.wav` |
| Triangles | `rec-triangle-mute` | `Idiophones/Struck Idiophones/Triangles/Triangle1_HitM_v1_rr2_Mid.wav` |
| Triangles | `rec-triangle-open` | `Idiophones/Struck Idiophones/Triangles/Triangle1_Hit_v1_rr1_Mid.wav` |
| Triangles | `rec-triangle-open` | `Idiophones/Struck Idiophones/Triangles/Triangle1_Hit_v2_rr1_Mid.wav` |
| Tambourines | `rec-tambourine` | `Idiophones/Struck Idiophones/Tambourine 1/Tamb1_Hit_v1_rr1_Mid.wav` |
| Tambourines | `rec-tambourine` | `Idiophones/Struck Idiophones/Tambourine 1/Tamb1_Hit_v2_rr1_Mid.wav` |
| Cowbells | `rec-cowbell` | `Idiophones/Struck Idiophones/Cowbells/Cowbell1_Hit_v2_rr1_Mid.wav` |
| Cowbells | `rec-cowbell` | `Idiophones/Struck Idiophones/Cowbells/Cowbell1_Hit_v3_rr1_Mid.wav` |
| Cowbells | `rec-cowbell` | `Idiophones/Struck Idiophones/Cowbells/Cowbell1_Hit_v4_rr1_Mid.wav` |
| Sleigh bells / jingle bells | `rec-sleighbells` | `Idiophones/Struck Idiophones/Sleigh Bells/Sleighbells_Hit_rr1_Mid.wav` |
| Sleigh bells / jingle bells | `rec-sleighbells` | `Idiophones/Struck Idiophones/Sleigh Bells/Sleighbells_Hit_rr2_Mid.wav` |
| Bell tree / mark tree | `rec-mark-tree` | `Idiophones/Struck Idiophones/Mark Trees/Legacy/windchimes_desc1.wav` |
| Vibraslap | `rec-vibraslap` | `Idiophones/Struck Idiophones/Vibraslap/Legacy/vibraslap_rr1.wav` |
| Vibraslap | `rec-vibraslap` | `Idiophones/Struck Idiophones/Vibraslap/Legacy/vibraslap_rr2.wav` |
| Slap | `rec-slapstick` | `Idiophones/Struck Idiophones/Slapstick/slapstick_quiet_rr1.wav` |
| Slap | `rec-slapstick` | `Idiophones/Struck Idiophones/Slapstick/slapstick_quiet_rr2.wav` |
| Slap | `rec-slapstick` | `Idiophones/Struck Idiophones/Slapstick/slapstick_rr1.wav` |
| Slap | `rec-slapstick` | `Idiophones/Struck Idiophones/Slapstick/slapstick_rr2.wav` |
| Cajon | `rec-cajon` | `Idiophones/Struck Idiophones/Cajon/Cajon_hit1_mp_rr1.wav` |
| Cajon | `rec-cajon` | `Idiophones/Struck Idiophones/Cajon/Cajon_hit1_mp_rr2.wav` |
| Cajon | `rec-cajon` | `Idiophones/Struck Idiophones/Cajon/Cajon_hit1_f_rr1.wav` |
| Cajon | `rec-cajon` | `Idiophones/Struck Idiophones/Cajon/Cajon_hit1_f_rr2.wav` |
| Cajon | `rec-cajon` | `Idiophones/Struck Idiophones/Cajon/Cajon_hit1_fff_rr1.wav` |
| Cajon | `rec-cajon` | `Idiophones/Struck Idiophones/Cajon/Cajon_hit1_fff_rr2.wav` |
| Cajon | `rec-cajon-slap` | `Idiophones/Struck Idiophones/Cajon/Cajon_hit3_p_rr1.wav` |
| Cajon | `rec-cajon-slap` | `Idiophones/Struck Idiophones/Cajon/Cajon_hit3_p_rr2.wav` |
| Cajon | `rec-cajon-slap` | `Idiophones/Struck Idiophones/Cajon/Cajon_hit3_mp_rr1.wav` |
| Cajon | `rec-cajon-slap` | `Idiophones/Struck Idiophones/Cajon/Cajon_hit3_mp_rr2.wav` |
| Cajon | `rec-cajon-slap` | `Idiophones/Struck Idiophones/Cajon/Cajon_hit3_f_rr1.wav` |
| Cajon | `rec-cajon-slap` | `Idiophones/Struck Idiophones/Cajon/Cajon_hit3_f_rr2.wav` |
| Hand claps | `rec-hand-clap` | `Idiophones/Struck Idiophones/Claps/SoloClap_vl1.wav` |
| Hand claps | `rec-hand-clap` | `Idiophones/Struck Idiophones/Claps/SoloClap_vl2.wav` |
| Hand claps | `rec-hand-clap` | `Idiophones/Struck Idiophones/Claps/SoloClap_vl3.wav` |
| Hand claps | `rec-hand-clap` | `Idiophones/Struck Idiophones/Claps/SoloClap_vl4.wav` |
| Hand claps (group) | `rec-group-clap` | `Idiophones/Struck Idiophones/Claps/Clap_rr1.wav` |
| Hand claps (group) | `rec-group-clap` | `Idiophones/Struck Idiophones/Claps/Clap_rr2.wav` |
| Hand claps (group) | `rec-group-clap` | `Idiophones/Struck Idiophones/Claps/Clap_rr3.wav` |
