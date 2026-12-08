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

module.exports = {
  annotationRanges,
  buildAnnotatedEssayHtml
};
