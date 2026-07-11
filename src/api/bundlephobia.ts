/**
 * Minimal, dependency-free client for the Bundlephobia public API.
 *
 * Docs (unofficial): https://bundlephobia.com/api/size?package=<name>@<version>
 */

const API_BASE = 'https://bundlephobia.com/api';

/** A single dependency's approximate contribution to the bundle. */
export interface DependencySize {
  name: string;
  approximateSize: number;
}

/**
 * Where the size numbers came from.
 * - `bundle` — Bundlephobia minified / min+gzip (browser cost)
 * - `install` — npm registry unpacked / tarball (install cost; used when
 *   Bundlephobia can't build RN/Expo/native/type packages)
 */
export type SizeSource = 'bundle' | 'install';

/** The subset of the Bundlephobia `size` payload we care about. */
export interface PackageSize {
  name: string;
  version: string;
  description?: string;
  repository?: string;
  /** Minified size (bundle) or unpacked size (install), in bytes. */
  size: number;
  /** Minified+gzip (bundle) or tarball size (install), in bytes. */
  gzip: number;
  /** Number of direct + transitive dependencies. */
  dependencyCount: number;
  /** Per-dependency breakdown of the bundle (largest contributors). */
  dependencySizes: DependencySize[];
  /** Whether the package ships an ES module build (better tree-shaking). */
  hasJSModule: boolean;
  hasJSNext: boolean;
  /** Whether the package declares side effects (hurts tree-shaking). */
  hasSideEffects: boolean;
  scoped: boolean;
  /** Measurement source. Defaults to `bundle` for cached legacy entries. */
  source?: SizeSource;
}

export type BundlephobiaErrorCode =
  | 'PACKAGE_NOT_FOUND'
  | 'BUILD_ERROR'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'UNKNOWN';

/** Typed error so callers can render friendly, actionable messages. */
export class BundlephobiaError extends Error {
  code: BundlephobiaErrorCode;
  packageName: string;
  status?: number;

  constructor(
    code: BundlephobiaErrorCode,
    packageName: string,
    message: string,
    status?: number,
  ) {
    super(message);
    this.name = 'BundlephobiaError';
    this.code = code;
    this.packageName = packageName;
    this.status = status;
  }
}

export interface FetchOptions {
  /** Per-request timeout in milliseconds. Default 20_000. */
  timeoutMs?: number;
  /** Number of retry attempts on transient failures. Default 2. */
  retries?: number;
}

interface RawSizeResponse {
  name?: string;
  version?: string;
  description?: string;
  repository?: string;
  size?: number;
  gzip?: number;
  dependencyCount?: number;
  dependencySizes?: DependencySize[];
  hasJSModule?: boolean | string;
  hasJSNext?: boolean | string;
  hasSideEffects?: boolean | string[];
  scoped?: boolean;
  error?: { code?: string; message?: string };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Fetch the bundle size for a single package spec (e.g. `lodash`,
 * `lodash@4.17.21`, or `@scope/pkg@1.2.3`).
 */
export async function fetchPackageSize(
  spec: string,
  options: FetchOptions = {},
): Promise<PackageSize> {
  const { timeoutMs = 20_000, retries = 2 } = options;
  const url = `${API_BASE}/size?package=${encodeURIComponent(spec)}&record=true`;

  let lastError: BundlephobiaError | undefined;

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) {
      // Exponential backoff for transient failures.
      await sleep(400 * 2 ** (attempt - 1));
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'weight-check (https://github.com/phemymii/weight-check)',
          Accept: 'application/json',
        },
      });

      if (!res.ok) {
        const err = await classifyHttpError(res, spec);
        // Rate limiting is transient — worth retrying.
        if (err.code === 'RATE_LIMITED') {
          lastError = err;
          continue;
        }
        throw err;
      }

      const data = (await res.json()) as RawSizeResponse;
      return normalize(spec, data);
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof BundlephobiaError) {
        // Non-transient — surface immediately.
        if (err.code !== 'RATE_LIMITED' && err.code !== 'NETWORK') throw err;
        lastError = err;
        continue;
      }
      if (err instanceof Error && err.name === 'AbortError') {
        lastError = new BundlephobiaError(
          'TIMEOUT',
          spec,
          `Request timed out after ${timeoutMs}ms`,
        );
        continue;
      }
      lastError = new BundlephobiaError(
        'NETWORK',
        spec,
        err instanceof Error ? err.message : String(err),
      );
      continue;
    } finally {
      clearTimeout(timer);
    }
  }

  throw (
    lastError ??
    new BundlephobiaError('UNKNOWN', spec, 'Failed to fetch package size')
  );
}

async function classifyHttpError(
  res: Response,
  spec: string,
): Promise<BundlephobiaError> {
  let code: BundlephobiaErrorCode = 'UNKNOWN';
  let message = `Request failed with status ${res.status}`;

  try {
    const body = (await res.json()) as RawSizeResponse;
    if (body?.error?.message) message = body.error.message;
    const apiCode = body?.error?.code;
    if (apiCode === 'PackageNotFoundError') code = 'PACKAGE_NOT_FOUND';
    else if (apiCode === 'BuildError') code = 'BUILD_ERROR';
  } catch {
    /* body was not JSON — fall back to status-based classification */
  }

  if (res.status === 404) code = 'PACKAGE_NOT_FOUND';
  else if (res.status === 429) code = 'RATE_LIMITED';
  else if (res.status >= 500) code = 'BUILD_ERROR';

  return new BundlephobiaError(code, spec, message, res.status);
}

/** Coerce Bundlephobia's loosely-typed payload into our strict shape. */
function normalize(spec: string, data: RawSizeResponse): PackageSize {
  if (data.error) {
    const code =
      data.error.code === 'PackageNotFoundError'
        ? 'PACKAGE_NOT_FOUND'
        : 'BUILD_ERROR';
    throw new BundlephobiaError(
      code,
      spec,
      data.error.message ?? 'Unknown API error',
    );
  }

  if (typeof data.size !== 'number' || typeof data.gzip !== 'number') {
    throw new BundlephobiaError(
      'BUILD_ERROR',
      spec,
      'Bundlephobia could not build this package (no size data returned)',
    );
  }

  const toBool = (v: boolean | string | string[] | undefined): boolean => {
    if (Array.isArray(v)) return v.length > 0;
    if (typeof v === 'string') return v !== 'false' && v !== '';
    return Boolean(v);
  };

  return {
    name: data.name ?? spec,
    version: data.version ?? 'latest',
    description: data.description,
    repository: data.repository,
    size: data.size,
    gzip: data.gzip,
    dependencyCount: data.dependencyCount ?? 0,
    dependencySizes: Array.isArray(data.dependencySizes)
      ? data.dependencySizes
      : [],
    hasJSModule: toBool(data.hasJSModule),
    hasJSNext: toBool(data.hasJSNext),
    hasSideEffects: toBool(data.hasSideEffects),
    scoped: Boolean(data.scoped),
    source: 'bundle',
  };
}
