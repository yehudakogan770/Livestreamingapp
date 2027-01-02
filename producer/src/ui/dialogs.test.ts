import { describe, expect, it } from 'vitest';
import { closeDialog, openDialog, shownDialog, type AppDialog } from './dialogs';

describe('app dialogs', () => {
  it('a dialog that closes itself late (after a render) leaves a dialog opened since open', () => {
    const resample: AppDialog = { kind: 'resample', track: null };
    openDialog(resample);
    const mixer: AppDialog = { kind: 'shortcuts' };
    openDialog(mixer);
    closeDialog(resample);
    expect(shownDialog()).toBe(mixer);
    closeDialog(mixer);
    expect(shownDialog()).toBeNull();
  });

  it('closes whatever is shown when not told which', () => {
    openDialog({ kind: 'pads' });
    closeDialog();
    expect(shownDialog()).toBeNull();
  });
});
