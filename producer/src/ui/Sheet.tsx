// Sheet music: any part of a section, or a part (or just the chords) through
// the whole song, as notation on a page, with a cursor that follows the
// music while it plays. Printed (or saved as a PDF from the print window) in
// pages, or saved as MusicXML for notation programs.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { PPQ, SECTIONS, type SectionId, type Style } from '../model';
import { useApp, getState, toast } from '../store/state';
import { transport } from '../play/transport';
import { download, fileName } from '../app/files';
import { CHORDS_ONLY, isDrumPart, sheetFor, sheetParts, type SheetScope } from '../app/sheetSource';
import type { StaffChoice } from '../theory/sheet';
import { sheetToMusicXml } from '../formats/musicxml';
import { cursorAt, drawPages, drawSheet, type Drawn } from './sheetDraw';
import { useRequest } from '../app/requests';
import { Dialog } from './Dialog';
import { stopAll } from './TopBar';
import { sectionName } from './sectionNames';
import * as I from './icons';
import './sheet.css';

const SETTINGS_KEY = 'lumora.producer.sheet';

interface Settings {
  staff: StaffChoice;
  grid: number;
}

function readSettings(): Settings {
  const d: Settings = { staff: 'auto', grid: 0 };
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null') as Partial<Settings> | null;
    if (!raw || typeof raw !== 'object') return d;
    return {
      staff: raw.staff === 'treble' || raw.staff === 'bass' || raw.staff === 'grand' ? raw.staff : 'auto',
      grid: [0, PPQ, PPQ / 2, PPQ / 4, PPQ / 8].includes(raw.grid as number) ? (raw.grid as number) : 0,
    };
  } catch {
    return d;
  }
}

function saveSettings(s: Settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // Not remembered: the same choices hold until the page closes.
  }
}

const GRID_NAMES: [number, string][] = [
  [0, 'Auto'],
  [PPQ, '1/4'],
  [PPQ / 2, '1/8'],
  [PPQ / 4, '1/16'],
  [PPQ / 8, '1/32'],
];

/** The part a sheet opens on: the chosen part when it has notes, else the first melodic part with notes. */
function firstPart(style: Style, scope: SheetScope): string {
  const has = (id: string) =>
    scope.kind === 'song' ? Object.values(style.sections).some((s) => (s?.notes[id]?.length ?? 0) > 0) : (style.sections[scope.section]?.notes[id]?.length ?? 0) > 0;
  const chosen = getState().ui.track;
  if (chosen && has(chosen)) return chosen;
  const order = ['phrase1', 'phrase2', 'chord1', 'pad', 'chord2', 'bass', 'rhythm2', 'rhythm1'];
  for (const p of order) {
    const t = style.tracks.find((x) => x.part === p && has(x.id));
    if (t) return t.id;
  }
  return scope.kind === 'song' ? CHORDS_ONLY : (style.tracks[0]?.id ?? CHORDS_ONLY);
}

/** The container's width, kept up to date. */
function useWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setW(Math.floor(el.clientWidth));
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

function usePlaying(): boolean {
  return useSyncExternalStore(
    (l) => transport.subscribe(l),
    () => transport.isPlaying(),
  );
}

/** Prints pages of SVG from a frame of their own (the browser's print window can also save a PDF). */
function printPages(pages: string[], title: string) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  if (!doc || !win) {
    frame.remove();
    toast('Printing is not available here.');
    return;
  }
  const safe = title.replace(/[<>&"]/g, '');
  doc.open();
  doc.write(
    `<!doctype html><html><head><meta charset="utf-8"><title>${safe}</title><style>@page{margin:0.5in}html,body{margin:0;background:#fff}.page{width:690px;height:930px;overflow:hidden;break-after:page;page-break-after:always}.page:last-child{break-after:auto;page-break-after:auto}svg{display:block}</style></head><body>${pages
      .map((p) => `<div class="page">${p}</div>`)
      .join('')}</body></html>`,
  );
  doc.close();
  const done = () => setTimeout(() => frame.remove(), 1000);
  win.addEventListener('afterprint', done, { once: true });
  setTimeout(() => {
    try {
      win.focus();
      win.print();
    } finally {
      // Some browsers never send afterprint; the frame goes in a minute anyway.
      setTimeout(() => frame.remove(), 60_000);
    }
  }, 50);
}

export function SheetMusic({ onClose, section: startSection }: { onClose: () => void; section?: SectionId }) {
  const { style, ui } = useApp();
  const sections = style ? SECTIONS.filter((id) => style.sections[id]) : [];
  const [scopeKey, setScopeKey] = useState<string>(() => {
    if (startSection && style?.sections[startSection]) return startSection;
    if (style?.song?.length && ui.view === 'song') return 'song';
    return style?.sections[ui.section] ? ui.section : (sections[0] ?? 'song');
  });
  const scope: SheetScope = scopeKey === 'song' ? { kind: 'song' } : { kind: 'section', section: scopeKey as SectionId };
  const [part, setPart] = useState<string>(() => (style ? firstPart(style, scope) : CHORDS_ONLY));
  const [settings, setSettings] = useState<Settings>(readSettings);
  const set = (patch: Partial<Settings>) =>
    setSettings((s) => {
      const next = { ...s, ...patch };
      saveSettings(next);
      return next;
    });
  const paperBox = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const width = useWidth(paperBox);
  const playing = usePlaying();

  const parts = style ? sheetParts(style, scope) : [];
  const partOk = part === CHORDS_ONLY ? scope.kind === 'song' : parts.some((p) => p.id === part);
  const shownPart = partOk ? part : style ? firstPart(style, scope) : CHORDS_ONLY;
  const drums = !!style && shownPart !== CHORDS_ONLY && isDrumPart(style, shownPart);

  const data = useMemo(
    () => (style ? sheetFor(style, { scope, part: shownPart, staff: settings.staff, grid: settings.grid }) : null),
    // The scope object is made each render; its key is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [style, scopeKey, shownPart, settings.staff, settings.grid],
  );
  const space = Math.max(7, Math.min(10, width / 96));
  const drawn: Drawn | null = useMemo(
    () => (data && width > 120 ? drawSheet(data.sheet, { width, space, title: data.title, subtitle: data.subtitle, tempo: style?.tempo }) : null),
    [data, width, space, style?.tempo],
  );
  const empty = !!data && shownPart !== CHORDS_ONLY && !data.sheet.bars.some((b) => b.staves.some((s) => s.voices.some((v) => v.events.some((e) => e.heads.length))));

  // The cursor follows the music: the section shown while it plays, or the song.
  useEffect(() => {
    if (!drawn || !data) return;
    let raf = 0;
    let lastSystem = -1;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const el = cursor.current;
      if (!el) return;
      const p = transport.position();
      let at: number | null = null;
      if (p.state === 'playing') {
        if (scope.kind === 'song' && transport.isSong() && p.songTick !== undefined) at = p.songTick;
        else if (scope.kind === 'section' && !transport.isSong() && p.section === scope.section) at = p.tick;
      }
      const c = at === null ? null : cursorAt(drawn, at, data.barTicks);
      if (!c) {
        el.style.display = 'none';
        lastSystem = -1;
        return;
      }
      el.style.display = 'block';
      el.style.transform = `translate(${c.x.toFixed(1)}px, ${(c.system.top + c.system.staffTop - space * 1.2).toFixed(1)}px)`;
      el.style.height = `${(c.system.staffBottom - c.system.staffTop + space * 2.4).toFixed(1)}px`;
      // Turn the page with the music: keep the playing line in view.
      const index = drawn.systems.indexOf(c.system);
      const sc = scroller.current;
      if (sc && index !== lastSystem) {
        lastSystem = index;
        const top = c.system.top + (paperBox.current?.offsetTop ?? 0) + ((paperBox.current?.parentElement as HTMLElement | null)?.offsetTop ?? 0);
        if (top < sc.scrollTop || top + c.system.height > sc.scrollTop + sc.clientHeight) sc.scrollTo({ top: Math.max(0, top - 24), behavior: 'smooth' });
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawn, data, scopeKey, space]);

  const play = (fromBar = 0) => {
    if (!style) return;
    if (transport.isPlaying()) {
      stopAll();
      return;
    }
    if (scope.kind === 'song') void transport.playSong(fromBar);
    else {
      transport.loopOne = true;
      void transport.play(scope.section);
    }
  };

  const print = () => {
    if (!data || !style) return;
    printPages(drawPages(data.sheet, { width: 690, space: 6.4, pageHeight: 930, title: data.title, subtitle: data.subtitle, tempo: style.tempo }), data.title);
  };
  const saveXml = () => {
    if (!data || !style) return;
    const partName = shownPart === CHORDS_ONLY ? 'Chords' : (parts.find((p) => p.id === shownPart)?.name ?? 'Part');
    const xml = sheetToMusicXml(data.sheet, { title: data.title, part: partName, tempo: style.tempo });
    download(new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml' }), fileName(style, ` (${partName}).musicxml`), 'application/vnd.recordare.musicxml+xml');
  };
  useRequest('sheet:print', print);
  useRequest('sheet:musicxml', saveXml);

  // A click on a bar of the song plays from that bar.
  const clickPaper = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!drawn || scope.kind !== 'song') return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const sys = drawn.systems.find((s) => y >= s.top && y < s.top + s.height);
    const bar = sys?.bars.find((b) => x >= b.x0 && x < b.x1);
    if (!bar) return;
    if (transport.isPlaying()) stopAll();
    void transport.playSong(bar.index);
  };

  if (!style) return null;
  return (
    <Dialog label="Sheet music" onClose={onClose} className="dialog sheetdlg">
      <div className="sheetdlg__head">
        <h2>Sheet music</h2>
        <span className="hint sheetdlg__sub">{style.name}</span>
        <span className="bar__grow" />
        <button className="btn btn--icon btn--ghost" onClick={onClose} aria-label="Close" title="Close">
          <I.Close />
        </button>
      </div>
      <div className="sheetdlg__tools">
        <label className="field">
          <span>Show</span>
          <select className="input" aria-label="Show" value={scopeKey} onChange={(e) => setScopeKey(e.target.value)}>
            <option value="song">The whole song</option>
            {sections.map((id) => (
              <option key={id} value={id}>
                {sectionName(id)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Part</span>
          <select className="input" aria-label="Part" value={shownPart} onChange={(e) => setPart(e.target.value)}>
            {scope.kind === 'song' && <option value={CHORDS_ONLY}>Chords only (lead sheet)</option>}
            {parts.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Staff</span>
          <select
            className="input"
            aria-label="Staff"
            value={drums ? 'drums' : shownPart === CHORDS_ONLY ? 'treble' : settings.staff}
            disabled={drums || shownPart === CHORDS_ONLY}
            onChange={(e) => set({ staff: e.target.value as StaffChoice })}
          >
            {drums ? (
              <option value="drums">Drum staff</option>
            ) : (
              <>
                <option value="auto">Auto</option>
                <option value="treble">Treble</option>
                <option value="bass">Bass</option>
                <option value="grand">Grand staff</option>
              </>
            )}
          </select>
        </label>
        <label className="field">
          <span>Quantize</span>
          <select className="input" aria-label="Quantize" value={settings.grid} disabled={shownPart === CHORDS_ONLY} onChange={(e) => set({ grid: Number(e.target.value) })}>
            {GRID_NAMES.map(([g, n]) => (
              <option key={g} value={g}>
                {g === 0 && data && shownPart !== CHORDS_ONLY ? `Auto (${GRID_NAMES.find(([x]) => x === data.sheet.grid)?.[1] ?? '1/16'})` : n}
              </option>
            ))}
          </select>
        </label>
        <span className="bar__grow" />
        <button
          className="btn sheetdlg__play"
          onClick={() => play(0)}
          aria-label={playing ? 'Stop' : 'Play'}
          title={scope.kind === 'song' ? 'Play the song (click a bar to play from it)' : 'Play this section'}
        >
          {playing ? <I.Stop /> : <I.Play />} <span className="sheetdlg__long">{playing ? 'Stop' : 'Play'}</span>
        </button>
        <button className="btn" onClick={print} disabled={!data} title="Print the sheet music or save it as a PDF">
          <span className="sheetdlg__long">Print or save </span>PDF…
        </button>
        <button className="btn" onClick={saveXml} disabled={!data}>
          <I.Download /> MusicXML
        </button>
      </div>
      {empty && <p className="hint sheetdlg__note">This part has no notes {scope.kind === 'song' ? 'in the song' : 'in this section'} yet.</p>}
      <div className="sheetdlg__scroll" ref={scroller}>
        <div className="sheetdlg__paper">
          <div className="sheetdlg__page" ref={paperBox} data-click={scope.kind === 'song' || undefined} onClick={clickPaper}>
            {drawn && <div className="sheetdlg__svg" dangerouslySetInnerHTML={{ __html: drawn.svg }} />}
            <div className="sheetdlg__cursor" ref={cursor} aria-hidden="true" />
          </div>
        </div>
      </div>
    </Dialog>
  );
}
