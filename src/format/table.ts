import chalk from 'chalk';

/** Regex matching ANSI escape sequences so we can measure *visible* width. */
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\u001b\[[0-9;]*m/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, '');
}

export function visibleWidth(text: string): number {
  return stripAnsi(text).length;
}

export type Align = 'left' | 'right';

export interface Column {
  header: string;
  align?: Align;
}

function pad(text: string, width: number, align: Align): string {
  const gap = Math.max(0, width - visibleWidth(text));
  const spaces = ' '.repeat(gap);
  return align === 'right' ? spaces + text : text + spaces;
}

/**
 * Render a compact, box-drawing table. Cell strings may contain chalk colours;
 * widths are computed from their visible (ANSI-stripped) length.
 */
export function renderTable(columns: Column[], rows: string[][]): string {
  const widths = columns.map((col, i) => {
    const cells = rows.map((r) => visibleWidth(r[i] ?? ''));
    return Math.max(visibleWidth(col.header), ...cells, 0);
  });

  const dim = (s: string) => chalk.gray(s);
  const line = (left: string, mid: string, right: string) =>
    dim(left + widths.map((w) => '─'.repeat(w + 2)).join(mid) + right);

  const renderRow = (cells: string[]) =>
    dim('│') +
    columns
      .map((col, i) => ' ' + pad(cells[i] ?? '', widths[i], col.align ?? 'left') + ' ')
      .join(dim('│')) +
    dim('│');

  const out: string[] = [];
  out.push(line('┌', '┬', '┐'));
  out.push(renderRow(columns.map((c) => chalk.bold(c.header))));
  out.push(line('├', '┼', '┤'));
  for (const row of rows) out.push(renderRow(row));
  out.push(line('└', '┴', '┘'));
  return out.join('\n');
}

/**
 * Render a horizontal bar for a value relative to a max, e.g. `████████░░`.
 * `paint` colours the filled portion.
 */
export function bar(
  value: number,
  max: number,
  width = 24,
  paint: (s: string) => string = (s) => s,
): string {
  if (max <= 0) return chalk.gray('░'.repeat(width));
  const filled = Math.max(0, Math.min(width, Math.round((value / max) * width)));
  return paint('█'.repeat(filled)) + chalk.gray('░'.repeat(width - filled));
}
