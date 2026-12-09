// Turn a stored file (PDF, image, spreadsheet, .msg / .eml email) into Claude message content blocks.
import { unzipSync, strFromU8 } from 'fflate';
import MsgReader from '@kenjiuno/msgreader';
import { Reader as CfbReader } from '@kenjiuno/msgreader/lib/Reader.js';
import PostalMime from 'postal-mime';
import { Buffer } from 'node:buffer';

export type Block =
  | { type: 'text'; text: string }
  | { type: 'document'; source: { type: 'base64'; media_type: 'application/pdf'; data: string }; title?: string }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } };

const ext = (name: string) => name.toLowerCase().slice(name.lastIndexOf('.'));
const IMG: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
const b64 = (u8: Uint8Array) => Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('base64');

const decodeXml = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&amp;/g, '&');

const colIndex = (ref: string) => {
  const letters = ref.replace(/\d+/g, '');
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

/** Minimal .xlsx → tab-separated text, one block per sheet. Values only (no formulas or formatting). */
export function xlsxToText(u8: Uint8Array): string {
  const files = unzipSync(u8, { filter: (f) => f.name.startsWith('xl/') && f.name.endsWith('.xml') });
  const shared: string[] = [];
  const ss = files['xl/sharedStrings.xml'];
  if (ss) {
    for (const si of strFromU8(ss).match(/<si>[\s\S]*?<\/si>/g) ?? []) {
      shared.push(decodeXml((si.match(/<t[^>]*>([\s\S]*?)<\/t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, '')).join('')));
    }
  }
  const wb = files['xl/workbook.xml'] ? strFromU8(files['xl/workbook.xml']) : '';
  const names = [...wb.matchAll(/<sheet [^>]*name="([^"]+)"/g)].map((m) => decodeXml(m[1]));
  const sheetFiles = Object.keys(files)
    .filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))
    .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));

  return sheetFiles
    .map((f, i) => {
      const xml = strFromU8(files[f]);
      const lines: string[] = [];
      for (const row of xml.match(/<row[\s\S]*?<\/row>/g) ?? []) {
        const cells: string[] = [];
        for (const c of row.match(/<c [^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) ?? []) {
          const ref = c.match(/ r="([A-Z]+\d+)"/)?.[1];
          const t = c.match(/ t="(\w+)"/)?.[1];
          let v = c.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? '';
          if (t === 's') v = shared[Number(v)] ?? '';
          else if (t === 'inlineStr') v = (c.match(/<t[^>]*>([\s\S]*?)<\/t>/g) ?? []).map((x) => x.replace(/<[^>]+>/g, '')).join('');
          v = decodeXml(v).replace(/\s*\n\s*/g, ' / ').trim();
          if (ref) cells[colIndex(ref)] = v;
          else cells.push(v);
        }
        if (cells.some((x) => x)) lines.push(Array.from(cells, (x) => x ?? '').join('\t'));
      }
      return `### Sheet: ${names[i] ?? `Sheet${i + 1}`}\n${lines.join('\n')}`;
    })
    .join('\n\n');
}

/** .docx → plain text (body, headers, footers). Paragraphs on new lines, table cells tab-separated. */
export function docxToText(u8: Uint8Array): string {
  const files = unzipSync(u8, { filter: (f) => /^word\/(document|header\d*|footer\d*)\.xml$/.test(f.name) });
  const toText = (xml: string) =>
    decodeXml(
      xml
        .replace(/<w:tab\/>/g, '\t')
        .replace(/<w:br[^>]*\/>/g, '\n')
        .replace(/<\/w:tc>/g, '\t')
        .replace(/<\/w:p>/g, '\n')
        .replace(/<[^>]+>/g, ''),
    )
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  const order = Object.keys(files).sort((a, b) => (a.includes('header') ? 0 : a.includes('document') ? 1 : 2) - (b.includes('header') ? 0 : b.includes('document') ? 1 : 2));
  return order.map((n) => toText(strFromU8(files[n]))).filter(Boolean).join('\n\n');
}

const CP1252: Record<number, string> = { 0x80: '€', 0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x96: '–', 0x97: '—', 0x85: '…' };

/** Legacy Word 97-2003 .doc → plain text, via the piece table (MS-DOC). */
export function docToText(u8: Uint8Array): string {
  const reader = new CfbReader(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer);
  reader.parse();
  const root = reader.rootFolder();
  const wd = root.readFile('WordDocument');
  if (!wd) throw new Error('Not a Word document');
  const dv = new DataView(wd.buffer, wd.byteOffset, wd.byteLength);
  if (dv.getUint16(0, true) !== 0xa5ec) throw new Error('Not a Word 97-2003 document');
  const table = root.readFile(dv.getUint16(0x0a, true) & 0x0200 ? '1Table' : '0Table');
  if (!table) throw new Error('Word table stream missing');

  let pos = 32;
  const csw = dv.getUint16(pos, true);
  pos += 2 + csw * 2;
  const cslw = dv.getUint16(pos, true);
  pos += 2 + cslw * 4;
  pos += 2; // cbRgFcLcb
  const fcClx = dv.getUint32(pos + 33 * 8, true);
  const lcbClx = dv.getUint32(pos + 33 * 8 + 4, true);

  const tv = new DataView(table.buffer, table.byteOffset, table.byteLength);
  let i = fcClx;
  const end = fcClx + lcbClx;
  while (i < end && tv.getUint8(i) === 0x01) i += 3 + tv.getUint16(i + 1, true); // skip Prc entries
  if (tv.getUint8(i) !== 0x02) throw new Error('Word piece table not found');
  const lcb = tv.getUint32(i + 1, true);
  const plc = i + 5;
  const n = (lcb - 4) / 12;

  let text = '';
  for (let k = 0; k < n; k++) {
    const cpStart = tv.getUint32(plc + k * 4, true);
    const cpEnd = tv.getUint32(plc + (k + 1) * 4, true);
    const fcRaw = tv.getUint32(plc + (n + 1) * 4 + k * 8 + 2, true);
    const len = cpEnd - cpStart;
    if (fcRaw & 0x40000000) {
      const fc = (fcRaw & ~0x40000000) / 2;
      for (let j = 0; j < len && fc + j < wd.length; j++) {
        const c = wd[fc + j];
        text += CP1252[c] ?? String.fromCharCode(c);
      }
    } else {
      for (let j = 0; j < len && fcRaw + j * 2 + 1 < wd.length; j++) text += String.fromCharCode(dv.getUint16(fcRaw + j * 2, true));
    }
  }
  return text
    .replace(/\r/g, '\n')
    .replace(/\x0b/g, '\n') // manual line break
    .replace(/\x07\x07/g, '\n') // end of table row
    .replace(/\x07/g, '\t') // end of cell
    .replace(/\x13[^\x14\x15]*\x14?/g, '') // field codes: keep only the shown result
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** For long spreadsheets: keep each sheet's first rows (headers) plus rows mentioning any keyword. */
export function narrowSheetText(text: string, keywords: string[], maxChars = 40000): string {
  if (text.length <= maxChars || !keywords.length) return text;
  const kw = keywords.map((k) => k.toUpperCase()).filter((k) => k.length >= 4);
  if (!kw.length) return text;
  let hits = 0;
  const out = text.split('\n\n').map((sheet) => {
    const lines = sheet.split('\n');
    const keep = new Set<number>([0, 1, 2, 3]); // sheet title + header rows
    lines.forEach((l, i) => {
      const u = l.toUpperCase();
      if (i > 3 && kw.some((k) => u.includes(k))) {
        hits++;
        // Address blocks often run over the following rows: keep a window around each hit.
        for (let j = Math.max(0, i - 2); j <= Math.min(lines.length - 1, i + 10); j++) keep.add(j);
      }
    });
    return lines.filter((_, i) => keep.has(i)).join('\n');
  });
  return hits ? `${out.join('\n\n')}\n\n(Only rows mentioning this shipment's customer are shown; the sheet is longer.)` : text;
}

/** Blocks for one file. Emails are opened and their attachments included. */
export async function fileToBlocks(name: string, mime: string, data: ArrayBuffer, depth = 0, keywords: string[] = []): Promise<{ blocks: Block[]; parts: string[] }> {
  const e = ext(name);
  const u8 = new Uint8Array(data);

  if (e === '.pdf' || mime === 'application/pdf') {
    return { blocks: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64(u8) }, title: name }], parts: [name] };
  }
  if (IMG[e]) {
    return { blocks: [{ type: 'text', text: `Image file: ${name}` }, { type: 'image', source: { type: 'base64', media_type: IMG[e], data: b64(u8) } }], parts: [name] };
  }
  if (e === '.xlsx') {
    return { blocks: [{ type: 'text', text: `Spreadsheet: ${name}\n\n${narrowSheetText(xlsxToText(u8), keywords)}` }], parts: [name] };
  }
  if (e === '.docx') {
    return { blocks: [{ type: 'text', text: `Word document: ${name}\n\n${docxToText(u8)}` }], parts: [name] };
  }
  if (e === '.doc') {
    try {
      return { blocks: [{ type: 'text', text: `Word document: ${name}\n\n${docToText(u8)}` }], parts: [name] };
    } catch (err) {
      return { blocks: [{ type: 'text', text: `Word file ${name} could not be read (${(err as Error).message}). Ask the user to save it as .docx or PDF.` }], parts: [] };
    }
  }
  if (e === '.xls') {
    return { blocks: [{ type: 'text', text: `Spreadsheet ${name} is in the old .xls format and could not be read. Ask the user to save it as .xlsx or PDF.` }], parts: [] };
  }
  if (depth > 1) return { blocks: [], parts: [] };

  if (e === '.msg') {
    const reader = new MsgReader(data);
    const info = reader.getFileData();
    const blocks: Block[] = [{ type: 'text', text: `Email: ${info.subject ?? ''}\nFrom: ${info.senderName ?? ''} <${info.senderEmail ?? info.senderSmtpAddress ?? ''}>\n\n${(info.body ?? '').slice(0, 20000)}` }];
    const parts = [name];
    for (const att of info.attachments ?? []) {
      if (att.innerMsgContent || !att.fileName) continue;
      const a = reader.getAttachment(att);
      const sub = await fileToBlocks(a.fileName, '', a.content.buffer.slice(a.content.byteOffset, a.content.byteOffset + a.content.byteLength) as ArrayBuffer, depth + 1);
      blocks.push(...sub.blocks);
      parts.push(...sub.parts);
    }
    return { blocks, parts };
  }
  if (e === '.eml') {
    const email = await PostalMime.parse(data);
    const blocks: Block[] = [{ type: 'text', text: `Email: ${email.subject ?? ''}\nFrom: ${email.from?.name ?? ''} <${email.from?.address ?? ''}>\n\n${(email.text ?? '').slice(0, 20000)}` }];
    const parts = [name];
    for (const att of email.attachments ?? []) {
      if (!att.filename) continue;
      const content = typeof att.content === 'string' ? (new TextEncoder().encode(att.content).buffer as ArrayBuffer) : (att.content as ArrayBuffer);
      const sub = await fileToBlocks(att.filename, att.mimeType, content, depth + 1);
      blocks.push(...sub.blocks);
      parts.push(...sub.parts);
    }
    return { blocks, parts };
  }
  return { blocks: [{ type: 'text', text: `File ${name} has an unsupported format.` }], parts: [] };
}
