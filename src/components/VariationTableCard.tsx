import { memo, useMemo } from 'react';
import katex from 'katex';

const KATEX_MACROS: Record<string, string> = {
  '\\R': '\\mathbb{R}',
  '\\N': '\\mathbb{N}',
  '\\Z': '\\mathbb{Z}',
  '\\Q': '\\mathbb{Q}',
  '\\C': '\\mathbb{C}',
  '\\K': '\\mathbb{K}',
  '\\vect': '\\vec{#1}',
  '\\degree': '^\\circ',
  '\\degres': '^\\circ',
  '\\leqslant': '\\leq',
  '\\geqslant': '\\geq',
};

const labelCache = new Map<string, string>();
const MAX_LABEL_CACHE = 300;

function renderMathLabel(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^\$+|\$+$/g, '')
    .replace(/−/g, '-')
    .replace(/−∞|-\s*∞/g, '-\\infty')
    .replace(/\+∞|\+\s*∞/g, '+\\infty')
    .replace(/∞/g, '\\infty')
    .replace(/π/g, '\\pi')
    .replace(/√(\d+|[a-zA-Z])/g, '\\sqrt{$1}')
    .replace(/√\(([^)]+)\)/g, '\\sqrt{$1}')
    .trim();
  if (!cleaned) return '';
  if (cleaned === '||' || cleaned === '‖') return '||';

  const cached = labelCache.get(cleaned);
  if (cached !== undefined) return cached;

  const needsKatex = /[\\^_{}'()+\-*/=<>≤≥≠]|^[a-zA-Z]$/.test(cleaned) || cleaned.includes('\\infty');
  if (!needsKatex) {
    return '';
  }
  try {
    const html = katex.renderToString(cleaned, {
      displayMode: false,
      throwOnError: false,
      strict: false,
      trust: false,
      output: 'html',
      errorColor: 'inherit',
      macros: KATEX_MACROS,
    });
    if (labelCache.size >= MAX_LABEL_CACHE) {
      const oldest = labelCache.keys().next().value;
      if (oldest !== undefined) labelCache.delete(oldest);
    }
    labelCache.set(cleaned, html);
    return html;
  } catch {
    return '';
  }
}

function MathCell({ value, className = '' }: { value: string; className?: string }) {
  const trimmed = value.trim();
  const html = useMemo(() => renderMathLabel(trimmed), [trimmed]);
  if (!trimmed) return null;
  if (html && html !== '||') {
    return (
      <span
        className={`tdbg-math-inline ${className}`}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }
  return <span className={className}>{trimmed}</span>;
}

export type SignToken =
  | { kind: 'sign'; value: '+' | '-' | string }
  | { kind: 'zero' }
  | { kind: 'doubleBar' }
  | { kind: 'singleBar' }
  | { kind: 'empty' };

export type VarStop = {
  /** Primary value (used for normal stops) */
  value?: string;
  /** Vertical position: 'top' | 'bottom' | 'mid' */
  pos?: 'top' | 'bottom' | 'mid';
  /** Forbidden value / asymptote double bar */
  isDoubleBar?: boolean;
  /** Left-hand limit at a double bar */
  leftValue?: string;
  leftPos?: 'top' | 'bottom';
  /** Right-hand limit at a double bar */
  rightValue?: string;
  rightPos?: 'top' | 'bottom';
};

export interface ParsedVariationTable {
  xLabel: string;
  xValues: string[];
  rows: Array<
    | { kind: 'sign'; label: string; tokens: SignToken[] }
    | { kind: 'variation'; label: string; stops: VarStop[]; arrows: Array<'up' | 'down' | 'flat' | 'none'> }
  >;
}

/** Extract braced groups `{...}` starting at index `start`. */
function readBalancedBrace(src: string, start: number): { value: string; next: number } | null {
  let i = start;
  while (i < src.length && /\s/.test(src[i])) i++;
  if (src[i] !== '{') return null;
  let depth = 1;
  let j = i + 1;
  while (j < src.length && depth > 0) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') depth--;
    j++;
  }
  if (depth !== 0) return null;
  return { value: src.slice(i + 1, j - 1), next: j };
}

/** Skip optional `[...]` argument. */
function skipOptionalBracket(src: string, start: number): number {
  let i = start;
  while (i < src.length && /\s/.test(src[i])) i++;
  if (src[i] !== '[') return i;
  let depth = 1;
  let j = i + 1;
  while (j < src.length && depth > 0) {
    if (src[j] === '[') depth++;
    else if (src[j] === ']') depth--;
    j++;
  }
  return j;
}

/** Split comma-separated list respecting nested `{...}` braces. */
function splitTopLevelCommas(input: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '{') depth++;
    else if (ch === '}') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim().length > 0 || out.length > 0) {
    out.push(cur.trim());
  }
  return out;
}

/** Parse LaTeX tkz-tab commands into our structured model. */
function parseTkzTab(raw: string): ParsedVariationTable | null {
  const initIdx = raw.indexOf('\\tkzTabInit');
  if (initIdx === -1) return null;

  let cur = skipOptionalBracket(raw, initIdx + '\\tkzTabInit'.length);
  const rowsMeta = readBalancedBrace(raw, cur);
  if (!rowsMeta) return null;
  cur = rowsMeta.next;
  const xGroup = readBalancedBrace(raw, cur);
  if (!xGroup) return null;

  const xValues = splitTopLevelCommas(xGroup.value).map((v) => v.replace(/^\$+|\$+$/g, '').trim());
  if (xValues.length < 2) return null;

  const rowSpecs = splitTopLevelCommas(rowsMeta.value).map((item) => {
    const slash = item.indexOf('/');
    const labelPart = slash >= 0 ? item.slice(0, slash) : item;
    return labelPart.replace(/^\$+|\$+$/g, '').trim();
  });

  const rows: ParsedVariationTable['rows'] = [];
  const cmdMatches = Array.from(raw.matchAll(/\\tkzTab(Line|Var)\b/g));
  const hasExplicitXLabel =
    rowSpecs.length > cmdMatches.length ||
    (rowSpecs.length > 0 && /^(?:x|t|n)$/i.test(rowSpecs[0]));
  const xLabel = hasExplicitXLabel ? rowSpecs[0] || 'x' : 'x';
  let rowSpecIdx = hasExplicitXLabel ? 1 : 0;

  const stripOuterBraces = (s: string) => s.trim().replace(/^\$+|\$+$/g, '').trim().replace(/^\{([\s\S]*)\}$/, '$1').trim();

  // Scan \tkzTabLine and \tkzTabVar in order
  for (const m of cmdMatches) {
    const kind = m[1];
    const afterOpt = skipOptionalBracket(raw, (m.index ?? 0) + m[0].length);
    const body = readBalancedBrace(raw, afterOpt);
    if (!body) continue;

    const label = rowSpecs[rowSpecIdx++] || (kind === 'Line' ? "f'(x)" : 'f(x)');
    const parts = splitTopLevelCommas(body.value);

    if (kind === 'Line') {
      const tokens: SignToken[] = parts.map((tok) => {
        const t = tok.replace(/^\$+|\$+$/g, '').trim().toLowerCase();
        if (t === '' || t === 'h') return { kind: 'empty' };
        if (t === 'd') return { kind: 'doubleBar' };
        if (t === 'z') return { kind: 'zero' };
        if (t === 't') return { kind: 'singleBar' };
        if (t === '+') return { kind: 'sign', value: '+' };
        if (t === '-') return { kind: 'sign', value: '−' };
        return { kind: 'sign', value: stripOuterBraces(tok) };
      });
      rows.push({ kind: 'sign', label, tokens });
    } else {
      const stops: VarStop[] = parts.map((rawPart) => {
        const p = rawPart.trim();
        if (/^[+-]D[+-]\//i.test(p) || /^D[+-]\//i.test(p) || /^[+-]D\//i.test(p)) {
          const segs = p.split('/');
          const prefix = segs[0].toUpperCase();
          const leftPos: 'top' | 'bottom' = prefix.startsWith('-') ? 'bottom' : 'top';
          const rightPos: 'top' | 'bottom' = prefix.endsWith('+') ? 'top' : prefix.endsWith('-') ? 'bottom' : leftPos === 'top' ? 'bottom' : 'top';
          return {
            isDoubleBar: true,
            leftValue: stripOuterBraces(segs[1] || ''),
            leftPos,
            rightValue: stripOuterBraces(segs[2] || ''),
            rightPos,
          };
        }
        if (/^R\//i.test(p)) {
          return { value: '', pos: 'mid' };
        }
        if (/^\+\//.test(p)) {
          return { value: stripOuterBraces(p.slice(2)), pos: 'top' };
        }
        if (/^-\//.test(p)) {
          return { value: stripOuterBraces(p.slice(2)), pos: 'bottom' };
        }
        return { value: stripOuterBraces(p), pos: 'mid' };
      });

      const arrows: Array<'up' | 'down' | 'flat' | 'none'> = [];
      for (let i = 0; i < stops.length - 1; i++) {
        const a = stops[i];
        const b = stops[i + 1];
        const startPos = a.isDoubleBar ? a.rightPos : a.pos;
        const endPos = b.isDoubleBar ? b.leftPos : b.pos;
        if (startPos === 'bottom' && endPos === 'top') arrows.push('up');
        else if (startPos === 'top' && endPos === 'bottom') arrows.push('down');
        else if (startPos === 'mid' || endPos === 'mid') arrows.push('none');
        else arrows.push('flat');
      }
      rows.push({ kind: 'variation', label, stops, arrows });
    }
  }

  if (rows.length === 0) return null;
  return { xLabel, xValues, rows };
}

function isSeparatorLine(line: string): boolean {
  const t = line.trim();
  if (!t) return true;
  return /^[\s|+\-─━═┼┬┴├┤┌┐└┘:*_]+$/.test(t);
}

function splitPipeRow(line: string): string[] {
  let clean = line
    .trim()
    .replace(/│/g, '|')
    .replace(/║/g, '||');
  if (clean.startsWith('|') && !clean.startsWith('||')) clean = clean.slice(1);
  if (clean.endsWith('|') && !clean.endsWith('||')) clean = clean.slice(0, -1);
  // Preserve `||` as a special token so forbidden values aren't collapsed to empty cells
  return clean
    .replace(/\|\|/g, ' \uE000DBAR\uE001 ')
    .split('|')
    .map((c) => c.trim());
}

/** Check if text looks like a French sign or variation table (ASCII/Unicode). */
export function looksLikeVariationTableText(raw: string): boolean {
  if (/\\tkzTab(Init|Line|Var)\b/.test(raw)) return true;
  const lines = raw
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !isSeparatorLine(l));
  if (lines.length < 2) return false;

  const hasPipeOrArrows = lines.some((l) => l.includes('|') || l.includes('│'));
  if (!hasPipeOrArrows) return false;

  const hasXRow = /^(?:x|\$x\$|t|\$t\$|n|\$n\$)\s*[|│]/i.test(lines[0]);
  const hasDerivOrFunc = lines.slice(1).some((l) =>
    /^(?:[fghy](?:'+|''|\^\{\([^)]+\)\})?\s*\([xtn]\)|signe|variation|variations|décroiss|croiss|lim)/i.test(
      l.replace(/\$/g, '')
    )
  );
  const hasVarSymbols = /[↗↘↑↓]|\\nearrow|\\searrow|\\uparrow|\\downarrow|(?:\|\||‖)/.test(raw);
  const hasSignTokens = /(?:^|[\s|│])[+-](?=[\s|│]|$)/.test(raw) && /(?:[\s|│]0(?=[\s|│]|$))/.test(raw);

  return hasXRow && (hasDerivOrFunc || hasVarSymbols || hasSignTokens);
}

/** Parse an ASCII / Unicode / pipe-formatted variation or sign table into our visual card model. */
function parseAsciiVariationTable(raw: string): ParsedVariationTable | null {
  const rawLines = raw.replace(/\r\n?/g, '\n').split('\n');
  const dataLines = rawLines
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !isSeparatorLine(l));
  if (dataLines.length < 2) return null;

  // Check if rows have label | content format
  const splitRows = dataLines.map((line) => {
    const clean = line.replace(/│/g, '|');
    const firstBar = clean.indexOf('|');
    if (firstBar === -1) return null;
    const label = clean.slice(0, firstBar).trim().replace(/^\$+|\$+$/g, '');
    const rest = clean.slice(firstBar + 1).replace(/\|$/, '');
    return { label, rest };
  });

  if (splitRows.some((r) => !r)) return null;
  const validRows = splitRows as Array<{ label: string; rest: string }>;

  const xRow = validRows[0];
  // Extract x values from first row (split on 2+ spaces, `|`, or `\uE000DBAR\uE001`)
  const xNorm = xRow.rest.replace(/\|\|/g, ' ').replace(/\|/g, '  ');
  const xValues = xNorm
    .split(/\s{2,}/)
    .map((v) => v.trim().replace(/^\$+|\$+$/g, ''))
    .filter(Boolean);

  // Fallback if single-spaced: `-∞ -1 1 +∞`
  const finalX =
    xValues.length >= 2
      ? xValues
      : xNorm
          .trim()
          .split(/\s+/)
          .filter(Boolean);

  if (finalX.length < 2) return null;

  const numStops = finalX.length;
  const numIntervals = numStops - 1;
  const rows: ParsedVariationTable['rows'] = [];

  for (let rIdx = 1; rIdx < validRows.length; rIdx++) {
    const { label, rest } = validRows[rIdx];
    const hasArrows = /[↗↘↑↓]|\\nearrow|\\searrow/.test(rest);
    const isVariationLabel = !label.includes("'") && !/signe/i.test(label) && /variation|^[fghy]\s*\(/i.test(label);

    if (hasArrows || isVariationLabel) {
      // Split by arrow tokens while keeping arrows
      const arrowNormalized = rest
        .replace(/\\nearrow|↗|↑/g, ' \uE000UP\uE001 ')
        .replace(/\\searrow|↘|↓/g, ' \uE000DN\uE001 ')
        .replace(/\|\||‖/g, ' \uE000DBAR\uE001 ')
        .replace(/\|/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      const parts = arrowNormalized.split(' ').filter(Boolean);
      const stops: VarStop[] = [];
      const arrows: Array<'up' | 'down' | 'flat' | 'none'> = [];

      let i = 0;
      let pendingArrow: 'up' | 'down' | null = null;
      const collectValue = (): string => {
        const chunks: string[] = [];
        while (
          i < parts.length &&
          parts[i] !== '\uE000UP\uE001' &&
          parts[i] !== '\uE000DN\uE001' &&
          parts[i] !== '\uE000DBAR\uE001'
        ) {
          chunks.push(parts[i]);
          i++;
        }
        return chunks.join(' ').trim();
      };

      while (i < parts.length) {
        if (parts[i] === '\uE000DBAR\uE001') {
          i++;
          const prevStop = stops[stops.length - 1];
          const rightVal = collectValue();
          if (prevStop && !prevStop.isDoubleBar) {
            const leftPos: 'top' | 'bottom' = pendingArrow === 'up' ? 'top' : pendingArrow === 'down' ? 'bottom' : prevStop.pos === 'top' ? 'top' : 'bottom';
            prevStop.isDoubleBar = true;
            prevStop.leftValue = prevStop.value;
            prevStop.leftPos = leftPos;
            prevStop.rightValue = rightVal;
            prevStop.rightPos = leftPos === 'top' ? 'bottom' : 'top';
          } else {
            stops.push({ isDoubleBar: true, leftValue: '', rightValue: rightVal });
          }
          continue;
        }
        if (parts[i] === '\uE000UP\uE001' || parts[i] === '\uE000DN\uE001') {
          const dir = parts[i] === '\uE000UP\uE001' ? 'up' : 'down';
          arrows.push(dir);
          pendingArrow = dir;
          i++;
          continue;
        }
        const val = collectValue();
        if (val) {
          stops.push({ value: val, pos: 'mid' });
        }
      }

      // Compute exact top/bottom vertical positions from arrows!
      for (let s = 0; s < stops.length; s++) {
        const stop = stops[s];
        const inArrow = s > 0 ? arrows[s - 1] : undefined;
        const outArrow = s < arrows.length ? arrows[s] : undefined;
        if (stop.isDoubleBar) {
          if (inArrow === 'up') stop.leftPos = 'top';
          else if (inArrow === 'down') stop.leftPos = 'bottom';
          if (outArrow === 'up') stop.rightPos = 'bottom';
          else if (outArrow === 'down') stop.rightPos = 'top';
        } else {
          if (inArrow === 'up' || outArrow === 'down') stop.pos = 'top';
          else if (inArrow === 'down' || outArrow === 'up') stop.pos = 'bottom';
          else stop.pos = 'mid';
        }
      }

      if (stops.length >= 2) {
        rows.push({ kind: 'variation', label: label || 'f(x)', stops, arrows });
      }
    } else {
      // Sign row: e.g. `+  0  -  ||  +`
      const cleanSign = rest
        .replace(/\|\||‖/g, ' \uE000DBAR\uE001 ')
        .replace(/\|/g, ' \uE000BAR\uE001 ')
        .replace(/\s+/g, ' ')
        .trim();
      const rawToks = cleanSign.split(' ').filter(Boolean);
      const tokens: SignToken[] = rawToks.map((tk) => {
        if (tk === '\uE000DBAR\uE001') return { kind: 'doubleBar' };
        if (tk === '\uE000BAR\uE001') return { kind: 'singleBar' };
        if (tk === '0') return { kind: 'zero' };
        if (tk === '-') return { kind: 'sign', value: '−' };
        if (tk === '+') return { kind: 'sign', value: '+' };
        return { kind: 'sign', value: tk };
      });

      // Pad sign tokens to interleaved format (sign, marker, sign, ...) when simple signs only
      if (tokens.length > 0 && tokens.length === numIntervals && tokens.every((t) => t.kind === 'sign')) {
        const interleaved: SignToken[] = [];
        for (let k = 0; k < tokens.length; k++) {
          interleaved.push(tokens[k]);
          if (k < tokens.length - 1) interleaved.push({ kind: 'zero' });
        }
        rows.push({ kind: 'sign', label: label || "f'(x)", tokens: interleaved });
      } else if (tokens.length > 0) {
        rows.push({ kind: 'sign', label: label || "f'(x)", tokens });
      }
    }
  }

  if (rows.length === 0) return null;
  return { xLabel: xRow.label || 'x', xValues: finalX, rows };
}

/** Attempt to parse a variation table from any supported raw text (tkz-tab or ASCII/Unicode). */
export function parseVariationTable(raw: string): ParsedVariationTable | null {
  if (/\\tkzTab(Init|Line|Var)\b/.test(raw)) {
    return parseTkzTab(raw);
  }
  return parseAsciiVariationTable(raw);
}

export const VariationTableCard = memo(function VariationTableCard({
  table,
}: {
  table: ParsedVariationTable;
}) {
  const numStops = table.xValues.length;
  const colSpan = Math.max(1, numStops - 1);

  return (
    <div className="tdbg-table-wrap my-4 w-full min-w-0 max-w-full overflow-x-auto rounded-xl border border-black/15 bg-white dark:border-white/15 dark:bg-[#1B1B1E]">
      <table className="w-full min-w-[380px] border-collapse text-sm select-text">
        <thead>
          <tr className="border-b border-black/15 bg-black/[0.03] dark:border-white/15 dark:bg-white/[0.05]">
            <th className="w-[88px] shrink-0 border-r border-black/15 px-3 py-2.5 text-center font-semibold dark:border-white/15">
              <MathCell value={table.xLabel} />
            </th>
            <th colSpan={colSpan * 2 + 1} className="px-3 py-2.5 font-normal">
              <div className="flex items-center justify-between gap-4">
                {table.xValues.map((xv, i) => (
                  <div
                    key={i}
                    className={`min-w-[2.2rem] text-center font-medium ${
                      i === 0 ? 'text-left' : i === numStops - 1 ? 'text-right' : 'text-center'
                    }`}
                  >
                    <MathCell value={xv} />
                  </div>
                ))}
              </div>
            </th>
          </tr>
        </thead>

        <tbody>
          {table.rows.map((row, rIdx) => {
            const isLast = rIdx === table.rows.length - 1;
            const rowBorder = isLast ? '' : 'border-b border-black/15 dark:border-white/15';

            if (row.kind === 'sign') {
              // Build slots strictly aligned across `numStops` columns
              const slots: SignToken[] = [];
              if (row.tokens.length === colSpan * 2 - 1) {
                slots.push(...row.tokens);
              } else {
                slots.push(...row.tokens);
              }

              return (
                <tr key={rIdx} className={rowBorder}>
                  <td className="border-r border-black/15 bg-black/[0.02] px-3 py-3 text-center font-medium dark:border-white/15 dark:bg-white/[0.03]">
                    <MathCell value={row.label} />
                  </td>
                  <td colSpan={colSpan * 2 + 1} className="px-3 py-2.5">
                    <div className="flex min-h-[34px] items-center justify-around gap-1">
                      {slots.map((tok, tIdx) => {
                        if (tok.kind === 'empty') {
                          return <span key={tIdx} className="flex-1" />;
                        }
                        if (tok.kind === 'doubleBar') {
                          return (
                            <span
                              key={tIdx}
                              aria-label="valeur interdite"
                              className="inline-flex h-8 w-2 shrink-0 items-center justify-center gap-[2px]"
                            >
                              <span className="h-full w-[1.5px] bg-[#0D0D0D] dark:bg-[#ECECEC]" />
                              <span className="h-full w-[1.5px] bg-[#0D0D0D] dark:bg-[#ECECEC]" />
                            </span>
                          );
                        }
                        if (tok.kind === 'singleBar') {
                          return (
                            <span
                              key={tIdx}
                              className="inline-flex h-8 w-px shrink-0 bg-black/35 dark:bg-white/35"
                            />
                          );
                        }
                        if (tok.kind === 'zero') {
                          return (
                            <span
                              key={tIdx}
                              className="relative inline-flex h-8 w-5 shrink-0 items-center justify-center"
                            >
                              <span className="h-full w-[1px] bg-black/30 dark:bg-white/30" />
                              <span className="absolute rounded-full bg-white px-1 text-[13px] font-semibold text-[#0D0D0D] dark:bg-[#1B1B1E] dark:text-[#ECECEC]">
                                0
                              </span>
                            </span>
                          );
                        }
                        return (
                          <span
                            key={tIdx}
                            className="flex-1 text-center text-[15px] font-semibold text-[#0D0D0D] dark:text-[#ECECEC]"
                          >
                            {tok.value}
                          </span>
                        );
                      })}
                    </div>
                  </td>
                </tr>
              );
            }

            // Variation row with smooth diagonal SVG arrows & exact top/bottom placement
            return (
              <tr key={rIdx} className={rowBorder}>
                <td className="border-r border-black/15 bg-black/[0.02] px-3 py-4 text-center font-medium align-middle dark:border-white/15 dark:bg-white/[0.03]">
                  <MathCell value={row.label} />
                </td>
                <td colSpan={colSpan * 2 + 1} className="px-3 py-3">
                  <div className="flex min-h-[92px] items-stretch justify-between gap-1">
                    {row.stops.map((stop, sIdx) => {
                      const arrow = sIdx < row.arrows.length ? row.arrows[sIdx] : null;
                      const posClass = (p?: 'top' | 'bottom' | 'mid') =>
                        p === 'top'
                          ? 'self-start'
                          : p === 'bottom'
                          ? 'self-end'
                          : 'self-center';

                      return (
                        <div key={sIdx} className="contents">
                          {stop.isDoubleBar ? (
                            <div className="flex shrink-0 items-stretch gap-1">
                              <div className={`min-w-[1.8rem] px-0.5 text-center text-[13px] font-medium ${posClass(stop.leftPos)}`}>
                                <MathCell value={stop.leftValue || ''} />
                              </div>
                              <div
                                aria-label="valeur interdite"
                                className="flex h-[88px] w-2 shrink-0 items-center justify-center gap-[2px] self-center"
                              >
                                <span className="h-full w-[1.5px] bg-[#0D0D0D] dark:bg-[#ECECEC]" />
                                <span className="h-full w-[1.5px] bg-[#0D0D0D] dark:bg-[#ECECEC]" />
                              </div>
                              <div className={`min-w-[1.8rem] px-0.5 text-center text-[13px] font-medium ${posClass(stop.rightPos)}`}>
                                <MathCell value={stop.rightValue || ''} />
                              </div>
                            </div>
                          ) : (
                            <div
                              className={`min-w-[2.2rem] shrink-0 px-1 text-center text-[13.5px] font-medium ${posClass(stop.pos)}`}
                            >
                              <MathCell value={stop.value || ''} />
                            </div>
                          )}

                          {arrow && arrow !== 'none' && (
                            <div className="flex flex-1 min-w-[44px] items-center justify-center px-1">
                              <svg
                                viewBox="0 0 100 60"
                                preserveAspectRatio="none"
                                className="h-[62px] w-full text-[#0D0D0D] dark:text-[#ECECEC]"
                                aria-label={
                                  arrow === 'up'
                                    ? 'croissante'
                                    : arrow === 'down'
                                    ? 'décroissante'
                                    : 'constante'
                                }
                              >
                                {arrow === 'up' ? (
                                  <>
                                    <line
                                      x1="4"
                                      y1="52"
                                      x2="92"
                                      y2="8"
                                      stroke="currentColor"
                                      strokeWidth="2"
                                      strokeLinecap="round"
                                      vectorEffect="non-scaling-stroke"
                                    />
                                    <polyline
                                      points="82,7 94,7 89,18"
                                      fill="none"
                                      stroke="currentColor"
                                      strokeWidth="2"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      vectorEffect="non-scaling-stroke"
                                    />
                                  </>
                                ) : arrow === 'down' ? (
                                  <>
                                    <line
                                      x1="4"
                                      y1="8"
                                      x2="92"
                                      y2="52"
                                      stroke="currentColor"
                                      strokeWidth="2"
                                      strokeLinecap="round"
                                      vectorEffect="non-scaling-stroke"
                                    />
                                    <polyline
                                      points="89,42 94,53 82,53"
                                      fill="none"
                                      stroke="currentColor"
                                      strokeWidth="2"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      vectorEffect="non-scaling-stroke"
                                    />
                                  </>
                                ) : (
                                  <>
                                    <line
                                      x1="4"
                                      y1="30"
                                      x2="92"
                                      y2="30"
                                      stroke="currentColor"
                                      strokeWidth="2"
                                      strokeLinecap="round"
                                      vectorEffect="non-scaling-stroke"
                                    />
                                    <polyline
                                      points="85,23 94,30 85,37"
                                      fill="none"
                                      stroke="currentColor"
                                      strokeWidth="2"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      vectorEffect="non-scaling-stroke"
                                    />
                                  </>
                                )}
                              </svg>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
});

/** Helper used by MarkdownRenderer to convert ASCII `+---+---+` or Unicode box-drawing tables to GFM Markdown tables. */
export function convertBoxTableToMarkdown(raw: string): string | null {
  const lines = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 3) return null;

  const isBorder = (l: string) => /^[+\-─━═┼┬┴├┤┌┐└┘:|=\s]+$/.test(l);
  const contentLines = lines.filter((l) => !isBorder(l));
  if (contentLines.length < 2) return null;

  const rows = contentLines.map((l) => splitPipeRow(l));
  const colCount = Math.max(...rows.map((r) => r.length));
  if (colCount < 2) return null;

  const padRow = (r: string[]) => {
    const padded = [...r];
    while (padded.length < colCount) padded.push('');
    return `| ${padded.map((c) => c.replace(/\uE000DBAR\uE001/g, '||')).join(' | ')} |`;
  };

  const head = padRow(rows[0]);
  const sep = `| ${Array(colCount).fill('---').join(' | ')} |`;
  const body = rows.slice(1).map(padRow);
  return [head, sep, ...body].join('\n');
}
