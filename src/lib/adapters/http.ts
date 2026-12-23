/** fetch with a time limit that turns bad responses into errors. */
export async function requestJson<T>(service: string, url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000), cache: "no-store" });
  const body = await response.text();
  if (!response.ok) throw new HttpError(service, response.status, body.slice(0, 300));
  return (body ? JSON.parse(body) : {}) as T;
}

export class HttpError extends Error {
  constructor(service: string, public status: number, detail: string) {
    super(`${service} returned ${status}: ${detail}`);
  }
}
