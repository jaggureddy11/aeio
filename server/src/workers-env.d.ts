// Minimal ambient Cloudflare Workers types so `tsc --noEmit` succeeds
// when `@cloudflare/workers-types` is not installed locally.
interface KVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete?(key: string): Promise<void>;
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}
