/** Small fetch helper for client components: returns JSON or throws an Error with the server's message. */
export class ApiError extends Error {
  constructor(
    message: string,
    public code: string,
    public status: number,
    public details: Record<string, unknown> | null,
  ) {
    super(message);
  }
}

export async function api<T = unknown>(url: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(url, {
    method: init?.method ?? (init?.body ? "POST" : "GET"),
    headers: init?.body !== undefined ? { "content-type": "application/json" } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // non-JSON response
  }
  if (!res.ok) {
    const err = (data as { error?: { message?: string; code?: string; details?: Record<string, unknown> } } | null)?.error;
    throw new ApiError(err?.message ?? `Request failed (HTTP ${res.status}). Is the server running?`, err?.code ?? "HTTP_ERROR", res.status, err?.details ?? null);
  }
  return data as T;
}
