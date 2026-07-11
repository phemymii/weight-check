import chalk from 'chalk';
import { BundlephobiaError } from '../api/bundlephobia.js';
import { friendlyError } from './errors.js';

const MAX_LISTED = 8;

/** Print failures compactly — list a few, then summarise the rest. */
export function printFailures(
  failures: { spec: string; error: Error }[],
): void {
  if (failures.length === 0) return;

  console.log('');
  console.log(
    chalk.gray(
      `  ${failures.length} package(s) could not be measured (even via npm registry):`,
    ),
  );

  const listed = failures.slice(0, MAX_LISTED);
  for (const f of listed) {
    console.log(`  ${chalk.bold(f.spec)}  ${friendlyError(f.error)}`);
  }

  const remaining = failures.length - listed.length;
  if (remaining > 0) {
    console.log(chalk.gray(`  …and ${remaining} more.`));
  }
}

/**
 * Unmeasurable packages shouldn't fail CI by default — budgets should.
 * Only hard-fail when something is genuinely missing / network-broken.
 */
export function hardFailureCount(failures: { error: Error }[]): number {
  return failures.filter((f) => {
    if (!(f.error instanceof BundlephobiaError)) return true;
    return (
      f.error.code === 'PACKAGE_NOT_FOUND' ||
      f.error.code === 'NETWORK' ||
      f.error.code === 'TIMEOUT' ||
      f.error.code === 'RATE_LIMITED'
    );
  }).length;
}
