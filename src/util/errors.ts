import chalk from 'chalk';
import { BundlephobiaError } from '../api/bundlephobia.js';

/** Turn any error into a concise, actionable one-line message. */
export function friendlyError(err: unknown): string {
  if (err instanceof BundlephobiaError) {
    switch (err.code) {
      case 'PACKAGE_NOT_FOUND':
        return `${chalk.red('not found')} — no such package/version on npm`;
      case 'BUILD_ERROR':
        return `${chalk.red('build failed')} — Bundlephobia couldn't bundle this package`;
      case 'RATE_LIMITED':
        return `${chalk.yellow('rate limited')} — too many requests, try again shortly`;
      case 'TIMEOUT':
        return `${chalk.yellow('timed out')} — the API took too long to respond`;
      case 'NETWORK':
        return `${chalk.red('network error')} — ${err.message}`;
      default:
        return `${chalk.red('error')} — ${err.message}`;
    }
  }
  return `${chalk.red('error')} — ${err instanceof Error ? err.message : String(err)}`;
}
