// A project file (.lumbeat) carries the Sound Designer sounds its style uses,
// so it opens on another device with them; imported recordings stay behind.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { blankStyle, openFile, projectBytes } from './files';
import { readProjectFile } from '../formats/project';
import { memoryPatchStore, newPatchId, saveUserPatch, setPatchStore, userPatch, type UserPatch } from '../audio/synth/userPatches';
import { defaultPatch } from '../audio/synth/params';

function sound(name: string): UserPatch {
  return { id: newPatchId(), name, group: 'Synth Lead', patch: defaultPatch(), created: 1000, updated: 2000 };
}

describe('project files and "My sounds"', () => {
  beforeEach(() => setPatchStore(memoryPatchStore()));
  afterEach(() => setPatchStore(null));

  it('embeds each made sound the style uses (and only those), and brings them to another device', async () => {
    const used = await saveUserPatch(sound('Night Lead'));
    const other = await saveUserPatch(sound('Not used'));
    const s = blankStyle('With my sound');
    s.tracks[3]!.voice = used.id;
    const bytes = await projectBytes(s);
    const read = readProjectFile(bytes)!;
    expect(read.style.tracks[3]!.voice).toBe(used.id);
    expect((read.synths as UserPatch[]).map((p) => p.id)).toEqual([used.id]);
    expect(JSON.stringify(read)).not.toContain(other.id);

    // Another device: nothing kept yet.
    setPatchStore(memoryPatchStore());
    expect(userPatch(used.id)).toBeUndefined();
    const opened = await openFile(new File([bytes as BlobPart], 'With my sound.lumbeat'));
    expect(opened.style.tracks[3]!.voice).toBe(used.id);
    expect(userPatch(used.id)?.name).toBe('Night Lead');
  });

  it('leaves the file as before when no made sound is used, and reads older files', async () => {
    const s = blankStyle('Plain');
    const text = new TextDecoder().decode(await projectBytes(s));
    expect(text).not.toContain('"synths"');
    expect(readProjectFile(text)!.synths).toEqual([]);
    // A style as the account keeps it (the sounds inside the style).
    const p = sound('Inside');
    const inside = readProjectFile(JSON.stringify({ ...s, synths: [p] }))!;
    expect((inside.synths as UserPatch[])[0]!.id).toBe(p.id);
  });

  it('ignores damaged sounds in a file', async () => {
    const s = blankStyle('Damaged');
    const text = JSON.stringify({ app: 'lumora-producer', v: 1, style: s, synths: [{ id: 'x', patch: 5 }, 'nope'] });
    const opened = await openFile(new File([text], 'Damaged.lumbeat'));
    expect(opened.style.name).toBe('Damaged');
  });
});
