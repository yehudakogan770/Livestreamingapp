// The command search (Ctrl/Cmd+K, or "Search commands" under More): type
// a few letters of anything the app does and press Enter. Each command shows
// its shortcut. And the shortcuts sheet (press ?): every key, by group.

import { useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  allCommands,
  commandsVersion,
  formatKeys,
  isApple,
  isEnabled,
  keyLabels,
  onCommandsChange,
  runCommand,
  scoreCommand,
  searchCommands,
  type Command,
} from '../app/commands';
import { answerFor, type HelpHit } from '../app/helpSearch';
import type { HelpEntry } from '../app/helpKb';
import { Dialog } from './Dialog';
import { closeDialog } from './dialogs';
import * as I from './icons';
import './commands.css';

/** The order groups are listed in. */
export const GROUPS = ['Search and help', 'Screens', 'Play', 'Edit', 'Make', 'Note editor', 'Song', 'Sounds and tools', 'Files', 'Library', 'Playing notes'];

function useCommands(): Command[] {
  const v = useSyncExternalStore(onCommandsChange, commandsVersion, commandsVersion);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => allCommands(), [v]);
}

const RECENT_KEY = 'lumora.producer.recentCommands';
function recent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 5) : [];
  } catch {
    return [];
  }
}
function remember(id: string) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...recent().filter((x) => x !== id)].slice(0, 5)));
  } catch {
    // Not remembered: fine.
  }
}

export function Keys({ keys }: { keys: string }) {
  return (
    <span className="kbd-keys" aria-label={keyLabels(keys).join(' ')}>
      {keyLabels(keys).map((k, i) => (
        <kbd key={i}>{k}</kbd>
      ))}
    </span>
  );
}

/** Questions shown before anything is typed in Ask mode. */
const TRY = ['How do I sidechain the bass?', 'Make the kick punchier', 'Export to my keyboard', 'Chop a vocal sample', 'Make a build-up before the drop'];

export function CommandSearch({ ask = false }: { ask?: boolean }) {
  const list = useCommands();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  /** Another answer chosen from "Also". */
  const [other, setOther] = useState<HelpEntry | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const answer = useMemo(() => answerFor(q), [q]);
  const shown: HelpEntry | null = other ?? answer?.best.entry ?? null;
  const doIt = shown?.command ? list.find((c) => c.id === shown.command) : undefined;
  const results = useMemo(() => {
    const found = searchCommands(list, q, GROUPS);
    if (q.trim()) {
      // The answer's command first, so Enter does it (unless what was typed is plainly a command's name).
      const c = doIt && doIt.searchable !== false ? doIt : undefined;
      const named = !!found[0] && scoreCommand(found[0], q) >= 45 * q.trim().split(/\s+/).length;
      return c && !named ? [c, ...found.filter((x) => x.id !== c.id)] : found;
    }
    if (ask) return [];
    // Nothing typed: the ones used lately first.
    const ids = recent();
    const top = ids.map((id) => found.find((c) => c.id === id)).filter((c): c is Command => !!c && isEnabled(c));
    return [...top.map((c) => ({ ...c, group: 'Recent' })), ...found];
  }, [list, q, doIt, ask]);
  const at = Math.min(active, Math.max(0, results.length - 1));

  const run = (c: Command) => {
    if (!isEnabled(c)) return;
    remember(c.id);
    closeDialog();
    runCommand(c);
  };
  const move = (by: number) => {
    if (!results.length) return;
    let i = at;
    // Skip the ones that can't run now.
    for (let n = 0; n < results.length; n++) {
      i = (i + by + results.length) % results.length;
      if (isEnabled(results[i]!)) break;
    }
    setActive(i);
    listRef.current?.querySelector(`[data-index="${i}"]`)?.scrollIntoView?.({ block: 'nearest' });
  };

  let lastGroup = '';
  return (
    <Dialog label="Search commands" onClose={() => closeDialog()} className="dialog cmdk">
      <div className="cmdk__field">
        <I.Search />
        <input
          className="cmdk__input"
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls="cmdk-list"
          aria-activedescendant={results.length ? `cmdk-${at}` : undefined}
          aria-label="Search commands"
          placeholder={ask ? 'Ask: how do I sidechain the bass?' : 'Search commands or ask: mixer, export, how do I…'}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="go"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
            setOther(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              move(1);
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              move(-1);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              const c = results[at];
              if (c) run(c);
            }
          }}
        />
      </div>
      {shown && <HelpAnswer entry={shown} command={doIt} more={other ? [] : (answer?.more ?? [])} onMore={(e) => setOther(e)} onDo={() => doIt && run(doIt)} />}
      {ask && !q.trim() && (
        <div className="cmdk__try" role="group" aria-label="Try asking">
          <span>Try:</span>
          {TRY.map((t) => (
            <button key={t} className="btn btn--small btn--ghost" onClick={() => setQ(t)}>
              {t}
            </button>
          ))}
        </div>
      )}
      <div className="cmdk__list" id="cmdk-list" role="listbox" aria-label="Commands" ref={listRef}>
        {results.length === 0 && !(ask && !q.trim()) && <p className="cmdk__none">{shown ? 'No command by that name.' : 'Nothing found. Try another word.'}</p>}
        {results.map((c, i) => {
          const head = !q.trim() && c.group !== lastGroup ? c.group : null;
          lastGroup = c.group;
          const on = isEnabled(c);
          return (
            <div key={`${c.group}-${c.id}`} role="presentation">
              {head && (
                <div className="cmdk__group" role="presentation">
                  {head}
                </div>
              )}
              <div
                id={`cmdk-${i}`}
                data-index={i}
                className="cmdk__item"
                role="option"
                aria-selected={i === at}
                aria-disabled={!on}
                onPointerMove={() => i !== at && on && setActive(i)}
                onClick={() => run(c)}
              >
                <span className="cmdk__title">{c.title}</span>
                {q.trim() && <span className="cmdk__in">{c.group}</span>}
                {c.keys?.[0] && <Keys keys={c.keys[0]} />}
              </div>
            </div>
          );
        })}
      </div>
      <div className="cmdk__foot">
        <span>
          <kbd>↑</kbd>
          <kbd>↓</kbd> to choose
        </span>
        <span>
          <kbd>Enter</kbd> to run
        </span>
        <span>
          <kbd>Esc</kbd> to close
        </span>
      </div>
    </Dialog>
  );
}

/** Shortcuts in a step as this computer shows them ("Ctrl+Shift+S" is "⌘⇧S" on a Mac or iPad). */
function withKeys(step: string): string {
  if (!isApple) return step;
  return step.replace(/\b(?:(?:Ctrl|Alt|Shift)\+)+(?:[A-Z0-9?]|Enter|Space)\b/g, (k) => formatKeys(k.replace('Ctrl', 'Mod')));
}

/** The help assistant's answer: a title, numbered steps and "Do it" when a command does it. */
function HelpAnswer({
  entry,
  command,
  more,
  onMore,
  onDo,
}: {
  entry: HelpEntry;
  command?: Command;
  more: HelpHit[];
  onMore: (e: HelpEntry) => void;
  onDo: () => void;
}) {
  const can = !!command && isEnabled(command);
  return (
    <section className="cmdk__help" aria-label="Answer">
      <div className="cmdk__help-head">
        <strong>{entry.title}</strong>
        {command && (
          <button
            className="btn btn--small btn--primary"
            disabled={!can}
            title={can ? `${command.title} (Enter)` : 'Not available right now: open a style first, or the screen it works on'}
            onClick={onDo}
          >
            {entry.doLabel ?? 'Do it'}
          </button>
        )}
      </div>
      <ol className="cmdk__steps">
        {entry.steps.map((st) => (
          <li key={st}>{withKeys(st)}</li>
        ))}
      </ol>
      {more.length > 0 && (
        <div className="cmdk__also">
          <span>Also:</span>
          {more.map((h) => (
            <button key={h.entry.id} className="cmdk__also-link" onClick={() => onMore(h.entry)}>
              {h.entry.title}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

export function ShortcutsSheet() {
  const list = useCommands();
  const groups = useMemo(() => {
    const by = new Map<string, Command[]>();
    for (const c of list) {
      if (!c.keys?.length && !c.keyText) continue;
      by.set(c.group, [...(by.get(c.group) ?? []), c]);
    }
    const order = (g: string) => (GROUPS.includes(g) ? GROUPS.indexOf(g) : GROUPS.length);
    return [...by].sort((a, b) => order(a[0]) - order(b[0]));
  }, [list]);
  return (
    <Dialog label="Keyboard shortcuts" onClose={() => closeDialog()} className="dialog keysheet">
      <div className="hist__head">
        <h2>Keyboard shortcuts</h2>
        <button className="voices__close" aria-label="Close" title="Close" onClick={() => closeDialog()}>
          <I.Close />
        </button>
      </div>
      <p className="keysheet__sub">
        Shortcuts wait while you type in a box. Some work only on their screen (the note editor’s, Song’s). In command search, type a question (“how do I
        sidechain the bass”) for the steps.
      </p>
      <div className="keysheet__cols">
        {groups.map(([g, cmds]) => (
          <section key={g} className="keysheet__group" aria-label={g}>
            <h3>{g}</h3>
            {cmds.map((c) => (
              <div key={c.id} className="keysheet__row">
                <span>{c.title}</span>
                <span className="keysheet__keys">
                  {c.keyText ? (
                    <span className="kbd-keys">
                      <kbd>{c.keyText}</kbd>
                    </span>
                  ) : (
                    c.keys!.map((k, i) => <Keys key={i} keys={k} />)
                  )}
                </span>
              </div>
            ))}
          </section>
        ))}
      </div>
    </Dialog>
  );
}
