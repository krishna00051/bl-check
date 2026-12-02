// Turn a stored file (PDF, image, spreadsheet, .msg / .eml email) into Claude message content blocks.
import { unzipSync, strFromU8 } from 'fflate';
import MsgReader from '@kenjiuno/msgreader';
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

/** Blocks for one file. Emails are opened and their attachments included. */
export async function fileToBlocks(name: string, mime: string, data: ArrayBuffer, depth = 0): Promise<{ blocks: Block[]; parts: string[] }> {
  const e = ext(name);
  const u8 = new Uint8Array(data);

  if (e === '.pdf' || mime === 'application/pdf') {
    return { blocks: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64(u8) }, title: name }], parts: [name] };
  }
  if (IMG[e]) {
    return { blocks: [{ type: 'text', text: `Image file: ${name}` }, { type: 'image', source: { type: 'base64', media_type: IMG[e], data: b64(u8) } }], parts: [name] };
  }
  if (e === '.xlsx') {
    return { blocks: [{ type: 'text', text: `Spreadsheet: ${name}\n\n${xlsxToText(u8)}` }], parts: [name] };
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
