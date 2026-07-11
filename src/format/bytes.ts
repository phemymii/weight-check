/** Human-readable byte formatting and parsing utilities. */

const UNITS = ['B', 'KB', 'MB', 'GB'] as const;

/**
 * Format a byte count into a compact human string, e.g. `72.3 KB`.
 * Uses base-1024 (KiB) which matches Bundlephobia's own display.
 */
export function formatBytes(bytes: number, fractionDigits = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const exponent = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    UNITS.length - 1,
  );
  const value = bytes / 1024 ** exponent;
  const digits = exponent === 0 ? 0 : fractionDigits;
  return `${value.toFixed(digits)} ${UNITS[exponent]}`;
}

/**
 * Parse a human size string into bytes. Accepts `500kb`, `1.5 MB`, `2048`,
 * `120 KiB`, etc. Returns `undefined` when the input can't be parsed.
 */
export function parseBytes(input: string): number | undefined {
  const match = /^\s*([\d.]+)\s*(b|kb|kib|mb|mib|gb|gib)?\s*$/i.exec(input);
  if (!match) return undefined;
  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value)) return undefined;
  const unit = (match[2] ?? 'b').toLowerCase();
  const multipliers: Record<string, number> = {
    b: 1,
    kb: 1024,
    kib: 1024,
    mb: 1024 ** 2,
    mib: 1024 ** 2,
    gb: 1024 ** 3,
    gib: 1024 ** 3,
  };
  return Math.round(value * multipliers[unit]);
}

/** Format a signed delta, e.g. `+12.4 KB` / `-3.1 KB`. */
export function formatDelta(bytes: number): string {
  const sign = bytes > 0 ? '+' : bytes < 0 ? '-' : '';
  return `${sign}${formatBytes(Math.abs(bytes))}`;
}
