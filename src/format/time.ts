/** Estimated download times over representative mobile connections. */

export interface ConnectionProfile {
  label: string;
  /** Effective throughput in bytes per second. */
  bytesPerSecond: number;
}

/**
 * Speeds mirror the profiles Bundlephobia displays. Values are the effective
 * download throughput (not the advertised link rate).
 *  - Slow 3G:     ~400 Kbps  =>  50 KB/s
 *  - Emerging 4G: ~7 Mbps    => 875 KB/s
 */
export const CONNECTION_PROFILES: ConnectionProfile[] = [
  { label: 'Slow 3G', bytesPerSecond: 50 * 1024 },
  { label: 'Emerging 4G', bytesPerSecond: 875 * 1024 },
];

/** Format a duration in seconds into a compact string (`120 ms`, `1.4 s`). */
export function formatDuration(seconds: number): string {
  if (seconds < 1) return `${Math.round(seconds * 1000)} ms`;
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 2 : 1)} s`;
  const mins = Math.floor(seconds / 60);
  const rem = Math.round(seconds % 60);
  return `${mins}m ${rem}s`;
}

export interface DownloadEstimate {
  label: string;
  seconds: number;
  formatted: string;
}

/** Compute download-time estimates for the given (gzipped) byte count. */
export function downloadEstimates(bytes: number): DownloadEstimate[] {
  return CONNECTION_PROFILES.map((profile) => {
    const seconds = bytes / profile.bytesPerSecond;
    return {
      label: profile.label,
      seconds,
      formatted: formatDuration(seconds),
    };
  });
}
