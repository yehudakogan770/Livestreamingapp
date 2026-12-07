import { useContext, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { EngineClient } from '../engine/client';
import type { BrowserInput } from '../engine/types/BrowserInput';
import { browserInfo, pageSpot, servedUrl, type BrowserInfo } from '../engine/browser';
import { ScreenMouse } from '../engine/outputMouse';
import { keyInput, mouseInput, pageAt, wheelInput, type PageInput } from '../engine/pageInput';

const fill: CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%' };

/** Where this window gets web page frames from (null until known). */
export function useBrowserInfo(client: EngineClient) {
  const [info, setInfo] = useState<{ port: number | null; captured: boolean } | null>(null);
  useEffect(() => {
    let alive = true;
    void browserInfo(() => client.browserInfo()).then((i) => alive && setInfo(i));
    return () => {
      alive = false;
    };
  }, [client]);
  return info;
}

/**
 * A web page input. In Lumora on Windows the page lives in its own window and
 * arrives here as a live picture; otherwise the page is shown directly
 * (sites that refuse to be shown inside another page stay blank then).
 */
export function BrowserView({
  id,
  page,
  client,
  fit,
  thumb = false,
  audience = false,
  clickable = false,
}: {
  id: string;
  page: BrowserInput;
  client: EngineClient;
  fit: 'cover' | 'contain';
  thumb?: boolean;
  audience?: boolean;
  /** Clicks and scrolling on the picture go to the page (the web page card). */
  clickable?: boolean;
}) {
  const info = useBrowserInfo(client);
  // On a screen with "Show the mouse on the screens" on, the page's buttons can be pressed there.
  const onScreen = useContext(ScreenMouse);
  const blank = page.url === 'https://';
  if (!info || blank) return <div style={{ ...fill, background: audience ? 'transparent' : '#121212' }} data-kind="browser" />;
  if (info.captured && info.port) {
    const picture = <FramePicture info={info} id={id} fit={fit} kind="browser" />;
    if (page.viewOnly || !(clickable || (audience && onScreen))) return picture;
    // In the web page card: the real mouse and keyboard, straight to the page.
    if (clickable) return <PageControl id={id} page={page} client={client} picture={picture} />;
    const at = (e: { currentTarget: Element; clientX: number; clientY: number }) =>
      pageSpot(e.currentTarget.getBoundingClientRect(), page.width, page.height, fit, e.clientX, e.clientY);
    const send = (spot: { x: number; y: number } | null, scroll: number) => {
      if (spot) void client.browserPointer(id, spot.x, spot.y, scroll).catch(() => {});
    };
    return (
      <div
        style={fill}
        data-page-clicks
        onClick={(e) => {
          e.stopPropagation();
          send(at(e), 0);
        }}
        onDoubleClick={(e) => e.stopPropagation()}
        onWheel={(e) => send(at(e), e.deltaY)}
      >
        {picture}
      </div>
    );
  }
  if (thumb) {
    const host = page.url.replace(/^[a-z]+:\/\//i, '').split('/')[0];
    return (
      <div
        style={{ ...fill, background: '#121212', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#ababab', fontSize: 11, padding: 6 }}
        data-kind="browser"
      >
        {host}
      </div>
    );
  }
  return <PageFrame page={page} />;
}

/**
 * The page's picture as the page itself: the mouse (hover, click, double- and
 * right-click, drag, wheel) and, once clicked, the keyboard go to the page as
 * real input. Clicking anywhere else gives the keyboard back to Lumora.
 */
function PageControl({ id, page, client, picture }: { id: string; page: BrowserInput; client: EngineClient; picture: React.ReactNode }) {
  const box = useRef<HTMLDivElement | null>(null);
  const [typing, setTyping] = useState(false);
  // Moves go at most once a frame, the newest one.
  const move = useRef<PageInput | null>(null);
  const frame = useRef(0);
  const send = (input: PageInput) => void client.browserInput(id, input).catch(() => {});
  const at = (e: { clientX: number; clientY: number }, clamp: boolean) =>
    box.current ? pageAt(box.current.getBoundingClientRect(), page.width, page.height, e.clientX, e.clientY, clamp) : null;
  const flush = () => {
    frame.current = 0;
    if (move.current) send(move.current);
    move.current = null;
  };
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // The wheel scrolls the page, never Lumora's window (a passive listener can't stop that).
    const wheel = (e: WheelEvent) => {
      const spot = at(e, false);
      if (!spot) return;
      e.preventDefault();
      send(wheelInput(spot, e));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', wheel);
      cancelAnimationFrame(frame.current);
    };
  });
  return (
    <div
      ref={box}
      style={{ ...fill, outline: 'none', cursor: 'default' }}
      tabIndex={0}
      role="application"
      aria-label="The web page: click to use it with the mouse and keyboard"
      data-page-clicks
      data-page-typing={typing || undefined}
      onFocus={() => setTyping(true)}
      onBlur={() => setTyping(false)}
      onPointerDown={(e) => {
        e.stopPropagation();
        const spot = at(e, false);
        if (!spot) return;
        e.currentTarget.focus();
        e.currentTarget.setPointerCapture(e.pointerId);
        flush();
        send(mouseInput('pressed', spot, { ...e, detail: e.detail }));
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        const spot = at(e, true);
        if (!spot) return;
        flush();
        send(mouseInput('released', spot, { ...e, detail: e.detail }));
      }}
      onPointerMove={(e) => {
        const spot = at(e, e.buttons !== 0);
        if (!spot) return;
        move.current = mouseInput('moved', spot, { ...e, detail: 0 });
        if (!frame.current) frame.current = requestAnimationFrame(flush);
      }}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        const input = keyInput('down', e);
        if (!input) return;
        // Every key is the page's while it has the keyboard (Esc too, and Tab moves within the page).
        e.preventDefault();
        e.stopPropagation();
        send(input);
      }}
      onKeyUp={(e) => {
        const input = keyInput('up', e);
        if (!input) return;
        e.preventDefault();
        e.stopPropagation();
        send(input);
      }}
    >
      {picture}
    </div>
  );
}

/** Live pictures served by the app (web pages, stream inputs). */
export function FramePicture({ info, id, fit, kind }: { info: BrowserInfo; id: string; fit: 'cover' | 'contain'; kind: string }) {
  return <img src={servedUrl(info, `stream/${encodeURIComponent(id)}`) ?? ''} alt="" draggable={false} style={{ ...fill, objectFit: fit }} data-kind={kind} />;
}

/** A stream input (SRT, RTMP, RTSP, HLS…): black until its pictures arrive. */
export function StreamView({
  id,
  client,
  fit,
  audience = false,
  note = 'Streams show in the Lumora app',
}: {
  id: string;
  client: EngineClient;
  fit: 'cover' | 'contain';
  audience?: boolean;
  note?: string;
}) {
  const info = useBrowserInfo(client);
  return (
    <div style={{ ...fill, background: audience ? 'transparent' : '#000' }} data-kind="stream">
      {info?.port ? (
        <FramePicture info={info} id={id} fit={fit} kind="stream" />
      ) : (
        !audience &&
        info && <span style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: '#909090', fontSize: 12 }}>{note}</span>
      )}
    </div>
  );
}

/** The page itself, at its size and zoom, scaled to fill the box. */
function PageFrame({ page }: { page: BrowserInput }) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    if (!box) return;
    const fit = () => setScale(Math.min(box.clientWidth / page.width, box.clientHeight / page.height) || 1);
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  }, [box, page.width, page.height]);
  const z = page.zoom / 100;
  return (
    <div ref={setBox} style={{ ...fill, overflow: 'hidden', background: page.transparent ? 'transparent' : '#fff' }} data-kind="browser">
      <iframe
        key={page.reload}
        src={page.url}
        title="Web page"
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
        style={{
          position: 'absolute',
          left: '50%',
          top: '50%',
          width: page.width / z,
          height: page.height / z,
          border: 0,
          background: 'transparent',
          transform: `translate(-50%, -50%) scale(${scale * z})`,
          pointerEvents: page.viewOnly ? 'none' : undefined,
        }}
      />
    </div>
  );
}
