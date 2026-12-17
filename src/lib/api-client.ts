/**
 * Fetch that transparently refreshes an expired OnePass access token
 * once before retrying. Concurrent 401s share a single refresh call —
 * refresh tokens rotate atomically, so parallel refreshes would race
 * and invalidate each other.
 */
let refreshInFlight: Promise<boolean> | null = null;

export async function refreshSessionOnce(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = fetch("/api/auth/onepass/refresh", { method: "POST" })
      .then((r) => r.ok)
      .catch(() => false)
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

export async function apiFetch(
  input: RequestInfo | string,
  init?: RequestInit,
): Promise<Response> {
  const response = await fetch(input, init);
  if (response.status !== 401) return response;
  const refreshed = await refreshSessionOnce();
  if (!refreshed) {
    // Session is gone (cookies cleared by the refresh route); reload to
    // land on the signed-out landing page.
    window.location.reload();
    return response;
  }
  return fetch(input, init);
}
