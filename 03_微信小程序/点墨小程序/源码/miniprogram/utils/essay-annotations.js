'use strict';

function escapeHtml(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function annotationRanges(transcription, errors) {
  const source = String(transcription || '');
  const lower = source.toLowerCase();
  const ranges = [];

  (Array.isArray(errors) ? errors : []).forEach((error) => {
    const needle = String(error && error.text || '').trim();
    if (!needle) return;
    const lowerNeedle = needle.toLowerCase();
    let from = 0;
    while (from < lower.length) {
      const start = lower.indexOf(lowerNeedle, from);
      if (start === -1) break;
      const end = start + needle.length;
      const overlaps = ranges.some((range) => start < range.end && end > range.start);
      if (!overlaps) {
        ranges.push({ start, end });
        break;
      }
      from = start + Math.max(1, needle.length);
    }
  });

  return ranges.sort((a, b) => a.start - b.start);
}

function buildAnnotatedEssayHtml(transcription, errors) {
  const source = String(transcription || '');
  const ranges = annotationRanges(source, errors);
  let cursor = 0;
  let html = '';

  ranges.forEach((range) => {
    html += escapeHtml(source.slice(cursor, range.start));
    html += '<span style="background:#fff1f2;color:#991b1b;text-decoration:line-through;' +
      'text-decoration-color:#dc2626;border-bottom:2px solid #dc2626;font-weight:600;">' +
      escapeHtml(source.slice(range.start, range.end)) + '</span>';
    cursor = range.end;
  });
  html += escapeHtml(source.slice(cursor));

  return '<div style="font-family:Georgia,\'Times New Roman\',serif;font-size:15px;' +
    'line-height:1.85;color:#475569;">' + html.replace(/\n/g, '<br>') + '</div>';
}

const SENTENCE_END = /[.!?。！？]/;

function findText(source, needle) {
  let index = source.indexOf(needle);
  if (index !== -1) return index;
  return source.toLowerCase().indexOf(needle.toLowerCase());
}

// 取错误片段所在的整句：向前找到上一个句末或换行，向后找到下一个句末或换行
function sentenceBounds(source, start, end, needle) {
  let from = start;
  while (from > 0 && !SENTENCE_END.test(source[from - 1]) && source[from - 1] !== '\n') from -= 1;
  let to = end;
  // 错误片段自己就带句末标点时，只取到片段结尾，不再吞掉下一句
  if (!SENTENCE_END.test(needle) && needle.indexOf('\n') === -1) {
    while (to < source.length && !SENTENCE_END.test(source[to]) && source[to] !== '\n') to += 1;
    if (to < source.length && SENTENCE_END.test(source[to])) to += 1;
  }
  while (from < start && /\s/.test(source[from])) from += 1;
  while (to > end && /\s/.test(source[to - 1])) to -= 1;
  return { from, to };
}

function keySegments(segments) {
  return segments
    .filter((segment) => segment.text)
    .map((segment, index) => ({
      k: index,
      text: segment.text,
      mark: !!segment.mark
    }));
}

// 生成纠错弹窗要用的两段文字：原句里标出错误处，改后句里标出改动处
// 找不到错误片段时退回只展示片段本身
function buildErrorContext(transcription, error) {
  const source = String(transcription || '');
  const wrongText = String(error && error.text || '').trim();
  const fixText = String(error && error.fix || '').trim();
  const hasFix = !!fixText;
  if (!wrongText) {
    return { found: false, hasFix: false, wrong: [], fixed: [] };
  }
  const start = findText(source, wrongText);
  if (start === -1) {
    return {
      found: false,
      hasFix,
      wrong: keySegments([{ text: wrongText, mark: true }]),
      fixed: hasFix ? keySegments([{ text: fixText, mark: true }]) : []
    };
  }
  const end = start + wrongText.length;
  const bounds = sentenceBounds(source, start, end, wrongText);
  const sentence = source.slice(bounds.from, bounds.to);
  const markStart = start - bounds.from;
  const markEnd = end - bounds.from;
  const wrong = keySegments([
    { text: sentence.slice(0, markStart) },
    { text: sentence.slice(markStart, markEnd), mark: true },
    { text: sentence.slice(markEnd) }
  ]);
  const fixed = hasFix
    ? keySegments([
      { text: sentence.slice(0, markStart) },
      { text: fixText, mark: true },
      { text: sentence.slice(markEnd) }
    ])
    : keySegments([{ text: sentence }]);
  return { found: true, hasFix, wrong, fixed };
}

module.exports = {
  annotationRanges,
  buildAnnotatedEssayHtml,
  buildErrorContext
};
