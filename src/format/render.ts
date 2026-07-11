import chalk from 'chalk';
import type { PackageSize } from '../api/bundlephobia.js';
import { classify } from './colors.js';
import { formatBytes } from './bytes.js';
import { downloadEstimates } from './time.js';
import { bar } from './table.js';

const INDENT = '  ';

function label(text: string): string {
  return chalk.cyan(text.padEnd(16));
}

/** Render the full, detailed single-package report. */
export function renderReport(pkg: PackageSize): string {
  const verdict = classify(pkg.gzip);
  const lines: string[] = [];

  // Header
  lines.push('');
  lines.push(
    `${INDENT}${chalk.bold.white(pkg.name)}${chalk.gray('@')}${chalk.white(pkg.version)}  ${verdict.paint(`${verdict.glyph} ${verdict.label}`)}`,
  );
  if (pkg.description) {
    lines.push(`${INDENT}${chalk.gray(truncate(pkg.description, 68))}`);
  }
  lines.push('');

  // Core sizes
  lines.push(`${INDENT}${label('Minified')}${chalk.white(formatBytes(pkg.size))}`);
  lines.push(
    `${INDENT}${label('Minified + gzip')}${verdict.paint(chalk.bold(formatBytes(pkg.gzip)))}`,
  );
  lines.push('');

  // Download times
  lines.push(`${INDENT}${chalk.bold('Download time')} ${chalk.gray('(gzipped)')}`);
  for (const est of downloadEstimates(pkg.gzip)) {
    lines.push(
      `${INDENT}${label('  ' + est.label)}${chalk.white(est.formatted)}`,
    );
  }
  lines.push('');

  // Tree-shaking / composition signals
  const treeShake = pkg.hasJSModule
    ? chalk.green('yes (ships ESM)')
    : chalk.yellow('no ESM build');
  const sideEffects = pkg.hasSideEffects
    ? chalk.yellow('declared')
    : chalk.green('none');
  lines.push(`${INDENT}${label('Dependencies')}${chalk.white(String(pkg.dependencyCount))}`);
  lines.push(`${INDENT}${label('Tree-shakeable')}${treeShake}`);
  lines.push(`${INDENT}${label('Side effects')}${sideEffects}`);
  lines.push('');

  // Composition breakdown
  const composition = topContributors(pkg);
  if (composition.length > 1) {
    lines.push(`${INDENT}${chalk.bold('Composition')} ${chalk.gray('(approx. minified)')}`);
    const max = composition[0].approximateSize;
    for (const dep of composition) {
      const paint = classify(dep.approximateSize / 4).paint; // rough gzip-equivalent
      const name = truncate(dep.name, 18).padEnd(18);
      lines.push(
        `${INDENT}  ${chalk.white(name)} ${bar(dep.approximateSize, max, 20, paint)} ${chalk.gray(formatBytes(dep.approximateSize))}`,
      );
    }
    lines.push('');
  }

  return lines.join('\n');
}

/** Largest dependency contributors, capped for readability. */
function topContributors(pkg: PackageSize, limit = 6) {
  return [...pkg.dependencySizes]
    .sort((a, b) => b.approximateSize - a.approximateSize)
    .slice(0, limit);
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max - 1) + '…';
}
