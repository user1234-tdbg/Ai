import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import katex from 'katex';
import { Check, Code2, Copy, Download, ExternalLink, Eye } from 'lucide-react';
import { FunctionPlotter } from './FunctionPlotter.tsx';
import {
  VariationTableCard,
  convertBoxTableToMarkdown,
  looksLikeVariationTableText,
  parseVariationTable,
} from './VariationTableCard.tsx';
import type { CitationSource } from '../types/tdbg.ts';

interface CodeBlockProps {
  language?: string;
  children: string;
}

const PREVIEWABLE_LANGS = new Set(['html', 'htm', 'svg']);

const EXT_BY_LANG: Record<string, string> = {
  html: 'html',
  htm: 'html',
  svg: 'svg',
  tsx: 'tsx',
  jsx: 'jsx',
  ts: 'ts',
  typescript: 'ts',
  js: 'js',
  javascript: 'js',
  css: 'css',
  json: 'json',
  py: 'py',
  python: 'py',
  sql: 'sql',
  sh: 'sh',
  bash: 'sh',
  md: 'md',
};

function buildPreviewSrcDoc(lang: string, code: string): string {
  if (lang === 'svg') {
    return `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#ffffff;font-family:system-ui,sans-serif;}svg{max-width:100%;max-height:95vh;height:auto;}</style></head><body>${code}</body></html>`;
  }
  if (/<!doctype|<html/i.test(code)) return code;
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:16px;font-family:system-ui,-apple-system,sans-serif;}</style></head><body>${code}</body></html>`;
}

const CodeBlock = memo(function CodeBlock({ language, children }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const langKey = (language || '').toLowerCase();
  const canPreview = PREVIEWABLE_LANGS.has(langKey);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(children);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleDownload = () => {
    const ext = EXT_BY_LANG[langKey] || 'txt';
    const blob = new Blob([children], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tdbg-code.${ext}`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="my-3 w-full min-w-0 max-w-full overflow-hidden rounded-xl border border-black/10 bg-[#171717] text-[#ECECEC] dark:border-white/10">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#2F2F2F] px-3.5 py-2 text-xs text-[#B4B4B4]">
        <span className="font-mono">{language || 'code'}</span>
        <div className="flex items-center gap-1">
          {canPreview && (
            <button
              type="button"
              onClick={() => setShowPreview((v) => !v)}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs transition-colors whitespace-nowrap shrink-0 ${
                showPreview
                  ? 'bg-white/15 text-[#ECECEC]'
                  : 'text-[#ECECEC] hover:bg-white/10'
              }`}
            >
              {showPreview ? <Code2 className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {showPreview ? 'Code' : 'Aperçu'}
            </button>
          )}
          <button
            type="button"
            onClick={handleDownload}
            title="Télécharger"
            className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs text-[#ECECEC] transition-colors hover:bg-white/10 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs text-[#ECECEC] transition-colors hover:bg-white/10 whitespace-nowrap shrink-0"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-[#ECECEC]" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copié' : 'Copier'}
          </button>
        </div>
      </div>
      {canPreview && showPreview ? (
        <div className="bg-white">
          <iframe
            title="Aperçu du code"
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            srcDoc={buildPreviewSrcDoc(langKey, children)}
            className="h-[340px] w-full border-0 bg-white"
          />
        </div>
      ) : (
        <pre className="tdbg-code-pre max-w-full overflow-x-auto p-4 text-[14px] leading-[1.6] font-mono">
          <code>{children}</code>
        </pre>
      )}
    </div>
  );
});

interface MarkdownRendererProps {
  content: string;
  sources?: CitationSource[];
}

const BALANCED_ENVS = [
  'cases',
  'pmatrix',
  'bmatrix',
  'vmatrix',
  'Bmatrix',
  'matrix',
  'aligned',
  'gathered',
  'array',
  'smallmatrix',
];

function replaceBalancedMacro(
  input: string,
  macroName: string,
  transform: (body: string) => string
): string {
  const token = `\\${macroName}{`;
  let out = '';
  let i = 0;

  while (i < input.length) {
    const idx = input.indexOf(token, i);
    if (idx === -1) {
      out += input.slice(i);
      break;
    }
    if (isEscaped(input, idx)) {
      out += input.slice(i, idx + token.length);
      i = idx + token.length;
      continue;
    }
    out += input.slice(i, idx);
    let depth = 1;
    let j = idx + token.length;
    while (j < input.length && depth > 0) {
      if (input[j] === '{' && !isEscaped(input, j)) depth++;
      else if (input[j] === '}' && !isEscaped(input, j)) depth--;
      j++;
    }
    if (depth === 0) {
      const body = input.slice(idx + token.length, j - 1);
      out += transform(body);
      i = j;
    } else {
      out += input.slice(idx);
      break;
    }
  }

  return out;
}

function convertChemFormula(inner: string): string {
  return inner
    .trim()
    .replace(/<=>|<-->|\\rightleftharpoons/g, ' \\rightleftharpoons ')
    .replace(/->|-->/g, ' \\longrightarrow ')
    .replace(/<-/g, ' \\longleftarrow ')
    .replace(/(\))\s*(\d+)/g, '$1_{$2}')
    .replace(/([A-Z][a-z]?)(\d+)/g, '$1_{$2}')
    .replace(/\^([0-9]*[+\-])/g, '^{$1}')
    .replace(/([A-Za-z0-9}])([+\-])(?=\s|$|\)|\]|,|\.)/g, '$1^{$2}')
    .replace(/\s*\^\s*\{([^}]+)\}/g, '^{$1}')
    .replace(/\s*\+\s*/g, ' + ')
    .replace(/(\d+)\s+([A-Z])/g, '$1\\,$2')
    .replace(/([a-zA-Z0-9})\]])\s+([a-zA-Z(])/g, '$1\\,$2');
}

function convertChemMacro(expr: string): string {
  // Handle nested `\ce{...}` and `\pu{...}` with balanced-brace scanning
  let out = replaceBalancedMacro(expr, 'ce', (body) => `\\mathrm{${convertChemFormula(body)}}`);
  out = replaceBalancedMacro(out, 'pu', (body) => `\\mathrm{${convertChemFormula(body)}}`);
  return out;
}

function sanitizeLatexExpression(expr: string): string {
  // Replace LaTeX environments KaTeX doesn't support directly in display/inline math
  let out = convertChemMacro(expr)
    .replace(/\\label\{[^}]*\}/g, '')
    .replace(/\\nonumber\b/g, '')
    .replace(/\\begin\{(?:align|flalign|eqnarray)\*?\}/g, '\\begin{aligned}')
    .replace(/\\end\{(?:align|flalign|eqnarray)\*?\}/g, '\\end{aligned}')
    .replace(/\\begin\{gather\*?\}/g, '\\begin{gathered}')
    .replace(/\\end\{gather\*?\}/g, '\\end{gathered}')
    .replace(/\\begin\{equation\*?\}/g, '')
    .replace(/\\end\{equation\*?\}/g, '')
    .replace(/\\begin\{tabular\}/g, '\\begin{array}')
    .replace(/\\end\{tabular\}/g, '\\end{array}');

  // Normalize glued array/table row breaks and horizontal lines (e.g. `\\\hlinef'(x)` -> `\\\n\hline f'(x)`)
  out = out
    // 1. Exact row break + \hline / \hdashline (3 backslashes: `\\\hline`)
    .replace(/\\\\\\(hline|hdashline)(?=[a-zA-Z0-9&\\\s]|$)/g, '\\\\\n\\$1 ')
    // 2. Dropped-backslash row break + bare hline (2 backslashes: `\\hline`)
    .replace(/(^|[^\\])\\\\(hline|hdashline)(?=[a-zA-Z0-9&\\\s]|$)/g, '$1\\\\\n\\$2 ')
    // 3. Single `\hline` / `\hdashline` glued to next token (`\hlinef'(x)`, `\hline&`)
    .replace(/(^|[^\\])\\(hline|hdashline)([a-zA-Z0-9&])/g, '$1\\$2 $3')
    // 4. Clean `\\` (not preceded by `\`) before `\hline`/`\hdashline`/`\cline`
    .replace(/(^|[^\\])(\\\\)(?=\\(?:hline|hdashline|cline)\b)/g, '$1$2\n')
    // 5. Clean `\\` (not preceded by `\`) glued to a letter or `&` (`\\f(x)`, `\\&`)
    .replace(/(^|[^\\])(\\\\)(?=[a-zA-Z&])/g, '$1$2\n')
    // 6. Clean newlines after \begin{array}{...} and before \end{array}
    .replace(/(\\begin\{array\}\{[^}]*\})\s*(?=[^\s])/g, '$1\n')
    .replace(/([^\s])\s*(\\end\{array\})/g, '$1\n$2')
    // 7. Common glued arrow/infinity commands before letters
    .replace(/\\(infty|nearrow|searrow|rightarrow|Rightarrow|Leftrightarrow)(?=[a-zA-Z])/g, '\\$1 ');

  // Restore accidentally dropped backslashes outside \text{...}/\textrm{...}/\textbf{...}
  const textParts = out.split(/(\\(?:text|textrm|textbf|textit)\{[^{}]*\})/g);
  out = textParts
    .map((chunk, idx) => {
      if (idx % 2 === 1) return chunk;
      return chunk
        .replace(/(^|[^\\a-zA-Z])quad(?=\s|[a-zA-Z\\{(]|$)/g, '$1\\quad ')
        .replace(/(^|[^\\a-zA-Z])qquad(?=\s|[a-zA-Z\\{(]|$)/g, '$1\\qquad ')
        .replace(/(^|[^\\a-zA-Z])(frac|sqrt|vec|boxed|mathrm|ce|pu)(?=\{|\[)/g, '$1\\$2')
        .replace(/(^|[^\\a-zA-Z])infty(?![a-zA-Z])/g, '$1\\infty');
    })
    .join('');

  // Auto-balance common KaTeX environments (crucial for French piecewise functions, tables & systems)
  for (const env of BALANCED_ENVS) {
    const openRe = new RegExp(`\\\\begin\\{${env}\\}`, 'g');
    const closeRe = new RegExp(`\\\\end\\{${env}\\}`, 'g');
    const opens = (out.match(openRe) || []).length;
    const closes = (out.match(closeRe) || []).length;
    if (closes > opens) {
      out = `\\begin{${env}} `.repeat(closes - opens) + out;
    } else if (opens > closes) {
      out = out + ` \\end{${env}}`.repeat(opens - closes);
    }
  }

  return out;
}

function looksLikeMath(inner: string): boolean {
  const s = inner.trim();
  if (!s) return false;
  // Pure currency / plain prose words separated by spaces without any math tokens
  if (/^\d+(?:[.,]\d+)?\s*(?:et|ou|à|par|pour|de|du|des|en|le|la|les)\b/i.test(s)) {
    return false;
  }
  // Definite LaTeX / STEM / French interval markers
  if (/[\\^_{}=<>±×÷∞√→⇒⇔∈∉≤≥≠≈≡∀∃∫∑∏∂αβγδεζηθλμνπρστφχψω]|\[[^\]]*;[^\]]*\]|\][^\[\n]*;[^\]\n]*\[|\][^\[\n]*;[^\]\n]*\]|\[[^\]]*;[^\[]*\[/.test(s)) {
    return true;
  }
  // Expressions containing algebraic operators or short variable tokens (x, f(x), pH, mA, 2x+1, etc.)
  if (/^[a-zA-Z0-9\s()[\]+*/.,;:'\-|!]+$/.test(s) && s.length <= 42) {
    if (/[a-zà-öø-ÿ]{4,}\s+[a-zà-öø-ÿ]{3,}/i.test(s)) return false;
    return true;
  }
  return false;
}

function isEscaped(str: string, index: number): boolean {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && str[i] === '\\'; i--) {
    backslashes++;
  }
  return backslashes % 2 === 1;
}

/**
 * Splits a string into alternating plain-text and single-dollar inline math segments (`$...$`)
 * without regex lookbehinds so older Android WebViews and iOS Safari never throw SyntaxError.
 */
function splitInlineDollarSegments(
  input: string
): Array<{ isMath: boolean; raw: string; inner: string }> {
  const parts: Array<{ isMath: boolean; raw: string; inner: string }> = [];
  let cursor = 0;
  let i = 0;

  while (i < input.length) {
    if (input[i] === '$' && !isEscaped(input, i)) {
      if (input[i + 1] === '$') {
        i += 2;
        continue;
      }
      let j = i + 1;
      let foundClose = -1;
      while (j < input.length && input[j] !== '\n') {
        if (input[j] === '$' && !isEscaped(input, j)) {
          if (input[j + 1] === '$') {
            j += 2;
            continue;
          }
          foundClose = j;
          break;
        }
        j++;
      }
      if (foundClose > i + 1) {
        if (i > cursor) {
          parts.push({ isMath: false, raw: input.slice(cursor, i), inner: '' });
        }
        parts.push({
          isMath: true,
          raw: input.slice(i, foundClose + 1),
          inner: input.slice(i + 1, foundClose),
        });
        cursor = foundClose + 1;
        i = foundClose + 1;
        continue;
      }
    }
    i++;
  }

  if (cursor < input.length) {
    parts.push({ isMath: false, raw: input.slice(cursor), inner: '' });
  }
  return parts;
}

function normalizeInlineLine(line: string): string {
  // Leave display math delimiter lines untouched
  if (/^\s*\$\$/.test(line)) return line;

  // Trim spaces immediately inside `$ ... $` and escape non-math prose/currency pairs so remark-math never breaks them
  let fixed = splitInlineDollarSegments(line)
    .map((seg) => {
      if (!seg.isMath) return seg.raw;
      const hasEdgeSpace = /^\s|\s$/.test(seg.inner);
      const trimmed = seg.inner.trim();
      if (!trimmed) return `\\$${seg.inner}\\$`;
      if (looksLikeMath(trimmed)) {
        const cleaned = sanitizeLatexExpression(trimmed);
        return hasEdgeSpace || cleaned !== trimmed ? `$${cleaned}$` : seg.raw;
      }
      return `\\$${seg.inner}\\$`;
    })
    .join('');

  // Collect unescaped single `$` positions (skipping `$$`)
  const singlePositions: number[] = [];
  for (let i = 0; i < fixed.length; i++) {
    if (fixed[i] === '$' && !isEscaped(fixed, i)) {
      if (fixed[i + 1] === '$') {
        i++;
      } else {
        singlePositions.push(i);
      }
    }
  }

  // Handle an odd trailing unclosed `$` safely (common while streaming or on currency symbols)
  if (singlePositions.length % 2 === 1) {
    const lastPos = singlePositions[singlePositions.length - 1];
    const tail = fixed.slice(lastPos + 1);
    const tailTrimmed = tail.trim();
    const hasLatexCmd = /\\[a-zA-Z]+/.test(tailTrimmed);
    const hasMathSyntax = /[\^_{}=<>±×÷∞√→∈≤≥≠≈≡[\]]/.test(tailTrimmed);
    const looksLikeStreamingMath =
      tailTrimmed.length > 0 &&
      tailTrimmed.length <= 48 &&
      (hasLatexCmd || hasMathSyntax || /^[a-zA-Z0-9()+\-*/.,;:'\s]{1,18}$/.test(tailTrimmed));
    const looksLikeProse =
      !hasLatexCmd && /\s+[a-zà-öø-ÿ]{4,}\b/i.test(tailTrimmed);

    if (looksLikeStreamingMath && !looksLikeProse) {
      fixed = `${fixed.slice(0, lastPos)}$${sanitizeLatexExpression(tailTrimmed)}$`;
    } else {
      fixed = `${fixed.slice(0, lastPos)}\\$${fixed.slice(lastPos + 1)}`;
    }
  }

  return fixed;
}

function repairGluedMarkdown(text: string): string {
  // Split around inline math `$...$` so operators like `*` inside equations are never modified
  const rebuilt = splitInlineDollarSegments(text)
    .map((seg) => {
      if (seg.isMath) return seg.raw;
      return seg.raw
        // Separate leading horizontal rule glued to colon/text/math (`--- :` -> `---\n\n`)
        .replace(/(^|\n)[ \t]*---[ \t]*:?[ \t]*/g, '$1---\n\n')
        // Separate `#### Title` headings glued right after prose/punctuation/bold
        .replace(/([^\n#])[ \t]*(#{1,6}[ \t]+)/g, '$1\n\n$2')
        // Separate bullet `* Item` glued directly after `:`, `.`, `!`, `?`, `)` (never touching `**bold**`)
        .replace(/([:;.!?)])[ \t]*\*[ \t]+(?=[A-ZÀ-ÖØ-Þ*$])/g, '$1\n* ')
        // Separate numbered list `1. Item` / `2. Item` glued directly after `:`, `.`, `!`, `?`, `)`
        .replace(/([:;.!?)])[ \t]*(\d{1,2}\.[ \t]+)(?=[A-ZÀ-ÖØ-Þ*$])/g, '$1\n$2')
        // Separate prose paragraph glued directly after sentence punctuation without space (`.En`, `.Par`)
        .replace(/([.!?])(?=[A-ZÀ-ÖØ-Þ][a-zà-öø-ÿ]{2,})/g, '$1\n\n');
    })
    .join('');

  // Split prose glued immediately onto the closing `**` of a bold heading line (`#### **A. ...**On applique...`)
  return rebuilt
    .split('\n')
    .map((line) => {
      const m = line.match(/^(#{1,6}[ \t]+\*\*[^*\n]+\*\*)(?:[ \t]*)([A-ZÀ-ÖØ-Þ][^\n]*)$/);
      if (m) {
        return `${m[1]}\n\n${m[2]}`;
      }
      return line;
    })
    .join('\n');
}

function splitProtectingCode(raw: string): Array<{ isCode: boolean; text: string }> {
  const result: Array<{ isCode: boolean; text: string }> = [];
  const re = /(```[\s\S]*?(?:```|$)|`[^`\n]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      result.push({ isCode: false, text: raw.slice(lastIndex, match.index) });
    }
    result.push({ isCode: true, text: match[0] });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < raw.length) {
    result.push({ isCode: false, text: raw.slice(lastIndex) });
  }
  return result;
}

const BARE_ENV_NAMES =
  'align\\*?|aligned|equation\\*?|gather\\*?|gathered|eqnarray\\*?|split|multline\\*?|subequations|cases|array|pmatrix|bmatrix|vmatrix|Vmatrix|Bmatrix|matrix|tabular';

/**
 * Replaces unescaped `\[...\]` and `\(...\)` delimiters WITHOUT misinterpreting
 * LaTeX row-break spacing arguments like `\\[6pt]` inside matrices or aligned blocks.
 */
function convertBracketDelimiters(
  input: string,
  openDelim: string,
  closeDelim: string,
  wrap: (inner: string) => string
): string {
  let out = '';
  let i = 0;

  while (i < input.length) {
    const start = input.indexOf(openDelim, i);
    if (start === -1) {
      out += input.slice(i);
      break;
    }
    // Skip escaped backslashes like `\\[6pt]` (where `start` points at the second `\`)
    if (isEscaped(input, start)) {
      out += input.slice(i, start + openDelim.length);
      i = start + openDelim.length;
      continue;
    }
    let end = -1;
    let search = start + openDelim.length;
    while (search < input.length) {
      const candidate = input.indexOf(closeDelim, search);
      if (candidate === -1) break;
      if (!isEscaped(input, candidate)) {
        end = candidate;
        break;
      }
      search = candidate + closeDelim.length;
    }
    if (end === -1) {
      out += input.slice(i, start + openDelim.length);
      i = start + openDelim.length;
      continue;
    }
    out += input.slice(i, start);
    out += wrap(input.slice(start + openDelim.length, end));
    i = end + closeDelim.length;
  }

  return out;
}

const TABLE_UNWRAP_LANGS = new Set([
  '',
  'text',
  'txt',
  'plaintext',
  'ascii',
  'latex',
  'tex',
  'math',
  'tikz',
  'tkz',
  'tkz-tab',
  'markdown',
  'md',
  'table',
  'tableau',
  'variation',
  'variations',
]);

function looksLikeMarkdownPipeTable(raw: string): boolean {
  const lines = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return false;
  for (let i = 0; i < lines.length - 1; i++) {
    if (
      lines[i].includes('|') &&
      /^\|?[\s:]*-{2,}[\s:]*(\|[\s:]*-{2,}[\s:]*)+\|?$/.test(lines[i + 1])
    ) {
      return true;
    }
  }
  return false;
}

function looksLikeBoxTable(raw: string): boolean {
  const hasUnicodeBox = /[┌┐└┘├┤┬┴┼─━│]/.test(raw) && raw.includes('│');
  const hasAsciiGrid = /^\s*\+[-=+]+\+\s*$/m.test(raw) && /^\s*\|.+\|\s*$/m.test(raw);
  return hasUnicodeBox || hasAsciiGrid;
}

/**
 * Automatically unwraps variation tables, sign tables, LaTeX arrays/tabular, tkz-tab blocks,
 * Markdown pipe tables, and ASCII/Unicode box tables that were accidentally emitted inside code fences.
 */
function preprocessCodeTablesAndVariations(raw: string): string {
  if (!raw) return '';
  const hasFence = raw.includes('```');
  const hasTkz = raw.includes('\\tkzTab');
  const hasUnicodeBox = raw.includes('┌') && raw.includes('│');
  if (!hasFence && !hasTkz && !hasUnicodeBox) return raw;

  let out = raw.replace(/\r\n?/g, '\n');

  // 1. Inspect fenced code blocks with non-programming language tags
  if (hasFence) {
    out = out.replace(
      /```([a-zA-Z0-9_-]*)[ \t]*\n([\s\S]*?)```/g,
      (full, langRaw: string, bodyRaw: string) => {
        const lang = (langRaw || '').toLowerCase();
        if (!TABLE_UNWRAP_LANGS.has(lang)) return full;
        const body = bodyRaw.trim();
        if (!body) return full;

        // Already tagged variation/tableau/tkz-tab
        if (lang === 'variation' || lang === 'variations' || lang === 'tableau' || lang === 'tkz-tab') {
          if (parseVariationTable(body)) {
            return `\n\n\`\`\`variation\n${body}\n\`\`\`\n\n`;
          }
          if (looksLikeMarkdownPipeTable(body)) {
            return `\n\n${body}\n\n`;
          }
          const md = convertBoxTableToMarkdown(body);
          if (md) return `\n\n${md}\n\n`;
          return full;
        }

        // tkz-tab / tikz variation table
        if (/\\tkzTab(Init|Line|Var)\b/.test(body)) {
          if (parseVariationTable(body)) {
            return `\n\n\`\`\`variation\n${body}\n\`\`\`\n\n`;
          }
          return full;
        }

        // LaTeX \begin{array} or \begin{tabular} accidentally wrapped in a code block
        if (
          !/\\documentclass\b|\\begin\{document\}/.test(body) &&
          /\\begin\{(?:array|tabular|cases|pmatrix|bmatrix|vmatrix|matrix|aligned|gathered)\}/.test(body)
        ) {
          const cleaned = sanitizeLatexExpression(
            body.replace(/^\$\$|\$\$$/g, '').trim()
          );
          return `\n\n$$\n${cleaned}\n$$\n\n`;
        }

        // Markdown pipe table accidentally wrapped in ``` / ```markdown / ```text
        if (looksLikeMarkdownPipeTable(body)) {
          return `\n\n${body}\n\n`;
        }

        // ASCII / Unicode variation or sign table inside code block
        if (looksLikeVariationTableText(body)) {
          if (parseVariationTable(body)) {
            return `\n\n\`\`\`variation\n${body}\n\`\`\`\n\n`;
          }
          const mdFallback = convertBoxTableToMarkdown(body);
          if (mdFallback) return `\n\n${mdFallback}\n\n`;
        }

        // Generic ASCII `+---+---+` or Unicode `┌─┬─┐` table inside text/ascii/untagged block
        if (looksLikeBoxTable(body)) {
          const md = convertBoxTableToMarkdown(body);
          if (md) return `\n\n${md}\n\n`;
        }

        return full;
      }
    );
  }

  // 2. Catch bare \begin{tikzpicture}...\tkzTabInit...\end{tikzpicture} outside code fences
  if (out.includes('\\tkzTab')) {
    out = out.replace(
      /\\begin\{tikzpicture\}[\s\S]*?\\tkzTabInit[\s\S]*?\\end\{tikzpicture\}/g,
      (block) => (parseVariationTable(block) ? `\n\n\`\`\`variation\n${block}\n\`\`\`\n\n` : block)
    );
    // Catch standalone bare \tkzTabInit ... \tkzTabVar{...}
    if (!out.includes('```variation') && out.includes('\\tkzTabInit')) {
      out = out.replace(
        /\\tkzTabInit[\s\S]*?(?:\\tkzTabVar(?:\[[^\]]*\])?\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}|\\tkzTabLine(?:\[[^\]]*\])?\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\})/g,
        (block) => (parseVariationTable(block) ? `\n\n\`\`\`variation\n${block}\n\`\`\`\n\n` : block)
      );
    }
  }

  return out;
}

function normalizeMathDelimiters(raw: string): string {
  if (!raw) return '';
  const unified = raw.replace(/\r\n?/g, '\n');
  // Fast exit for plain prose without math delimiters or backslashes
  if (
    !unified.includes('$') &&
    !unified.includes('\\') &&
    !unified.includes('---') &&
    !/#{1,6}[ \t]/.test(unified)
  ) {
    return unified;
  }
  const segments = splitProtectingCode(unified);

  return segments
    .map((seg) => {
      if (seg.isCode) return seg.text;

      // 1. Protect already-delimited `$$...$$` blocks FIRST so `\\[6pt]` or `\(` inside them is never altered
      const displayBlocks: string[] = [];
      const stash = (expr: string) => {
        const cleaned = sanitizeLatexExpression(expr.trim());
        const token = `\uE000TDBG_MATH_${displayBlocks.length}\uE001`;
        displayBlocks.push(`\n\n$$\n${cleaned}\n$$\n\n`);
        return token;
      };

      let out = seg.text.replace(/\$\$([\s\S]*?)\$\$/g, (_, expr: string) => stash(expr));

      // 2. Convert unescaped `\[...\]` display blocks safely (never touches `\\[6pt]`)
      out = convertBracketDelimiters(out, '\\[', '\\]', (expr) => stash(expr));

      // 3. Convert unescaped `\(...\)` inline expressions safely
      out = convertBracketDelimiters(out, '\\(', '\\)', (expr) => {
        const cleaned = sanitizeLatexExpression(expr.trim());
        return cleaned ? `$${cleaned}$` : '';
      });

      // 4. Wrap standalone bare LaTeX block environments written without `$$` delimiters
      const bareEnvRe = new RegExp(
        `(^|\\n)[ \\t]*(\\\\begin\\{(${BARE_ENV_NAMES})\\}[\\s\\S]*?\\\\end\\{\\3\\})[ \\t]*(?=\\n|$)`,
        'g'
      );
      out = out.replace(bareEnvRe, (_, lead: string, body: string) => `${lead}${stash(body)}`);

      // 5. Fix lines where opening `$$` was dropped before `... \end{cases|array|...}$$`
      out = out.replace(
        /(^|\n)([^\n$]*\\end\{(?:cases|aligned|gathered|pmatrix|bmatrix|vmatrix|matrix|array)\})\s*\$\$/g,
        (_, lead: string, body: string) => `${lead}${stash(body)}`
      );

      // 6. Handle unclosed trailing `$$` block (e.g. while streaming a multi-line proof)
      const ddMatches = out.match(/\$\$/g) || [];
      if (ddMatches.length % 2 === 1) {
        const lastIdx = out.lastIndexOf('$$');
        const before = out.slice(0, lastIdx);
        const inside = out.slice(lastIdx + 2).trim();
        out = inside ? `${before}${stash(inside)}` : before;
      }

      // 7. Normalize inline dollars line-by-line and de-glue squished Markdown structure
      out = out
        .split('\n')
        .map((line) => (line.includes('\uE000TDBG_MATH_') ? line : normalizeInlineLine(line)))
        .join('\n');
      out = repairGluedMarkdown(out);

      // 8. Restore protected display math blocks
      out = out.replace(/\uE000TDBG_MATH_(\d+)\uE001/g, (_, idx: string) => {
        return displayBlocks[Number(idx)] ?? '';
      });

      return out.replace(/\n{3,}/g, '\n\n');
    })
    .join('');
}

/**
 * Splits normalized Markdown into independent top-level blocks outside fenced code and `$$...$$`,
 * allowing finished paragraphs/equations to stay memoized during fast token streaming.
 */
function splitStableBlocks(markdown: string): string[] {
  if (!markdown) return [];
  // Keep reference-link documents together so definitions remain linked
  if (/^\[[^\]]+\]:\s+/m.test(markdown)) return [markdown];

  const lines = markdown.split('\n');
  const blocks: string[] = [];
  let current: string[] = [];
  let inCodeFence = false;
  let inDisplayMath = false;

  const flush = () => {
    const joined = current.join('\n').trim();
    if (joined) blocks.push(joined);
    current = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (/^```/.test(trimmed)) {
      inCodeFence = !inCodeFence;
    } else if (!inCodeFence && /^\$\$$/.test(trimmed)) {
      inDisplayMath = !inDisplayMath;
    }

    if (!inCodeFence && !inDisplayMath && trimmed === '') {
      flush();
    } else {
      current.push(line);
    }
  }
  flush();

  return blocks.length > 0 ? blocks : [markdown];
}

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

const KATEX_DIRECT_OPTS = {
  throwOnError: false,
  strict: false,
  trust: false,
  errorColor: 'inherit',
  output: 'html' as const,
  macros: KATEX_MACROS,
};

const katexRenderCache = new Map<string, string>();
const MAX_KATEX_CACHE = 400;

function renderKatexSafe(expr: string, displayMode: boolean): string {
  const cleaned = sanitizeLatexExpression(expr.trim());
  if (!cleaned) return '';
  const cacheKey = `${displayMode ? 'D:' : 'I:'}${cleaned}`;
  const hit = katexRenderCache.get(cacheKey);
  if (hit !== undefined) return hit;
  try {
    const html = katex.renderToString(cleaned, { ...KATEX_DIRECT_OPTS, displayMode });
    if (katexRenderCache.size >= MAX_KATEX_CACHE) {
      const oldest = katexRenderCache.keys().next().value;
      if (oldest !== undefined) katexRenderCache.delete(oldest);
    }
    katexRenderCache.set(cacheKey, html);
    return html;
  } catch {
    return '';
  }
}

const REMARK_PLUGINS: Array<any> = [
  remarkGfm,
  [remarkMath, { singleDollarTextMath: true }],
];

const MARKDOWN_COMPONENTS: Components = {
  table({ children }) {
    return (
      <div className="tdbg-table-wrap my-4 w-full min-w-0 max-w-full overflow-x-auto rounded-xl border border-black/10 bg-white dark:border-white/12 dark:bg-[#1E1E1E]">
        <table className="tdbg-table">{children}</table>
      </div>
    );
  },
  a({ href, children }) {
    const safeHref =
      typeof href === 'string' && /^https?:\/\//i.test(href) ? href : undefined;
    if (!safeHref) return <span>{children}</span>;
    const childText =
      typeof children === 'string'
        ? children.trim()
        : Array.isArray(children) && children.every((c) => typeof c === 'string')
        ? children.join('').trim()
        : '';
    const isCitationBadge = /^\[\d+\]$/.test(childText) || /^\d{1,2}$/.test(childText);
    return (
      <a
        href={safeHref}
        target="_blank"
        rel="noopener noreferrer"
        title={safeHref}
        className={
          isCitationBadge
            ? 'text-[#2E7D6B] underline decoration-[#2E7D6B]/40 underline-offset-2 hover:decoration-[#2E7D6B] dark:text-[#78B8A7] dark:decoration-[#78B8A7]/40 dark:hover:decoration-[#78B8A7]'
            : 'inline-flex items-center gap-0.5 break-all font-medium text-[#2E7D6B] underline decoration-[#2E7D6B]/45 underline-offset-2 transition-colors hover:decoration-[#2E7D6B] dark:text-[#78B8A7] dark:decoration-[#78B8A7]/45 dark:hover:decoration-[#78B8A7]'
        }
      >
        <span>{children}</span>
        {!isCitationBadge && <ExternalLink className="inline h-3 w-3 shrink-0 opacity-80" aria-hidden="true" />}
      </a>
    );
  },
  img({ src, alt }) {
    const safeSrc =
      typeof src === 'string' &&
      (/^https?:\/\//i.test(src) || /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(src))
        ? src
        : undefined;
    if (!safeSrc) return null;
    return (
      <img
        src={safeSrc}
        alt={typeof alt === 'string' ? alt : ''}
        loading="lazy"
        referrerPolicy="no-referrer"
        className="my-3 max-h-[480px] max-w-full rounded-xl border border-black/10 object-contain dark:border-white/10"
      />
    );
  },
  pre({ children }) {
    return <>{children}</>;
  },
  code({ className, children, ...props }) {
    const cls = className || '';
    const text = String(children).replace(/\n$/, '');
    if (cls.includes('math-display')) {
      const html = renderKatexSafe(text, true);
      if (html) {
        return (
          <div
            className="tdbg-math-display my-3 w-full max-w-full overflow-x-auto overscroll-x-contain"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      }
      return <p className="my-2 font-mono text-sm whitespace-pre-wrap break-words">{text}</p>;
    }
    if (cls.includes('math-inline')) {
      const html = renderKatexSafe(text, false);
      if (html) {
        return (
          <span
            className="tdbg-math-inline"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      }
      return <span className="font-mono text-[0.92em]">{text}</span>;
    }
    const match = /language-([\w-]+)/.exec(cls);
    const langLower = match?.[1]?.toLowerCase() || '';
    if (langLower === 'variation' || langLower === 'variations' || langLower === 'tableau' || langLower === 'tkz-tab') {
      const parsed = parseVariationTable(text);
      if (parsed) {
        return <VariationTableCard table={parsed} />;
      }
    }
    if (langLower === 'plot' || langLower === 'graph') {
      const exprs = text
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#') && !l.startsWith('//'))
        .slice(0, 4);
      if (exprs.length > 0) {
        return <FunctionPlotter initialExpressions={exprs} compact />;
      }
    }
    // Live safety net for variation/box tables streamed without a closing fence yet
    if (TABLE_UNWRAP_LANGS.has(langLower) && looksLikeVariationTableText(text)) {
      const parsed = parseVariationTable(text);
      if (parsed) {
        return <VariationTableCard table={parsed} />;
      }
    }
    const isBlock = Boolean(match) || text.includes('\n');
    if (isBlock) {
      return <CodeBlock language={match?.[1]}>{text}</CodeBlock>;
    }
    return (
      <code
        className="rounded-md bg-black/8 px-1.5 py-0.5 text-[0.875em] font-mono [overflow-wrap:anywhere] text-[#0D0D0D] dark:bg-white/12 dark:text-[#ECECEC]"
        {...props}
      >
        {children}
      </code>
    );
  },
};

class MarkdownErrorBoundary extends React.Component<
  { fallback: string; children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { fallback: string; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidUpdate(prevProps: { fallback: string }) {
    if (prevProps.fallback !== this.props.fallback && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }
  render() {
    if (this.state.hasError) {
      return <p className="whitespace-pre-wrap break-words">{this.props.fallback}</p>;
    }
    return this.props.children;
  }
}

const MarkdownBlock = memo(function MarkdownBlock({ block }: { block: string }) {
  return (
    <MarkdownErrorBoundary fallback={block}>
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        components={MARKDOWN_COMPONENTS}
      >
        {block}
      </ReactMarkdown>
    </MarkdownErrorBoundary>
  );
});

function injectInlineCitations(raw: string, sources?: CitationSource[]): string {
  if (!sources || sources.length === 0) return raw;
  const safeSources = sources.filter(
    (s) => typeof s?.url === 'string' && /^https?:\/\//i.test(s.url.trim())
  );
  if (safeSources.length === 0) return raw;
  return splitProtectingCode(raw)
    .map((seg) => {
      if (seg.isCode) return seg.text;
      // Convert standalone `[1]`, `[2]` references (not already markdown links `[1](...)` or definitions)
      return seg.text.replace(/\[(\d{1,2})\](?!\(|:)/g, (full, numStr: string) => {
        const idx = Number(numStr) - 1;
        const src = safeSources[idx];
        if (!src) return full;
        const safeUrl = src.url.trim().replace(/[()]/g, encodeURIComponent);
        return `[[${numStr}]](${safeUrl})`;
      });
    })
    .join('');
}

export const MarkdownRenderer = memo(function MarkdownRenderer({
  content,
  sources,
}: MarkdownRendererProps) {
  const blocks = useMemo(() => {
    const unwrapped = preprocessCodeTablesAndVariations(content);
    const withCitations = injectInlineCitations(unwrapped, sources);
    const normalized = normalizeMathDelimiters(withCitations);
    return splitStableBlocks(normalized);
  }, [content, sources]);

  return (
    <div className="tdbg-prose min-w-0 max-w-full">
      {blocks.map((block, idx) => (
        <MarkdownBlock key={idx} block={block} />
      ))}
    </div>
  );
});

function hasMathMarkers(text: string): boolean {
  return (
    text.includes('$') ||
    text.includes('\\(') ||
    text.includes('\\[') ||
    text.includes('\\begin{')
  );
}

/**
 * Lightweight KaTeX renderer for user message bubbles, quiz prompts, options and flashcards.
 * Preserves exact plain-text whitespace/line breaks when there is no math markup.
 */
export const MathText = memo(function MathText({
  text,
  className = '',
}: {
  text: string;
  className?: string;
}) {
  const nodes = useMemo(() => {
    if (!text || !hasMathMarkers(text)) return null;

    const displayBlocks: string[] = [];
    const stash = (expr: string) => {
      const token = `\uE000TDBG_INLINE_MATH_${displayBlocks.length}\uE001`;
      displayBlocks.push(expr);
      return token;
    };

    let normalized = text
      .replace(/\r\n?/g, '\n')
      .replace(/\$\$([\s\S]*?)\$\$/g, (_, expr: string) => stash(expr));
    normalized = convertBracketDelimiters(normalized, '\\[', '\\]', (expr) => stash(expr));
    normalized = convertBracketDelimiters(normalized, '\\(', '\\)', (expr) => `$${expr}$`);
    const bareEnvRe = new RegExp(
      `(^|\\n)[ \\t]*(\\\\begin\\{(${BARE_ENV_NAMES})\\}[\\s\\S]*?\\\\end\\{\\3\\})[ \\t]*(?=\\n|$)`,
      'g'
    );
    normalized = normalized.replace(bareEnvRe, (_, lead: string, body: string) => `${lead}${stash(body)}`);
    normalized = normalized.replace(
      /\uE000TDBG_INLINE_MATH_(\d+)\uE001/g,
      (_, idx: string) => `$$${displayBlocks[Number(idx)] ?? ''}$$`
    );

    const out: Array<{ key: string; kind: 'text' | 'inline' | 'display'; value: string }> = [];
    const blockParts = normalized.split(/(\$\$[\s\S]*?\$\$)/g);
    let idx = 0;

    for (let b = 0; b < blockParts.length; b++) {
      const part = blockParts[b];
      if (!part) continue;
      if (b % 2 === 1) {
        const inner = part.slice(2, -2);
        const html = renderKatexSafe(inner, true);
        if (html) {
          out.push({ key: `d-${idx++}`, kind: 'display', value: html });
        } else {
          out.push({ key: `t-${idx++}`, kind: 'text', value: part });
        }
        continue;
      }

      const inlineSegs = splitInlineDollarSegments(part);
      for (const seg of inlineSegs) {
        if (!seg.isMath) {
          out.push({ key: `t-${idx++}`, kind: 'text', value: seg.raw });
          continue;
        }
        if (!looksLikeMath(seg.inner)) {
          out.push({ key: `t-${idx++}`, kind: 'text', value: seg.raw });
          continue;
        }
        const html = renderKatexSafe(seg.inner, false);
        if (html) {
          out.push({ key: `i-${idx++}`, kind: 'inline', value: html });
        } else {
          out.push({ key: `t-${idx++}`, kind: 'text', value: seg.raw });
        }
      }
    }

    return out;
  }, [text]);

  if (!nodes) {
    return <span className={className}>{text}</span>;
  }

  return (
    <span className={`tdbg-math ${className}`}>
      {nodes.map((node) => {
        if (node.kind === 'display') {
          return (
            <span
              key={node.key}
              className="my-2 block w-full max-w-full overflow-x-auto overscroll-x-contain"
              dangerouslySetInnerHTML={{ __html: node.value }}
            />
          );
        }
        if (node.kind === 'inline') {
          return (
            <span
              key={node.key}
              dangerouslySetInnerHTML={{ __html: node.value }}
            />
          );
        }
        return <React.Fragment key={node.key}>{node.value}</React.Fragment>;
      })}
    </span>
  );
});

/**
 * Renders a standalone formula hint (with or without `$` delimiters) cleanly in KaTeX.
 */
export const FormulaText = memo(function FormulaText({
  formula,
  className = '',
}: {
  formula: string;
  className?: string;
}) {
  const html = useMemo(() => {
    const trimmed = formula.trim();
    if (!trimmed) return '';
    if (hasMathMarkers(trimmed)) return '';
    if (/\\[a-zA-Z]+|[\^_{}=√∞±×÷≤≥≠≈→⇒⇔∈∀]/.test(trimmed)) {
      return renderKatexSafe(trimmed, false);
    }
    return '';
  }, [formula]);

  if (html) {
    return (
      <span
        className={`tdbg-math ${className}`}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }
  return <MathText text={formula} className={className} />;
});
