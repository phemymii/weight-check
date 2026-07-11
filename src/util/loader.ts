import {
  fetchPackageSize,
  type FetchOptions,
  type PackageSize,
} from '../api/bundlephobia.js';
import { getCached, setCached } from '../cache/cache.js';

export interface LoadOptions extends FetchOptions {
  /** When true, ignore any cached value and always hit the network. */
  noCache?: boolean;
  /** Cache time-to-live in ms. */
  ttlMs?: number;
}

/** Resolve a package spec, using the local cache when possible. */
export async function loadPackageSize(
  spec: string,
  options: LoadOptions = {},
): Promise<PackageSize> {
  if (!options.noCache) {
    const cached = getCached(spec, options.ttlMs);
    if (cached) return cached;
  }
  const value = await fetchPackageSize(spec, options);
  setCached(spec, value);
  return value;
}

export interface SettledResult {
  spec: string;
  value?: PackageSize;
  error?: Error;
}

/**
 * Resolve many specs with bounded concurrency, never rejecting — failures are
 * captured per-spec so a single bad package doesn't sink the whole batch.
 */
export async function loadMany(
  specs: string[],
  options: LoadOptions = {},
  concurrency = 5,
  onSettled?: (result: SettledResult) => void,
): Promise<SettledResult[]> {
  const results: SettledResult[] = new Array(specs.length);
  let cursor = 0;

  async function worker(): Promise<void> {
    while (cursor < specs.length) {
      const index = cursor++;
      const spec = specs[index];
      try {
        const value = await loadPackageSize(spec, options);
        results[index] = { spec, value };
      } catch (err) {
        results[index] = {
          spec,
          error: err instanceof Error ? err : new Error(String(err)),
        };
      }
      onSettled?.(results[index]);
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, specs.length) },
    () => worker(),
  );
  await Promise.all(workers);
  return results;
}
