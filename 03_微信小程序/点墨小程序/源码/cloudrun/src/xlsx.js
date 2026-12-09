'use strict';

// 零依赖的花名册文件解析，只服务 /api/student/import：
// xlsx 解开 zip 中央目录后读 sharedStrings 与第一个工作表，csv 按分隔符切行。
// 与平台版 rosterFileToText 同一套思路，但这里直接输出行数组，省掉中间文本格式。

const zlib = require('zlib');

const XLSX_LIMIT = 5 * 1024 * 1024;
const MAX_ROWS = 1000;

function findZipEntries(buffer) {
  // 从文件尾向前找 EOCD（0x06054b50），最多回溯 64KB 注释区
  let eocd = -1;
  const floor = Math.max(0, buffer.length - 22 - 65536);
  for (let i = buffer.length - 22; i >= floor; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('文件不是有效的 xlsx 表格');
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.slice(offset + 46, offset + 46 + nameLength).toString('utf8');
    entries.set(name, { method, compressedSize, localOffset });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function zipEntryData(buffer, entry) {
  const local = entry.localOffset;
  if (local + 30 > buffer.length || buffer.readUInt32LE(local) !== 0x04034b50) {
    throw new Error('xlsx 文件结构损坏');
  }
  const nameLength = buffer.readUInt16LE(local + 26);
  const extraLength = buffer.readUInt16LE(local + 28);
  const start = local + 30 + nameLength + extraLength;
  const raw = buffer.slice(start, start + entry.compressedSize);
  if (entry.method === 0) return raw;
  if (entry.method === 8) return zlib.inflateRawSync(raw);
  throw new Error('xlsx 使用了不支持的压缩方式');
}

function safeFromCodePoint(code) {
  return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
}

function decodeXmlEntities(value) {
  return String(value || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, code) => safeFromCodePoint(parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code) => safeFromCodePoint(Number(code)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function parseSharedStrings(xml) {
  const list = [];
  for (const siMatch of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
    // 一个字符串里可能有多段富文本 run，全部 <t> 拼起来
    let text = '';
    for (const tMatch of siMatch[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) {
      text += tMatch[1];
    }
    list.push(decodeXmlEntities(text));
  }
  return list;
}

function columnIndexOf(letters) {
  let index = 0;
  for (const ch of String(letters || '')) {
    if (ch < 'A' || ch > 'Z') return -1;
    index = index * 26 + (ch.charCodeAt(0) - 64);
  }
  return index - 1;
}

function parseSheetRows(xml, sharedStrings) {
  const rows = [];
  for (const rowMatch of xml.matchAll(/<row\b[^>]*?>([\s\S]*?)<\/row>/g)) {
    if (rows.length >= MAX_ROWS + 20) break;
    const cells = [];
    for (const cellMatch of rowMatch[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cellMatch[1] || '';
      const inner = cellMatch[2] || '';
      const refMatch = attrs.match(/\br="([A-Z]+)\d+"/);
      const column = refMatch ? columnIndexOf(refMatch[1]) : cells.length;
      if (column < 0 || column >= MAX_ROWS) continue;
      const typeMatch = attrs.match(/\bt="([a-zA-Z]+)"/);
      const type = typeMatch ? typeMatch[1] : '';
      let value = '';
      if (type === 'inlineStr') {
        const tMatch = inner.match(/<t\b[^>]*>([\s\S]*?)<\/t>/);
        value = tMatch ? tMatch[1] : '';
      } else {
        const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
        if (vMatch) {
          value = vMatch[1];
          if (type === 's') {
            const index = Number(value);
            value = Number.isInteger(index) && sharedStrings[index] !== undefined ? sharedStrings[index] : '';
          }
        }
      }
      cells[column] = decodeXmlEntities(value).trim();
    }
    const dense = [];
    for (let i = 0; i < cells.length; i += 1) dense.push(cells[i] === undefined ? '' : cells[i]);
    if (dense.some((cell) => cell !== '')) rows.push(dense);
  }
  return rows;
}

function sheetOrder(name) {
  return Number(String(name).replace(/\D/g, '')) || 0;
}

function readXlsxRows(buffer) {
  if (buffer.length > XLSX_LIMIT) throw new Error('表格文件超过 5MB，请删减后再导入');
  if (buffer.length < 4 || buffer.slice(0, 2).toString('latin1') !== 'PK') {
    throw new Error('文件不是有效的 xlsx 表格，旧版 .xls 请先另存为 .xlsx');
  }
  const entries = findZipEntries(buffer);
  let sharedStrings = [];
  if (entries.has('xl/sharedStrings.xml')) {
    sharedStrings = parseSharedStrings(
      zipEntryData(buffer, entries.get('xl/sharedStrings.xml')).toString('utf8')
    );
  }
  const sheetNames = [...entries.keys()]
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
    .sort((a, b) => sheetOrder(a) - sheetOrder(b));
  if (!sheetNames.length) throw new Error('xlsx 里没有找到工作表');
  return parseSheetRows(
    zipEntryData(buffer, entries.get(sheetNames[0])).toString('utf8'),
    sharedStrings
  ).slice(0, MAX_ROWS);
}

function parseDelimited(text, delimiter) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== '')) rows.push(row);
  }
  return rows;
}

function readCsvRows(buffer) {
  const text = decodeCsvText(buffer);
  const delimiter = text.indexOf('\t') >= 0 && text.indexOf(',') > text.indexOf('\t') ? '\t' : ',';
  return parseDelimited(text, delimiter).slice(0, MAX_ROWS);
}

/* UTF-8 优先；解出一堆替换字符时按 GBK 再试一次（Excel 导出的中文 csv 常是 GBK）。
   运行时不支持 GBK 就保留 UTF-8 结果。 */
function decodeCsvText(buffer) {
  let text = buffer.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (/\uFFFD/.test(text)) {
    try {
      const alternative = new TextDecoder('gbk').decode(buffer);
      if (!/\uFFFD/.test(alternative)) return alternative;
    } catch (_) {
      // 保留 UTF-8 结果
    }
  }
  return text;
}

/* 按文件名扩展名分发；txt 也按 csv 处理（逗号或制表符分隔）。 */
function readRosterRows(buffer, filename) {
  const name = String(filename || '').toLowerCase();
  const dot = name.lastIndexOf('.');
  const ext = dot >= 0 ? name.slice(dot + 1) : '';
  if (!/^[a-z0-9]{1,10}$/.test(ext)) throw new Error('只支持 .xlsx / .csv / .txt 名单文件');
  if (ext === 'xls') throw new Error('暂不支持旧版 .xls，请先另存为 .xlsx 或 .csv');
  if (ext === 'xlsx') return readXlsxRows(buffer);
  if (ext === 'csv' || ext === 'txt') return readCsvRows(buffer);
  throw new Error('只支持 .xlsx / .csv / .txt 名单文件');
}

module.exports = {
  readRosterRows,
  readXlsxRows,
  readCsvRows
};
