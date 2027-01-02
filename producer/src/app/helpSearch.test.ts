import { describe, expect, it } from 'vitest';
import { HELP } from './helpKb';
import { answerFor, looksLikeQuestion, searchHelp, stem } from './helpSearch';

/**
 * Questions as people type them (written apart from the entries' own "ask"
 * lines: other words, slang, typing slips), and the entry that answers each.
 */
export const QUESTIONS: [string, string][] = [
  ['how do I sidechain the bass', 'sidechain'],
  ['make the kick punchier', 'punchy-kick'],
  ['export to my keyboard', 'export-sty'],
  ['how can i get that pumping sound on my pads', 'sidechain'],
  ['duck the chords under the kick', 'sidechain'],
  ['side chain compression', 'sidechain'],
  ['my drums sound weak', 'punchy-kick'],
  ['snare needs more crack and snap', 'punchy-kick'],
  ['put my beat on the psr sx720', 'export-sty'],
  ['save style for yamaha', 'export-sty'],
  ['how to load my style on usb for the keyboard', 'export-sty'],
  ['bounce the song to mp3', 'export-wav'],
  ['save as wav file', 'export-wav'],
  ['export every part separately', 'export-stems'],
  ['send my beat to fl studio', 'export-midi'],
  ['open my beat in ableton', 'export-midi'],
  ['how do i make a beat from words', 'describe-beat'],
  ['generate a trap beat with ai', 'describe-beat'],
  ['start a house track from a template', 'template'],
  ['start with nothing, blank project', 'new-empty'],
  ['copy the vibe of an mp3 i like', 'from-song'],
  ['analyse a song and make something similar', 'from-song'],
  ['pull the acapella out of a song', 'stems'],
  ['isolate the drums from a track', 'stems'],
  ['write drums and bass automatically', 'generate-parts'],
  ['i like the chords but want a new bass line', 'reroll'],
  ['how do i record my keyboard playing', 'record'],
  ['i played a great riff but wasnt recording', 'capture'],
  ['grab the last thing i played', 'capture'],
  ['save the sound i just heard as audio', 'capture-audio'],
  ['where is the piano roll', 'editor'],
  ['how to delete a note', 'editor'],
  ['my notes are not on the beat', 'quantize'],
  ['qauntize', 'quantize'],
  ['add swing to the hats', 'humanize'],
  ['drums sound too robotic', 'humanize'],
  ['trap hi hat rolls', 'drum-roll'],
  ['repeat a pad while holding it', 'note-repeat'],
  ['sliding 808', 'glide'],
  ['stack a clap on my snare', 'layer-drum'],
  ['strum the chord notes', 'note-tools'],
  ['show the bass notes while editing the kick', 'ghost-notes'],
  ['euclidian rhythm', 'rhythm-generator'],
  ['add a chord progression', 'chord-shapes'],
  ['supersaw chords', 'chord-shapes'],
  ['reverse my pattern steps', 'step-order'],
  ['keep my notes in the minor scale', 'scale-lock'],
  ['arpeggiator on the synth', 'scale-lock'],
  ['four on the floor drummer', 'players'],
  ['bass that follows the kick drum', 'players'],
  ['electric guitar strumming part', 'guitar'],
  ['make main b c and d', 'sections'],
  ['create fills and an ending', 'sections'],
  ['make the section 8 bars long', 'section-length'],
  ['riser and snare roll into the drop', 'buildup'],
  ['arrange the full song', 'song'],
  ['lay out intro build drop outro automatically', 'song-template'],
  ['chain patterns like fl studio', 'clips-view'],
  ['change the bpm', 'tempo'],
  ['swap the synth sound', 'choose-sound'],
  ['make my own synth patch', 'sound-designer'],
  ['chop up a vocal sample', 'sampler'],
  ['make a drum kit from my own samples', 'sampler'],
  ['where can i find drum loops', 'audio-loops'],
  ['add a white noise riser', 'fx-sounds'],
  ['load my soundfont', 'import-sounds'],
  ['record vocals with my mic', 'audio-tracks'],
  ['autotune my voice', 'warp-tune'],
  ['stretch a loop to my tempo', 'warp-tune'],
  ['drag a sung note up like melodyne', 'pitch-edit'],
  ['less vibrato on one note of the lead vocal', 'pitch-edit'],
  ['use a drum replacer on my loop', 'replace-drums'],
  ['swap the kick in my drum recording for an 808', 'replace-drums'],
  ['turn down the volume of the bass', 'mixer'],
  ['pan the hats left', 'mixer'],
  ['how do i use ott', 'ott'],
  ['make my lead sound fatter and louder', 'ott'],
  ['cut the low end on my pad', 'eq'],
  ['my mix sounds muddy', 'eq'],
  ['compress the vocal', 'compressor'],
  ['add distortion to the bass', 'distortion'],
  ['make it sound like an old radio', 'describe-fx'],
  ['dreamy shimmer reverb on the pad', 'describe-fx'],
  ['quick effect knobs', 'one-knob'],
  ['master my song for spotify', 'mastering'],
  ['how loud should my track be in lufs', 'mastering'],
  ['compare my mix to a pro song', 'reference'],
  ['mix my beat for me automatically', 'balance-mix'],
  ['like neutron mix assistant', 'balance-mix'],
  ['freeze a part into audio', 'resample'],
  ['automate a filter sweep', 'automation'],
  ['fade in the pad', 'automation'],
  ['make the shaper pump harder over the build', 'automate-fx'],
  ['sweep the vocoder formant', 'automate-fx'],
  ['solo the bass', 'mute-solo'],
  ['back up all my work', 'backup'],
  ['open a sty file from my keyboard', 'open-file'],
  ['turn a midi file into a style', 'midi-song'],
  ['convert ketron kst', 'ketron'],
  ['print the notes as sheet music', 'sheet'],
  ['make a lead sheet with chords', 'sheet'],
  ['create multi pads', 'multi-pads'],
  ['get back an older version', 'history'],
  ['reuse my song layout as a template', 'save-template'],
  ['perform with intro fill and ending', 'play-live'],
  ['save my voices to registration memory', 'registration'],
  ['my usb keyboard isnt working', 'midi-keyboard'],
  ['sync the tempo to my keyboard with midi clock', 'follow-keyboard'],
  ['map a knob on my controller to the volume', 'midi-learn'],
  ['play chords with one finger', 'smart-chord'],
  ['loop the chords so my left hand is free', 'chord-looper'],
  ['beat repeat and tape stop', 'fx-pads'],
  ['launch clips like ableton session view', 'clip-grid'],
  ['make clips play one after another automatically', 'follow-actions'],
  ['record my live jam as a song', 'jam'],
  ['teach me the chord fingering', 'practice'],
  ['style creator channel page', 'keyboard-screen'],
  ['does it work without internet', 'offline'],
  ['list of hotkeys', 'shortcuts'],
  ['undo my last change', 'undo'],
  ['turn off the click', 'metronome'],
  ['use my styles on my laptop too', 'account'],
  ['sidechian the pad', 'sidechain'],
  ['mastring', 'mastering'],
  ['how do i make an edm drop', 'buildup'],
  ['make the 808 knock harder', 'punchy-kick'],
];

/**
 * Written after the search was finished and never tuned against: how well it
 * does on questions it has not seen (reported in docs/PRODUCER.md).
 */
const HELD_OUT: [string, string][] = [
  ['why does my bass clash with the kick', 'sidechain'],
  ['kick lacks impact', 'punchy-kick'],
  ['get my song onto the yamaha', 'export-sty'],
  ['render an mp3 of the whole thing', 'export-wav'],
  ['i want separate wav files for each instrument', 'export-stems'],
  ['type what kind of beat i want', 'describe-beat'],
  ['remove the vocals from an mp3', 'stems'],
  ['tighten up the timing of my recording', 'quantize'],
  ['make the groove shuffle', 'humanize'],
  ['triplet hat rolls', 'drum-roll'],
  ['pitch glide on the bass', 'glide'],
  ['write a progression in a minor', 'chord-shapes'],
  ['build tension before the chorus drop', 'buildup'],
  ['put sections in order for a full track', 'song'],
  ['pick a different kick sound', 'choose-sound'],
  ['design a wobble bass patch', 'sound-designer'],
  ['slice a breakbeat', 'sampler'],
  ['where are one shots', 'audio-loops'],
  ['sing over my beat', 'audio-tracks'],
  ['make the vocal in tune', 'warp-tune'],
  ['balance the levels of the parts', 'mixer'],
  ['xfer ott on my synth', 'ott'],
  ['too much low end rumble', 'eq'],
  ['crunchy saturated bass', 'distortion'],
  ['telephone effect on the vocal', 'describe-fx'],
  ['make the final mix louder', 'mastering'],
  ['bounce the lead to an audio clip', 'resample'],
  ['volume fade out at the end', 'automation'],
  ['save a .lumbeat copy', 'backup'],
  ['load a midi file from the internet as a style', 'midi-song'],
  ['print a score for the band', 'sheet'],
  ['use the app on stage with my keyboard', 'play-live'],
  ['psr not showing up as midi input', 'midi-keyboard'],
  ['start lumora when i press start on the keyboard', 'follow-keyboard'],
  ['control the reverb with a slider on my keyboard', 'midi-learn'],
  ['easy chord mode for beginners', 'smart-chord'],
  ['stutter effect while playing live', 'fx-pads'],
  ['trigger loops in a grid', 'clip-grid'],
  ['restore yesterdays version', 'history'],
  ['what keys do what', 'shortcuts'],
];

describe('the help assistant', () => {
  it('has an entry for every major feature, each with steps', () => {
    for (const e of HELP) {
      expect(e.steps.length, e.id).toBeGreaterThanOrEqual(1);
      expect(e.steps.length, e.id).toBeLessThanOrEqual(5);
      expect(e.title, e.id).not.toMatch(/colour|favourite|organis|analys/);
    }
    expect(new Set(HELP.map((e) => e.id)).size).toBe(HELP.length);
    expect(HELP.length).toBeGreaterThanOrEqual(70);
  });

  it(`answers ${QUESTIONS.length} questions: top-3 at least 90%, top-1 at least 80%`, () => {
    let top1 = 0;
    let top3 = 0;
    const missed: string[] = [];
    for (const [q, want] of QUESTIONS) {
      expect(
        HELP.some((e) => e.id === want),
        want,
      ).toBe(true);
      const hits = searchHelp(q, 3).map((h) => h.entry.id);
      if (hits[0] === want) top1++;
      if (hits.includes(want)) top3++;
      else missed.push(`${q} → ${hits.join(', ')} (want ${want})`);
    }
    const n = QUESTIONS.length;
    console.log(`help: ${n} questions, top-1 ${((100 * top1) / n).toFixed(1)}%, top-3 ${((100 * top3) / n).toFixed(1)}%`);
    if (missed.length) console.log(missed.join('\n'));
    expect(n).toBeGreaterThanOrEqual(80);
    expect(top3 / n).toBeGreaterThanOrEqual(0.9);
    expect(top1 / n).toBeGreaterThanOrEqual(0.8);
  });

  it(`answers ${HELD_OUT.length} questions it was never tuned on: top-3 at least 80%`, () => {
    let top1 = 0;
    let top3 = 0;
    const missed: string[] = [];
    for (const [q, want] of HELD_OUT) {
      expect(
        HELP.some((e) => e.id === want),
        want,
      ).toBe(true);
      const hits = searchHelp(q, 3).map((h) => h.entry.id);
      if (hits[0] === want) top1++;
      if (hits.includes(want)) top3++;
      else missed.push(`${q} → ${hits.join(', ')} (want ${want})`);
    }
    const n = HELD_OUT.length;
    console.log(`help, held out: ${n} questions, top-1 ${((100 * top1) / n).toFixed(1)}%, top-3 ${((100 * top3) / n).toFixed(1)}%`);
    if (missed.length) console.log(missed.join('\n'));
    expect(top3 / n).toBeGreaterThanOrEqual(0.8);
  });

  it('answers in well under 20 ms a question', () => {
    searchHelp('warm up');
    const t = performance.now();
    for (const [q] of QUESTIONS) searchHelp(q, 3);
    const per = (performance.now() - t) / QUESTIONS.length;
    console.log(`help: ${per.toFixed(3)} ms a question`);
    expect(per).toBeLessThan(20);
  });

  it('tells a question from a command name', () => {
    expect(looksLikeQuestion('how do I sidechain the bass')).toBe(true);
    expect(looksLikeQuestion('make the kick punchier')).toBe(true);
    expect(looksLikeQuestion('ott?')).toBe(true);
    expect(looksLikeQuestion('mixer')).toBe(false);
    expect(looksLikeQuestion('samp')).toBe(false);
    expect(answerFor('mixer')).toBeNull();
    expect(answerFor('how do i sidechain the bass')?.best.entry.id).toBe('sidechain');
  });

  it('shows nothing for a question it knows nothing about', () => {
    expect(answerFor('what is the weather tomorrow in paris')).toBeNull();
    expect(answerFor('zzzz qqqq xxxx')).toBeNull();
  });

  it('cuts words back to their stems', () => {
    expect(stem('punchier')).toBe('punchy');
    expect(stem('ducking')).toBe('duck');
    expect(stem('sounds')).toBe('sound');
    expect(stem('chopped')).toBe('chop');
    expect(stem('bass')).toBe('bass');
  });
});
