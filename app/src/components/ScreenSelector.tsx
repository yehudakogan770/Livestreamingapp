import { useEffect } from 'react';
import { MonitorSpeaker, Projector, RadioTower, type LucideIcon } from 'lucide-react';
import type { Show } from '../engine/types/Show';
import type { ScreenId } from '../engine/types/ScreenId';
import './ScreenSelector.css';

export const SCREENS: { id: ScreenId; name: string; where: string; key: string }[] = [
  { id: 'live', name: 'Live Screen', where: 'Stream', key: 'F1' },
  { id: 'back', name: 'Back Screen', where: 'Projector', key: 'F2' },
  { id: 'monitor', name: 'Monitor', where: 'Stage · text', key: 'F3' },
];

type Status = 'on-air' | 'following' | 'blank' | 'dimmed' | 'idle';

export function screenStatus(show: Show | null, id: ScreenId): Status {
  if (!show) return 'idle';
  const sc = show.screens[id];
  if (show.panic) return id === 'monitor' ? 'dimmed' : 'blank';
  if (sc.blank) return 'blank';
  if (id === 'monitor') return 'on-air';
  if (id === 'back' && show.backFollowsLive) return 'following';
  return sc.program ? 'on-air' : 'idle';
}

const ICON: Record<ScreenId, LucideIcon> = { live: RadioTower, back: Projector, monitor: MonitorSpeaker };

const LABEL: Record<Status, string> = { 'on-air': 'ON AIR', following: 'FOLLOWS LIVE', blank: 'BLANK', dimmed: 'DIMMED', idle: 'EMPTY' };

/** The number pad's / * − keys choose the screen too (the whole show from the number pad). */
const PAD: Record<string, ScreenId> = { NumpadDivide: 'live', NumpadMultiply: 'back', NumpadSubtract: 'monitor' };

/** Typing in a box: the number pad types there. */
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** Choose which screen you are controlling. The center of the design; F1–F3 work anywhere. */
export function ScreenSelector({ show, selected, onSelect }: { show: Show | null; selected: ScreenId; onSelect: (id: ScreenId) => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const hit = SCREENS.find((s) => s.key === e.key)?.id ?? (typing(e.target) ? undefined : PAD[e.code]);
      if (hit) {
        e.preventDefault();
        onSelect(hit);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onSelect]);

  return (
    <div className="selector" role="tablist" aria-label="Screen you are controlling">
      <span className="selector__label">Controlling</span>
      {SCREENS.map((s) => {
        const status = screenStatus(show, s.id);
        const Icon = ICON[s.id];
        return (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={selected === s.id}
            className={`selector__tab selector__tab--${status}`}
            title={`Control the ${s.name} (${s.key})`}
            onClick={() => onSelect(s.id)}
          >
            <Icon className="selector__icon" aria-hidden="true" />
            <span className="selector__text">
              <span className="selector__name">{s.name}</span>
              <span className="selector__meta">{s.where}</span>
            </span>
            <span className={`selector__badge selector__badge--${status}`}>{LABEL[status]}</span>
            <kbd>{s.key}</kbd>
          </button>
        );
      })}
    </div>
  );
}
