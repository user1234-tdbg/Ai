import mammoth from 'mammoth';
import JSZip from 'jszip';
import type { Attachment } from '../src/types/tdbg.ts';

export interface ExtractionResult {
  kind: Attachment['kind'];
  extractedText?: string;
  summary: string;
}

const MAX_EXTRACTED_CHARS = 120_000;

function truncate(str: string): string {
  if (str.length <= MAX_EXTRACTED_CHARS) return str;
  return `${str.slice(0, MAX_EXTRACTED_CHARS)}\n\n[... Document très volumineux : premiers ${MAX_EXTRACTED_CHARS} caractères extraits ...]`;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const n = parseInt(hex, 16);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    });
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

  // Load shared strings lookup table (strip phonetic <rPh> annotations)
  const sharedStrings: string[] = [];
  const ssFile = zip.files['xl/sharedStrings.xml'];
  if (ssFile) {
    const ssXml = await ssFile.async('string');
    const siMatches = ssXml.match(/<si[\s\S]*?<\/si>/g) || [];
    for (const si of siMatches) {
      const cleanedSi = si.replace(/<rPh[\s\S]*?<\/rPh>/g, '');
      const tMatches = cleanedSi.match(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g) || [];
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

  const targetSheets = sheetFiles.slice(0, 25);
  const sheetXmls = await Promise.all(
    targetSheets.map((key) => zip.files[key].async('string'))
  );

  const sections: string[] = [];
  let totalRows = 0;
  let totalChars = 0;

  for (let i = 0; i < sheetXmls.length; i++) {
    const xml = sheetXmls[i];
    const rowMatches = xml.match(/<row\b[\s\S]*?<\/row>/g) || [];
    totalRows += rowMatches.length;

    if (totalChars >= MAX_EXTRACTED_CHARS) break;

    const lines: string[] = [];
    for (const rowXml of rowMatches.slice(0, 1000)) {
      // Match self-closing empty cells (<c .../>) cleanly so they never swallow subsequent cells
      const cellMatches = rowXml.match(/<c\b[^>]*\/>|<c\b[^>]*>[\s\S]*?<\/c>/g) || [];
      const values: string[] = [];
      for (const cellXml of cellMatches) {
        if (cellXml.endsWith('/>')) continue;
        const typeMatch = cellXml.match(/\bt="([^"]+)"/);
        const cellType = typeMatch?.[1] || '';
        const valMatch = cellXml.match(/<v[^>]*>([\s\S]*?)<\/v>/);
        const inlineBlock = cellXml.match(/<is\b[^>]*>([\s\S]*?)<\/is>/);
        if (cellType === 's' && valMatch) {
          const idx = parseInt(valMatch[1], 10);
          values.push(sharedStrings[idx] ?? '');
        } else if (cellType === 'inlineStr' && inlineBlock) {
          const tParts = inlineBlock[1].match(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g) || [];
          const joined = tParts
            .map((t) => decodeXmlEntities(t.replace(/<[^>]+>/g, '')))
            .join('');
          values.push(joined);
        } else if (valMatch) {
          values.push(decodeXmlEntities(valMatch[1]));
        }
      }
      const line = values.join(' | ').trim();
      if (line) {
        lines.push(line);
        totalChars += line.length + 1;
        if (totalChars >= MAX_EXTRACTED_CHARS) break;
      }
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

export class UserFacingFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UserFacingFileError';
  }
}

function isPdfBuffer(buffer: Buffer): boolean {
  return buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-';
}

export async function extractFileContent(opts: {
  name: string;
  mimeType: string;
  dataBase64: string;
}): Promise<ExtractionResult> {
  const lowerName = opts.name.toLowerCase();

  // Reject legacy binary Office & heavy unsupported binary formats before decoding Base64
  if (/\.(doc|xls|ppt)$/i.test(lowerName) && !/\.(docx|xlsx|pptx)$/i.test(lowerName)) {
    throw new UserFacingFileError(
      `L'ancien format "${opts.name}" n'est pas lisible directement. Enregistrez-le en .docx, .xlsx, .pptx ou PDF.`
    );
  }
  if (/\.(zip|rar|7z|tar|gz|mp3|mp4|wav|m4a|ogg|avi|mov|mkv|webm|exe|apk|dmg|iso)$/i.test(lowerName)) {
    throw new UserFacingFileError(
      `Le format de "${opts.name}" n'est pas pris en charge directement. Envoyez un PDF, une image, un document Office ou un fichier texte.`
    );
  }

  const buffer = Buffer.from(opts.dataBase64, 'base64');

  // Images -> native multimodal block
  if (opts.mimeType.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(lowerName)) {
    return {
      kind: 'image',
      summary: `Image · ${Math.max(1, Math.round(buffer.length / 1024))} Ko`,
    };
  }

  // PDF -> native Gemini document block (also catch PDFs with generic mimeType)
  if (opts.mimeType === 'application/pdf' || lowerName.endsWith('.pdf') || isPdfBuffer(buffer)) {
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
    try {
      const result = await mammoth.extractRawText({ buffer });
      const text = result.value.trim();
      const words = text ? text.split(/\s+/).length : 0;
      return {
        kind: 'document',
        extractedText: truncate(text),
        summary: `Word (.docx) · ~${words} mots extraits`,
      };
    } catch {
      throw new UserFacingFileError(
        `Impossible de lire le document Word "${opts.name}" (fichier endommagé ou protégé par mot de passe).`
      );
    }
  }

  // Excel (.xlsx) via safe JSZip XML reader
  if (
    lowerName.endsWith('.xlsx') ||
    opts.mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) {
    try {
      const parsed = await extractXlsxWithZip(buffer);
      return {
        kind: 'spreadsheet',
        extractedText: truncate(parsed.text),
        summary: `Excel (.xlsx) · ${parsed.sheetCount} feuille(s), ~${parsed.rowCount} lignes`,
      };
    } catch {
      throw new UserFacingFileError(
        `Impossible de lire le classeur Excel "${opts.name}" (fichier endommagé ou protégé par mot de passe).`
      );
    }
  }

  // CSV / TSV
  if (/\.(csv|tsv)$/i.test(lowerName) || opts.mimeType === 'text/csv') {
    const decoded = buffer.toString('utf8');
    const rows = decoded.split(/\r?\n/).filter((r) => r.trim().length > 0);
    return {
      kind: 'spreadsheet',
      extractedText: truncate(rows.slice(0, 2000).join('\n')),
      summary: `Tableau CSV · ${rows.length} ligne(s)`,
    };
  }

  // PowerPoint (.pptx)
  if (
    lowerName.endsWith('.pptx') ||
    opts.mimeType === 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ) {
    try {
      const zip = await JSZip.loadAsync(buffer);
      const slideFiles = Object.keys(zip.files)
        .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
        .sort((a, b) => {
          const na = parseInt(a.match(/(\d+)/)?.[1] || '0', 10);
          const nb = parseInt(b.match(/(\d+)/)?.[1] || '0', 10);
          return na - nb;
        });

      const targetSlides = slideFiles.slice(0, 120);
      const slideXmls = await Promise.all(
        targetSlides.map((file) => zip.files[file].async('string'))
      );

      const slides: string[] = [];
      let totalChars = 0;
      for (let i = 0; i < targetSlides.length; i++) {
        const file = targetSlides[i];
        const cleaned = stripXmlTags(slideXmls[i]);
        const num = file.match(/(\d+)/)?.[1] || '?';
        if (cleaned) {
          slides.push(`### Diapositive ${num}\n${cleaned}`);
          totalChars += cleaned.length + 20;
          if (totalChars >= MAX_EXTRACTED_CHARS) break;
        }
      }

      return {
        kind: 'presentation',
        extractedText: truncate(slides.join('\n\n')),
        summary: `PowerPoint (.pptx) · ${slideFiles.length} diapositive(s) lue(s)`,
      };
    } catch {
      throw new UserFacingFileError(
        `Impossible de lire la présentation PowerPoint "${opts.name}" (fichier endommagé ou protégé).`
      );
    }
  }

  // Reject unrecognized binary files cleanly instead of feeding gibberish to the model
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
  let nonTextBytes = 0;
  for (let i = 0; i < sample.length; i++) {
    const b = sample[i];
    if (b === 0 || (b < 0x09) || (b > 0x0d && b < 0x20)) {
      nonTextBytes++;
    }
  }
  if (sample.length > 0 && nonTextBytes / sample.length > 0.1) {
    throw new UserFacingFileError(
      `Le format binaire de "${opts.name}" n'est pas lisible directement. Envoyez un PDF, une image, un document Office (.docx/.xlsx/.pptx) ou un fichier texte.`
    );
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
