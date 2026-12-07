// @ts-check
// Lumora Remote: the phone and tablet page. Served by the app itself
// (src-tauri/src/remote.rs), with no build step, so it is plain JavaScript;
// the types come from the engine's generated TypeScript and are checked by
// `npm run typecheck`.

/** @typedef {import('../../app/src/engine/types/Show').Show} Show */
/** @typedef {import('../../app/src/engine/types/Source').Source} Source */
/** @typedef {import('../../app/src/engine/types/Action').Action} Action */
/** @typedef {import('../../app/src/engine/types/Countdown').Countdown} Countdown */
/** @typedef {import('../../app/src/engine/types/Pasuk').Pasuk} Pasuk */
/** @typedef {'live' | 'back'} SwitchScreen */

(() => {
  const PIN_KEY = 'lumora.remote.pin';
  const SOUND_EXT = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'wma', 'opus'];

  /** @type {string} */
  let pin = read(PIN_KEY) ?? '';
  /** @type {Show | null} */
  let show = null;
  /** The computer's clock minus ours, so countdowns match the screens. */
  let offset = 0;
  /** @type {SwitchScreen} */
  let screen = 'live';
  let showAll = false;
  /** @type {EventSource | null} */
  let events = null;

  const now = () => Date.now() + offset;

  /** @param {string} id */
  function $(id) {
    const el = document.getElementById(id);
    if (!el) throw new Error(`missing #${id}`);
    return el;
  }

  /** @param {string} key */
  function read(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  /** @param {string} key @param {string} value */
  function write(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* private browsing: the PIN is asked again next time */
    }
  }

  /** @type {WeakMap<Element, string>} */
  const drawn = new WeakMap();
  /**
   * Put new markup in only when it changed: a button isn't swapped for a copy
   * of itself (a tap landing on it then would be lost, and the page jumps).
   * @param {Element} el @param {string} html
   */
  function setHtml(el, html) {
    if (drawn.get(el) === html) return false;
    drawn.set(el, html);
    el.innerHTML = html;
    return true;
  }

  /** @param {string} text */
  function esc(text) {
    return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  }

  // ---------------------------------------------------------------- talking to the computer

  /** @param {string} path @param {RequestInit} [init] */
  function call(path, init = {}) {
    return fetch(path, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        'X-Lumora-Pin': pin,
        ...init.headers,
      },
    });
  }

  /** @param {Record<string, unknown>} err */
  function describe(err) {
    switch (err.code) {
      case 'nothingInPreview':
        return 'Nothing is in Next yet. Tap an input first.';
      case 'soundOnly':
        return 'That input is sound only, so it can’t go on a screen.';
      case 'unknownSource':
        return 'That input was just removed on the computer.';
      case 'monitorIsTextOnly':
        return 'The Monitor shows text only.';
      case 'notFromRemote':
        return 'That can only be done on the computer.';
      case 'wrongPin':
        return 'The PIN was changed on the computer.';
      case 'tooManyTries':
        return 'Too many wrong PINs from this phone. Wait a few minutes, then try again.';
      case 'invalidValue':
        return `${err.field}: ${err.reason}`;
      default:
        return 'The computer did not accept that.';
    }
  }

  /** Ask the engine to do something. @param {Action} action */
  async function send(action) {
    try {
      const res = await call('/api/action', {
        method: 'POST',
        body: JSON.stringify(action),
      });
      if (res.ok) return;
      const err = await res.json().catch(() => ({}));
      if (res.status === 401 || res.status === 429) return needPin(describe(err));
      toast(describe(err));
    } catch {
      toast('Could not reach the computer. Check the Wi-Fi.');
    }
  }

  /** @param {string} [message] */
  function needPin(message = '') {
    events?.close();
    events = null;
    $('app').hidden = true;
    $('login').hidden = false;
    $('login-error').textContent = message;
    /** @type {HTMLInputElement} */ ($('pin')).value = '';
  }

  async function login() {
    try {
      const res = await call('/api/check', { method: 'POST' });
      if (res.status === 401) return needPin(pin ? 'That PIN is not right. Look at the computer: Settings → Phone remote.' : '');
      if (res.status === 429) return needPin('Too many wrong PINs from this phone. Wait a few minutes, then try again.');
      if (!res.ok) return needPin('The computer did not answer. Try again.');
    } catch {
      return needPin('Could not reach the computer. Is the phone on the same Wi-Fi?');
    }
    write(PIN_KEY, pin);
    $('login').hidden = true;
    $('app').hidden = false;
    connect();
  }

  function connect() {
    events?.close();
    const es = new EventSource(`/api/events?pin=${encodeURIComponent(pin)}`);
    events = es;
    es.addEventListener('show', (e) => {
      const data = JSON.parse(/** @type {MessageEvent} */ (e).data);
      offset = data.now - Date.now();
      show = data.snapshot.show;
      online(true);
      later();
    });
    es.addEventListener('ping', (e) => {
      offset = JSON.parse(/** @type {MessageEvent} */ (e).data).now - Date.now();
      online(true);
    });
    es.onerror = () => {
      online(false);
      // The browser tries again by itself; find out if the PIN changed meanwhile.
      void call('/api/check', { method: 'POST' })
        .then((res) => res.status === 401 && needPin('The PIN was changed on the computer. Type the new one.'))
        .catch(() => {});
    };
  }

  /** @param {boolean} ok */
  function online(ok) {
    $('conn').classList.toggle('conn--ok', ok);
    $('offline').hidden = ok;
  }

  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let toastTimer;
  /** @param {string} text */
  function toast(text) {
    const el = $('toast');
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.hidden = true), 4000);
  }

  // ---------------------------------------------------------------- reading the show

  /** @param {string | null} id */
  function source(id) {
    return show?.sources.find((s) => s.id === id) ?? null;
  }

  /** Heard, never shown (microphones, music files). @param {Source} s */
  function soundOnly(s) {
    if (s.kind.type === 'microphone') return true;
    if (s.kind.type !== 'video') return false;
    const path = s.kind.path.split('#').pop() ?? '';
    return SOUND_EXT.includes(path.split('.').pop()?.toLowerCase() ?? '');
  }

  /** Stage visuals scene names, fetched once: [music type][scene] → name. @type {string[][]} */
  let sceneNames = [];
  fetch('banks.json')
    .then((r) => r.json())
    .then((/** @type {{ banks: { name: string, scenes: [string][] }[] }} */ lib) => {
      sceneNames = lib.banks.map((b) => b.scenes.map((s) => `${b.name} · ${s[0]}`));
      if (show) render();
    })
    .catch(() => undefined);
  /** @type {number[]} */
  let taps = [];

  /** @param {string | null} id */
  function kindOf(id) {
    return source(id)?.kind.type ?? null;
  }

  /** A 12 Pesukim input's data. @param {string | null} id */
  function pesukimOf(id) {
    const k = source(id)?.kind;
    return k?.type === 'pesukim' ? k : null;
  }

  /**
   * The 12 Pesukim the buttons work on here (mirrors pesukimTarget): in Next,
   * else on air, else the Pesukim bar (an overlay) over this screen.
   * @returns {{ id: string, where: 'ON AIR' | 'NEXT', channel?: number } | null}
   */
  function pesTarget() {
    const sc = show?.screens[screen];
    if (!show || !sc) return null;
    if (sc.preview !== sc.program && pesukimOf(sc.preview)) return { id: /** @type {string} */ (sc.preview), where: 'NEXT' };
    if (pesukimOf(sc.program)) return { id: /** @type {string} */ (sc.program), where: 'ON AIR' };
    const channel = show.overlays.findIndex((o) => o.sourceId && pesukimOf(o.sourceId) && o.screens.includes(screen) && (o.on || o.inNext));
    const o = show.overlays[channel];
    return o?.sourceId ? { id: o.sourceId, where: o.on ? 'ON AIR' : 'NEXT', channel } : null;
  }

  /** The children saying a pasuk with a name typed (mirrors pesukim.ts kidsOf). @param {Pasuk | undefined} p */
  function kidsOf(p) {
    if (!p) return [];
    return [{ name: p.child, school: p.school ?? '' }, ...(p.more ?? [])].map((k) => ({ name: k.name.trim(), school: k.school.trim() })).filter((k) => k.name);
  }
  /** "Mendel", "Mendel and Chaya", "Mendel, Chaya and Levi". @param {Pasuk | undefined} p */
  function namesOf(p) {
    const n = kidsOf(p).map((k) => k.name);
    return n.length < 2 ? (n[0] ?? '') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
  }
  /** Their schools, each once. @param {Pasuk | undefined} p */
  function schoolsOf(p) {
    return [
      ...new Set(
        kidsOf(p)
          .map((k) => k.school)
          .filter(Boolean),
      ),
    ].join(' · ');
  }

  /** The words shown one at a time (a hyphen joins two). @param {string} text */
  function wordsOf(text) {
    return text
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w.replace(/-/g, ' '));
  }

  /** @param {string | null} id */
  function timerOf(id) {
    const k = source(id)?.kind;
    return k?.type === 'countdown' ? k.timer : null;
  }

  /** The countdown that matters most (mirrors Show::main_countdown). */
  function mainCountdown() {
    if (!show) return null;
    for (const sc of /** @type {const} */ (['live', 'back'])) if (timerOf(show.screens[sc].program)) return show.screens[sc].program;
    const cds = show.sources.filter((s) => s.kind.type === 'countdown');
    const running = cds.find((s) => s.kind.type === 'countdown' && s.kind.timer.endsAt !== null);
    return (running ?? cds[0])?.id ?? null;
  }

  /** The countdown the buttons work on: in Next, else on air, else the main one (like the computer). */
  function countdownTarget() {
    if (!show) return null;
    const sc = show.screens[screen];
    if (sc.preview !== sc.program && timerOf(sc.preview)) return { id: /** @type {string} */ (sc.preview), where: 'NEXT' };
    if (timerOf(sc.program)) return { id: /** @type {string} */ (sc.program), where: 'ON AIR' };
    const id = mainCountdown();
    return id ? { id, where: '' } : null;
  }

  /** @param {Countdown} c */
  function remaining(c) {
    return c.endsAt !== null ? Math.max(0, c.endsAt - now()) : c.remainingMs;
  }

  /** @param {number} ms */
  function clockText(ms) {
    const total = Math.ceil(Math.max(0, ms) / 1000);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = String(total % 60).padStart(2, '0');
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
  }

  // ---------------------------------------------------------------- drawing

  /** The input tapped into Next, until the computer shows it there (or a second passes). @type {{ id: string | null, screen: string, until: number } | null} */
  let tapped = null;

  /** Many changes a second (a transition, a running clock) draw once a frame. */
  let drawing = 0;
  function later() {
    if (!drawing) drawing = requestAnimationFrame(() => ((drawing = 0), render()));
  }

  function render() {
    if (!show) return;
    $('event').textContent = show.event.name || 'Lumora';
    $('panic').hidden = show.panic;
    $('panic-banner').hidden = !show.panic;
    renderScreens(show);
    refreshAirPicture();
    renderTimer();
    renderStage(show);
  }

  /** @param {Show} show */
  function renderScreens(show) {
    for (const b of document.querySelectorAll('[data-screen]')) b.classList.toggle('seg__btn--on', /** @type {HTMLElement} */ (b).dataset.screen === screen);
    const sc = show.screens[screen];
    const follows = screen === 'back' && show.backFollowsLive;
    $('follows').hidden = !follows;
    setHtml($('follows'), follows ? 'The Back Screen is following the Live Screen. Taking something here stops that.' : '');
    $('next-name').textContent = source(sc.preview)?.name ?? '—';
    $('air-name').textContent = (source(sc.program)?.name ?? '—') + (sc.blank ? ' (blank)' : '');
    $('blank').classList.toggle('btn--on', sc.blank);
    $('blank').textContent = sc.blank ? 'UNBLANK' : 'BLANK';
    /** @type {HTMLButtonElement} */ ($('take')).disabled = !sc.preview || sc.preview === sc.program;
    /** @type {HTMLButtonElement} */ ($('cut')).disabled = !sc.preview || sc.preview === sc.program;

    // The video on air can be played and paused from here.
    const air = source(sc.program);
    $('media').hidden = air?.kind.type !== 'video';
    if (air?.kind.type === 'video') {
      $('media-name').textContent = air.name;
      const playing = air.kind.playback.playing;
      $('media-play').hidden = playing;
      $('media-pause').hidden = !playing;
    }

    // Run of show: what is running, and NEXT CUE.
    const run = show.run;
    $('cues').hidden = run.cues.length === 0;
    if (run.cues.length) {
      const cur = run.current !== null ? run.cues[run.current] : null;
      const next = run.cues[run.current === null ? 0 : run.current + 1];
      $('cues-text').textContent =
        `${cur ? `Now: ${cur.name}` : run.running ? 'Show started' : 'Run of show'}${next ? ` · next: ${next.name}` : ' · last cue'}`;
      /** @type {HTMLButtonElement} */ ($('cues-next')).disabled = !next;
    }

    // Overlay buttons 1 – 4 (only channels with something in them).
    setHtml(
      $('ovs'),
      show.overlays
        .map((o, ch) => {
          const name = source(o.sourceId)?.name;
          if (!name) return '';
          return `<button type="button" class="btn${o.on ? ' is-on' : ''}" data-overlay="${ch}"><b>${ch + 1}</b>${esc(name)}</button>`;
        })
        .join(''),
    );

    // A slideshow on air (or in Next) here: next / back.
    const sliId = kindOf(sc.program) === 'slideshow' ? sc.program : kindOf(sc.preview) === 'slideshow' ? sc.preview : null;
    const sli = source(sliId)?.kind;
    $('sli').hidden = sli?.type !== 'slideshow';
    if (sli?.type === 'slideshow') {
      $('sli-tag').textContent = sliId === sc.program ? 'ON AIR' : 'NEXT';
      $('sli-tag').className = sliId === sc.program ? 'tag tag--air' : 'tag tag--next';
      $('sli-where').textContent = `Slide ${Math.min(sli.current + 1, sli.slides.length)} of ${sli.slides.length}`;
    }

    // Stage visuals on air (or in Next) here: next scene, tempo, flash.
    const visId = kindOf(sc.program) === 'visuals' ? sc.program : kindOf(sc.preview) === 'visuals' ? sc.preview : null;
    $('vis').hidden = !visId;
    if (visId) {
      const v = show.visuals;
      $('vis-tag').textContent = visId === sc.program ? 'ON AIR' : 'NEXT';
      $('vis-tag').className = visId === sc.program ? 'tag tag--air' : 'tag tag--next';
      $('vis-where').textContent = `${sceneNames[v.scene.bank]?.[v.scene.scene] ?? `Scene ${v.scene.scene + 1}`} · ${Math.round(v.bpm)} BPM`;
      $('vis-black').classList.toggle('is-on', v.blackout);
      setHtml($('vis-looks'), v.looks.map((l, i) => (l ? `<button type="button" class="btn" data-look="${i}">Look ${i + 1}</button>` : '')).join(''));
    }

    // A web page on air (or in Next) here: its picture to tap, scroll, back, reload.
    const webId = webTarget();
    const web = source(webId);
    $('web').hidden = web?.kind.type !== 'browser';
    if (web?.kind.type === 'browser') {
      $('web-tag').textContent = webId === sc.program ? 'ON AIR' : 'NEXT';
      $('web-tag').className = webId === sc.program ? 'tag tag--air' : 'tag tag--next';
      $('web-name').textContent = web.name;
      $('web-note').hidden = !web.kind.viewOnly;
      $('web-keys').hidden = web.kind.viewOnly;
    }
    refreshWebPicture();

    // The 12 Pesukim, when on air (or in Next) here: one big button for the next word.
    const pt = pesTarget();
    const pes = pesukimOf(pt?.id ?? null);
    $('pes').hidden = !pes;
    if (pes && pt) {
      const pl = pes.place;
      const words = wordsOf(pes.pesukim[pl.pasuk]?.text ?? '');
      // Words said together ("Add next word"): shown together; Next moves past them.
      const added = pl.added || 0;
      const atEnd = !pl.intro && pl.word + added >= words.length - 1;
      // As on the computer: up to 3 more words, not on the name, the whole pasuk or hidden words.
      /** @type {HTMLButtonElement} */ ($('pes-add')).disabled =
        !!pes.between || pl.intro || pl.whole || pl.blank || added >= 3 || pl.word + added + 1 >= words.length;
      $('pes-tag').textContent = pt.where;
      $('pes-tag').className = pt.where === 'ON AIR' ? 'tag tag--air' : 'tag tag--next';
      // As a bar over the picture: turn the bar on and off here too.
      $('pes-bar').hidden = pt.channel === undefined;
      $('pes-bar').textContent = pt.where === 'ON AIR' ? 'Bar off' : 'Bar on';
      const child = namesOf(pes.pesukim[pl.pasuk]);
      const school = schoolsOf(pes.pesukim[pl.pasuk]);
      $('pes-where').textContent = `Pasuk ${pl.pasuk + 1} of 12${child ? ` · ${child}` : ''}${school ? ` · ${school}` : ''}`;
      $('pes-now').textContent = pl.blank
        ? '(words hidden)'
        : pl.whole
          ? words.join(' ')
          : pl.intro
            ? child || '—'
            : words.slice(pl.word, pl.word + 1 + added).join(' ') || '—';
      $('pes-next').textContent =
        `Next: ${atEnd ? (pl.pasuk < 11 ? `(pasuk ${pl.pasuk + 2})` : '(the end)') : pl.intro ? words[0] : words[pl.word + 1 + added]}`;
      // Each pasuk: the names, then its video, then its words.
      const introVideo = pl.intro && !!pes.pesukim[pl.pasuk]?.videoBefore;
      $('pes-go').textContent = pes.between
        ? 'Skip video ›'
        : introVideo
          ? 'Play the video ›'
          : pl.intro
            ? 'First word ›'
            : atEnd && pl.pasuk < 11
              ? 'Next pasuk ›'
              : 'Next word ›';
      if (introVideo) $('pes-next').textContent = 'Next: the video, then the first word';
      if (pes.between) $('pes-now').textContent = 'Video playing. The words come back when it ends.';
      $('pes-whole').classList.toggle('btn--on', pl.whole);
    }

    // Presets and their buttons.
    $('presets').hidden = show.presets.length === 0;
    const pick = /** @type {HTMLSelectElement} */ ($('preset-pick'));
    setHtml(
      pick,
      '<option value="">— No preset —</option>' +
        show.presets.map((p) => `<option value="${esc(p.id)}">${esc(p.category ? `${p.category}: ${p.name}` : p.name)}</option>`).join(''),
    );
    pick.value = show.activePreset ?? '';
    const active = show.presets.find((p) => p.id === show.activePreset) ?? null;
    setHtml(
      $('preset-buttons'),
      (active?.buttons ?? []).map((b, i) => `<button type="button" class="btn btn--preset" data-button="${i}">${esc(b.name)}</button>`).join(''),
    );
    const running = show.running[0];
    $('running').hidden = !running;
    $('running-name').textContent = running ? `Running “${running.name}”…` : '';

    // Inputs (only the preset's while one is picked, like on the computer).
    const only = !showAll && active && active.sources.length > 0 && active.screen === screen ? active.sources : null;
    $('show-all-wrap').hidden = !(active && active.sources.length > 0 && active.screen === screen);
    const list = show.sources.filter((s) => !soundOnly(s) && (!only || only.includes(s.id)));
    // The input just tapped stays marked while the computer catches up.
    if (tapped && (sc.preview === tapped.id || Date.now() > tapped.until)) tapped = null;
    const nextId = tapped && tapped.screen === screen ? tapped.id : sc.preview;
    const inputsChanged = setHtml(
      $('inputs'),
      list
        .map((s) => {
          const cls = s.id === sc.program ? 'tile tile--air' : s.id === nextId ? 'tile tile--next' : 'tile';
          const sw = s.kind.type === 'color' ? ` style="--swatch:${esc(s.kind.color)}"` : '';
          return `<button type="button" class="${cls}" data-source="${esc(s.id)}"${sw}><span class="tile__kind">${kindLabel(s)}</span>${esc(s.name)}</button>`;
        })
        .join('') || '<div class="note">No inputs yet. Add them on the computer.</div>',
    );
    // Each input's small picture (kept between redraws, so they don't flicker).
    if (inputsChanged)
      for (const tile of $('inputs').querySelectorAll('[data-source]')) {
        const id = /** @type {HTMLElement} */ (tile).dataset.source ?? '';
        tile.prepend(tilePic(id));
      }
  }

  /** The parts of the remote a phone can leave out (Customize). */
  const PARTS = /** @type {const} */ ([
    ['pic', 'Picture of the screen'],
    ['switch', 'TAKE, CUT and BLANK'],
    ['inputs', 'Inputs'],
    ['presets', 'Presets and their buttons'],
    ['ovs', 'Overlay buttons'],
    ['cues', 'Run of show (NEXT CUE)'],
    ['media', 'Play / pause the video on air'],
    ['sli', 'Slideshow (next slide)'],
    ['web', 'Web page (tap, scroll, reload)'],
    ['pes', '12 Pesukim'],
    ['cdq', 'Countdown on the Screens tab'],
    ['vis', 'Stage visuals'],
    ['panic', 'PANIC button'],
    ['timer', 'Countdown tab'],
    ['stage', 'Stage tab (monitor messages)'],
    ['slides', 'Slides tab (speaker clicker)'],
  ]);
  const PARTS_KEY = 'lumora.remote.hide';

  /** @returns {string[]} */
  function hiddenParts() {
    try {
      const v = JSON.parse(read(PARTS_KEY) ?? '[]');
      return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
    } catch {
      return [];
    }
  }

  /** Hide the parts left out on this phone; a left-out tab that was open goes back to Screens. */
  function applyParts() {
    const off = new Set(hiddenParts());
    for (const el of document.querySelectorAll('[data-part]')) el.classList.toggle('is-off', off.has(/** @type {HTMLElement} */ (el).dataset.part ?? ''));
    for (const box of document.querySelectorAll('[data-pick]'))
      /** @type {HTMLInputElement} */ (box).checked = !off.has(/** @type {HTMLElement} */ (box).dataset.pick ?? '');
    const open = document.querySelector('.tabs__btn--on');
    if (open?.classList.contains('is-off')) /** @type {HTMLElement | null} */ (document.querySelector('[data-tab="screens"]'))?.click();
  }

  /** @type {Map<string, { img: HTMLImageElement, loading: boolean }>} */
  const tilePics = new Map();
  /** An input's picture element (made once). @param {string} id */
  function tilePic(id) {
    let p = tilePics.get(id);
    if (!p) {
      const img = document.createElement('img');
      img.className = 'tile__pic';
      img.alt = '';
      const entry = { img, loading: false };
      img.addEventListener('load', () => {
        entry.loading = false;
        img.classList.add('is-ready');
      });
      img.addEventListener('error', () => (entry.loading = false));
      tilePics.set(id, (p = entry));
    }
    return p.img;
  }
  /** Keep the inputs' pictures fresh (about every second and a half) while they can be seen. */
  function refreshTilePics() {
    const box = $('inputs');
    if (document.hidden || $('app').hidden || $('tab-screens').hidden || box.classList.contains('is-off') || !pin) return;
    const ids = new Set([...box.querySelectorAll('[data-source]')].map((t) => /** @type {HTMLElement} */ (t).dataset.source ?? ''));
    for (const [id, p] of tilePics) {
      if (!ids.has(id)) {
        tilePics.delete(id);
        continue;
      }
      if (p.loading) continue;
      p.loading = true;
      p.img.src = `/api/picture?id=${encodeURIComponent(id)}&pin=${encodeURIComponent(pin)}&t=${Date.now()}`;
    }
  }

  /** The screen whose picture shows now, and whether a picture is on its way. */
  let airShown = '';
  let airLoading = false;
  /** No picture yet: ask again a moment later, not at once. */
  let airWaitUntil = 0;
  /** When the picture showing now was asked for (the next is asked for about ten times a second). */
  let airAskedAt = 0;
  /** Keep the controlled screen's on-air picture fresh (several times a second) while it can be seen. */
  /** Each new picture loads here first, then is drawn over the last one (never a blank moment between them). */
  const airLoader = new Image();
  airLoader.decoding = 'async';
  function refreshAirPicture() {
    const pic = $('air-pic');
    if (airShown !== screen) {
      airShown = screen;
      pic.classList.remove('is-ready');
      $('air-wait').hidden = false;
    }
    const seen = !document.hidden && !$('app').hidden && !$('tab-screens').hidden && !$('air-box').classList.contains('is-off');
    if (!seen || airLoading || !pin || Date.now() < airWaitUntil) return;
    airLoading = true;
    airAskedAt = Date.now();
    airLoader.src = `/api/picture?id=${encodeURIComponent(`program/${screen}`)}&pin=${encodeURIComponent(pin)}&t=${Date.now()}`;
  }

  /** The web page input on air (or else in Next) on the screen controlled here. */
  function webTarget() {
    const sc = show?.screens[screen];
    if (!sc) return null;
    return kindOf(sc.program) === 'browser' ? sc.program : kindOf(sc.preview) === 'browser' ? sc.preview : null;
  }

  /** @type {ReturnType<typeof setInterval> | null} */
  let webTimer = null;
  /** Keep the web page's picture fresh (about once a second) while it shows here. */
  function refreshWebPicture() {
    const id = webTarget();
    const load = () => {
      const now = webTarget();
      if (!now || document.hidden) return;
      /** @type {HTMLImageElement} */ ($('web-pic')).src = `/api/picture?id=${encodeURIComponent(now)}&pin=${encodeURIComponent(pin)}&t=${Date.now()}`;
    };
    if (id && !webTimer) {
      load();
      webTimer = setInterval(load, 1000);
    } else if (!id && webTimer) {
      clearInterval(webTimer);
      webTimer = null;
      $('web-wait').hidden = false;
      $('web-pic').classList.remove('is-ready');
      /** @type {HTMLImageElement} */ ($('web-pic')).removeAttribute('src');
    }
  }

  /** A web page command (tap, scroll, back, reload): the computer does it on the page. @param {Record<string, unknown>} command */
  async function pageCommand(command) {
    const id = webTarget();
    if (!id) return;
    try {
      const res = await call('/api/app', { method: 'POST', body: JSON.stringify({ ...command, id }) });
      if (res.ok) return;
      const err = await res.json().catch(() => ({}));
      if (res.status === 401 || res.status === 429) return needPin(describe(err));
      toast(typeof err.error === 'string' ? err.error : 'The page did not take that.');
    } catch {
      toast('Could not reach the computer. Check the Wi-Fi.');
    }
  }

  /** @param {Source} s */
  function kindLabel(s) {
    switch (s.kind.type) {
      case 'camera':
        return 'Camera';
      case 'video':
        return 'Video';
      case 'image':
        return 'Picture';
      case 'color':
        return 'Color';
      case 'pattern':
        return 'Test';
      case 'countdown':
        return 'Countdown';
      default:
        return '';
    }
  }

  function renderTimer() {
    const target = countdownTarget();
    // On the Screens tab: the countdown on air or in Next here, with its main buttons.
    $('cdq').hidden = !target?.where;
    if (target?.where) {
      const q = /** @type {Countdown} */ (timerOf(target.id));
      const left = remaining(q);
      $('cdq-where').textContent = target.where;
      $('cdq-where').className = target.where === 'NEXT' ? 'tag tag--next' : 'tag tag--air';
      $('cdq-time').textContent = clockText(left);
      $('cdq-time').classList.toggle('cdq__time--low', q.endsAt !== null && left <= 10_000);
      $('cdq-start').hidden = q.endsAt !== null;
      $('cdq-pause').hidden = q.endsAt === null;
    }
    $('cd-none').hidden = !!target;
    $('cd').hidden = !target;
    if (!target) return;
    const c = /** @type {Countdown} */ (timerOf(target.id));
    $('cd-where').textContent = target.where;
    $('cd-where').className = target.where === 'NEXT' ? 'tag tag--next' : target.where ? 'tag tag--air' : 'tag';
    $('cd-name').textContent = source(target.id)?.name ?? '';
    const running = c.endsAt !== null;
    const left = remaining(c);
    $('cd-time').textContent = clockText(left);
    $('cd-time').classList.toggle('cd__time--low', running && left <= 10_000);
    $('cd-state').textContent = running
      ? left === 0
        ? 'Finished'
        : 'Counting down'
      : target.where === 'NEXT'
        ? 'Starts when it is taken live'
        : c.remainingMs === c.lengthMs
          ? 'Ready'
          : 'Paused';
    $('cd-start').hidden = running;
    $('cd-pause').hidden = !running;
  }

  /** @param {Show} show */
  function renderStage(show) {
    const m = show.monitor;
    $('stage-now').textContent = m.messageOn && m.message ? m.message : 'No message';
    $('stage-now').classList.toggle('stage-now--on', m.messageOn && !!m.message);
    setHtml(
      $('quick'),
      m.quick
        .filter((q) => q.trim())
        .map((q) => `<button type="button" class="btn btn--quick" data-quick="${esc(q)}">${esc(q)}</button>`)
        .join(''),
    );
  }

  // ---------------------------------------------------------------- buttons

  /** @param {string} id @param {() => void} fn */
  function on(id, fn) {
    $(id).addEventListener('click', fn);
  }

  /**
   * Press and hold (for PANIC): nothing happens on a short tap in a pocket.
   * @param {string} id @param {() => void} fn
   */
  function hold(id, fn) {
    const el = $(id);
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let t;
    const start = (/** @type {Event} */ e) => {
      e.preventDefault();
      el.classList.add('holding');
      t = setTimeout(() => {
        el.classList.remove('holding');
        navigator.vibrate?.(80);
        fn();
      }, 800);
    };
    const cancel = () => {
      clearTimeout(t);
      el.classList.remove('holding');
    };
    el.addEventListener('pointerdown', start);
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) el.addEventListener(ev, cancel);
    el.addEventListener('click', () => toast('Press and hold'));
  }

  function wire() {
    $('login-form').addEventListener('submit', (e) => {
      e.preventDefault();
      pin = /** @type {HTMLInputElement} */ ($('pin')).value.trim();
      void login();
    });

    // Customize: the parts this phone shows (the rest are hidden here only).
    $('parts').innerHTML = PARTS.map(([id, label]) => `<label><input type="checkbox" data-pick="${id}" /> ${esc(label)}</label>`).join('');
    $('parts').addEventListener('change', (e) => {
      const box = /** @type {HTMLInputElement} */ (e.target);
      const id = box.dataset.pick;
      if (!id) return;
      const off = new Set(hiddenParts());
      if (box.checked) off.delete(id);
      else off.add(id);
      write(PARTS_KEY, JSON.stringify([...off]));
      applyParts();
    });
    on('parts-all', () => {
      write(PARTS_KEY, '[]');
      applyParts();
    });
    applyParts();

    for (const b of document.querySelectorAll('[data-tab]')) {
      b.addEventListener('click', () => {
        const tab = /** @type {HTMLElement} */ (b).dataset.tab;
        for (const t of document.querySelectorAll('.tab')) /** @type {HTMLElement} */ (t).hidden = t.id !== `tab-${tab}`;
        for (const x of document.querySelectorAll('[data-tab]')) x.classList.toggle('tabs__btn--on', x === b);
        write('lumora.remote.tab', tab ?? 'screens');
      });
    }
    const tab = read('lumora.remote.tab') ?? 'screens';
    /** @type {HTMLElement | null} */ (document.querySelector(`[data-tab="${tab}"]`) ?? document.querySelector('[data-tab]'))?.click();

    for (const b of document.querySelectorAll('[data-screen]')) {
      b.addEventListener('click', () => {
        screen = /** @type {SwitchScreen} */ (/** @type {HTMLElement} */ (b).dataset.screen);
        render();
      });
    }

    const pesId = () => pesTarget()?.id ?? null;
    on('pes-bar', () => {
      const t = pesTarget();
      const o = t?.channel === undefined ? null : show?.overlays[t.channel];
      if (t?.channel !== undefined && o) void send({ type: 'setOverlayOn', channel: t.channel, value: !o.on });
    });
    on('pes-go', () => {
      const id = pesId();
      // While a video plays between pesukim, this button skips it.
      if (id) void send(pesukimOf(id)?.between ? { type: 'pesukimSkipVideo', id } : { type: 'pesukimNext', id });
    });
    on('pes-add', () => {
      const id = pesId();
      if (id) void send({ type: 'pesukimAddWord', id });
    });
    on('pes-back', () => {
      const id = pesId();
      if (id) void send({ type: 'pesukimBack', id });
    });
    on('pes-whole', () => {
      const id = pesId();
      const p = pesukimOf(id);
      if (id && p) void send({ type: 'pesukimWhole', id, value: !p.place.whole });
    });
    $('ovs').addEventListener('click', (e) => {
      const el = /** @type {HTMLElement} */ (e.target).closest('[data-overlay]');
      const ch = Number(/** @type {HTMLElement | null} */ (el)?.dataset.overlay);
      const o = show?.overlays[ch];
      if (o) void send({ type: 'setOverlayOn', channel: ch, value: !o.on });
    });
    // The first picture can take a moment (the computer draws it once asked).
    $('web-pic').addEventListener('load', () => {
      $('web-wait').hidden = true;
      $('web-pic').classList.add('is-ready');
    });
    $('web-pic').addEventListener('click', (e) => {
      // The picture shows the page fitted inside it (bars around a page of another shape).
      const r = /** @type {HTMLElement} */ (e.currentTarget).getBoundingClientRect();
      const src = source(webTarget());
      const page = src?.kind;
      if (page?.type !== 'browser' || !r.width || !r.height) return;
      const scale = (src?.fit === 'cover' ? Math.max : Math.min)(r.width / page.width, r.height / page.height);
      const w = page.width * scale;
      const h = page.height * scale;
      const x = (e.clientX - r.left - (r.width - w) / 2) / w;
      const y = (e.clientY - r.top - (r.height - h) / 2) / h;
      if (x >= 0 && x <= 1 && y >= 0 && y <= 1) void pageCommand({ command: 'page', x, y });
    });
    on('web-up', () => void pageCommand({ command: 'page', x: 0.5, y: 0.5, scroll: -400 }));
    on('web-down', () => void pageCommand({ command: 'page', x: 0.5, y: 0.5, scroll: 400 }));
    on('web-back', () => void pageCommand({ command: 'pageNav', how: 'back' }));
    on('web-reload', () => void pageCommand({ command: 'pageNav', how: 'reload' }));
    document.addEventListener('visibilitychange', refreshWebPicture);
    {
      const pic = /** @type {HTMLCanvasElement} */ ($('air-pic'));
      const draw = pic.getContext('2d');
      airLoader.addEventListener('load', () => {
        airLoading = false;
        // The next one straight after (about ten a second): smooth, never piling up.
        setTimeout(refreshAirPicture, Math.max(0, 95 - (Date.now() - airAskedAt)));
        if (!airLoader.src.includes(encodeURIComponent(`program/${airShown}`)) || !draw) return;
        // Drawn over the one showing, so the picture never flashes (an <img> going blank while the next decodes).
        if (pic.width !== airLoader.naturalWidth || pic.height !== airLoader.naturalHeight) {
          pic.width = airLoader.naturalWidth;
          pic.height = airLoader.naturalHeight;
        }
        draw.drawImage(airLoader, 0, 0);
        pic.classList.add('is-ready');
        $('air-wait').hidden = true;
      });
      // No picture yet (the computer is still drawing it) or the connection dropped: the last one stays.
      airLoader.addEventListener('error', () => {
        airLoading = false;
        airWaitUntil = Date.now() + 1000;
      });
      // In case a picture never answers (the one above asks again as each comes).
      setInterval(refreshAirPicture, 250);
      setInterval(refreshTilePics, 1500);
      document.addEventListener('visibilitychange', refreshAirPicture);
    }
    const sliId = () => {
      const sc = show?.screens[screen];
      if (!sc) return null;
      return kindOf(sc.program) === 'slideshow' ? sc.program : kindOf(sc.preview) === 'slideshow' ? sc.preview : null;
    };
    on('sli-go', () => {
      const id = sliId();
      if (id) void send({ type: 'slideNext', id });
    });
    on('sli-back', () => {
      const id = sliId();
      if (id) void send({ type: 'slidePrevious', id });
    });
    on('vis-go', () => void send({ type: 'visualsStep', step: 1 }));
    on('vis-sync', () => void send({ type: 'visualsSync' }));
    on('vis-flash', () => void send({ type: 'visualsFlash' }));
    on('vis-black', () => void send({ type: 'updateVisuals', patch: { blackout: !show?.visuals.blackout } }));
    on('vis-tap', () => {
      // Tap along: the tempo is worked out here, from the taps' spacing.
      const t = performance.now();
      if (taps.length && t - (taps[taps.length - 1] ?? 0) > 2000) taps = [];
      taps = [...taps, t].slice(-8);
      if (taps.length >= 3) void send({ type: 'visualsTempo', bpm: 60000 / ((t - (taps[0] ?? t)) / (taps.length - 1)) });
    });
    $('vis-looks').addEventListener('click', (e) => {
      const el = /** @type {HTMLElement} */ (e.target).closest('[data-look]');
      if (el) void send({ type: 'visualsLook', slot: Number(/** @type {HTMLElement} */ (el).dataset.look), store: false });
    });
    on('sli-first', () => {
      const id = sliId();
      if (id) void send({ type: 'slideGo', id, index: 0 });
    });
    on('cues-next', () => void send({ type: 'nextCue' }));
    on('take', () => void send({ type: 'take', screen }));
    on('cut', () => void send({ type: 'take', screen, transition: 'cut' }));
    on(
      'blank',
      () =>
        show &&
        void send({
          type: 'setBlank',
          screens: [screen],
          value: !show.screens[screen].blank,
        }),
    );
    const onAir = () => show?.screens[screen].program ?? null;
    on('media-play', () => {
      const id = onAir();
      if (id) void send({ type: 'play', id });
    });
    on('media-pause', () => {
      const id = onAir();
      if (id) void send({ type: 'pause', id });
    });
    hold('panic', () => void send({ type: 'panic', value: true }));
    hold('panic-off', () => void send({ type: 'panic', value: false }));

    $('inputs').addEventListener('click', (e) => {
      const tile = /** @type {HTMLElement} */ (e.target).closest('[data-source]');
      // Shown in Next at once; the computer's answer follows a moment later.
      if (tile && !tile.classList.contains('tile--air')) {
        for (const t of $('inputs').querySelectorAll('.tile--next')) t.classList.remove('tile--next');
        tile.classList.add('tile--next');
      }
      if (tile) {
        const id = /** @type {HTMLElement} */ (tile).dataset.source ?? null;
        tapped = { id, screen, until: Date.now() + 1000 };
        void send({ type: 'setPreview', screen, sourceId: id }).then(() =>
          // Not taken after all: show what the computer really has.
          setTimeout(() => {
            if (show?.screens[screen]?.preview !== id) {
              drawn.delete($('inputs'));
              later();
            }
          }, 800),
        );
      }
    });
    $('show-all').addEventListener('change', (e) => {
      showAll = /** @type {HTMLInputElement} */ (e.target).checked;
      render();
    });

    $('preset-pick').addEventListener('change', (e) => {
      const id = /** @type {HTMLSelectElement} */ (e.target).value;
      void send({ type: 'pickPreset', id: id || undefined });
    });
    on('preset-prev', () => void send({ type: 'previousPreset' }));
    on('preset-next', () => void send({ type: 'nextPreset' }));
    $('preset-buttons').addEventListener('click', (e) => {
      const el = /** @type {HTMLElement} */ (e.target).closest('[data-button]');
      const preset = show?.presets.find((p) => p.id === show?.activePreset);
      const button = preset?.buttons[Number(/** @type {HTMLElement | null} */ (el)?.dataset.button)];
      if (button) void send({ type: 'runSteps', name: button.name, steps: button.steps });
    });
    on('running-stop', () => void send({ type: 'stopSteps' }));

    // Countdown.
    const cd = () => countdownTarget()?.id ?? null;
    on('cd-start', () => {
      const id = cd();
      if (id) void send({ type: 'startCountdown', id });
    });
    on('cd-pause', () => {
      const id = cd();
      if (id) void send({ type: 'pauseCountdown', id });
    });
    on('cd-reset', () => {
      const id = cd();
      if (id) void send({ type: 'resetCountdown', id });
    });
    on('cdq-start', () => {
      const id = cd();
      if (id) void send({ type: 'startCountdown', id });
    });
    on('cdq-pause', () => {
      const id = cd();
      if (id) void send({ type: 'pauseCountdown', id });
    });
    $('cdq').addEventListener('click', (e) => {
      const ms = /** @type {HTMLElement} */ (e.target).closest('[data-cdq]')?.getAttribute('data-cdq');
      const id = cd();
      if (ms && id) void send({ type: 'addCountdownTime', id, ms: Number(ms) });
    });
    $('tab-timer').addEventListener('click', (e) => {
      const el = /** @type {HTMLElement} */ (e.target).closest('button');
      const id = cd();
      if (!el || !id) return;
      const { add, left, len } = el.dataset;
      if (add) void send({ type: 'addCountdownTime', id, ms: Number(add) });
      if (left) void send({ type: 'setCountdownRemaining', id, ms: Number(left) });
      if (len) void send({ type: 'setCountdownLength', id, lengthMs: Number(len) });
    });

    // Stage monitor.
    const msg = /** @type {HTMLTextAreaElement} */ ($('msg'));
    on('msg-send', () => {
      const text = msg.value.trim();
      if (!text) return toast('Type a message first.');
      void send({
        type: 'updateMonitor',
        patch: { message: text, messageOn: true },
      });
    });
    on('msg-clear', () => void send({ type: 'updateMonitor', patch: { messageOn: false } }));
    $('quick').addEventListener('click', (e) => {
      const el = /** @type {HTMLElement} */ (e.target).closest('[data-quick]');
      const text = /** @type {HTMLElement | null} */ (el)?.dataset.quick;
      if (!text) return;
      msg.value = text;
      void send({
        type: 'updateMonitor',
        patch: { message: text, messageOn: true },
      });
    });
    on('flash', () => void send({ type: 'monitorFlash' }));
  }

  // The clocks move on their own between updates.
  setInterval(() => {
    const d = new Date(now());
    $('clock').textContent = d.toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
    });
    if (show) renderTimer();
  }, 200);

  // ---------------------------------------------------------------- full screen

  // The browser's full screen where it has one (Android, tablets). An iPhone
  // has none for pages: opened from the Home Screen, the remote fills it.
  {
    const root = /** @type {HTMLElement & { webkitRequestFullscreen?: () => Promise<void> }} */ (document.documentElement);
    const doc = /** @type {Document & { webkitFullscreenElement?: Element | null, webkitExitFullscreen?: () => Promise<void> }} */ (document);
    const full = () => !!(doc.fullscreenElement ?? doc.webkitFullscreenElement);
    const fromHome =
      matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || /** @type {{ standalone?: boolean }} */ (navigator).standalone === true;
    const btn = $('full');
    // Already filling the screen from the Home Screen: nothing to do.
    btn.hidden = fromHome && !root.requestFullscreen && !root.webkitRequestFullscreen;
    const show = () => {
      document.body.classList.toggle('is-full', full());
      btn.setAttribute('aria-label', full() ? 'Leave full screen' : 'Full screen');
    };
    document.addEventListener('fullscreenchange', show);
    document.addEventListener('webkitfullscreenchange', show);
    btn.addEventListener('click', () => {
      if (full()) return void Promise.resolve((doc.exitFullscreen ?? doc.webkitExitFullscreen)?.call(doc)).catch(() => {});
      const go = root.requestFullscreen ?? root.webkitRequestFullscreen;
      if (go) return void Promise.resolve(go.call(root, { navigationUI: 'hide' })).catch(() => toast('This browser would not go full screen.'));
      toast('On iPhone: tap Share, then Add to Home Screen. Open Lumora from there and it fills the screen.');
    });
  }

  // ---------------------------------------------------------------- stay awake

  // Keeps the phone's or tablet's screen from going dark during the show.
  // The browser's screen lock only works on secure (https) pages, and the
  // remote is a plain page on the local network, so a tiny silent video
  // plays in a loop instead (phones stay awake while a video plays).
  const AWAKE_KEY = 'lumora.remote.awake';
  const AWAKE_VIDEO =
    'data:video/mp4;base64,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';
  const awakeOn = () => read(AWAKE_KEY) !== 'off';
  /** @type {HTMLVideoElement | null} */
  let awakeVideo = null;
  /** @type {{ release: () => Promise<void> } | null} */
  let awakeLock = null;
  function stayAwake() {
    if (!awakeOn() || document.hidden || $('app').hidden) return;
    const wl = /** @type {{ wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }} */ (navigator).wakeLock;
    if (wl && window.isSecureContext) {
      if (!awakeLock)
        wl.request('screen').then(
          (l) => (awakeLock = l),
          () => {},
        );
      return;
    }
    if (!awakeVideo) {
      const v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      // Not "loop": iPhones let the screen sleep under a looping video. It is
      // sent back to a moment near the start instead, so it never ends.
      v.addEventListener('timeupdate', () => {
        if (v.currentTime > 0.5) v.currentTime = Math.random() * 0.4;
      });
      v.addEventListener('ended', () => void v.play().catch(() => {}));
      v.setAttribute('muted', '');
      v.setAttribute('playsinline', '');
      v.setAttribute('aria-hidden', 'true');
      v.style.cssText = 'position:fixed;left:0;bottom:0;width:1px;height:1px;opacity:0.01;pointer-events:none';
      v.src = AWAKE_VIDEO;
      document.body.append(v);
      awakeVideo = v;
    }
    if (awakeVideo.paused) void awakeVideo.play().catch(() => {});
  }
  function letSleep() {
    awakeVideo?.pause();
    void awakeLock?.release().catch(() => {});
    awakeLock = null;
  }
  {
    const box = /** @type {HTMLInputElement} */ ($('awake'));
    box.checked = awakeOn();
    box.addEventListener('change', () => {
      write(AWAKE_KEY, box.checked ? 'on' : 'off');
      if (box.checked) stayAwake();
      else letSleep();
    });
    // Phones let a page play only after a tap: every tap makes sure it runs.
    document.addEventListener('pointerdown', stayAwake, { passive: true });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) awakeLock = null;
      else stayAwake();
    });
    // The phone can stop it on its own (a call, a notification): keep checking.
    setInterval(stayAwake, 10000);
  }

  wire();
  if (pin) void login();
  else needPin();
})();
