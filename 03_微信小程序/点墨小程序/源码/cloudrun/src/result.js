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

/* ---------- 批次满分折算 ---------- */
/* AI 批改始终按 25 分制（内容 10 / 语言 10 / 结构 3 / 书写 2）。
   批次填了其它满分时，落库前把总分和四维小分按比例折算。
   四维取整用「最大余数法」，保证折算后四维合计与总分严格相等。 */

const DIM_KEYS = ['content', 'language', 'structure', 'handwriting'];
const RAW_DIM_MAX = { content: 10, language: 10, structure: 3, handwriting: 2 };
const RAW_MAX = 25;

const TIERS = ['一档（优秀）', '二档（良好）', '三档（合格）', '四档（较差）', '五档（极差）'];

function normalizeMaxScore(value) {
  if (value === undefined || value === null || value === '') return RAW_MAX;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return RAW_MAX;
  return Math.round(Math.min(100, Math.max(5, parsed)));
}

function batchMaxScore(batch) {
  return batch && batch.maxScore !== undefined && batch.maxScore !== null && batch.maxScore !== ''
    ? normalizeMaxScore(batch.maxScore)
    : RAW_MAX;
}

/* 折算后各维上限：整数，且合计等于满分（如 20 分制：8 / 8 / 2 / 2）。
   按比例算出后取整，余数按小数部分从大到小补，保证四维上限之和恰好等于满分。 */
function dimensionMaxes(maxScore) {
  const max = normalizeMaxScore(maxScore);
  const factor = max / RAW_MAX;
  const raw = DIM_KEYS.map((key) => RAW_DIM_MAX[key] * factor);
  const caps = raw.map((value) => Math.floor(value));
  let rest = max - caps.reduce((sum, value) => sum + value, 0);
  const order = raw
    .map((value, index) => ({ index, frac: value - Math.floor(value) }))
    .sort((a, b) => b.frac - a.frac || a.index - b.index);
  for (let i = 0; rest > 0 && i < order.length; i += 1) {
    caps[order[i].index] += 1;
    rest -= 1;
  }
  const maxes = {};
  DIM_KEYS.forEach((key, index) => { maxes[key] = caps[index]; });
  return maxes;
}

/* 上限的展示文案：整数不带小数点，小数保留一位 */
function dimensionMaxText(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  return Number.isInteger(num) ? String(num) : num.toFixed(1);
}

function scaleDimensions(dimensions, total, maxScore) {
  const factor = normalizeMaxScore(maxScore) / RAW_MAX;
  const capsObj = dimensionMaxes(maxScore);
  const caps = DIM_KEYS.map((key) => capsObj[key]);
  const ideals = DIM_KEYS.map((key) => (Number(dimensions[key]) || 0) * factor);
  const scaled = ideals.map((ideal) => Math.floor(ideal));
  let deficit = total - scaled.reduce((sum, value) => sum + value, 0);
  while (deficit < 0) {
    const biggest = scaled.reduce((acc, value, index) => (value > scaled[acc] ? index : acc), 0);
    if (scaled[biggest] <= 0) break;
    scaled[biggest] -= 1;
    deficit += 1;
  }
  // 按小数部分从大到小补，每维不超过整数上限
  const order = ideals
    .map((ideal, index) => ({ index, frac: ideal - Math.floor(ideal) }))
    .sort((a, b) => b.frac - a.frac || a.index - b.index);
  for (let round = 0; deficit > 0 && round < 8; round += 1) {
    order.forEach(({ index }) => {
      if (deficit > 0 && scaled[index] < caps[index]) {
        scaled[index] += 1;
        deficit -= 1;
      }
    });
  }
  return scaled;
}

function scaleResult(result, maxScore) {
  const max = normalizeMaxScore(maxScore);
  if (max === RAW_MAX) return result;
  const factor = max / RAW_MAX;
  const total = Math.round((Number(result && result.score) || 0) * factor);
  const values = scaleDimensions(result && result.dimensions, total, max);
  const dimensions = {};
  DIM_KEYS.forEach((key, index) => { dimensions[key] = values[index]; });
  return Object.assign({}, result, {
    score: values.reduce((sum, value) => sum + value, 0),
    dimensions
  });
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
  countEnglishWords,
  TIERS,
  DIM_KEYS,
  RAW_DIM_MAX,
  RAW_MAX,
  normalizeMaxScore,
  batchMaxScore,
  dimensionMaxes,
  dimensionMaxText,
  scaleDimensions,
  scaleResult
};
