'use strict';

const zlib = require('zlib');
const {
  effectiveResult, dimensionTotal, effectiveModelEssay,
  batchMaxScore, dimensionMaxes, dimensionMaxText
} = require('./result');

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value;
  }
  return table;
})();

function crc32(buffer) {
  let value = -1;
  for (let index = 0; index < buffer.length; index += 1) {
    value = (value >>> 8) ^ CRC_TABLE[(value ^ buffer[index]) & 0xff];
  }
  return (value ^ -1) >>> 0;
}

function zipSync(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  entries.forEach((entry) => {
    const name = Buffer.from(entry.name, 'utf8');
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const crc = crc32(data);
    const compressed = zlib.deflateRawSync(data, { level: 9 });
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x2821, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, name, compressed);

    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0x0800, 8);
    header.writeUInt16LE(8, 10);
    header.writeUInt16LE(0, 12);
    header.writeUInt16LE(0x2821, 14);
    header.writeUInt32LE(crc, 16);
    header.writeUInt32LE(compressed.length, 20);
    header.writeUInt32LE(data.length, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt16LE(0, 30);
    header.writeUInt16LE(0, 32);
    header.writeUInt16LE(0, 34);
    header.writeUInt16LE(0, 36);
    header.writeUInt32LE(0, 38);
    header.writeUInt32LE(offset, 42);
    central.push(header, name);
    offset += local.length + name.length + compressed.length;
  });
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([Buffer.concat(parts), directory, end]);
}

function xmlEscape(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
}

function run(text, options = {}) {
  const east = options.head ? '黑体' : '宋体';
  const ascii = options.head ? 'Arial' : 'Times New Roman';
  const size = options.size || 20;
  let properties = `<w:rFonts w:ascii="${ascii}" w:hAnsi="${ascii}" w:eastAsia="${east}"/>`;
  if (options.bold) properties += '<w:b/><w:bCs/>';
  if (options.color) properties += `<w:color w:val="${options.color}"/>`;
  properties += `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`;
  return `<w:r><w:rPr>${properties}</w:rPr><w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r>`;
}

function paragraph(runs, options = {}) {
  let properties = '';
  if (options.align || options.after !== undefined || options.indent) {
    properties += '<w:pPr>';
    if (options.after !== undefined) properties += `<w:spacing w:after="${options.after}"/>`;
    if (options.indent) properties += `<w:ind w:left="${options.indent}"/>`;
    if (options.align) properties += `<w:jc w:val="${options.align}"/>`;
    properties += '</w:pPr>';
  }
  return `<w:p>${properties}${runs || ''}</w:p>`;
}

function pageBreak() {
  return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
}

function buildDocument(bodyXml) {
  const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>';
  const relationships = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';
  const document = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:body>' + bodyXml +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
    '<w:pgMar w:top="1021" w:right="1021" w:bottom="1021" w:left="1021" w:header="709" w:footer="709" w:gutter="0"/>' +
    '</w:sectPr></w:body></w:document>';
  return zipSync([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: relationships },
    { name: 'word/document.xml', data: document }
  ]);
}

function buildReportDocx(batch, essays, studentsById) {
  const pages = [];
  essays.forEach((essay) => {
    const result = effectiveResult(essay);
    const dimensions = result && result.dimensions || {};
    const student = studentsById && studentsById.get ? studentsById.get(essay.studentId) : null;
    const studentText = student && student.name
      ? `　编号：${essay.no} 号　姓名：${student.name}${student.seatNo ? `（${student.seatNo} 号）` : ''}`
      : `　编号：${essay.no} 号`;
    const parts = [];
    parts.push(paragraph(
      run('英语作文批改报告', { head: true, bold: true, size: 30 }) +
      run(studentText, { size: 22 }),
      { align: 'center', after: 160 }
    ));
    parts.push(paragraph(run(`作文题目：${batch.title || '—'}`, { head: true, bold: true, size: 23 }), { after: 80 }));
    if (result) {
      const maxScore = batchMaxScore(batch);
      const dimMax = dimensionMaxes(maxScore);
      parts.push(paragraph(
        run('得分：', { head: true, bold: true, size: 23 }) +
        run(String(result.score), { head: true, bold: true, size: 34, color: '2563EB' }) +
        run(` / ${maxScore}　　${result.tier || ''}`, { head: true, bold: true, size: 23, color: 'F97316' }),
        { after: 100 }
      ));
      parts.push(paragraph(run(
        `内容 ${dimensions.content ?? '—'}/${dimensionMaxText(dimMax.content)}　语言 ${dimensions.language ?? '—'}/${dimensionMaxText(dimMax.language)}　` +
        `结构 ${dimensions.structure ?? '—'}/${dimensionMaxText(dimMax.structure)}　书写 ${dimensions.handwriting ?? '—'}/${dimensionMaxText(dimMax.handwriting)}　` +
        `四维合计 ${dimensionTotal(result)} 分`,
        { size: 20, color: '475569' }
      ), { after: 120 }));
      if (Array.isArray(result.pointsDetail) && result.pointsDetail.length) {
        parts.push(paragraph(run('一、写作要点核对', { head: true, bold: true, size: 23 }), { after: 40 }));
        result.pointsDetail.forEach((point) => {
          parts.push(paragraph(
            run(point.covered ? '【已写】' : '【漏写】', {
              bold: true,
              size: 20,
              color: point.covered ? '059669' : 'DC2626'
            }) + run(` ${point.point}${point.note ? '　—— ' + point.note : ''}`, { size: 20 }),
            { after: 30, indent: 160 }
          ));
        });
      }
      if (Array.isArray(result.problems) && result.problems.length) {
        parts.push(paragraph(run('二、需要改进的地方', { head: true, bold: true, size: 23 }), { after: 40 }));
        result.problems.forEach((problem, index) => {
          parts.push(paragraph(run(`${index + 1}. ${problem}`, { size: 20 }), { after: 30, indent: 160 }));
        });
      }
      if (Array.isArray(result.suggestions) && result.suggestions.length) {
        parts.push(paragraph(run('三、怎么提高', { head: true, bold: true, size: 23 }), { after: 40 }));
        result.suggestions.forEach((suggestion, index) => {
          parts.push(paragraph(run(`${index + 1}. ${suggestion}`, { size: 20 }), { after: 30, indent: 160 }));
        });
      }
      if (result.comment) {
        parts.push(paragraph(
          run(essay.reviewed ? '四、老师评语' : '四、AI 评语', { head: true, bold: true, size: 23 }),
          { after: 40 }
        ));
        parts.push(paragraph(run(result.comment, { size: 20 }), { after: 100, indent: 160 }));
      }
      const modelText = effectiveModelEssay(essay);
      if (modelText) {
        const meta = essay.modelEssayRes && essay.modelEssayRes.text === modelText ? essay.modelEssayRes : null;
        parts.push(paragraph(run('五、为你改写的范文（照着读三遍，把好句子抄下来）', { head: true, bold: true, size: 23 }), { after: 40 }));
        modelText.split('\n').filter(Boolean).forEach((line) => {
          parts.push(paragraph(run(line, { size: 20 }), { after: 30, indent: 160 }));
        });
        if (meta && Array.isArray(meta.notes) && meta.notes.length) {
          parts.push(paragraph(run('为什么这样改：', { bold: true, size: 20, color: '475569' }), { after: 20, indent: 160 }));
          meta.notes.forEach((note) => {
            parts.push(paragraph(run(`· ${note}`, { size: 20 }), { after: 20, indent: 220 }));
          });
        }
        if (meta && Array.isArray(meta.keyPhrases) && meta.keyPhrases.length) {
          parts.push(paragraph(run('背下来能加分的好词好句：', { bold: true, size: 20, color: '2563EB' }), { after: 20, indent: 160 }));
          meta.keyPhrases.forEach((phrase) => {
            parts.push(paragraph(run(`· ${phrase}`, { size: 20 }), { after: 20, indent: 220 }));
          });
        }
        parts.push(paragraph(run(' ', { size: 8 }), { after: 60 }));
      }
    } else {
      parts.push(paragraph(run('本篇尚未生成有效批改结果。', { size: 22, color: '94A3B8' })));
    }
    pages.push(parts.join(''));
  });
  return buildDocument(pages.length ? pages.join(pageBreak()) : paragraph(run('本批次没有可导出的作文。')));
}

module.exports = {
  buildReportDocx,
  zipSync
};
