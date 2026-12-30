// Talking to the engine.
export const api = { base: "" };
export class Problem extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}
const OFFLINE = "Onefold cannot be reached. Please check your connection and try again.";

async function ask<T>(path: string, init: RequestInit, timeout: number): Promise<T> {
  let answer: Response;
  try {
    answer = await fetch(`${api.base}/api/${path}`, { ...init, signal: AbortSignal.timeout(timeout) });
  } catch {
    throw new Problem(OFFLINE, 0);
  }
  const value = (await answer.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!answer.ok || !value) throw new Problem(value?.error ?? OFFLINE, answer.status);
  return value;
}
export const get = <T>(path: string, timeout = 20_000) => ask<T>(path, {}, timeout);
export const post = <T>(path: string, body: object, timeout = 40_000) => ask<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, timeout);
export const upload = (file: Blob) => ask<{ id: string; url: string }>("picture", { method: "POST", headers: { "content-type": "application/octet-stream" }, body: file }, 40_000);

export class NodeError extends Error {
  data: { err?: unknown; logs?: string[] } | undefined;
  constructor(message: string, data?: { err?: unknown; logs?: string[] }) {
    super(message);
    this.data = data;
  }
}
/** One question to a Solana node, through the engine, because public nodes do not answer web pages. */
export async function rpc<T>(method: string, params: unknown[] = []): Promise<T> {
  const r = await post<{ result?: T; error?: { message: string; data?: { err?: unknown; logs?: string[] } } }>("rpc", { jsonrpc: "2.0", id: 1, method, params }, 20_000);
  if (r.error) throw new NodeError(r.error.message, r.error.data);
  return r.result as T;
}
