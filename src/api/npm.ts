/**
 * npm registry client — used as a fallback when Bundlephobia can't build a
 * package (React Native, Expo, native modules, type-only packages, etc.).
 *
 * Sizes here are install weight (tarball / unpacked on disk), not browser
 * bundle size. They still answer "how heavy is this dependency?" for any package.
 */

import type { PackageSize } from './bundlephobia.js';
import { BundlephobiaError } from './bundlephobia.js';

const REGISTRY = 'https://registry.npmjs.org';

export interface NpmFetchOptions {
  timeoutMs?: number;
}

interface NpmDist {
  size?: number;
  unpackedSize?: number;
  tarball?: string;
}

interface NpmVersionPayload {
  name?: string;
  version?: string;
  description?: string;
  repository?: string | { url?: string };
  dist?: NpmDist;
  dependencies?: Record<string, string>;
}

interface NpmPackagePayload {
  name?: string;
  description?: string;
  'dist-tags'?: { latest?: string };
  versions?: Record<string, NpmVersionPayload>;
}

/** Split `lodash@4.17.21` / `@scope/pkg@1.2.3` into name + optional version. */
export function parseSpec(spec: string): { name: string; version?: string } {
  if (spec.startsWith('@')) {
    const at = spec.indexOf('@', 1);
    if (at === -1) return { name: spec };
    return { name: spec.slice(0, at), version: spec.slice(at + 1) || undefined };
  }
  const at = spec.indexOf('@');
  if (at === -1) return { name: spec };
  return { name: spec.slice(0, at), version: spec.slice(at + 1) || undefined };
}

/**
 * Fetch install-size metadata from the npm registry and map it into our
 * PackageSize shape. `size` ≈ unpacked on disk; `gzip` ≈ published tarball.
 */
export async function fetchNpmInstallSize(
  spec: string,
  options: NpmFetchOptions = {},
): Promise<PackageSize> {
  const { timeoutMs = 20_000 } = options;
  const { name, version } = parseSpec(spec);
  const encoded = name.replace('/', '%2F');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    // Prefer the versioned endpoint when we have a concrete version —
    // smaller payload and no need to resolve dist-tags.
    const url =
      version && /^\d/.test(version)
        ? `${REGISTRY}/${encoded}/${encodeURIComponent(version)}`
        : `${REGISTRY}/${encoded}`;

    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'weight-check (https://github.com/phemymii/weight-check)',
        Accept: 'application/json',
      },
    });

    if (res.status === 404) {
      throw new BundlephobiaError(
        'PACKAGE_NOT_FOUND',
        spec,
        `Package not found on npm: ${spec}`,
        404,
      );
    }
    if (!res.ok) {
      throw new BundlephobiaError(
        'NETWORK',
        spec,
        `npm registry returned ${res.status}`,
        res.status,
      );
    }

    const data = (await res.json()) as NpmPackagePayload | NpmVersionPayload;
    const resolved = resolveVersion(data, version, name);
    return toPackageSize(resolved);
  } catch (err) {
    if (err instanceof BundlephobiaError) throw err;
    if (err instanceof Error && err.name === 'AbortError') {
      throw new BundlephobiaError(
        'TIMEOUT',
        spec,
        `npm registry timed out after ${timeoutMs}ms`,
      );
    }
    throw new BundlephobiaError(
      'NETWORK',
      spec,
      err instanceof Error ? err.message : String(err),
    );
  } finally {
    clearTimeout(timer);
  }
}

function resolveVersion(
  data: NpmPackagePayload | NpmVersionPayload,
  requested: string | undefined,
  fallbackName: string,
): NpmVersionPayload {
  // Versioned endpoint returns the version document directly.
  if ('dist' in data && data.dist) {
    return {
      ...data,
      name: data.name ?? fallbackName,
    };
  }

  const pack = data as NpmPackagePayload;
  const versions = pack.versions ?? {};
  const tag = requested && !requested.startsWith('^') && !requested.startsWith('~')
    ? requested
    : pack['dist-tags']?.latest;

  const versionDoc =
    (tag && versions[tag]) ||
    (requested && versions[requested]) ||
    versions[pack['dist-tags']?.latest ?? ''] ||
    Object.values(versions).at(-1);

  if (!versionDoc) {
    throw new BundlephobiaError(
      'PACKAGE_NOT_FOUND',
      fallbackName,
      `No publishable version found for ${fallbackName}`,
    );
  }

  return {
    ...versionDoc,
    name: versionDoc.name ?? pack.name ?? fallbackName,
    description: versionDoc.description ?? pack.description,
  };
}

function toPackageSize(doc: NpmVersionPayload): PackageSize {
  const unpacked = doc.dist?.unpackedSize;
  const tarball = doc.dist?.size;

  if (typeof unpacked !== 'number' && typeof tarball !== 'number') {
    throw new BundlephobiaError(
      'BUILD_ERROR',
      doc.name ?? 'unknown',
      'npm registry returned no size metadata for this package',
    );
  }

  const size = unpacked ?? tarball!;
  // Tarball is already compressed — closest proxy to "download weight".
  // Fall back to a rough ~30% estimate when only unpacked size exists.
  const gzip = tarball ?? Math.round(size * 0.3);

  const repo =
    typeof doc.repository === 'string'
      ? doc.repository
      : doc.repository?.url;

  return {
    name: doc.name ?? 'unknown',
    version: doc.version ?? 'latest',
    description: doc.description,
    repository: repo,
    size,
    gzip,
    dependencyCount: Object.keys(doc.dependencies ?? {}).length,
    dependencySizes: [],
    hasJSModule: false,
    hasJSNext: false,
    hasSideEffects: true,
    scoped: (doc.name ?? '').startsWith('@'),
    source: 'install',
  };
}
