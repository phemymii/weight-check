import fs from 'node:fs';
import path from 'node:path';
import chalk from 'chalk';
import ora from 'ora';
import { loadMany } from '../util/loader.js';
import { printFailures, hardFailureCount } from '../util/failures.js';
import { classify } from '../format/colors.js';
import { formatBytes } from '../format/bytes.js';
import { renderTable, bar, type Column } from '../format/table.js';
import { toJson, type CommonOptions } from './shared.js';
import type { PackageSize } from '../api/bundlephobia.js';

export interface ScanOptions extends CommonOptions {
  /** Directory containing package.json (default cwd). */
  project?: string;
  /** Include devDependencies. */
  dev?: boolean;
  /** Include only devDependencies (skip runtime deps). */
  devOnly?: boolean;
  /** Cap the number of packages scanned. */
  top?: number;
  /** Recursively discover and audit every project under the directory. */
  recursive?: boolean;
  /** How deep to search for projects in recursive mode. */
  depth?: number;
}

interface PackageJson {
  name?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

/** Directories that never contain first-party projects worth scanning. */
const IGNORED_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  '.next',
  '.nuxt',
  '.cache',
  '.turbo',
  'vendor',
]);

interface DiscoveredProject {
  dir: string;
  manifest: PackageJson;
}

/** Recursively find every project (a directory with a package.json). */
function findProjects(root: string, maxDepth: number): DiscoveredProject[] {
  const found: DiscoveredProject[] = [];

  const walk = (dir: string, depth: number): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    const manifest = readManifest(path.join(dir, 'package.json'));
    if (manifest) found.push({ dir, manifest });

    if (depth >= maxDepth) return;
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (IGNORED_DIRS.has(entry.name)) continue;
      // Skip hidden dirs (.git, .vscode, …) but allow the search root itself.
      if (entry.name.startsWith('.')) continue;
      walk(path.join(dir, entry.name), depth + 1);
    }
  };

  walk(root, 0);
  return found;
}

function readManifest(pkgPath: string): PackageJson | undefined {
  try {
    return JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as PackageJson;
  } catch {
    return undefined;
  }
}

/** Turn a name + range specifier into a Bundlephobia-friendly spec. */
export function toSpec(name: string, range: string): string {
  const cleaned = range.trim();
  // Only pin when the range resolves to a concrete-ish semver.
  const match = /^[\^~>=<\sv]*(\d+\.\d+\.\d+(?:-[\w.]+)?)/.exec(cleaned);
  if (match) return `${name}@${match[1]}`;
  // workspace:, file:, git, npm:alias, "*", "latest" → just use latest.
  return name;
}

/** Audit every dependency in a project's package.json. */
export async function scanCommand(options: ScanOptions): Promise<number> {
  if (options.recursive) return scanRecursive(options);

  const root = path.resolve(options.project ?? process.cwd());
  const pkgPath = path.join(root, 'package.json');

  const manifest = readManifest(pkgPath);
  if (!manifest) {
    console.error(chalk.red(`Could not read package.json at ${pkgPath}`));
    return 1;
  }

  const specs = collectSpecs(manifest, options);
  if (specs.length === 0) {
    console.error(chalk.yellow('No dependencies found to scan.'));
    return 1;
  }

  const spinner = options.json
    ? null
    : ora(`Scanning ${specs.length} dependencies...`).start();
  let done = 0;
  const results = await loadMany(specs, options, 6, () => {
    if (spinner) spinner.text = `Scanned ${++done}/${specs.length} dependencies...`;
  });
  spinner?.stop();

  const ok = results
    .filter((r) => r.value)
    .map((r) => r.value!)
    .sort((a, b) => b.gzip - a.gzip) as PackageSize[];
  const failures = results
    .filter((r) => r.error)
    .map((r) => ({ spec: r.spec, error: r.error! }));

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          project: manifest.name ?? path.basename(root),
          totalGzip: ok.reduce((s, p) => s + p.gzip, 0),
          packages: ok.map((p) => toJson(p, options.maxBytes)),
          failures: failures.map((f) => ({ spec: f.spec, error: f.error.message })),
        },
        null,
        2,
      ),
    );
    return computeExit(ok, options, failures);
  }

  const title = manifest.name ?? path.basename(root);
  renderProjectScan(title, ok, failures, options);
  return computeExit(ok, options, failures);
}

/** Print the human-readable single-project scan report. */
function renderProjectScan(
  title: string,
  ok: PackageSize[],
  failures: { spec: string; error: Error }[],
  options: ScanOptions,
): void {
  console.log('');
  console.log(`  ${chalk.bold.white('weight-check scan')}  ${chalk.gray(title)}`);
  console.log('');

  if (ok.length > 0) {
    console.log(renderScanTable(ok, options.maxBytes));

    const totalGzip = ok.reduce((s, p) => s + p.gzip, 0);
    const totalValue = chalk.bold(classify(totalGzip).paint(formatBytes(totalGzip)));
    const installCount = ok.filter((p) => p.source === 'install').length;
    const bundleCount = ok.length - installCount;
    console.log('');
    console.log(
      `  ${chalk.bold('Total weight')}  ${totalValue} ${chalk.gray('(gzip / tarball)')} ` +
        chalk.gray(`across ${ok.length} packages`),
    );
    if (installCount > 0) {
      console.log(
        `  ${chalk.yellow('ℹ')}  ${installCount} via npm install size` +
          chalk.gray(` · ${bundleCount} via Bundlephobia`) +
          chalk.gray(' — RN/Expo/native packages can\'t be browser-bundled'),
      );
    }

    const heavy = ok.filter((p) => {
      const v = classify(p.gzip).verdict;
      return v === 'heavy' || v === 'massive';
    });
    if (heavy.length > 0) {
      const label = `${heavy.length} heavy package${heavy.length > 1 ? 's' : ''}`;
      console.log(
        `  ${chalk.yellow('⚠')}  ${label}: ` +
          chalk.yellow(heavy.map((p) => p.name).join(', ')),
      );
    }
  }

  printFailures(failures);
  console.log('');
}

/** Build the per-package table for a single-project scan. */
function renderScanTable(ok: PackageSize[], maxBytes?: number): string {
  const heaviest = ok[0].gzip;
  const columns: Column[] = [
    { header: 'Package', align: 'left' },
    { header: 'Version', align: 'left' },
    { header: 'Gzip/Tar', align: 'right' },
    { header: 'Source', align: 'left' },
    { header: 'Share', align: 'left' },
    { header: 'Deps', align: 'right' },
  ];
  if (maxBytes !== undefined) columns.push({ header: 'Budget', align: 'left' });

  const rows = ok.map((p) => {
    const verdict = classify(p.gzip);
    const source =
      p.source === 'install' ? chalk.yellow('install') : chalk.gray('bundle');
    const cells = [
      chalk.white(p.name),
      chalk.gray(p.version),
      verdict.paint(formatBytes(p.gzip)),
      source,
      bar(p.gzip, heaviest, 16, verdict.paint),
      chalk.white(String(p.dependencyCount)),
    ];
    if (maxBytes !== undefined) {
      cells.push(p.gzip > maxBytes ? chalk.red('✗ over') : chalk.green('✓ ok'));
    }
    return cells;
  });
  return renderTable(columns, rows);
}

/** Recursively audit every project found beneath the target directory. */
async function scanRecursive(options: ScanOptions): Promise<number> {
  const root = path.resolve(options.project ?? process.cwd());
  const maxDepth = options.depth ?? 4;

  const discoverSpinner = options.json ? null : ora('Discovering projects...').start();
  const projects = findProjects(root, maxDepth)
    .map((p) => ({ ...p, specs: collectSpecs(p.manifest, options) }))
    .filter((p) => p.specs.length > 0);
  discoverSpinner?.stop();

  if (projects.length === 0) {
    console.error(chalk.yellow(`No projects with dependencies found under ${root}`));
    return 1;
  }

  // Fetch each unique package spec once, no matter how many projects share it.
  const uniqueSpecs = [...new Set(projects.flatMap((p) => p.specs))];
  const spinner = options.json
    ? null
    : ora(
        `Scanning ${uniqueSpecs.length} unique packages across ${projects.length} projects...`,
      ).start();
  let done = 0;
  const results = await loadMany(uniqueSpecs, options, 8, () => {
    if (spinner) spinner.text = `Measured ${++done}/${uniqueSpecs.length} packages...`;
  });
  spinner?.stop();

  const sizeMap = new Map<string, PackageSize>();
  for (const r of results) if (r.value) sizeMap.set(r.spec, r.value);
  const failures = results
    .filter((r) => r.error)
    .map((r) => ({ spec: r.spec, error: r.error! }));

  // How many projects each package appears in (for the "most shared" stat).
  const usageCount = new Map<string, number>();
  for (const project of projects) {
    for (const spec of new Set(project.specs)) {
      usageCount.set(spec, (usageCount.get(spec) ?? 0) + 1);
    }
  }

  const projectSummaries = projects
    .map((project) => {
      const sized = project.specs
        .map((spec) => sizeMap.get(spec))
        .filter((v): v is PackageSize => Boolean(v));
      const totalGzip = sized.reduce((s, p) => s + p.gzip, 0);
      return {
        name: project.manifest.name ?? path.basename(project.dir),
        dir: project.dir,
        packageCount: sized.length,
        totalGzip,
      };
    })
    .sort((a, b) => b.totalGzip - a.totalGzip);

  const uniquePackages = [...sizeMap.values()].sort((a, b) => b.gzip - a.gzip);
  const uniqueFootprint = uniquePackages.reduce((s, p) => s + p.gzip, 0);
  const combined = projectSummaries.reduce((s, p) => s + p.totalGzip, 0);

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          root,
          projectCount: projects.length,
          combinedGzip: combined,
          uniqueFootprintGzip: uniqueFootprint,
          projects: projectSummaries,
          packages: uniquePackages.map((p) => ({
            ...toJson(p, options.maxBytes),
            usedInProjects: usageCount.get(specForPackage(p, uniqueSpecs, sizeMap)) ?? 1,
          })),
          failures: failures.map((f) => ({ spec: f.spec, error: f.error.message })),
        },
        null,
        2,
      ),
    );
    return computeExit(uniquePackages, options, failures);
  }

  console.log('');
  console.log(
    `  ${chalk.bold.white('weight-check scan')} ${chalk.gray('--recursive')}  ${chalk.gray(root)}`,
  );
  const subtitle = `${projects.length} projects · ${uniqueSpecs.length} unique packages`;
  console.log(`  ${chalk.gray(subtitle)}`);
  console.log('');

  // Per-project ranking.
  const maxProjectGzip = projectSummaries[0]?.totalGzip ?? 0;
  const projectRows = projectSummaries.map((p) => {
    const verdict = classify(p.totalGzip);
    return [
      chalk.white(p.name),
      chalk.white(String(p.packageCount)),
      verdict.paint(formatBytes(p.totalGzip)),
      bar(p.totalGzip, maxProjectGzip, 18, verdict.paint),
    ];
  });
  console.log(
    renderTable(
      [
        { header: 'Project', align: 'left' },
        { header: 'Deps', align: 'right' },
        { header: 'Weight', align: 'right' },
        { header: 'Share', align: 'left' },
      ],
      projectRows,
    ),
  );

  // Heaviest packages across everything.
  const heaviest = uniquePackages.slice(0, 10);
  if (heaviest.length > 0) {
    console.log('');
    console.log(`  ${chalk.bold('Heaviest packages')} ${chalk.gray('(across all projects)')}`);
    const maxGzip = heaviest[0].gzip;
    const heavyRows = heaviest.map((p) => {
      const verdict = classify(p.gzip);
      const spec = specForPackage(p, uniqueSpecs, sizeMap);
      const used = usageCount.get(spec) ?? 1;
      const usedLabel = `${used} project${used > 1 ? 's' : ''}`;
      const source =
        p.source === 'install' ? chalk.yellow('install') : chalk.gray('bundle');
      return [
        chalk.white(p.name),
        verdict.paint(formatBytes(p.gzip)),
        source,
        bar(p.gzip, maxGzip, 16, verdict.paint),
        chalk.gray(usedLabel),
      ];
    });
    console.log(
      renderTable(
        [
          { header: 'Package', align: 'left' },
          { header: 'Gzip/Tar', align: 'right' },
          { header: 'Source', align: 'left' },
          { header: 'Size', align: 'left' },
          { header: 'Used in', align: 'left' },
        ],
        heavyRows,
      ),
    );
  }

  // Totals.
  const combinedValue = chalk.bold(classify(combined).paint(formatBytes(combined)));
  const uniqueValue = chalk.bold(
    classify(uniqueFootprint).paint(formatBytes(uniqueFootprint)),
  );
  const uniqueNote = chalk.gray(`(${uniquePackages.length} distinct packages)`);
  console.log('');
  console.log(
    `  ${chalk.bold('Combined weight')}    ${combinedValue} ${chalk.gray('(counting shared deps once per project)')}`,
  );
  console.log(`  ${chalk.bold('Unique footprint')}   ${uniqueValue} ${uniqueNote}`);

  const mostShared = [...usageCount.entries()]
    .filter(([spec]) => sizeMap.has(spec))
    .sort((a, b) => b[1] - a[1])[0];
  if (mostShared && mostShared[1] > 1) {
    const pkg = sizeMap.get(mostShared[0])!;
    const sharedNote = chalk.gray(`— used in ${mostShared[1]} projects`);
    console.log(
      `  ${chalk.bold('Most shared')}        ${chalk.cyan(pkg.name)} ${sharedNote}`,
    );
  }

  printFailures(failures);
  console.log('');

  return computeExit(uniquePackages, options, failures);
}

/** Resolve which spec produced a given PackageSize (for usage lookups). */
function specForPackage(
  pkg: PackageSize,
  specs: string[],
  sizeMap: Map<string, PackageSize>,
): string {
  for (const spec of specs) {
    if (sizeMap.get(spec) === pkg) return spec;
  }
  return pkg.name;
}

function collectSpecs(manifest: PackageJson, options: ScanOptions): string[] {
  const entries: Record<string, string> = {};
  if (!options.devOnly) Object.assign(entries, manifest.dependencies ?? {});
  if (options.dev || options.devOnly) Object.assign(entries, manifest.devDependencies ?? {});

  let specs = Object.entries(entries).map(([name, range]) => toSpec(name, range));
  if (options.top && options.top > 0) specs = specs.slice(0, options.top);
  return specs;
}

function computeExit(
  ok: PackageSize[],
  options: ScanOptions,
  failures: { error: Error }[],
): number {
  if (options.maxBytes !== undefined && ok.some((p) => p.gzip > options.maxBytes!)) {
    return 1;
  }
  // Soft failures (rare after npm fallback) don't fail the process — budgets do.
  return hardFailureCount(failures) > 0 ? 1 : 0;
}
