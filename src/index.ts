#!/usr/bin/env node

import { createRequire } from 'node:module';
import { Command } from 'commander';
import chalk from 'chalk';
import { parseBytes } from './format/bytes.js';
import { clearCache, cacheLocation } from './cache/cache.js';
import { checkCommand } from './commands/check.js';
import { compareCommand } from './commands/compare.js';
import { scanCommand } from './commands/scan.js';
import type { CommonOptions } from './commands/shared.js';

const require = createRequire(import.meta.url);
const pkg = require('../package.json') as { version: string };

interface RawCommonOptions {
  json?: boolean;
  cache?: boolean; // commander sets this false for --no-cache
  maxSize?: string;
  ttl?: string;
  timeout?: string;
  bundleOnly?: boolean;
}

/** Attach the flags every data-fetching command shares. */
function withCommonOptions(cmd: Command): Command {
  return cmd
    .option('--json', 'output machine-readable JSON', false)
    .option('--no-cache', 'bypass the local cache and always hit the network')
    .option('--bundle-only', 'only use Bundlephobia (skip npm install-size fallback)', false)
    .option('-m, --max-size <size>', 'budget threshold, e.g. "50kb" (exit 1 if exceeded)')
    .option('--ttl <days>', 'cache lifetime in days', '7')
    .option('--timeout <ms>', 'per-request timeout in milliseconds', '20000');
}

/** Convert commander's raw option bag into our typed CommonOptions. */
function resolveCommon(raw: RawCommonOptions): CommonOptions {
  const options: CommonOptions = {
    json: Boolean(raw.json),
    noCache: raw.cache === false,
    bundleOnly: Boolean(raw.bundleOnly),
    ttlMs: Math.max(0, Number.parseFloat(raw.ttl ?? '7')) * 24 * 60 * 60 * 1000,
    timeoutMs: Math.max(1000, Number.parseInt(raw.timeout ?? '20000', 10)),
  };

  if (raw.maxSize) {
    const bytes = parseBytes(raw.maxSize);
    if (bytes === undefined) {
      console.error(chalk.red(`Invalid --max-size value: "${raw.maxSize}"`));
      process.exit(1);
    }
    options.maxBytes = bytes;
  }
  return options;
}

const program = new Command();

program
  .name('weight-check')
  .description(
    'Pre-install bundle checker — inspect the minified & gzipped cost of any\nnpm dependency before you install it. The "look before you leap" tool.',
  )
  .version(pkg.version, '-v, --version', 'print the version')
  .showHelpAfterError();

// ── Default command: check one or more packages ───────────────────────────
withCommonOptions(
  program
    .argument('[packages...]', 'package spec(s) to check, e.g. lodash react@18.2.0')
    .action(async (packages: string[], raw: RawCommonOptions) => {
      const code = await checkCommand(packages, resolveCommon(raw));
      process.exitCode = code;
    }),
);

// ── compare ────────────────────────────────────────────────────────────────
withCommonOptions(
  program
    .command('compare')
    .alias('vs')
    .description('compare multiple packages head-to-head, lightest first')
    .argument('<packages...>', 'two or more package specs to compare')
    .action(async (packages: string[], raw: RawCommonOptions) => {
      const code = await compareCommand(packages, resolveCommon(raw));
      process.exitCode = code;
    }),
);

// ── scan ─────────────────────────────────────────────────────────────────��─
withCommonOptions(
  program
    .command('scan')
    .description("audit every dependency in a project's package.json")
    .option('-p, --project <path>', 'directory containing package.json', process.cwd())
    .option('-r, --recursive', 'discover and audit every project under the directory', false)
    .option('--depth <n>', 'how deep to search for projects in recursive mode', '4')
    .option('--dev', 'also include devDependencies', false)
    .option('--dev-only', 'scan only devDependencies', false)
    .option('--top <n>', 'limit to the first N dependencies (per project)')
    .action(
      async (
        raw: RawCommonOptions & {
          project?: string;
          recursive?: boolean;
          depth?: string;
          dev?: boolean;
          devOnly?: boolean;
          top?: string;
        },
      ) => {
        const code = await scanCommand({
          ...resolveCommon(raw),
          project: raw.project,
          recursive: raw.recursive,
          depth: raw.depth ? Number.parseInt(raw.depth, 10) : undefined,
          dev: raw.dev,
          devOnly: raw.devOnly,
          top: raw.top ? Number.parseInt(raw.top, 10) : undefined,
        });
        process.exitCode = code;
      },
    ),
);

// ── cache ───────────────────────────────────────────────────────────────────
const cache = program.command('cache').description('manage the local size cache');
cache
  .command('clear')
  .description('remove all cached package sizes')
  .action(() => {
    const count = clearCache();
    console.log(chalk.green(`Cleared ${count} cached entr${count === 1 ? 'y' : 'ies'}.`));
  });
cache
  .command('path')
  .description('print the cache file location')
  .action(() => {
    console.log(cacheLocation());
  });

// Nudge users toward examples when they run with no args.
program.addHelpText(
  'after',
  `
${chalk.bold('Examples:')}
  ${chalk.gray('$')} weight-check lodash
  ${chalk.gray('$')} weight-check react react-dom axios
  ${chalk.gray('$')} weight-check lodash@4.17.21 --max-size 25kb
  ${chalk.gray('$')} weight-check compare moment dayjs date-fns
  ${chalk.gray('$')} weight-check scan --dev
  ${chalk.gray('$')} weight-check scan -r -p ~/Projects   ${chalk.gray('# audit every project')}
  ${chalk.gray('$')} weight-check scan --max-size 100kb --json
`,
);

try {
  await program.parseAsync();
} catch (err) {
  console.error(chalk.red(err instanceof Error ? err.message : String(err)));
  process.exit(1);
}
