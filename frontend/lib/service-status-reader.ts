import { proxyUrl } from "./api";
import { retryDelay } from "./dashboard-polling";
import { parseServiceStatus, type ServiceStatus } from "./service-status";

type StatusRead = { status: ServiceStatus } | { retryAt: number };
type CachedRead = { value: StatusRead; expiresAt: number };

const recent = new Map<string, CachedRead>();
const pending = new Map<string, Promise<StatusRead>>();

export async function readServiceStatus(tenantId: string, viewerScope: string): Promise<StatusRead> {
  const key = JSON.stringify([tenantId, viewerScope]);
  const now = Date.now();
  for (const [cachedKey, entry] of recent) {
    if (entry.expiresAt <= now) recent.delete(cachedKey);
  }
  const cached = recent.get(key);
  if (cached) return cached.value;
  const existing = pending.get(key);
  if (existing) return existing;

  const url = proxyUrl("/api/dashboard/service-status?" + new URLSearchParams({ tenantId }));
  const request = (async () => {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (response.status === 429) {
      const retryAt = Date.now() + retryDelay(response.headers.get("Retry-After"));
      const value = { retryAt };
      recent.set(key, { value, expiresAt: retryAt });
      return value;
    }
    if (!response.ok) throw new Error("Status unavailable");
    const value = { status: parseServiceStatus(await response.json(), tenantId) };
    recent.set(key, { value, expiresAt: Date.now() + 15_000 });
    return value;
  })();
  pending.set(key, request);
  try {
    return await request;
  } finally {
    pending.delete(key);
  }
}
