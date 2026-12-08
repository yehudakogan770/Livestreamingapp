# Lumora EDM sounds: where they come from

Most of the EDM pack (every melodic sound, the kicks, snares, hi-hats and most effects) is designed by
Lumora in `producer/tools/make-edm.py`, which renders it from scratch; nothing in it comes from another
product's samples or presets.

The recorded parts below are all released into the **public domain under CC0 1.0** (no rights reserved,
no attribution required, redistribution and commercial use allowed). They are credited here anyway, with
thanks. The script downloads them itself from the commits named here.

CC0 1.0 Universal: https://creativecommons.org/publicdomain/zero/1.0/
("The person who associated a work with this deed has dedicated the work to the public domain by waiving
all of his or her rights to the work worldwide under copyright law, including all related and neighboring
rights, to the extent allowed by law. You can copy, modify, distribute and perform the work, even for
commercial purposes, all without asking permission.")

## Versilian Community Sample Library (VCSL), by Versilian Studios (Sam Gossner)

Repository: https://github.com/sgossner/VCSL (commit `c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e`),
license file `LICENSE`: CC0 1.0 Universal.

| Used for | File |
|---|---|
| Clap layers (EDM clap, trap clap, big clap, snare + clap) | `Idiophones/Struck Idiophones/Claps/Clap_rr1.wav`, `Clap_rr2.wav`, `Clap_rr3.wav`, `Clap_rr5.wav` |
| Shakers (keys 70, 82) | `Idiophones/Struck Idiophones/Shaker, Large/LShaker_Hit_rr1_Mid.wav`, `LShaker_Hit_rr2_Mid.wav` |
| Crash 2 (key 57), layer of the reverse cymbal | `Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_hit_fff1.wav` |
| Cymbal swell inside the risers | `Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_cresc_7.5s.wav`, `susCymb1_cresc_1.5s.wav` |

## Stargate DAW sample pack

Repository: https://github.com/stargatedaw/stargate-sample-pack (commit
`dbfd6ec52d4ed53b60bdbea5fc6adf295127c027`), license file `LICENSE`: CC0 1.0 Universal ("a properly open
source, crowd sourced, free, royalty-free, attribution-free sample pack").

| Used for | File (under `stargate-sample-pack/`) | Original author / source |
|---|---|---|
| Crash (key 49), the impact's crash, the reverse cymbal | `freesound/drums/cymbal/crash/104210__minorr__crash-paiste-pst5-17-left-ff.wav` | minorr, https://freesound.org/s/104210/ (CC0) |
| Rimshot, EDM kit (key 37) | `freesound/drums/rimshot/455640__uberproduktion__fd808a-rimshot.wav` | uberproduktion, https://freesound.org/s/455640/ (CC0) |
| Rimshot, trap kit (key 37) | `freesound/drums/rimshot/511382__pjhedman__se1-rim.wav` | pjhedman, https://freesound.org/s/511382/ (CC0) |
| Snare texture layer (EDM snare) | `sgossner/VCSL/Membranophones/Snare Drum, Modern 3/Snare4_HitSN_v5_rr1_Mid.wav` | Versilian Studios, VCSL (CC0) |
| Toms (keys 41-50) | `fugue-state-audio/drums/toms/x0xproc1-lotom.wav`, `x0xproc1-midtom.wav`, `x0xproc1-hitom.wav` | Fugue State Audio, "completely free, public domain sounds" |
| Cowbell (key 56) | `fugue-state-audio/drums/percussion/x0xproc2-cowbell.wav` | Fugue State Audio (public domain) |
| Claves (key 75) | `fugue-state-audio/drums/percussion/x0xproc2-claves.wav` | Fugue State Audio (public domain) |
| Ride (key 51) | `fugue-state-audio/drums/cymbals/x0xproc1-ride.wav` | Fugue State Audio (public domain) |

The pack's `freesound/README.md`: "Samples scraped from freesound.org. All of the provided samples are
licensed under the Creative Commons Zero public domain license."

## Not included

- The "nah" vocal chop and the "Hey!" / "Yeah" shouts (keys 91, 92): no recording under a license that
  allows redistribution in the app was found, and a synthesized voice was not good enough to ship.
- Scratch (key 89) is not part of this pack.
