import type { JudgeInput } from '@zxbench/types';
import { reviewedRepairBlocks } from '../evaluators/reviewedRepair.js';

export interface UnifiedDiffResult {
  identical: boolean;
  diff: string;
  addedLines: number;
  removedLines: number;
}

export interface UnifiedDiffOptions {
  fromLabel?: string;
  toLabel?: string;
  contextLines?: number;
}

/** Extracts candidate code from structured patch or Markdown code blocks in raw output. */
export function extractCandidateCodeForDiff(
  input: Pick<JudgeInput, 'candidateAnswer' | 'rawModelOutput'>,
): string | undefined {
  const patch = input.candidateAnswer?.patch;
  if (typeof patch === 'string' && patch.trim().length > 0) {
    return patch;
  }
  const raw = input.rawModelOutput ?? '';
  if (!raw.trim()) return undefined;

  const blocks = reviewedRepairBlocks(raw);
  if (blocks.length === 1 && blocks[0].text.trim().length > 0) {
    return blocks[0].text;
  }
  if (blocks.length > 1) {
    const nonAux = blocks.filter((b) => {
      const lang = (b.lang ?? '').trim().toLowerCase();
      return !['diff', 'patch', 'sh', 'bash', 'shell', 'console', 'text', 'plaintext', 'json', 'yaml', 'markdown', 'md'].includes(lang)
        && b.text.trim().length > 0;
    });
    const chosen = nonAux.length > 0 ? nonAux : blocks.filter((b) => b.text.trim().length > 0);
    if (chosen.length === 1) return chosen[0].text;
    const joined = chosen.map((b) => b.text).join('\n\n');
    if (joined) return joined;
  }

  const fenceMatch = raw.match(/```(?:[a-zA-Z0-9_+-]+)?[ \t]*\r?\n([\s\S]*?)```/);
  if (fenceMatch && fenceMatch[1].trim().length > 0) {
    return fenceMatch[1];
  }
  return undefined;
}

type DiffOp =
  | { kind: 'equal'; line: string; origLine: number; candLine: number }
  | { kind: 'remove'; line: string; origLine: number }
  | { kind: 'add'; line: string; candLine: number };

function splitNormalizedLines(text: string): string[] {
  const normalized = text.replace(/\r\n?/g, '\n');
  if (normalized === '') return [];
  const lines = normalized.split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

function lcsDiffOps(origLines: string[], candLines: string[]): DiffOp[] {
  let prefix = 0;
  while (
    prefix < origLines.length
    && prefix < candLines.length
    && origLines[prefix] === candLines[prefix]
  ) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < origLines.length - prefix
    && suffix < candLines.length - prefix
    && origLines[origLines.length - 1 - suffix] === candLines[candLines.length - 1 - suffix]
  ) {
    suffix++;
  }

  const ops: DiffOp[] = [];
  for (let i = 0; i < prefix; i++) {
    ops.push({ kind: 'equal', line: origLines[i], origLine: i + 1, candLine: i + 1 });
  }

  const midOrig = origLines.slice(prefix, origLines.length - suffix);
  const midCand = candLines.slice(prefix, candLines.length - suffix);
  const m = midOrig.length;
  const n = midCand.length;

  if (m === 0) {
    for (let j = 0; j < n; j++) {
      ops.push({ kind: 'add', line: midCand[j], candLine: prefix + j + 1 });
    }
  } else if (n === 0) {
    for (let i = 0; i < m; i++) {
      ops.push({ kind: 'remove', line: midOrig[i], origLine: prefix + i + 1 });
    }
  } else if (m * n > 2_500_000) {
    // Fallback for unusually huge files without risking excessive DP memory
    for (let i = 0; i < m; i++) {
      ops.push({ kind: 'remove', line: midOrig[i], origLine: prefix + i + 1 });
    }
    for (let j = 0; j < n; j++) {
      ops.push({ kind: 'add', line: midCand[j], candLine: prefix + j + 1 });
    }
  } else {
    const dp = new Int32Array((m + 1) * (n + 1));
    const width = n + 1;
    for (let i = m - 1; i >= 0; i--) {
      const rowOffset = i * width;
      const nextRowOffset = (i + 1) * width;
      for (let j = n - 1; j >= 0; j--) {
        if (midOrig[i] === midCand[j]) {
          dp[rowOffset + j] = dp[nextRowOffset + j + 1] + 1;
        } else {
          const down = dp[nextRowOffset + j];
          const right = dp[rowOffset + j + 1];
          dp[rowOffset + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midOrig[i] === midCand[j]) {
        ops.push({
          kind: 'equal',
          line: midOrig[i],
          origLine: prefix + i + 1,
          candLine: prefix + j + 1,
        });
        i++;
        j++;
      } else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) {
        ops.push({ kind: 'remove', line: midOrig[i], origLine: prefix + i + 1 });
        i++;
      } else {
        ops.push({ kind: 'add', line: midCand[j], candLine: prefix + j + 1 });
        j++;
      }
    }
    while (i < m) {
      ops.push({ kind: 'remove', line: midOrig[i], origLine: prefix + i + 1 });
      i++;
    }
    while (j < n) {
      ops.push({ kind: 'add', line: midCand[j], candLine: prefix + j + 1 });
      j++;
    }
  }

  for (let k = 0; k < suffix; k++) {
    const oi = origLines.length - suffix + k;
    const ci = candLines.length - suffix + k;
    ops.push({ kind: 'equal', line: origLines[oi], origLine: oi + 1, candLine: ci + 1 });
  }

  return ops;
}

/** Computes a deterministic unified line diff between original and candidate code. */
export function computeUnifiedDiff(
  original: string,
  candidate: string,
  options: UnifiedDiffOptions = {},
): UnifiedDiffResult {
  const fromLabel = options.fromLabel ?? 'original';
  const toLabel = options.toLabel ?? 'candidate';
  const contextLines = Math.max(0, options.contextLines ?? 3);

  const origLines = splitNormalizedLines(original);
  const candLines = splitNormalizedLines(candidate);
  const ops = lcsDiffOps(origLines, candLines);

  let addedLines = 0;
  let removedLines = 0;
  const changeIndices: number[] = [];
  for (let idx = 0; idx < ops.length; idx++) {
    if (ops[idx].kind === 'add') {
      addedLines++;
      changeIndices.push(idx);
    } else if (ops[idx].kind === 'remove') {
      removedLines++;
      changeIndices.push(idx);
    }
  }

  if (changeIndices.length === 0) {
    return {
      identical: true,
      diff: '(no differences — candidate code is line-for-line identical to source)',
      addedLines: 0,
      removedLines: 0,
    };
  }

  // Group changed indices into unified hunks separated by > 2 * contextLines equal lines
  const hunks: Array<{ start: number; end: number }> = [];
  for (const idx of changeIndices) {
    const start = Math.max(0, idx - contextLines);
    const end = Math.min(ops.length - 1, idx + contextLines);
    const prev = hunks[hunks.length - 1];
    if (prev && start <= prev.end + 1) {
      prev.end = end;
    } else {
      hunks.push({ start, end });
    }
  }

  const out: string[] = [`--- ${fromLabel}`, `+++ ${toLabel}`];
  for (const hunk of hunks) {
    const slice = ops.slice(hunk.start, hunk.end + 1);
    let origStart = 0;
    let origCount = 0;
    let candStart = 0;
    let candCount = 0;

    for (const op of slice) {
      if (op.kind === 'equal' || op.kind === 'remove') {
        if (origStart === 0) origStart = op.origLine;
        origCount++;
      }
      if (op.kind === 'equal' || op.kind === 'add') {
        if (candStart === 0) candStart = op.candLine;
        candCount++;
      }
    }
    if (origCount === 0) {
      // Pure insertion: find preceding original line if any
      let prevOrig = 0;
      for (let k = hunk.start - 1; k >= 0; k--) {
        const op = ops[k];
        if (op.kind === 'equal' || op.kind === 'remove') {
          prevOrig = op.origLine;
          break;
        }
      }
      origStart = prevOrig;
    }
    if (candCount === 0) {
      let prevCand = 0;
      for (let k = hunk.start - 1; k >= 0; k--) {
        const op = ops[k];
        if (op.kind === 'equal' || op.kind === 'add') {
          prevCand = op.candLine;
          break;
        }
      }
      candStart = prevCand;
    }

    out.push(`@@ -${origStart},${origCount} +${candStart},${candCount} @@`);
    for (const op of slice) {
      if (op.kind === 'equal') out.push(` ${op.line}`);
      else if (op.kind === 'remove') out.push(`-${op.line}`);
      else out.push(`+${op.line}`);
    }
  }

  return {
    identical: false,
    diff: out.join('\n'),
    addedLines,
    removedLines,
  };
}
