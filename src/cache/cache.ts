import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PackageSize } from '../api/bundlephobia.js';

/**
 * A tiny, self-pruning JSON file cache stored in the OS temp dir. Bundle sizes
 * for a pinned version never change, so caching avoids hammering the API and
 * makes repeated `scan`/`compare` runs feel instant.
 */

interface CacheEntry {
  savedAt: number;
  value: PackageSize;
}

interface CacheFile {
  version: 1;
  entries: Record<string, CacheEntry>;
}

const CACHE_DIR = path.join(os.tmpdir(), 'weight-check');
const CACHE_PATH = path.join(CACHE_DIR, 'cache.json');

/** Default cache lifetime: 7 days. */
export const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function readCacheFile(): CacheFile {
  try {
    const raw = fs.readFileSync(CACHE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as CacheFile;
    if (parsed && parsed.version === 1 && parsed.entries) return parsed;
  } catch {
    /* missing or corrupt cache — start fresh */
  }
  return { version: 1, entries: {} };
}

function writeCacheFile(file: CacheFile): void {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(CACHE_PATH, JSON.stringify(file), 'utf8');
  } catch {
    /* caching is best-effort; never fail the CLI because of it */
  }
}

export function getCached(spec: string, ttlMs = DEFAULT_TTL_MS): PackageSize | undefined {
  if (ttlMs <= 0) return undefined;
  const file = readCacheFile();
  const entry = file.entries[spec];
  if (!entry) return undefined;
  if (Date.now() - entry.savedAt > ttlMs) return undefined;
  return entry.value;
}

export function setCached(spec: string, value: PackageSize): void {
  const file = readCacheFile();
  file.entries[spec] = { savedAt: Date.now(), value };
  writeCacheFile(file);
}

/** Remove every cached entry. Returns the number of entries cleared. */
export function clearCache(): number {
  const file = readCacheFile();
  const count = Object.keys(file.entries).length;
  writeCacheFile({ version: 1, entries: {} });
  return count;
}

export function cacheLocation(): string {
  return CACHE_PATH;
}
