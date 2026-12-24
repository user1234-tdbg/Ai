import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { Check, Code2, Copy, Download, Eye } from 'lucide-react';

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

function CodeBlock({ language, children }: CodeBlockProps) {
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
    <div className="my-3 overflow-hidden rounded-xl border border-black/10 bg-[#0D0D0D] text-[#ECECEC] dark:border-white/10">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#2F2F2F] px-3.5 py-2 text-xs text-[#B4B4B4]">
        <span className="font-mono">{language || 'code'}</span>
        <div className="flex items-center gap-1">
          {canPreview && (
            <button
              type="button"
              onClick={() => setShowPreview((v) => !v)}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs transition-colors whitespace-nowrap shrink-0 ${
                showPreview
                  ? 'bg-[#10A37F]/25 text-[#34D399]'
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
            {copied ? <Check className="h-3.5 w-3.5 text-[#10A37F]" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copié' : 'Copier'}
          </button>
        </div>
      </div>
      {canPreview && showPreview ? (
        <div className="bg-white">
          <iframe
            title="Aperçu du code"
            sandbox="allow-scripts"
            srcDoc={buildPreviewSrcDoc(langKey, children)}
            className="h-[340px] w-full border-0 bg-white"
          />
        </div>
      ) : (
        <pre className="overflow-x-auto p-4 text-[13.5px] leading-relaxed font-mono">
          <code>{children}</code>
        </pre>
      )}
    </div>
  );
}

interface MarkdownRendererProps {
  content: string;
}

function normalizeMathDelimiters(raw: string): string {
  // Split around fenced code blocks so code examples are never modified
  const segments = raw.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return segments
    .map((seg, i) => {
      if (i % 2 === 1) return seg;
      return seg
        .replace(/\\\[([\s\S]*?)\\\]/g, (_, expr) => `\n$$\n${expr.trim()}\n$$\n`)
        .replace(/\\\(([\s\S]*?)\\\)/g, (_, expr) => `$${expr.trim()}$`);
    })
    .join('');
}

const REMARK_PLUGINS = [remarkGfm, remarkMath];
const REHYPE_PLUGINS: Array<[typeof rehypeKatex, { throwOnError: boolean; strict: boolean }]> = [
  [rehypeKatex, { throwOnError: false, strict: false }],
];

const MARKDOWN_COMPONENTS: Components = {
  a({ href, children }) {
    const safeHref =
      typeof href === 'string' && /^https?:\/\//i.test(href) ? href : undefined;
    if (!safeHref) return <span>{children}</span>;
    return (
      <a
        href={safeHref}
        target="_blank"
        rel="noopener noreferrer"
        className="text-[#10A37F] underline decoration-[#10A37F]/40 underline-offset-2 hover:decoration-[#10A37F]"
      >
        {children}
      </a>
    );
  },
  code({ className, children, ...props }) {
    const match = /language-(\w+)/.exec(className || '');
    const text = String(children).replace(/\n$/, '');
    const isBlock = Boolean(match) || text.includes('\n');
    if (isBlock) {
      return <CodeBlock language={match?.[1]}>{text}</CodeBlock>;
    }
    return (
      <code
        className="rounded-md bg-black/8 px-1.5 py-0.5 text-[0.875em] font-mono text-[#0D0D0D] dark:bg-white/12 dark:text-[#ECECEC]"
        {...props}
      >
        {children}
      </code>
    );
  },
};

export const MarkdownRenderer = memo(function MarkdownRenderer({ content }: MarkdownRendererProps) {
  const normalizedContent = useMemo(() => normalizeMathDelimiters(content), [content]);

  return (
    <div className="tdbg-prose">
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        components={MARKDOWN_COMPONENTS}
      >
        {normalizedContent}
      </ReactMarkdown>
    </div>
  );
});
