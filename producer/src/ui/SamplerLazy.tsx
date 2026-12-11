// The Sampler, loaded only when it is opened (the More sheet, Voice Selection
// and My sounds open it), so the rest of the app starts as quickly as before.

import { lazy, Suspense } from 'react';
import type { SamplerProps } from './Sampler';

const SamplerScreen = lazy(() => import('./Sampler').then((m) => ({ default: m.Sampler })));

export function OpenSampler(props: SamplerProps) {
  return (
    <Suspense fallback={null}>
      <SamplerScreen {...props} />
    </Suspense>
  );
}
