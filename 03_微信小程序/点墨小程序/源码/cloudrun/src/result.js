'use strict';

function extractJson(text) {
  if (!text) return null;
  let value = String(text).trim();
  value = value.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const start = value.indexOf('{');
  const end = value.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  const raw = value.slice(start, end + 1);
  try {
    return JSON.parse(raw);
  } catch (_) {
    try {
      return JSON.parse(raw.replace(/,\s*([}\]])/g, '$1'));
    } catch (_) {
      return null;
    }
  }
}

function toArray(value) {
  if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter(Boolean);
  if (typeof value === 'string' && value.trim()) {
    return value
      .split('\n')
      .map((item) => item.replace(/^[①②③④⑤\d.\s、-]+/, '').trim())
      .filter(Boolean);
  }
  return [];
}

function normalizeErrors(value) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    if (typeof item === 'string') {
      const text = item.trim();
      return text ? { text, fix: '', type: '', note: '' } : null;
    }
    const text = String(item && (item.text || item.original || item.wrong) || '').trim();
    if (!text) return null;
    return {
      text,
      fix: String(item.fix || item.correct || '').trim(),
      type: String(item.type || '').trim(),
      note: String(item.note || item.explain || '').trim()
    };
  }).filter(Boolean);
}

function tierName(score) {
  if (score >= 21) return '一档（优秀）';
  if (score >= 16) return '二档（良好）';
  if (score >= 11) return '三档（合格）';
  if (score >= 6) return '四档（较差）';
  return '五档（极差）';
}

function deriveIdentifier(transcription) {
  const result = { title: '', firstSentence: '' };
  const lines = String(transcription || '').split('\n').map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return result;
  const isSentenceEnd = (text) => /[.!?。！？]["'”’)\]]?$/.test(text);
  let start = 0;
  const first = lines[0].replace(/^["'“”]+|["'“”]+$/g, '').trim();
  if (lines.length > 1 && first.length > 0 && first.length <= 40 && !isSentenceEnd(first)) {
    result.title = first;
    start = 1;
  }
  for (let index = start; index < lines.length; index += 1) {
    const segment = lines[index].replace(/^["'“”]+/, '');
    if (!segment) continue;
    const match = segment.match(/^[^.!?。！？]*[.!?。！？]+["'”’)\]]?/);
    result.firstSentence = (match ? match[0] : segment).trim();
    break;
  }
  return result;
}

function normalizeResult(value) {
  const number = (input, min, max, fallback) => {
    const parsed = Number(input);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.round(Math.max(min, Math.min(max, parsed)));
  };
  const dimensions = value && value.dimensions || {};
  const result = {
    transcription: String(value && value.transcription || ''),
    wordCount: number(value && value.wordCount, 0, 2000, 0),
    score: number(value && value.score, 0, 25, 0),
    tier: String(value && value.tier || ''),
    dimensions: {
      content: number(dimensions.content, 0, 10, 0),
      language: number(dimensions.language, 0, 10, 0),
      structure: number(dimensions.structure, 0, 3, 0),
      handwriting: number(dimensions.handwriting, 0, 2, 0)
    },
    deductions: toArray(value && value.deductions),
    problems: toArray(value && value.problems),
    suggestions: toArray(value && value.suggestions),
    comment: String(value && value.comment || ''),
    teacherNote: String(value && value.teacherNote || ''),
    pointsDetail: (Array.isArray(value && value.pointsDetail) ? value.pointsDetail : []).map((point) => ({
      point: String(point && point.point || point || '').trim(),
      covered: !!(point && point.covered),
      note: String(point && point.note || '').trim()
    })).filter((point) => point.point),
    plagiarism: {
      verdict: ['clean', 'copied', 'suspect'].includes(value && value.plagiarism && value.plagiarism.verdict)
        ? value.plagiarism.verdict : 'clean',
      kind: String(value && value.plagiarism && value.plagiarism.kind || '').trim(),
      note: String(value && value.plagiarism && value.plagiarism.note || '').trim()
    }
  };
  const errors = normalizeErrors(value && value.errors);
  result.errors = result.score >= 11 ? errors : errors.slice(0, 5);
  if (!['一档（优秀）', '二档（良好）', '三档（合格）', '四档（较差）', '五档（极差）'].includes(result.tier)) {
    result.tier = tierName(result.score);
  }
  const identifier = deriveIdentifier(result.transcription);
  result.essayTitle = String(value && value.essayTitle || '').trim() || identifier.title;
  result.firstSentence = String(value && value.firstSentence || '').trim() || identifier.firstSentence;
  return result;
}

function isValidGrading(value) {
  if (!value) return false;
  const text = String(value.transcription || '') + String(value.comment || '');
  return !!(text.trim() ||
    (Array.isArray(value.problems) && value.problems.length) ||
    (Array.isArray(value.suggestions) && value.suggestions.length));
}

function isEmptyResult(value) {
  return !isValidGrading(value);
}

function dimensionTotal(result) {
  const dimensions = result && result.dimensions || {};
  const values = ['content', 'language', 'structure', 'handwriting']
    .map((key) => Number(dimensions[key]))
    .filter(Number.isFinite);
  return values.reduce((sum, value) => sum + value, 0);
}

function effectiveResult(essay) {
  if (essay && essay.review && essay.review.confirmed) return essay.review;
  return essay && essay.ai || null;
}

/* 范文口径：教师复核里改过的优先，其次单独生成的 modelEssayRes，最后批改时顺带生成的。 */
function effectiveModelEssay(essay) {
  const result = effectiveResult(essay);
  if (essay && essay.reviewed && result && result.modelEssay && String(result.modelEssay).trim()) {
    return String(result.modelEssay);
  }
  if (essay && essay.modelEssayRes && essay.modelEssayRes.text && String(essay.modelEssayRes.text).trim()) {
    return String(essay.modelEssayRes.text);
  }
  return String((result && result.modelEssay) || '');
}

/* 教师修订识别文字后，词数以修订后的文本重新统计。 */
function countEnglishWords(text) {
  return String(text || '').trim().split(/\s+/).filter(Boolean).length;
}

module.exports = {
  extractJson,
  normalizeResult,
  isValidGrading,
  isEmptyResult,
  tierName,
  dimensionTotal,
  effectiveResult,
  effectiveModelEssay,
  deriveIdentifier,
  countEnglishWords
};
