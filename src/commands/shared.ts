import chalk from 'chalk';
import type { PackageSize } from '../api/bundlephobia.js';
import { classify } from '../format/colors.js';
import { formatBytes } from '../format/bytes.js';
import { downloadEstimates } from '../format/time.js';
import { renderTable, type Column } from '../format/table.js';

/** Options shared across every command, populated from global CLI flags. */
export interface CommonOptions {
  json?: boolean;
  noCache?: boolean;
  ttlMs?: number;
  /** Budget in bytes (gzip / tarball). Exceeding it marks the package as over-budget. */
  maxBytes?: number;
  timeoutMs?: number;
  /** Only accept Bundlephobia sizes — skip npm install-size fallback. */
  bundleOnly?: boolean;
}

/** A single row of tabular results. */
export interface Row {
  pkg: PackageSize;
  overBudget: boolean;
}

/**
 * Render a comparison/summary table for many packages. When `maxBytes` is set,
 * a Budget column shows pass/fail per package.
 */
export function renderList(rows: Row[], maxBytes?: number): string {
  const columns: Column[] = [
    { header: 'Package', align: 'left' },
    { header: 'Version', align: 'left' },
    { header: 'Size', align: 'right' },
    { header: 'Gzip/Tar', align: 'right' },
    { header: 'Source', align: 'left' },
    { header: 'Deps', align: 'right' },
    { header: 'Verdict', align: 'left' },
  ];
  if (maxBytes !== undefined) columns.push({ header: 'Budget', align: 'left' });

  const body = rows.map(({ pkg, overBudget }) => {
    const verdict = classify(pkg.gzip);
    const source =
      pkg.source === 'install' ? chalk.yellow('install') : chalk.gray('bundle');
    const cells = [
      chalk.white(pkg.name),
      chalk.gray(pkg.version),
      chalk.white(formatBytes(pkg.size)),
      verdict.paint(formatBytes(pkg.gzip)),
      source,
      chalk.white(String(pkg.dependencyCount)),
      verdict.paint(`${verdict.glyph} ${verdict.label}`),
    ];
    if (maxBytes !== undefined) {
      cells.push(overBudget ? chalk.red('✗ over') : chalk.green('✓ ok'));
    }
    return cells;
  });

  return renderTable(columns, body);
}

/** Serialise a PackageSize for `--json` output. */
export function toJson(pkg: PackageSize, maxBytes?: number) {
  const [slow3g, fourG] = downloadEstimates(pkg.gzip);
  return {
    name: pkg.name,
    version: pkg.version,
    description: pkg.description,
    size: pkg.size,
    gzip: pkg.gzip,
    source: pkg.source ?? 'bundle',
    dependencyCount: pkg.dependencyCount,
    hasJSModule: pkg.hasJSModule,
    hasSideEffects: pkg.hasSideEffects,
    verdict: classify(pkg.gzip).verdict,
    download: {
      slow3g: slow3g.seconds,
      emerging4g: fourG.seconds,
    },
    overBudget: maxBytes !== undefined ? pkg.gzip > maxBytes : undefined,
    dependencySizes: pkg.dependencySizes,
  };
}
