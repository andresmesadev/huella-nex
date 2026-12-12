export function retryDelay(header: string | null, now = Date.now()) {
  const value = header?.trim();
  if (!value) return 60_000;
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) ? Math.max(1000, ms) : 60_000;
}

// Resume with a single refresh if a tick was missed, even after a long absence.
export function pollWhileVisible(refresh: () => void, interval: number) {
  let next = Date.now() + interval;
  let timer: ReturnType<typeof setTimeout>;
  function schedule() {
    clearTimeout(timer);
    if (document.hidden) return;
    if (Date.now() >= next) {
      next = Date.now() + interval;
      refresh();
    }
    timer = setTimeout(schedule, Math.max(0, next - Date.now()));
  }
  document.addEventListener("visibilitychange", schedule);
  schedule();
  return () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", schedule);
  };
}

// One cooldown per mounted view. Changing filters cancels the pending request
// without resetting the server's deadline. This helper only issues GETs.
export function createAgendaReader() {
  let blockedUntil = 0;
  return async (url: string, signal: AbortSignal) => {
    for (let attempt = 0; ; attempt++) {
      while (document.hidden || Date.now() < blockedUntil) {
        signal.throwIfAborted();
        await new Promise<void>((resolve, reject) => {
          let timer: ReturnType<typeof setTimeout>;
          function wake() {
            clearTimeout(timer);
            document.removeEventListener("visibilitychange", wake);
            signal.removeEventListener("abort", wake);
            if (signal.aborted) reject(signal.reason);
            else resolve();
          }
          signal.addEventListener("abort", wake, { once: true });
          document.addEventListener("visibilitychange", wake);
          if (!document.hidden) timer = setTimeout(wake, Math.min(2_147_483_647, blockedUntil - Date.now()));
        });
      }
      signal.throwIfAborted();
      const response = await fetch(url, { cache: "no-store", signal });
      if (response.status !== 429) return response;
      blockedUntil = Date.now() + retryDelay(response.headers.get("Retry-After"));
      if (attempt === 1) return response;
    }
  };
}
