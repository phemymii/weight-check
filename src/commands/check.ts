import chalk from 'chalk';
import ora from 'ora';
import { loadMany } from '../util/loader.js';
import { printFailures, hardFailureCount } from '../util/failures.js';
import { renderReport } from '../format/render.js';
import { formatBytes } from '../format/bytes.js';
import { renderList, toJson, type CommonOptions, type Row } from './shared.js';

/**
 * Check one or more packages. A single package gets the rich, detailed report;
 * multiple packages render as a compact comparison table.
 *
 * @returns process exit code (1 when a hard failure occurs or a budget is exceeded).
 */
export async function checkCommand(
  specs: string[],
  options: CommonOptions,
): Promise<number> {
  if (specs.length === 0) {
    console.error(chalk.red('No package specified.'));
    console.error(chalk.gray('Usage: weight-check <package>[@version] ...'));
    return 1;
  }

  const spinner = options.json
    ? null
    : ora(`Checking ${specs.length} package${specs.length > 1 ? 's' : ''}...`).start();

  const results = await loadMany(specs, options, 5, (r) => {
    if (spinner) spinner.text = r.error ? `${r.spec} failed` : `Checked ${r.spec}`;
  });
  spinner?.stop();

  const ok: Row[] = [];
  const failures: { spec: string; error: Error }[] = [];
  let overBudgetCount = 0;

  for (const r of results) {
    if (r.value) {
      const overBudget =
        options.maxBytes !== undefined && r.value.gzip > options.maxBytes;
      if (overBudget) overBudgetCount++;
      ok.push({ pkg: r.value, overBudget });
    } else if (r.error) {
      failures.push({ spec: r.spec, error: r.error });
    }
  }

  if (options.json) {
    const payload = {
      packages: ok.map((r) => toJson(r.pkg, options.maxBytes)),
      failures: failures.map((f) => ({ spec: f.spec, error: f.error.message })),
    };
    console.log(JSON.stringify(payload, null, 2));
    return hardFailureCount(failures) > 0 || overBudgetCount > 0 ? 1 : 0;
  }

  if (ok.length === 1 && failures.length === 0) {
    console.log(renderReport(ok[0].pkg));
    printBudgetNote(ok[0], options);
  } else if (ok.length > 0) {
    console.log('');
    console.log(renderList(ok, options.maxBytes));
    printTotals(ok);
  }

  printFailures(failures);
  console.log('');

  return hardFailureCount(failures) > 0 || overBudgetCount > 0 ? 1 : 0;
}

function printBudgetNote(row: Row, options: CommonOptions): void {
  if (options.maxBytes === undefined) return;
  const budget = formatBytes(options.maxBytes);
  if (row.overBudget) {
    console.log(
      `  ${chalk.red('✗ over budget')} — exceeds your ${chalk.bold(budget)} limit`,
    );
  } else {
    console.log(`  ${chalk.green('✓ within budget')} — under your ${chalk.bold(budget)} limit`);
  }
}

function printTotals(rows: Row[]): void {
  const totalGzip = rows.reduce((sum, r) => sum + r.pkg.gzip, 0);
  const totalMin = rows.reduce((sum, r) => sum + r.pkg.size, 0);
  const installCount = rows.filter((r) => r.pkg.source === 'install').length;
  console.log('');
  console.log(
    `  ${chalk.bold('Total')}  ${chalk.gray(formatBytes(totalMin) + ',')} ${chalk.bold(formatBytes(totalGzip))} ${chalk.gray('across ' + rows.length + ' packages')}`,
  );
  if (installCount > 0) {
    console.log(
      `  ${chalk.yellow('ℹ')}  ${installCount} measured via npm install size (not browser bundle)`,
    );
  }
}
