/**
 * Clean 1-click document export utilities for TDBG AI:
 * - Real OOXML Word (.docx) generation via lazy JSZip (zero external server calls, strict XML escaping)
 * - Spotless A4 printable PDF via hidden sandboxed iframe (no window.open popup)
 * - Raw Markdown (.md) download
 */

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function safeFileSlug(title: string): string {
  return (title || 'tdbg-ai-document')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'tdbg-ai-document';
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function exportMarkdownToFile(title: string, markdown: string): void {
  const blob = new Blob([markdown || ''], { type: 'text/markdown;charset=utf-8' });
  triggerDownload(blob, `${safeFileSlug(title)}.md`);
}

interface InlineRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
}

function parseInlineRuns(input: string): InlineRun[] {
  const runs: InlineRun[] = [];
  const cleanLinks = input.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1 ($2)');
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cleanLinks)) !== null) {
    if (m.index > last) {
      runs.push({ text: cleanLinks.slice(last, m.index) });
    }
    const token = m[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      runs.push({ text: token.slice(2, -2), bold: true });
    } else if (token.startsWith('*') && token.endsWith('*')) {
      runs.push({ text: token.slice(1, -1), italic: true });
    } else if (token.startsWith('`') && token.endsWith('`')) {
      runs.push({ text: token.slice(1, -1), code: true });
    }
    last = m.index + token.length;
  }
  if (last < cleanLinks.length) {
    runs.push({ text: cleanLinks.slice(last) });
  }
  return runs.length > 0 ? runs : [{ text: '' }];
}

function buildWordRunXml(run: InlineRun, forceSizeHalfPt?: number, forceBold?: boolean): string {
  const props: string[] = [];
  if (run.bold || forceBold) props.push('<w:b/>');
  if (run.italic) props.push('<w:i/>');
  if (run.code) {
    props.push('<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>');
    props.push('<w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>');
  } else {
    props.push('<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>');
  }
  if (forceSizeHalfPt) {
    props.push(`<w:sz w:val="${forceSizeHalfPt}"/><w:szCs w:val="${forceSizeHalfPt}"/>`);
  }
  const rPr = props.length > 0 ? `<w:rPr>${props.join('')}</w:rPr>` : '';
  return `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(run.text)}</w:t></w:r>`;
}

function buildWordParagraphXml(
  text: string,
  opts: { size?: number; bold?: boolean; spaceAfter?: number; spaceBefore?: number; borderBottom?: boolean; shade?: string; leftIndent?: number; color?: string } = {}
): string {
  const pPr: string[] = [];
  if (opts.spaceBefore || opts.spaceAfter) {
    pPr.push(`<w:spacing w:before="${opts.spaceBefore ?? 0}" w:after="${opts.spaceAfter ?? 120}"/>`);
  }
  if (opts.leftIndent) {
    pPr.push(`<w:ind w:left="${opts.leftIndent}"/>`);
  }
  if (opts.borderBottom) {
    pPr.push('<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="CBD5E1"/></w:pBdr>');
  }
  if (opts.shade) {
    pPr.push(`<w:shd w:val="clear" w:color="auto" w:fill="${opts.shade}"/>`);
  }
  const runs = parseInlineRuns(text)
    .map((r) => buildWordRunXml(r, opts.size, opts.bold))
    .join('');
  return `<w:p>${pPr.length ? `<w:pPr>${pPr.join('')}</w:pPr>` : ''}${runs}</w:p>`;
}

function buildWordTableXml(rows: string[][]): string {
  const trXml = rows
    .map((row, rowIdx) => {
      const cells = row
        .map((cell) => {
          const fill = rowIdx === 0 ? '<w:shd w:val="clear" w:color="auto" w:fill="E2E8F0"/>' : '';
          const tcPr = `<w:tcPr><w:tcBorders><w:top w:val="single" w:sz="4" w:color="CBD5E1"/><w:bottom w:val="single" w:sz="4" w:color="CBD5E1"/><w:left w:val="single" w:sz="4" w:color="CBD5E1"/><w:right w:val="single" w:sz="4" w:color="CBD5E1"/></w:tcBorders>${fill}<w:tcMar><w:top w:w="60" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tcMar></w:tcPr>`;
          return `<w:tc>${tcPr}${buildWordParagraphXml(cell.trim(), { bold: rowIdx === 0, size: 20, spaceAfter: 40 })}</w:tc>`;
        })
        .join('');
      return `<w:tr>${cells}</w:tr>`;
    })
    .join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblLayout w:type="autofit"/></w:tblPr>${trXml}</w:tbl>`;
}

function markdownToWordBodyXml(title: string, markdown: string): string {
  const blocks: string[] = [];
  blocks.push(
    buildWordParagraphXml(title || 'Document TDBG AI', {
      size: 36,
      bold: true,
      spaceAfter: 80,
      borderBottom: true,
    })
  );
  blocks.push(
    buildWordParagraphXml(
      `Généré avec TDBG AI · ${new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' })}`,
      { size: 18, spaceAfter: 240 }
    )
  );

  const lines = (markdown || '').replace(/\r\n?/g, '\n').split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Code block
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // closing fence
      for (const cl of codeLines) {
        blocks.push(
          buildWordParagraphXml(cl || ' ', {
            size: 19,
            spaceAfter: 20,
            shade: 'F1F5F9',
            leftIndent: 240,
          })
        );
      }
      blocks.push(buildWordParagraphXml('', { spaceAfter: 80 }));
      continue;
    }

    // Markdown table
    if (trimmed.startsWith('|') && i + 1 < lines.length && /^\|[\s:-]+\|/.test(lines[i + 1].trim())) {
      const rows: string[][] = [];
      const parseRow = (raw: string) =>
        raw
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
      rows.push(parseRow(trimmed));
      i += 2; // skip header + separator
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(parseRow(lines[i]));
        i++;
      }
      blocks.push(buildWordTableXml(rows));
      blocks.push(buildWordParagraphXml('', { spaceAfter: 100 }));
      continue;
    }

    // Headings
    const hMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      const level = hMatch[1].length;
      const sizeMap = [0, 32, 28, 25, 22];
      blocks.push(
        buildWordParagraphXml(hMatch[2], {
          size: sizeMap[level] || 22,
          bold: true,
          spaceBefore: 160,
          spaceAfter: 80,
        })
      );
      i++;
      continue;
    }

    // Horizontal rule
    if (/^---+$/.test(trimmed)) {
      blocks.push(buildWordParagraphXml('', { borderBottom: true, spaceAfter: 120 }));
      i++;
      continue;
    }

    // Bullet item
    const bMatch = /^[-*]\s+(.+)$/.exec(trimmed);
    if (bMatch) {
      blocks.push(
        buildWordParagraphXml(`• ${bMatch[1]}`, {
          size: 22,
          spaceAfter: 60,
          leftIndent: 320,
        })
      );
      i++;
      continue;
    }

    // Numbered item
    const nMatch = /^(\d+[.)])\s+(.+)$/.exec(trimmed);
    if (nMatch) {
      blocks.push(
        buildWordParagraphXml(`${nMatch[1]} ${nMatch[2]}`, {
          size: 22,
          spaceAfter: 60,
          leftIndent: 320,
        })
      );
      i++;
      continue;
    }

    // Display math block
    if (trimmed === '$$') {
      const eq: string[] = [];
      i++;
      while (i < lines.length && lines[i].trim() !== '$$') {
        eq.push(lines[i]);
        i++;
      }
      i++;
      blocks.push(
        buildWordParagraphXml(eq.join(' '), {
          size: 22,
          spaceAfter: 100,
          shade: 'F8FAFC',
          leftIndent: 280,
        })
      );
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('> ')) {
      blocks.push(
        buildWordParagraphXml(trimmed.slice(2), {
          size: 21,
          spaceAfter: 80,
          leftIndent: 360,
          shade: 'F8FAFC',
        })
      );
      i++;
      continue;
    }

    blocks.push(buildWordParagraphXml(trimmed, { size: 22, spaceAfter: 100 }));
    i++;
  }

  return blocks.join('');
}

export async function exportMarkdownToDocx(title: string, markdown: string): Promise<void> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );

  const bodyXml = markdownToWordBodyXml(title, markdown);
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${bodyXml}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/>
    </w:sectPr>
  </w:body>
</w:document>`
  );

  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
  triggerDownload(blob, `${safeFileSlug(title)}.docx`);
}

function renderSimplePrintableHtml(markdown: string): string {
  const lines = (markdown || '').replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;

  const formatInline = (text: string) =>
    escapeHtml(text)
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      i++;
      continue;
    }
    if (trimmed.startsWith('```')) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        code.push(lines[i]);
        i++;
      }
      i++;
      out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
      continue;
    }
    if (trimmed.startsWith('|') && i + 1 < lines.length && /^\|[\s:-]+\|/.test(lines[i + 1].trim())) {
      const parseRow = (raw: string) =>
        raw.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
      const head = parseRow(trimmed);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        bodyRows.push(parseRow(lines[i]));
        i++;
      }
      out.push(
        `<table><thead><tr>${head.map((c) => `<th>${formatInline(c)}</th>`).join('')}</tr></thead><tbody>${bodyRows
          .map((r) => `<tr>${r.map((c) => `<td>${formatInline(c)}</td>`).join('')}</tr>`)
          .join('')}</tbody></table>`
      );
      continue;
    }
    const hMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      const lv = hMatch[1].length;
      out.push(`<h${lv}>${formatInline(hMatch[2])}</h${lv}>`);
      i++;
      continue;
    }
    if (/^---+$/.test(trimmed)) {
      out.push('<hr/>');
      i++;
      continue;
    }
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(`<li>${formatInline(lines[i].trim().replace(/^[-*]\s+/, ''))}</li>`);
        i++;
      }
      out.push(`<ul>${items.join('')}</ul>`);
      continue;
    }
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(`<li>${formatInline(lines[i].trim().replace(/^\d+[.)]\s+/, ''))}</li>`);
        i++;
      }
      out.push(`<ol>${items.join('')}</ol>`);
      continue;
    }
    if (trimmed.startsWith('> ')) {
      out.push(`<blockquote>${formatInline(trimmed.slice(2))}</blockquote>`);
      i++;
      continue;
    }
    out.push(`<p>${formatInline(trimmed)}</p>`);
    i++;
  }
  return out.join('\n');
}

/**
 * Exports clean A4 PDF via a hidden iframe print dialog (works inside AI Studio iframe without window.open).
 * If a pre-rendered DOM element containing KaTeX math is passed, its HTML and page KaTeX CSS are copied cleanly.
 */
export function exportContentToPdf(
  title: string,
  markdown: string,
  renderedNode?: HTMLElement | null
): void {
  const safeTitle = escapeHtml(title || 'Document TDBG AI');
  const dateLabel = escapeHtml(
    new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' })
  );

  let bodyHtml = '';
  if (renderedNode) {
    const clone = renderedNode.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('button, [data-no-print]').forEach((el) => el.remove());
    bodyHtml = clone.innerHTML;
  } else {
    bodyHtml = renderSimplePrintableHtml(markdown);
  }

  // Copy active stylesheets (including KaTeX 0.19.1 CSS) so math prints crisply
  const styleTags = Array.from(document.querySelectorAll('link[rel="stylesheet"], style'))
    .map((el) => el.outerHTML)
    .join('\n');

  const docHtml = `<!doctype html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <title>${safeTitle}</title>
  ${styleTags}
  <style>
    @page { size: A4; margin: 16mm 14mm; }
    html, body {
      background: #fff !important;
      color: #111 !important;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
      font-size: 11.5pt !important;
      line-height: 1.6 !important;
      height: auto !important;
      overflow: visible !important;
    }
    .print-header {
      border-bottom: 1.5px solid #cbd5e1;
      padding-bottom: 10px;
      margin-bottom: 18px;
    }
    .print-header h1 {
      margin: 0;
      font-size: 17pt;
      font-weight: 700;
      color: #0f172a;
    }
    .print-header p {
      margin: 4px 0 0;
      font-size: 9pt;
      color: #64748b;
    }
    .print-body { color: #111 !important; }
    .print-body pre {
      background: #f8fafc !important;
      color: #0f172a !important;
      border: 1px solid #cbd5e1 !important;
      border-radius: 6px;
      padding: 10px;
      white-space: pre-wrap !important;
      word-break: break-word !important;
    }
    .print-body table {
      width: 100%;
      border-collapse: collapse;
      margin: 12px 0;
    }
    .print-body th, .print-body td {
      border: 1px solid #cbd5e1 !important;
      padding: 6px 8px;
      text-align: left;
      color: #111 !important;
    }
    .print-body th { background: #f1f5f9 !important; font-weight: 600; }
    .print-body a { color: #2563eb !important; text-decoration: underline; }
    .print-body .katex, .print-body .katex-display { color: #111 !important; overflow: visible !important; }
    .print-footer {
      margin-top: 24px;
      padding-top: 8px;
      border-top: 1px solid #e2e8f0;
      font-size: 8.5pt;
      color: #94a3b8;
      text-align: center;
    }
  </style>
</head>
<body>
  <div class="print-header">
    <h1>${safeTitle}</h1>
    <p>TDBG AI · Exporté le ${dateLabel}</p>
  </div>
  <div class="print-body tdbg-prose">${bodyHtml}</div>
  <div class="print-footer">Document généré par TDBG AI · TDBG FOUNDATION</div>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const frameDoc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!frameDoc) {
    document.body.removeChild(iframe);
    return;
  }
  frameDoc.open();
  frameDoc.write(docHtml);
  frameDoc.close();

  const trigger = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch {
      // Ignore print cancellation
    } finally {
      window.setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 2000);
    }
  };

  window.setTimeout(trigger, 350);
}
