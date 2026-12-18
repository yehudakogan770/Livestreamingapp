// The Multi Pad maker: the style's four pads, as on the keyboard. Each pad
// is made from bars of a part or from a loop of the library, plays once or
// over and over (Repeat), follows the left hand's chord or not (Chord
// Match), with its own sound and volume. Press a pad to hear it (it starts
// on the next beat while the style plays). A bank saved on the keyboard
// (.pad) opens here; once Lumora has read one of the player's own banks it
// saves pads for that keyboard the same way.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { PAD_COUNT, SECTIONS, barTicks, type MultiPad, type MultiPadBank, type SectionId, type Style } from '../model';
import { change, getState, toast, useApp } from '../store/state';
import { hasPads, padFromLoop, padFromPart, padLengthText, padsOf, patchPad, setPad, MAX_PAD_BARS } from '../app/multiPad';
import { pads } from '../play/pads';
import { preloadVoices } from '../audio/needed';
import { keyboardVoiceId, VOICE_KINDS } from '../audio/keyboardVoice';
import { download, soundFor, soundMatch } from '../app/files';
import { PadFormatError, readPadBank, writePadBank } from '../formats/multipad';
import { forgetPadLayout, learnPadLayout, learnedPadLayout, onPadLayout } from '../store/padLayout';
import type { SoundMatch } from '../formats/midi';
import type { Loop, LoopType } from '../library/loops/loopCatalog';
import { Dialog } from './Dialog';
import { SoundPicker, soundName } from './SoundPicker';
import { sectionName } from './sectionNames';
import * as I from './icons';
import './multiPads.css';

/** Re-render while pads start and stop. */
function usePadsPlaying(): string {
  return useSyncExternalStore(
    (l) => pads.subscribe(l),
    () => pads.playing().join(),
  );
}

function useLearned() {
  return useSyncExternalStore(onPadLayout, learnedPadLayout);
}

function setBank(fn: (b: MultiPadBank) => MultiPadBank, merge?: string) {
  change((s) => {
    const before = padsOf(s);
    const after = fn(before);
    return after === before ? s : { ...s, pads: after };
  }, merge);
}

/** The kind of sound a voice read from a file is (only for Lumora's nearest sound when no keyboard plays it). */
function kindFor(m: SoundMatch, drums: boolean): (typeof VOICE_KINDS)[number] {
  if (drums) return 'Drum kits';
  const families: (typeof VOICE_KINDS)[number][] = [
    'Piano',
    'Bells',
    'Organ',
    'Guitar',
    'Bass',
    'Strings',
    'Strings',
    'Brass',
    'Woodwind',
    'Woodwind',
    'Synth lead',
    'Pad',
    'FX',
    'World',
    'Percussion',
    'FX',
  ];
  return families[Math.floor(m.program / 8)] ?? 'Keys';
}

/** A pad's sound from a keyboard file: that keyboard voice (exact on the keyboard), or Lumora's nearest when the file names none. */
function voiceFor(m: SoundMatch | null, drums: boolean): string {
  if (m) return keyboardVoiceId({ ...m, kind: kindFor(m, drums) });
  return soundFor({ program: 0, msb: drums ? 127 : 0, lsb: 0 }, drums);
}

/** Press pad `i` of the style's bank (the Play live pads and this maker). */
export function pressPad(i: number) {
  const s = getState().style;
  const pad = s ? padsOf(s).pads[i] : null;
  void pads.press(i, pad ?? null);
}

export function MultiPads({ onClose }: { onClose: () => void }) {
  const { style } = useApp();
  usePadsPlaying();
  const learned = useLearned();
  const [making, setMaking] = useState<number | null>(null);
  const [picking, setPicking] = useState<number | null>(null);
  const bank = style ? padsOf(style) : null;
  const voices = bank ? bank.pads.map((p) => p?.voice ?? '').join(' ') : '';
  useEffect(() => {
    if (voices.trim()) preloadVoices(voices.split(' ').filter(Boolean));
  }, [voices]);

  if (!style || !bank) return null;
  const full = hasPads(bank);

  const open = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.pad';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      try {
        const name = f.name.replace(/\.[^.]*$/, '').replace(/\.[A-Z]\d{3}$/i, '') || 'Pads';
        const res = readPadBank(new Uint8Array(await f.arrayBuffer()), name.slice(0, 40), voiceFor);
        pads.stopAll();
        change((s) => ({ ...s, pads: res.bank }));
        if (res.layout) {
          learnPadLayout(res.layout, f.name);
          toast(`“${name}” opened. Lumora now saves pads the way your keyboard does.`);
        } else toast(`“${name}” opened. ${res.notLearned ?? ''}`.trim());
      } catch (err) {
        toast(err instanceof PadFormatError ? err.message : 'This file could not be read.');
      }
    };
    input.click();
  };

  const save = () => {
    const l = learnedPadLayout();
    if (!l || !full) return;
    const bytes = writePadBank(bank, l.layout, soundMatch);
    const file = (bank.name || style.name || 'Pads').replace(/[^\w \-]+/g, '').trim() || 'Pads';
    download(bytes, `${file}.pad`);
    toast('Saved. Copy it to a USB stick and open it under Multi Pad on the keyboard.');
  };

  return (
    <Dialog label="Multi Pads" onClose={onClose} className="dialog mpad">
      <div className="mpad__head">
        <h2>Multi Pads</h2>
        <input
          className="input mpad__name"
          value={bank.name}
          aria-label="Bank name"
          maxLength={40}
          onChange={(e) => setBank((b) => ({ ...b, name: e.target.value }), 'pad-bank-name')}
          onKeyDown={(e) => e.stopPropagation()}
        />
        <span className="bar__grow" />
        <button className="btn" onClick={() => pads.stopAll()} disabled={!pads.playing().length}>
          <I.Stop />
          Stop pads
        </button>
        <button className="btn btn--icon btn--ghost" onClick={onClose} aria-label="Close" title="Close">
          <I.Close />
        </button>
      </div>

      <div className="mpad__grid">
        {Array.from({ length: PAD_COUNT }, (_, i) => (
          <PadCard
            key={i}
            i={i}
            pad={bank.pads[i] ?? null}
            beatsPerBar={style.beatsPerBar}
            making={making === i}
            onMake={() => setMaking(making === i ? null : i)}
            onSound={() => setPicking(i)}
          />
        ))}
      </div>

      {making !== null && <MakeFrom style={style} index={making} onDone={() => setMaking(null)} />}

      <div className="mpad__foot">
        <button className="btn" onClick={open}>
          Open a pad bank (.pad)…
        </button>
        <button className="btn btn--primary" onClick={save} disabled={!learned || !full}>
          <I.Download />
          Save for the keyboard (.pad)
        </button>
        <span className="hint mpad__hint">
          {learned
            ? `Saved the way your keyboard saves pads (learned from ${learned.from}).`
            : 'To save pads for your keyboard, open one pad bank saved on it first: Lumora learns how your keyboard saves them.'}
        </span>
        {learned && (
          <button className="btn btn--small btn--ghost" onClick={forgetPadLayout} title="Forget how the keyboard saves pads">
            Forget
          </button>
        )}
        <span className="bar__grow" />
        <button className="btn" onClick={onClose}>
          Done
        </button>
      </div>

      {picking !== null && bank.pads[picking] && (
        <SoundPicker
          value={bank.pads[picking]!.voice}
          drums={bank.pads[picking]!.follow === 'fixed'}
          onPick={(id) => setBank((b) => patchPad(b, picking, { voice: id }))}
          onClose={() => setPicking(null)}
        />
      )}
    </Dialog>
  );
}

function PadCard({
  i,
  pad,
  beatsPerBar,
  making,
  onMake,
  onSound,
}: {
  i: number;
  pad: MultiPad | null;
  beatsPerBar: number;
  making: boolean;
  onMake: () => void;
  onSound: () => void;
}) {
  const playing = pads.isPlaying(i);
  const set = (patch: Partial<MultiPad>, merge?: string) => setBank((b) => patchPad(b, i, patch), merge);
  return (
    <div className="mpad__card" data-empty={!pad || undefined} data-making={making || undefined}>
      <button
        className="mpad__pad"
        aria-pressed={playing}
        disabled={!pad}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          pressPad(i);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            pressPad(i);
          }
        }}
      >
        <span className="mpad__num">Pad {i + 1}</span>
        <span className="mpad__pname">{pad ? pad.name : 'Empty'}</span>
        <span className="mpad__meta">{pad ? `${padLengthText(pad, beatsPerBar)} · ${pad.repeat ? 'Repeat' : 'Once'}${pad.chordMatch ? ' · Chord match' : ''}` : 'Make it from a part or a loop'}</span>
      </button>
      {pad && (
        <>
          <input
            className="input mpad__rename"
            value={pad.name}
            maxLength={40}
            aria-label={`Pad ${i + 1} name`}
            onChange={(e) => set({ name: e.target.value }, `pad-name-${i}`)}
            onKeyDown={(e) => e.stopPropagation()}
          />
          <button className="btn btn--small mpad__sound" onClick={onSound} title="Choose the pad's sound">
            {soundName(pad.voice)}
          </button>
          <div className="mpad__row">
            <div className="seg" role="radiogroup" aria-label={`Pad ${i + 1} plays`}>
              <button className="seg__btn" role="radio" aria-checked={!pad.repeat} onClick={() => set({ repeat: false })}>
                Once
              </button>
              <button className="seg__btn" role="radio" aria-checked={pad.repeat} onClick={() => set({ repeat: true })}>
                Repeat
              </button>
            </div>
            <label className="mpad__check" title={pad.follow === 'fixed' ? 'A drum pad plays as written' : 'Its notes follow the chord the left hand plays'}>
              <input type="checkbox" checked={pad.chordMatch} disabled={pad.follow === 'fixed'} onChange={(e) => set({ chordMatch: e.target.checked })} />
              <span>Chord match</span>
            </label>
          </div>
          <input
            className="mpad__vol"
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={pad.volume}
            aria-label={`Pad ${i + 1} volume`}
            onChange={(e) => set({ volume: Number(e.target.value) }, `pad-vol-${i}`)}
          />
        </>
      )}
      <div className="mpad__row">
        <button className="btn btn--small" aria-pressed={making} onClick={onMake}>
          {pad ? 'Make again…' : 'Make…'}
        </button>
        {pad && (
          <button
            className="btn btn--small btn--ghost"
            onClick={() => {
              pads.stop(i);
              setBank((b) => setPad(b, i, null));
            }}
          >
            Clear
          </button>
        )}
      </div>
    </div>
  );
}

/** Choosing what pad `index` is made from: bars of a part, or a loop. */
function MakeFrom({ style, index, onDone }: { style: Style; index: number; onDone: () => void }) {
  const [tab, setTab] = useState<'part' | 'loop'>('part');
  const put = (pad: MultiPad | null) => {
    if (!pad) {
      toast('There are no notes there.');
      return;
    }
    pads.stop(index);
    setBank((b) => setPad(b, index, pad));
    toast(`Pad ${index + 1}: ${pad.name}. Press it to hear it.`);
    onDone();
  };
  return (
    <section className="mpad__make" aria-label={`Make pad ${index + 1}`}>
      <div className="mpad__mhead">
        <strong>Pad {index + 1} from</strong>
        <div className="seg" role="radiogroup" aria-label="Make it from">
          <button className="seg__btn" role="radio" aria-checked={tab === 'part'} onClick={() => setTab('part')}>
            A part
          </button>
          <button className="seg__btn" role="radio" aria-checked={tab === 'loop'} onClick={() => setTab('loop')}>
            A loop
          </button>
        </div>
        <span className="bar__grow" />
        <button className="btn btn--small btn--ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
      {tab === 'part' ? <FromPart style={style} index={index} onPut={put} /> : <FromLoop onPut={put} />}
    </section>
  );
}

function FromPart({ style, index, onPut }: { style: Style; index: number; onPut: (p: MultiPad | null) => void }) {
  const sections = SECTIONS.filter((id) => style.sections[id]);
  const [section, setSection] = useState<SectionId | null>(() => {
    const ui = getState().ui.section;
    return style.sections[ui] ? ui : (sections[0] ?? null);
  });
  const sec = section ? style.sections[section] : undefined;
  const withNotes = style.tracks.filter((t) => (sec?.notes[t.id]?.length ?? 0) > 0);
  const [track, setTrack] = useState<string>(() => {
    const ui = getState().ui.track;
    return ui && withNotes.some((t) => t.id === ui) ? ui : (withNotes[index % Math.max(1, withNotes.length)]?.id ?? '');
  });
  const chosen = withNotes.find((t) => t.id === track) ?? withNotes[0];
  const [from, setFrom] = useState(0);
  const [bars, setBars] = useState(1);
  const total = sec?.bars ?? 1;
  const maxBars = Math.min(MAX_PAD_BARS, total - Math.min(from, total - 1), Math.floor((MAX_PAD_BARS * 4 * 480) / barTicks(style)));
  if (!sections.length) return <p className="hint">Make a section with notes first.</p>;
  return (
    <div className="mpad__from">
      <label className="field">
        <span>Section</span>
        <select className="input" value={section ?? ''} onChange={(e) => (setSection(e.target.value as SectionId), setFrom(0))}>
          {sections.map((id) => (
            <option key={id} value={id}>
              {sectionName(id)}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Part</span>
        <select className="input" value={chosen?.id ?? ''} disabled={!withNotes.length} onChange={(e) => setTrack(e.target.value)}>
          {withNotes.length ? (
            withNotes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))
          ) : (
            <option value="">No part has notes here</option>
          )}
        </select>
      </label>
      <label className="field">
        <span>From bar</span>
        <select className="input" value={Math.min(from, total - 1)} onChange={(e) => setFrom(Number(e.target.value))}>
          {Array.from({ length: total }, (_, b) => (
            <option key={b} value={b}>
              {b + 1}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Bars</span>
        <select className="input" value={Math.min(bars, maxBars)} onChange={(e) => setBars(Number(e.target.value))}>
          {[1, 2, 4, 8, 16]
            .filter((n) => n <= maxBars)
            .map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
        </select>
      </label>
      <button
        className="btn btn--primary"
        disabled={!chosen || !section}
        onClick={() => onPut(chosen && section ? padFromPart(style, { section, track: chosen.id, fromBar: from, bars: Math.min(bars, maxBars) }) : null)}
      >
        Put on pad {index + 1}
      </button>
    </div>
  );
}

function FromLoop({ onPut }: { onPut: (p: MultiPad) => void }) {
  const [lib, setLib] = useState<typeof import('../library/loops/loopCatalog') | null>(null);
  const [type, setType] = useState<LoopType | ''>('');
  const [q, setQ] = useState('');
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    void import('../library/loops/loopCatalog').then((m) => live && setLib(m));
    return () => {
      live = false;
    };
  }, []);
  if (!lib) return <p className="hint">Loading the loops…</p>;
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const loops: Loop[] = lib
    .allLoops()
    .filter((l) => (!type || l.type === type) && words.every((w) => `${l.name} ${lib.GENRE_NAMES[l.genre]} ${l.tags.join(' ')}`.toLowerCase().includes(w)))
    .slice(0, 200);
  return (
    <div className="mpad__loops">
      <div className="mpad__from">
        <label className="field">
          <span>Kind</span>
          <select className="input" value={type} onChange={(e) => setType(e.target.value as LoopType | '')}>
            <option value="">Every kind</option>
            {lib.LOOP_TYPES.map((t) => (
              <option key={t} value={t}>
                {lib.LOOP_TYPE_NAMES[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="field mpad__search">
          <span>Search</span>
          <input className="input" value={q} placeholder="house, arp, 808…" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
        </label>
      </div>
      <div className="mpad__list" ref={list} role="list">
        {loops.map((l) => (
          <div key={l.id} className="mpad__loop" role="listitem">
            <span className="mpad__lname">{l.name}</span>
            <span className="hint">
              {lib.GENRE_NAMES[l.genre]} · {l.bars} bar{l.bars === 1 ? '' : 's'} · {lib.keyShort(l.key)}
            </span>
            <button className="btn btn--small" onClick={() => onPut(padFromLoop(l))}>
              Use
            </button>
          </div>
        ))}
        {!loops.length && <p className="hint">No loop matches.</p>}
      </div>
    </div>
  );
}

/** Play live's pads: the four pads of the style and Stop (Make opens the maker). */
export function LivePads({ style, onMake }: { style: Style; onMake: () => void }) {
  usePadsPlaying();
  const bank = padsOf(style);
  return (
    <div className="lc__pads">
      <div className="lc__row lc__grid" role="group" aria-label="Multi Pads">
        {Array.from({ length: PAD_COUNT }, (_, i) => {
          const pad = bank.pads[i];
          return (
            <button
              key={i}
              className="btn lc__btn lc__w3 lc__pad"
              data-empty={!pad || undefined}
              disabled={!pad}
              aria-pressed={pads.isPlaying(i)}
              title={pad ? `${pad.name}: ${pad.repeat ? 'repeats until pressed again' : 'plays once'}${pad.chordMatch ? ', follows the chord' : ''}` : `Pad ${i + 1}: empty`}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                pressPad(i);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  pressPad(i);
                }
              }}
            >
              <span className="lc__padname">{pad ? pad.name : `Pad ${i + 1}`}</span>
            </button>
          );
        })}
        <button className="btn lc__btn lc__w6" onClick={() => pads.stopAll()} disabled={!pads.playing().length}>
          Stop pads
        </button>
        <button className="btn lc__btn lc__w6" onClick={onMake}>
          {hasPads(bank) ? 'Edit pads…' : 'Make pads…'}
        </button>
      </div>
    </div>
  );
}
