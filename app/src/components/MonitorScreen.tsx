import { useLayoutEffect, useRef, type RefObject } from 'react';
import { sections } from '../engine/lyrics';
import type { Show } from '../engine/types/Show';
import type { TextSize } from '../engine/types/TextSize';
import { FLASH_MS, fadeAmount } from '../engine/timing';
import { stageTimer } from '../engine/stageTimer';
import { useNow } from '../engine/useNow';
import { mainCountdown } from '../engine/countdowns';
import { clockTime, hasPlace, zmanimOn } from '../engine/zmanim';
import { PrompterView } from './PrompterView';
import { monitorPesukim } from '../engine/pesukim';
import { monitorVideo } from '../engine/monitorWords';
import './MonitorScreen.css';

const SIZE: Record<TextSize, number> = { s: 0.55, m: 0.75, l: 1, xl: 1.3 };

/**
 * Shrinks everything inside `box` (the words, and a song's or the Pesukim's
 * line under them) together until it all fits. The size chosen by the
 * operator is the largest it may be; long words get smaller instead of
 * running into the clock or off the screen.
 */
function useFitText(box: RefObject<HTMLDivElement | null>, text: HTMLDivElement | null, key: string) {
  useLayoutEffect(() => {
    const b = box.current;
    if (!b || !text) return;
    const fit = () => {
      b.style.setProperty('--fit', '1');
      if (b.clientHeight === 0) return;
      // The height of everything in the box, with its margins.
      const used = () =>
        [...b.children].reduce((h, c) => {
          const st = getComputedStyle(c);
          const el = c as HTMLElement;
          return h + (c === text ? el.scrollHeight : el.offsetHeight) + parseFloat(st.marginTop) + parseFloat(st.marginBottom);
        }, 0);
      // A little room at the edges so the words never touch the dividers.
      const fits = () => used() <= b.clientHeight * 0.92 && text.scrollWidth <= b.clientWidth + 1;
      if (fits()) return;
      let lo = 0.1;
      let hi = 1;
      for (let i = 0; i < 14 && hi - lo > 0.01; i++) {
        const mid = (lo + hi) / 2;
        b.style.setProperty('--fit', String(mid));
        if (fits()) lo = mid;
        else hi = mid;
      }
      b.style.setProperty('--fit', String(lo));
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(fit);
    ro.observe(b);
    return () => ro.disconnect();
  }, [box, text, key]);
}

/**
 * Shrinks the clocks in each group (the strip, the side, or the whole screen
 * when there are no words) together until they fit side by side: three
 * clocks at once (time, overtime, video left) never run into each other.
 */
function useFitTimes(root: RefObject<HTMLDivElement | null>, key: string) {
  useLayoutEffect(() => {
    const r = root.current;
    if (!r) return;
    const fit = () => {
      for (const g of r.querySelectorAll<HTMLElement>('.mscreen__strip, .mscreen__full--idle, .mscreen__side')) {
        g.style.setProperty('--nfit', '1');
        const nums = [...g.querySelectorAll<HTMLElement>('.mscreen__num')];
        if (!nums.length || g.clientWidth === 0) continue;
        const widths = nums.map((n) => n.getBoundingClientRect().width);
        const row = getComputedStyle(g).flexDirection.startsWith('row');
        // Room for the gaps between them and at the edges.
        const need = row ? widths.reduce((a, b) => a + b, 0) : Math.max(...widths);
        const room = g.getBoundingClientRect().width * (row ? 0.92 - 0.04 * nums.length : 0.9);
        if (need > room) g.style.setProperty('--nfit', String(Math.max(0.2, room / need)));
      }
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(fit);
    ro.observe(r);
    return () => ro.disconnect();
  }, [root, key]);
}

/** The stage monitor: large, readable text for the people on stage. */
export function MonitorScreen({ show }: { show: Show }) {
  const sc = show.screens.monitor;
  const m = show.monitor;
  // The countdown on air (or else the first one); none if there is no countdown input.
  const mainId = mainCountdown(show);
  const main = show.sources.find((x) => x.id === mainId)?.kind;
  const c = main?.type === 'countdown' ? main.timer : null;
  const flashing = Date.now() - sc.flashAt < FLASH_MS;
  const now = useNow(flashing, c?.endsAt != null ? 100 : 500);

  const parts = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit', hour12: !m.clock24h }).formatToParts(new Date(now));
  const time = parts
    .filter((x) => x.type !== 'dayPeriod')
    .map((x) => x.value)
    .join('')
    .trim();
  const period = parts.find((x) => x.type === 'dayPeriod')?.value;

  const st = c ? stageTimer(c, m, now) : null;

  // A song on air on the Live Screen: the singers see these words and what comes next.
  const songSrc = show.sources.find((x) => x.id === show.screens.live.program)?.kind;
  const song = (m.showLyrics ?? true) && songSrc?.type === 'lyrics' ? songSrc : null;
  const slides = song ? sections(song.text) : [];
  // Else the 12 Pesukim on air: the word being said, with how it sounds and what it means.
  const pk = song ? null : monitorPesukim(show);
  const said = m.messageOn && m.message;
  const message = said ? m.message : song ? (song.blank ? '—' : (slides[song.current] ?? '')) : pk ? pk.text : null;
  const nextLines = said ? undefined : song ? slides[song.current + (song.blank ? 0 : 1)] : pk?.under || undefined;
  const nextTag = pk && !song && !said ? pk.tag : 'NEXT';
  const msgBox = useRef<HTMLDivElement>(null);
  const msgText = useRef<HTMLDivElement | null>(null);
  useFitText(msgBox, msgText.current, `${message}|${nextLines ?? ''}|${m.textSize}|${m.layout}|${m.showClock}|${m.showTimer}`);
  const dark = Math.max(fadeAmount(sc.blank, sc.blankChangedAt, now, sc.blankFadeMs), fadeAmount(show.panic, show.panicChangedAt, now) * 0.6);
  const flash = now - sc.flashAt < FLASH_MS && Math.floor((now - sc.flashAt) / 300) % 2 === 0;

  const clock = m.showClock && (
    <div className="mscreen__cell mscreen__clock">
      <span className="mscreen__tag">TIME</span>
      <span className="mscreen__num">
        {time}
        {period && <small>{period}</small>}
      </span>
    </div>
  );
  const timer = m.showTimer && c && st && (
    <div className={`mscreen__cell mscreen__timer is-${st.tone}`} data-tone={st.tone}>
      <span className="mscreen__tag">{st.tone === 'paused' ? 'COUNTDOWN · WAITING' : st.tone === 'over' ? 'OVERTIME' : 'TIME LEFT'}</span>
      <span className="mscreen__num">{st.text}</span>
      {st.gone !== null && (
        <span className="mscreen__bar" aria-hidden="true">
          <i style={{ width: `${(st.gone * 100).toFixed(1)}%` }} />
        </span>
      )}
    </div>
  );
  // A video on air on the Live Screen: how long it has left.
  const vid = monitorVideo(show, now);
  const video = vid && (
    <div className={`mscreen__cell mscreen__timer${vid.urgent ? ' is-urgent' : vid.paused ? ' is-paused' : ''}`} data-video-left>
      <span className="mscreen__tag">{vid.tag}</span>
      <span className="mscreen__num">{vid.text}</span>
    </div>
  );
  const screen = useRef<HTMLDivElement>(null);
  useFitTimes(screen, `${m.layout}|${!!message}|${time}${period ?? ''}|${(m.showTimer && st?.text.length) || 0}|${vid?.text.length ?? 0}|${m.showClock}`);
  const msg = (
    <div ref={msgBox} className={`mscreen__msgbox${nextLines ? ' mscreen__msgbox--song' : ''}`}>
      <div ref={msgText} className="mscreen__message" dir="auto" style={{ ['--size' as string]: SIZE[m.textSize], whiteSpace: song ? 'pre-line' : undefined }}>
        {message ?? ''}
      </div>
      {nextLines && (
        <div className="mscreen__next" dir="auto">
          <span className="mscreen__tag">{nextTag}</span>
          {nextLines}
        </div>
      )}
    </div>
  );

  let body;
  if (m.layout === 'full') {
    body = message ? (
      <div className="mscreen__full">
        {msg}
        {(clock || timer || video) && (
          <div className="mscreen__strip">
            {clock}
            {timer}
            {video}
          </div>
        )}
      </div>
    ) : (
      <div className="mscreen__full mscreen__full--idle">
        {clock}
        {timer}
        {video}
      </div>
    );
  } else {
    body = (
      <div className={`mscreen__${m.layout}`}>
        <div className="mscreen__area">{msg}</div>
        {(clock || timer || video) && (
          <div className="mscreen__side">
            {clock}
            {timer}
            {video}
          </div>
        )}
      </div>
    );
  }

  // Before Shabbos and Yom Tov: the last hour before candle lighting.
  const place = show.event.place;
  const candles = hasPlace(place) && place.warnMonitor ? zmanimOn(now, place).candles : null;
  const toCandles = candles === null ? null : candles - now;
  const shabbos =
    toCandles !== null && toCandles > -15 * 60_000 && toCandles <= 3_600_000 ? (
      <div className={`mscreen__shabbos${toCandles <= 10 * 60_000 ? ' is-urgent' : ''}`}>
        {toCandles > 0 ? `Candle lighting in ${Math.ceil(toCandles / 60_000)} min · ${clockTime(candles)}` : `Candle lighting was at ${clockTime(candles)}`}
      </div>
    ) : null;

  // The teleprompter takes the whole monitor (the Shabbos band and blanking still show).
  if (m.prompter?.on) body = <PrompterView p={m.prompter} />;

  return (
    <div ref={screen} className={`mscreen${flash ? ' mscreen--flash' : ''}${shabbos ? ' mscreen--shabbos' : ''}`} data-monitor>
      {shabbos}
      {body}
      {dark > 0 && <div className="mscreen__dark" style={{ opacity: dark }} />}
    </div>
  );
}
