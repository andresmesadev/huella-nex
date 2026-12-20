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
  const recent = new Map<string, { response: Response; expiresAt: number }>();
  const pending = new Map<string, Promise<Response>>();

  function reusableRead(url: string, cacheMs: number) {
    const cached = recent.get(url);
    if (cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.response);
    const existing = pending.get(url);
    if (existing) return existing;
    const request = fetch(url, { cache: "no-store", signal: AbortSignal.timeout(15_000) })
      .then(response => {
        if (response.ok) {
          recent.set(url, { response: response.clone(), expiresAt: Date.now() + cacheMs });
          if (recent.size > 32) recent.delete(recent.keys().next().value!);
        }
        return response;
      })
      .finally(() => pending.delete(url));
    pending.set(url, request);
    return request;
  }

  return async (url: string, signal: AbortSignal, cacheMs = 0) => {
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      if (cacheMs) {
        const cached = recent.get(url);
        if (cached && cached.expiresAt > Date.now()) return cached.response.clone();
        recent.delete(url);
      }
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
      const response = cacheMs
        ? await reusableRead(url, cacheMs)
        : await fetch(url, { cache: "no-store", signal });
      if (response.status === 429) {
        blockedUntil = Math.max(blockedUntil, Date.now() + retryDelay(response.headers.get("Retry-After")));
      }
      signal.throwIfAborted();
      if (response.status !== 429 || attempt === 1) return cacheMs ? response.clone() : response;
    }
  };
}
