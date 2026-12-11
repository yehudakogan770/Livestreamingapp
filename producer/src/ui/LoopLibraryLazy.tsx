// The Loops & FX library, loaded only when it is opened (the voice browser and the More sheet open
// it), so the rest of the app starts as quickly as before.

import { lazy, Suspense } from 'react';
import type { LoopLibraryProps } from './LoopLibrary';

const Library = lazy(() => import('./LoopLibrary').then((m) => ({ default: m.LoopLibrary })));

export function OpenLoopLibrary(props: LoopLibraryProps) {
  return (
    <Suspense fallback={null}>
      <Library {...props} />
    </Suspense>
  );
}
