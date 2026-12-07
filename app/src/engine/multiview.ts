// Whether the multiview window is open, for the parts of the main screen that
// change with it. Asked once a second (it can be closed from its own screen).

import { useEffect, useState } from 'react';
import type { EngineClient } from './client';

export function useMultiviewOpen(client: EngineClient, enabled = true): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!enabled || !client.live) {
      setOpen(false);
      return;
    }
    let alive = true;
    const check = () =>
      void client.multiviewOpen().then(
        (o) => alive && setOpen(o),
        () => undefined,
      );
    check();
    const id = setInterval(check, 1000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [client, enabled]);
  return open;
}
