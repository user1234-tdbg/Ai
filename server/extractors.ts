import mammoth from 'mammoth';
import JSZip from 'jszip';
import type { Attachment } from '../src/types/tdbg.ts';

export interface ExtractionResult {
  kind: Attachment['kind'];
  extractedText?: string;
  summary: string;
}

const MAX_EXTRACTED_CHARS = 35000;

function truncate(str: string): string {
  if (str.length <= MAX_EXTRACTED_CHARS) return str;
  return `${str.slice(0, MAX_EXTRACTED_CHARS)}\n\n[... Contenu tronqué à ${MAX_EXTRACTED_CHARS} caractères pour respecter les limites de contexte ...]`;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function stripXmlTags(xml: string): string {
  return decodeXmlEntities(
    xml
      .replace(/<a:br\s*\/?>/gi, '\n')
      .replace(/<\/a:p>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n\s*\n+/g, '\n')
      .trim()
  );
}

/** Lightweight safe .xlsx extractor using JSZip (reads sharedStrings & worksheet XML directly) */
async function extractXlsxWithZip(buffer: Buffer): Promise<{ text: string; sheetCount: number; rowCount: number }> {
  const zip = await JSZip.loadAsync(buffer);

  // Load shared strings lookup table
  const sharedStrings: string[] = [];
  const ssFile = zip.files['xl/sharedStrings.xml'];
  if (ssFile) {
    const ssXml = await ssFile.async('string');
    const siMatches = ssXml.match(/<si[\s\S]*?<\/si>/g) || [];
    for (const si of siMatches) {
      const tMatches = si.match(/<t[^>]*>([\s\S]*?)<\/t>/g) || [];
      const joined = tMatches.map((t) => decodeXmlEntities(t.replace(/<[^>]+>/g, ''))).join('');
      sharedStrings.push(joined);
    }
  }

  // Load sheet names from workbook.xml if present
  const sheetNames: string[] = [];
  const wbFile = zip.files['xl/workbook.xml'];
  if (wbFile) {
    const wbXml = await wbFile.async('string');
    const sheetTags = wbXml.match(/<sheet\b[^>]*>/g) || [];
    for (const tag of sheetTags) {
      const nameMatch = tag.match(/\bname="([^"]+)"/);
      if (nameMatch) sheetNames.push(decodeXmlEntities(nameMatch[1]));
    }
  }

  const sheetFiles = Object.keys(zip.files)
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = parseInt(a.match(/(\d+)/)?.[1] || '0', 10);
      const nb = parseInt(b.match(/(\d+)/)?.[1] || '0', 10);
      return na - nb;
    });

  const sections: string[] = [];
  let totalRows = 0;

  for (let i = 0; i < Math.min(sheetFiles.length, 6); i++) {
    const xml = await zip.files[sheetFiles[i]].async('string');
    const rowMatches = xml.match(/<row\b[\s\S]*?<\/row>/g) || [];
    totalRows += rowMatches.length;

    const lines: string[] = [];
    for (const rowXml of rowMatches.slice(0, 150)) {
      const cellMatches = rowXml.match(/<c\b[\s\S]*?<\/c>/g) || [];
      const values: string[] = [];
      for (const cellXml of cellMatches) {
        const typeMatch = cellXml.match(/\bt="([^"]+)"/);
        const cellType = typeMatch?.[1] || '';
        const valMatch = cellXml.match(/<v[^>]*>([\s\S]*?)<\/v>/);
        const inlineMatch = cellXml.match(/<is[\s\S]*?<t[^>]*>([\s\S]*?)<\/t>[\s\S]*?<\/is>/);
        if (cellType === 's' && valMatch) {
          const idx = parseInt(valMatch[1], 10);
          values.push(sharedStrings[idx] ?? '');
        } else if (cellType === 'inlineStr' && inlineMatch) {
          values.push(decodeXmlEntities(inlineMatch[1]));
        } else if (valMatch) {
          values.push(decodeXmlEntities(valMatch[1]));
        }
      }
      const line = values.join(' | ').trim();
      if (line) lines.push(line);
    }

    const title = sheetNames[i] || `Feuille ${i + 1}`;
    sections.push(`### Feuille : ${title} (${rowMatches.length} lignes)\n${lines.join('\n')}`);
  }

  return {
    text: sections.join('\n\n'),
    sheetCount: sheetFiles.length,
    rowCount: totalRows,
  };
}

export async function extractFileContent(opts: {
  name: string;
  mimeType: string;
  dataBase64: string;
}): Promise<ExtractionResult> {
  const lowerName = opts.name.toLowerCase();
  const buffer = Buffer.from(opts.dataBase64, 'base64');

  // Images -> native multimodal block
  if (opts.mimeType.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(lowerName)) {
    return {
      kind: 'image',
      summary: `Image · ${Math.max(1, Math.round(buffer.length / 1024))} Ko`,
    };
  }

  // PDF -> native Gemini document block
  if (opts.mimeType === 'application/pdf' || lowerName.endsWith('.pdf')) {
    return {
      kind: 'pdf',
      summary: `Document PDF · ${Math.max(1, Math.round(buffer.length / 1024))} Ko`,
    };
  }

  // Word (.docx)
  if (
    lowerName.endsWith('.docx') ||
    opts.mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const result = await mammoth.extractRawText({ buffer });
    const text = result.value.trim();
    const words = text ? text.split(/\s+/).length : 0;
    return {
      kind: 'document',
      extractedText: truncate(text),
      summary: `Word (.docx) · ~${words} mots extraits`,
    };
  }

  // Excel (.xlsx) via safe JSZip XML reader
  if (
    lowerName.endsWith('.xlsx') ||
    opts.mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) {
    const parsed = await extractXlsxWithZip(buffer);
    return {
      kind: 'spreadsheet',
      extractedText: truncate(parsed.text),
      summary: `Excel (.xlsx) · ${parsed.sheetCount} feuille(s), ~${parsed.rowCount} lignes`,
    };
  }

  // CSV / TSV
  if (/\.(csv|tsv)$/i.test(lowerName) || opts.mimeType === 'text/csv') {
    const decoded = buffer.toString('utf8');
    const rows = decoded.split(/\r?\n/).filter((r) => r.trim().length > 0);
    return {
      kind: 'spreadsheet',
      extractedText: truncate(rows.slice(0, 250).join('\n')),
      summary: `Tableau CSV · ${rows.length} ligne(s)`,
    };
  }

  // PowerPoint (.pptx)
  if (
    lowerName.endsWith('.pptx') ||
    opts.mimeType === 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ) {
    const zip = await JSZip.loadAsync(buffer);
    const slideFiles = Object.keys(zip.files)
      .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
      .sort((a, b) => {
        const na = parseInt(a.match(/(\d+)/)?.[1] || '0', 10);
        const nb = parseInt(b.match(/(\d+)/)?.[1] || '0', 10);
        return na - nb;
      });

    const slides: string[] = [];
    for (const file of slideFiles.slice(0, 40)) {
      const xml = await zip.files[file].async('string');
      const cleaned = stripXmlTags(xml);
      const num = file.match(/(\d+)/)?.[1] || '?';
      if (cleaned) {
        slides.push(`### Diapositive ${num}\n${cleaned}`);
      }
    }

    return {
      kind: 'presentation',
      extractedText: truncate(slides.join('\n\n')),
      summary: `PowerPoint (.pptx) · ${slideFiles.length} diapositive(s) lue(s)`,
    };
  }

  // Plain text / code / markdown / json
  const decoded = buffer.toString('utf8');
  const lines = decoded.split('\n').length;
  return {
    kind: 'text',
    extractedText: truncate(decoded),
    summary: `Texte/Code · ${lines} ligne(s)`,
  };
}
