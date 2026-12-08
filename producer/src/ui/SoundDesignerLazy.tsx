// The Sound Designer, loaded only when it is opened (Voice Selection and the
// More sheet open it), so the rest of the app starts as quickly as before.

import { lazy, Suspense } from 'react';
import type { SoundDesignerProps } from './SoundDesigner';

const Designer = lazy(() => import('./SoundDesigner').then((m) => ({ default: m.SoundDesigner })));

export function OpenSoundDesigner(props: SoundDesignerProps) {
  return (
    <Suspense fallback={null}>
      <Designer {...props} />
    </Suspense>
  );
}
