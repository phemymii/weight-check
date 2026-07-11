import {
  BundlephobiaError,
  fetchPackageSize,
  type FetchOptions,
  type PackageSize,
} from '../api/bundlephobia.js';
import { fetchNpmInstallSize, parseSpec } from '../api/npm.js';
import { getCached, setCached } from '../cache/cache.js';

export interface LoadOptions extends FetchOptions {
  /** When true, ignore any cached value and always hit the network. */
  noCache?: boolean;
  /** Cache time-to-live in ms. */
  ttlMs?: number;
  /**
   * Skip the npm-registry fallback and only accept Bundlephobia sizes.
   * Useful when you specifically want browser-bundle cost.
   */
  bundleOnly?: boolean;
}

/**
 * Packages Bundlephobia essentially never builds — skip straight to npm
 * install size so Expo/RN scans don't sit on 12s timeouts per package.
 */
export function likelyUnbundlable(spec: string): boolean {
  const { name } = parseSpec(spec);
  if (name.startsWith('@types/')) return true;
  if (name.startsWith('@expo/') || name === 'expo' || name.startsWith('expo-')) {
    return true;
  }
  if (
    name.startsWith('@react-native') ||
    name.startsWith('react-native') ||
    name.includes('react-native')
  ) {
    return true;
  }
  // Common native-only ecosystems Bundlephobia can't webpack.
  if (
    name.startsWith('@shopify/react-native') ||
    name.startsWith('@gorhom/') ||
    name.startsWith('@stripe/stripe-react-native') ||
    name.startsWith('@lodev09/react-native')
  ) {
    return true;
  }
  return false;
}

/** Errors where Bundlephobia can't measure the package but npm still can. */
function isFallbackWorthy(err: unknown): boolean {
  if (!(err instanceof BundlephobiaError)) return false;
  return (
    err.code === 'BUILD_ERROR' ||
    err.code === 'TIMEOUT' ||
    err.code === 'UNKNOWN' ||
    (err.code === 'PACKAGE_NOT_FOUND' &&
      /unsupported|cannot be built|type packages/i.test(err.message))
  );
}

/**
 * Resolve a package spec: Bundlephobia first (true browser cost), then fall
 * back to npm install size for packages BP can't build (RN, Expo, native…).
 */
export async function loadPackageSize(
  spec: string,
  options: LoadOptions = {},
): Promise<PackageSize> {
  if (!options.noCache) {
    const cached = getCached(spec, options.ttlMs);
    if (cached) return cached;
  }

  // Known-unbundlable → npm install size immediately.
  if (!options.bundleOnly && likelyUnbundlable(spec)) {
    const value = await fetchNpmInstallSize(spec, {
      timeoutMs: options.timeoutMs ?? 20_000,
    });
    setCached(spec, value);
    return value;
  }

  // With fallback enabled, fail Bundlephobia faster — don't burn a minute
  // retrying a package it will never build.
  const bpOptions: FetchOptions = {
    ...options,
    retries: options.bundleOnly ? (options.retries ?? 2) : Math.min(options.retries ?? 1, 1),
    timeoutMs: options.bundleOnly
      ? (options.timeoutMs ?? 20_000)
      : Math.min(options.timeoutMs ?? 12_000, 12_000),
  };

  try {
    const value = await fetchPackageSize(spec, bpOptions);
    setCached(spec, value);
    return value;
  } catch (err) {
    if (options.bundleOnly || !isFallbackWorthy(err)) throw err;

    const value = await fetchNpmInstallSize(spec, {
      timeoutMs: options.timeoutMs ?? 20_000,
    });
    setCached(spec, value);
    return value;
  }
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
