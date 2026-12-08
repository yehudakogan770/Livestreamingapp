// The row under the voice buttons when a kind of voice has Lumora Synth
// presets in it: All, the recorded voices, or one group of presets (Synth
// Lead, Reese…), its subcategories, and Featured (the picks, about twenty a
// group) on or off. With hundreds of presets under Synth this keeps the list
// short until more is asked for.

import { isSynthId, synthPreset, type Group } from '../audio/synth/presets';
import type { SoundInfo } from '../audio/types';
import './voiceFilters.css';

export interface VoiceFilter {
  /** 'all', 'recorded' or a preset group. */
  group: 'all' | 'recorded' | Group;
  /** Subcategory of the group ('' for all of it). */
  sub: string;
  /** Only the featured presets (recorded voices are always listed). */
  featured: boolean;
}

export const DEFAULT_FILTER: VoiceFilter = { group: 'all', sub: '', featured: true };

/** The preset groups in `list`, in order of appearance. */
export function groupsIn(list: readonly SoundInfo[]): Group[] {
  const out: Group[] = [];
  for (const s of list) {
    const g = isSynthId(s.id) ? synthPreset(s.id)?.group : undefined;
    if (g && !out.includes(g)) out.push(g);
  }
  return out;
}

function subsIn(list: readonly SoundInfo[], group: Group): string[] {
  const out: string[] = [];
  for (const s of list) {
    const p = isSynthId(s.id) ? synthPreset(s.id) : undefined;
    if (p && p.group === group && !out.includes(p.sub)) out.push(p.sub);
  }
  return out;
}

/** `list` filtered: recorded voices first, then the presets, featured ones first. */
export function filterVoices(list: readonly SoundInfo[], f: VoiceFilter): SoundInfo[] {
  const recorded = list.filter((s) => !isSynthId(s.id));
  if (f.group === 'recorded') return recorded;
  const presets = list.filter((s) => {
    if (!isSynthId(s.id)) return false;
    const p = synthPreset(s.id);
    if (!p) return false;
    if (f.group !== 'all' && p.group !== f.group) return false;
    if (f.sub && p.sub !== f.sub) return false;
    return !f.featured || p.featured;
  });
  const sorted = [...presets.filter((s) => synthPreset(s.id)?.featured), ...presets.filter((s) => !synthPreset(s.id)?.featured)];
  return f.group === 'all' ? [...recorded, ...sorted] : sorted;
}

export function VoiceFilters({ list, value, onChange }: { list: readonly SoundInfo[]; value: VoiceFilter; onChange: (f: VoiceFilter) => void }) {
  const groups = groupsIn(list);
  if (groups.length === 0) return null;
  const hasRecorded = list.some((s) => !isSynthId(s.id));
  const subs = value.group !== 'all' && value.group !== 'recorded' ? subsIn(list, value.group) : [];
  const chip = (label: string, on: boolean, pick: () => void) => (
    <button key={label} className="vfilter__chip" aria-pressed={on} onClick={pick}>
      {label}
    </button>
  );
  return (
    <div className="vfilter" role="group" aria-label="Show">
      <div className="vfilter__row">
        {chip('All', value.group === 'all', () => onChange({ ...value, group: 'all', sub: '' }))}
        {hasRecorded && chip('Recorded', value.group === 'recorded', () => onChange({ ...value, group: 'recorded', sub: '' }))}
        {groups.map((g) => chip(g, value.group === g, () => onChange({ ...value, group: g, sub: '' })))}
        {value.group !== 'recorded' && (
          <label className="vfilter__featured" title="Only the picks of each group">
            <input type="checkbox" checked={value.featured} onChange={(e) => onChange({ ...value, featured: e.target.checked })} />
            Featured
          </label>
        )}
      </div>
      {subs.length > 1 && (
        <div className="vfilter__row vfilter__row--subs">
          {chip('Any', value.sub === '', () => onChange({ ...value, sub: '' }))}
          {subs.map((s) => chip(s, value.sub === s, () => onChange({ ...value, sub: s })))}
        </div>
      )}
    </div>
  );
}
