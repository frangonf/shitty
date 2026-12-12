/** At most one pull per paint, including notifications arriving during IPC. */
export function framePull(
  pull: () => Promise<void>,
  onError: (reason: unknown) => void,
) {
  let scheduled: number | null = null;
  let busy = false;
  let dirty = false;
  let closed = false;
  function request() {
    if (closed) return;
    dirty = true;
    if (busy || scheduled !== null) return;
    scheduled = requestAnimationFrame(() => {
      scheduled = null;
      busy = true;
      dirty = false;
      void pull()
        .catch((error) => {
          if (!closed) onError(error);
        })
        .finally(() => {
          busy = false;
          if (dirty) request();
        });
    });
  }
  return {
    request,
    close() {
      closed = true;
      if (scheduled !== null) cancelAnimationFrame(scheduled);
    },
  };
}
