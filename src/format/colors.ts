import chalk from 'chalk';

/**
 * Weight verdicts based on the gzipped size — the number that actually travels
 * over the wire. Thresholds are deliberately opinionated to nudge developers
 * toward leaner choices.
 */
export type Verdict = 'featherweight' | 'light' | 'moderate' | 'heavy' | 'massive';

export interface VerdictInfo {
  verdict: Verdict;
  label: string;
  /** Apply the verdict's colour to a string. */
  paint: (text: string) => string;
  /** Single-character sparkline/severity glyph. */
  glyph: string;
}

const ORANGE = '#ff8c00';

// Ascending gzip thresholds in bytes.
const THRESHOLDS: Array<{ max: number; info: Omit<VerdictInfo, 'paint'> }> = [
  { max: 5 * 1024, info: { verdict: 'featherweight', label: 'Featherweight', glyph: '●' } },
  { max: 20 * 1024, info: { verdict: 'light', label: 'Light', glyph: '●' } },
  { max: 50 * 1024, info: { verdict: 'moderate', label: 'Moderate', glyph: '●' } },
  { max: 100 * 1024, info: { verdict: 'heavy', label: 'Heavy', glyph: '●' } },
  { max: Infinity, info: { verdict: 'massive', label: 'Massive', glyph: '●' } },
];

function painterFor(verdict: Verdict): (text: string) => string {
  switch (verdict) {
    case 'featherweight':
      return (t) => chalk.greenBright(t);
    case 'light':
      return (t) => chalk.green(t);
    case 'moderate':
      return (t) => chalk.yellow(t);
    case 'heavy':
      return (t) => chalk.hex(ORANGE)(t);
    case 'massive':
      return (t) => chalk.red(t);
  }
}

/** Classify a gzipped byte count into a colourised verdict. */
export function classify(gzipBytes: number): VerdictInfo {
  const match =
    THRESHOLDS.find((t) => gzipBytes <= t.max) ?? THRESHOLDS[THRESHOLDS.length - 1];
  return { ...match.info, paint: painterFor(match.info.verdict) };
}

/** Paint a gzipped size string according to its verdict. */
export function paintSize(gzipBytes: number, text: string): string {
  return classify(gzipBytes).paint(text);
}
