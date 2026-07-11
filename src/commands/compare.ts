import chalk from 'chalk';
import ora from 'ora';
import { loadMany } from '../util/loader.js';
import { printFailures, hardFailureCount } from '../util/failures.js';
import { classify } from '../format/colors.js';
import { formatBytes, formatDelta } from '../format/bytes.js';
import { downloadEstimates } from '../format/time.js';
import { renderTable, bar, type Column } from '../format/table.js';
import { toJson, type CommonOptions } from './shared.js';
import type { PackageSize } from '../api/bundlephobia.js';

/**
 * Compare several alternatives head-to-head (e.g. `moment`, `dayjs`,
 * `date-fns`), sorted lightest-first with the winner highlighted and a delta
 * versus the lightest option.
 */
export async function compareCommand(
  specs: string[],
  options: CommonOptions,
): Promise<number> {
  if (specs.length < 2) {
    console.error(chalk.red('Compare needs at least two packages.'));
    console.error(chalk.gray('Usage: weight-check compare <pkg-a> <pkg-b> ...'));
    return 1;
  }

  const spinner = options.json ? null : ora(`Comparing ${specs.length} packages...`).start();
  const results = await loadMany(specs, options, 5);
  spinner?.stop();

  const ok = results.filter((r) => r.value).map((r) => r.value!) as PackageSize[];
  const failures = results
    .filter((r) => r.error)
    .map((r) => ({ spec: r.spec, error: r.error! }));

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          packages: [...ok]
            .sort((a, b) => a.gzip - b.gzip)
            .map((p) => toJson(p, options.maxBytes)),
          failures: failures.map((f) => ({ spec: f.spec, error: f.error.message })),
        },
        null,
        2,
      ),
    );
    return hardFailureCount(failures) > 0 ? 1 : 0;
  }

  if (ok.length === 0) {
    printFailures(failures);
    console.log('');
    return 1;
  }

  const sorted = [...ok].sort((a, b) => a.gzip - b.gzip);
  const lightest = sorted[0];
  const heaviest = sorted[sorted.length - 1];

  const columns: Column[] = [
    { header: '', align: 'left' },
    { header: 'Package', align: 'left' },
    { header: 'Gzip/Tar', align: 'right' },
    { header: 'Source', align: 'left' },
    { header: 'vs lightest', align: 'right' },
    { header: 'Relative', align: 'left' },
    { header: 'Slow 3G', align: 'right' },
  ];

  const rows = sorted.map((p) => {
    const verdict = classify(p.gzip);
    const isWinner = p === lightest;
    const delta = p.gzip - lightest.gzip;
    const marker = isWinner ? chalk.green('★') : ' ';
    const deltaText = isWinner
      ? chalk.green('baseline')
      : chalk.gray(formatDelta(delta));
    const source =
      p.source === 'install' ? chalk.yellow('install') : chalk.gray('bundle');
    return [
      marker,
      isWinner ? chalk.bold.green(p.name) : chalk.white(p.name),
      verdict.paint(formatBytes(p.gzip)),
      source,
      deltaText,
      bar(p.gzip, heaviest.gzip, 18, verdict.paint),
      chalk.gray(downloadEstimates(p.gzip)[0].formatted),
    ];
  });

  console.log('');
  console.log(renderTable(columns, rows));

  const savings = heaviest.gzip - lightest.gzip;
  if (savings > 0) {
    const pct = Math.round((savings / heaviest.gzip) * 100);
    console.log('');
    console.log(
      `  ${chalk.green('★')} ${chalk.bold.green(lightest.name)} is the lightest — ` +
        `${chalk.bold(formatBytes(savings))} (${pct}%) smaller than ${chalk.bold(heaviest.name)}.`,
    );
  }

  printFailures(failures);
  console.log('');
  return hardFailureCount(failures) > 0 ? 1 : 0;
}
