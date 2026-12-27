import path from 'node:path';
import { extractText } from 'unpdf';
import type { RagSourceFormat } from '../../../shared/types';

export interface ChunkingOptions {
  chunkSize?: number;
  chunkOverlap?: number;
}

export interface ParsedChunk {
  chunkIndex: number;
  content: string;
  locator: string;
  pageNumber: number | null;
  sectionTitle: string | null;
}

export interface ParsedDocumentResult {
  fileFormat: RagSourceFormat;
  chunks: ParsedChunk[];
  totalChars: number;
  pageCount: number | null;
  warningMessage: string | null;
}

const DEFAULT_CHUNK_SIZE = 600;
const DEFAULT_CHUNK_OVERLAP = 100;

export function detectSourceFormat(fileName: string): RagSourceFormat | null {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.pdf') return 'pdf';
  if (ext === '.md' || ext === '.markdown') return 'markdown';
  if (ext === '.txt') return 'text';
  return null;
}

export function decodeTextBuffer(buffer: Buffer): string {
  // Strip UTF-8 BOM if present
  const hasUtf8Bom =
    buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf;
  const utf8Text = new TextDecoder('utf-8', { fatal: false }).decode(
    hasUtf8Bom ? buffer.subarray(3) : buffer
  );

  // Fallback to Shift_JIS for legacy Japanese Windows .txt/.md files
  if (utf8Text.includes('\uFFFD')) {
    try {
      const sjisText = new TextDecoder('shift_jis', { fatal: false }).decode(buffer);
      const utf8Bad = (utf8Text.match(/\uFFFD/g) ?? []).length;
      const sjisBad = (sjisText.match(/\uFFFD/g) ?? []).length;
      if (sjisBad < utf8Bad) {
        return sjisText;
      }
    } catch {
      // shift_jis decoder unavailable; keep utf8Text
    }
  }

  return utf8Text;
}

function normalizeNewlines(input: string): string {
  return input.replace(/\r\n?/g, '\n');
}

function normalizePdfPageText(raw: string): string {
  return normalizeNewlines(raw)
    .replace(/\u0000/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function splitLongSegment(segment: string, maxLen: number, overlap: number): string[] {
  const trimmed = segment.trim();
  if (!trimmed) return [];
  if (trimmed.length <= maxLen) return [trimmed];

  // Try sentence-level splitting first (Japanese & English sentence boundaries)
  const sentences: string[] = [];
  let cursor = 0;
  const sentenceRegex = /[。！？!?.]\s*|\n+/g;
  let match: RegExpExecArray | null;
  while ((match = sentenceRegex.exec(trimmed)) !== null) {
    const endIdx = match.index + match[0].length;
    const part = trimmed.slice(cursor, endIdx).trim();
    if (part) sentences.push(part);
    cursor = endIdx;
  }
  if (cursor < trimmed.length) {
    const tail = trimmed.slice(cursor).trim();
    if (tail) sentences.push(tail);
  }

  // If a single sentence is still longer than maxLen, hard-slice with overlap
  const units: string[] = [];
  const step = Math.max(50, maxLen - overlap);
  for (const s of sentences.length > 0 ? sentences : [trimmed]) {
    if (s.length <= maxLen) {
      units.push(s);
    } else {
      for (let i = 0; i < s.length; i += step) {
        const piece = s.slice(i, i + maxLen).trim();
        if (piece) units.push(piece);
        if (i + maxLen >= s.length) break;
      }
    }
  }

  const out: string[] = [];
  let current = '';
  for (const unit of units) {
    if (!current) {
      current = unit;
      continue;
    }
    if (current.length + 1 + unit.length <= maxLen) {
      current = `${current}\n${unit}`;
    } else {
      out.push(current);
      const tailOverlap = overlap > 0 ? current.slice(-overlap).trim() : '';
      current =
        tailOverlap && tailOverlap.length + 1 + unit.length <= maxLen
          ? `${tailOverlap}\n${unit}`
          : unit;
    }
  }
  if (current) out.push(current);
  return out;
}

export function splitTextIntoChunks(
  text: string,
  chunkSize = DEFAULT_CHUNK_SIZE,
  chunkOverlap = DEFAULT_CHUNK_OVERLAP
): string[] {
  const normalized = normalizeNewlines(text).trim();
  if (!normalized) return [];

  const safeSize = Math.max(150, Math.min(4000, Math.round(chunkSize)));
  const safeOverlap = Math.max(0, Math.min(Math.floor(safeSize / 2), Math.round(chunkOverlap)));

  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  const chunks: string[] = [];
  let buffer = '';

  for (const para of paragraphs) {
    if (para.length > safeSize) {
      if (buffer) {
        chunks.push(buffer);
        buffer = '';
      }
      const pieces = splitLongSegment(para, safeSize, safeOverlap);
      chunks.push(...pieces);
      continue;
    }

    if (!buffer) {
      buffer = para;
      continue;
    }

    if (buffer.length + 2 + para.length <= safeSize) {
      buffer = `${buffer}\n\n${para}`;
    } else {
      chunks.push(buffer);
      const tailOverlap = safeOverlap > 0 ? buffer.slice(-safeOverlap).trim() : '';
      buffer =
        tailOverlap && tailOverlap.length + 2 + para.length <= safeSize
          ? `${tailOverlap}\n\n${para}`
          : para;
    }
  }

  if (buffer) {
    chunks.push(buffer);
  }

  return chunks;
}

export function parseMarkdownToChunks(
  rawText: string,
  options?: ChunkingOptions
): ParsedDocumentResult {
  const chunkSize = options?.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const chunkOverlap = options?.chunkOverlap ?? DEFAULT_CHUNK_OVERLAP;
  const lines = normalizeNewlines(rawText).split('\n');

  interface SectionBlock {
    sectionTitle: string | null;
    startLine: number;
    endLine: number;
    lines: string[];
  }

  const sections: SectionBlock[] = [];
  const headingStack: Array<{ level: number; text: string }> = [];
  let current: SectionBlock = {
    sectionTitle: null,
    startLine: 1,
    endLine: 1,
    lines: [],
  };

  let inFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const lineNo = i + 1;

    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      current.lines.push(line);
      current.endLine = lineNo;
      continue;
    }

    const headingMatch = !inFence ? /^(#{1,6})\s+(.+?)\s*#*$/.exec(line) : null;
    if (headingMatch) {
      if (current.lines.join('\n').trim().length > 0) {
        sections.push(current);
      }
      const level = headingMatch[1]!.length;
      const headingText = headingMatch[2]!.trim();

      while (headingStack.length > 0 && headingStack[headingStack.length - 1]!.level >= level) {
        headingStack.pop();
      }
      headingStack.push({ level, text: headingText });

      const breadcrumb = headingStack.map((h) => h.text).join(' > ');
      current = {
        sectionTitle: breadcrumb,
        startLine: lineNo,
        endLine: lineNo,
        lines: [line],
      };
      continue;
    }

    current.lines.push(line);
    current.endLine = lineNo;
  }

  if (current.lines.join('\n').trim().length > 0) {
    sections.push(current);
  }

  const parsedChunks: ParsedChunk[] = [];
  let totalChars = 0;

  for (const sec of sections) {
    const body = sec.lines.join('\n').trim();
    if (!body) continue;
    const pieces = splitTextIntoChunks(body, chunkSize, chunkOverlap);
    for (const piece of pieces) {
      const locator = sec.sectionTitle
        ? `${sec.sectionTitle} (L${sec.startLine}-L${sec.endLine})`
        : `L${sec.startLine}-L${sec.endLine}`;
      parsedChunks.push({
        chunkIndex: parsedChunks.length,
        content: piece,
        locator,
        pageNumber: null,
        sectionTitle: sec.sectionTitle,
      });
      totalChars += piece.length;
    }
  }

  return {
    fileFormat: 'markdown',
    chunks: parsedChunks,
    totalChars,
    pageCount: null,
    warningMessage: parsedChunks.length === 0 ? '本文が空の Markdown ファイルです。' : null,
  };
}

export function parsePlainTextToChunks(
  rawText: string,
  options?: ChunkingOptions
): ParsedDocumentResult {
  const chunkSize = Math.max(150, Math.min(4000, Math.round(options?.chunkSize ?? DEFAULT_CHUNK_SIZE)));
  const chunkOverlap = Math.max(
    0,
    Math.min(Math.floor(chunkSize / 2), Math.round(options?.chunkOverlap ?? DEFAULT_CHUNK_OVERLAP))
  );
  const lines = normalizeNewlines(rawText).split('\n');

  const parsedChunks: ParsedChunk[] = [];
  let totalChars = 0;
  let bufferLines: Array<{ lineNo: number; text: string }> = [];
  let bufferLen = 0;

  const flushBuffer = () => {
    const joined = bufferLines.map((l) => l.text).join('\n').trim();
    if (!joined) {
      bufferLines = [];
      bufferLen = 0;
      return;
    }
    const startLine = bufferLines[0]!.lineNo;
    const endLine = bufferLines[bufferLines.length - 1]!.lineNo;

    if (joined.length <= chunkSize) {
      parsedChunks.push({
        chunkIndex: parsedChunks.length,
        content: joined,
        locator: `L${startLine}-L${endLine}`,
        pageNumber: null,
        sectionTitle: null,
      });
      totalChars += joined.length;
    } else {
      const pieces = splitTextIntoChunks(joined, chunkSize, chunkOverlap);
      for (const piece of pieces) {
        parsedChunks.push({
          chunkIndex: parsedChunks.length,
          content: piece,
          locator: `L${startLine}-L${endLine}`,
          pageNumber: null,
          sectionTitle: null,
        });
        totalChars += piece.length;
      }
    }

    // Keep trailing overlap lines
    if (chunkOverlap > 0 && bufferLines.length > 1) {
      const kept: Array<{ lineNo: number; text: string }> = [];
      let keptLen = 0;
      for (let i = bufferLines.length - 1; i >= 0; i -= 1) {
        const item = bufferLines[i]!;
        if (keptLen + item.text.length > chunkOverlap && kept.length > 0) break;
        kept.unshift(item);
        keptLen += item.text.length + 1;
      }
      bufferLines = kept;
      bufferLen = keptLen;
    } else {
      bufferLines = [];
      bufferLen = 0;
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const text = lines[i]!;
    const lineNo = i + 1;

    if (bufferLen > 0 && bufferLen + text.length + 1 > chunkSize) {
      flushBuffer();
    }

    bufferLines.push({ lineNo, text });
    bufferLen += text.length + 1;
  }

  if (bufferLines.length > 0) {
    // Final flush without overlap duplication
    const joined = bufferLines.map((l) => l.text).join('\n').trim();
    if (joined) {
      const startLine = bufferLines[0]!.lineNo;
      const endLine = bufferLines[bufferLines.length - 1]!.lineNo;
      const lastChunk = parsedChunks[parsedChunks.length - 1];
      if (!lastChunk || lastChunk.content !== joined) {
        const pieces = splitTextIntoChunks(joined, chunkSize, chunkOverlap);
        for (const piece of pieces) {
          parsedChunks.push({
            chunkIndex: parsedChunks.length,
            content: piece,
            locator: `L${startLine}-L${endLine}`,
            pageNumber: null,
            sectionTitle: null,
          });
          totalChars += piece.length;
        }
      }
    }
  }

  return {
    fileFormat: 'text',
    chunks: parsedChunks,
    totalChars,
    pageCount: null,
    warningMessage: parsedChunks.length === 0 ? '本文が空のテキストファイルです。' : null,
  };
}

export async function parsePdfBufferToChunks(
  buffer: Buffer,
  options?: ChunkingOptions
): Promise<ParsedDocumentResult> {
  const chunkSize = options?.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const chunkOverlap = options?.chunkOverlap ?? DEFAULT_CHUNK_OVERLAP;

  const extracted = await extractText(new Uint8Array(buffer), { mergePages: false });
  const pages = Array.isArray(extracted.text) ? extracted.text : [String(extracted.text ?? '')];
  const totalPages = extracted.totalPages || pages.length;

  const parsedChunks: ParsedChunk[] = [];
  let totalChars = 0;

  for (let i = 0; i < pages.length; i += 1) {
    const pageNumber = i + 1;
    const cleaned = normalizePdfPageText(pages[i] ?? '');
    if (!cleaned) continue;

    const pieces = splitTextIntoChunks(cleaned, chunkSize, chunkOverlap);
    for (const piece of pieces) {
      parsedChunks.push({
        chunkIndex: parsedChunks.length,
        content: piece,
        locator: `p.${pageNumber}`,
        pageNumber,
        sectionTitle: null,
      });
      totalChars += piece.length;
    }
  }

  const nonWhitespaceChars = parsedChunks
    .map((c) => c.content.replace(/\s+/g, '').length)
    .reduce((a, b) => a + b, 0);

  let warningMessage: string | null = null;
  if (totalPages > 0 && nonWhitespaceChars < 20) {
    warningMessage =
      'PDF から十分なテキストを抽出できませんでした。スキャン画像のみの PDF（文字レイヤーなし）の可能性があります。';
  }

  return {
    fileFormat: 'pdf',
    chunks: parsedChunks,
    totalChars,
    pageCount: totalPages,
    warningMessage,
  };
}

export async function parseDocumentBuffer(
  fileName: string,
  buffer: Buffer,
  options?: ChunkingOptions
): Promise<ParsedDocumentResult> {
  const format = detectSourceFormat(fileName);
  if (!format) {
    throw new Error(
      `未対応のファイル形式です (${path.extname(fileName) || '拡張子なし'})。PDF / Markdown (.md) / テキスト (.txt) に対応しています。`
    );
  }

  if (format === 'pdf') {
    return parsePdfBufferToChunks(buffer, options);
  }

  const text = decodeTextBuffer(buffer);
  if (format === 'markdown') {
    return parseMarkdownToChunks(text, options);
  }
  return parsePlainTextToChunks(text, options);
}
