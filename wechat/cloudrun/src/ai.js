'use strict';

const { RUBRIC, OUTPUT_CONTRACT, QUESTION_PROMPT } = require('./rubric');
const { extractJson, normalizeResult, isValidGrading } = require('./result');
const { cleanText, stringArray } = require('./util');

function config() {
  return {
    mock: process.env.DIANMO_AI_MOCK === '1',
    baseUrl: String(process.env.DIANMO_AI_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, ''),
    apiKey: String(process.env.DIANMO_AI_API_KEY || ''),
    model: String(process.env.DIANMO_AI_MODEL || 'deepseek-flash'),
    maxTokens: Number(process.env.DIANMO_AI_MAX_TOKENS || 8192),
    timeout: Number(process.env.DIANMO_AI_TIMEOUT_SECONDS || 180)
  };
}

function buildUserText(batch, essay) {
  const points = Array.isArray(batch.points) ? batch.points.filter(Boolean) : [];
  let text = '';
  text += `作文题目：${batch.title || '（未填写）'}\n`;
  if (batch.wordLimit) text += `本题词数要求：${batch.wordLimit}\n`;
  if (batch.format) text += `文体：${batch.format}\n`;
  if (points.length) {
    text += `本题必写核心要点（共 ${points.length} 个，必须逐一核对）：\n`;
    points.forEach((point, index) => {
      text += `${index + 1}. ${point}\n`;
    });
  }
  text += `作文编号：${essay.no} 号\n\n`;
  text += '图片已经裁切为作文正文，不包含学生身份栏。请勿推断或补写学生姓名、班级、考号。\n';
  text += '请严格按照评分标准批改这篇学生手写英语作文，只返回 JSON。';
  return text;
}

async function fetchImage(url) {
  const parsed = new URL(String(url || ''));
  if (!['https:', 'http:'].includes(parsed.protocol)) {
    throw new Error('作文图片地址协议不安全');
  }
  if (parsed.protocol === 'http:' && process.env.DIANMO_TEST_MODE !== '1') {
    throw new Error('正式环境只接受 HTTPS 图片地址');
  }
  const hosts = String(process.env.DIANMO_IMAGE_HOSTS || '')
    .split(/[\s,，;；]+/)
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  const hostname = parsed.hostname.toLowerCase();
  const defaultAllowed = hostname.endsWith('.myqcloud.com') ||
    hostname.endsWith('.qcloud.la') ||
    hostname.endsWith('.tcb.qcloud.la');
  const explicitlyAllowed = hosts.some((host) => hostname === host || hostname.endsWith(`.${host}`));
  if (!defaultAllowed && !explicitlyAllowed) {
    throw new Error(`图片域名不在允许列表：${hostname}`);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetch(parsed, { signal: controller.signal });
    if (!response.ok) throw new Error(`读取作文图片失败：HTTP ${response.status}`);
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length) throw new Error('作文图片为空');
    if (buffer.length > 15 * 1024 * 1024) throw new Error('作文图片超过 15MB');
    return {
      buffer,
      mime: String(response.headers.get('content-type') || 'image/jpeg').split(';')[0]
    };
  } finally {
    clearTimeout(timer);
  }
}

async function requestOnce(systemPrompt, userText, image, useJson) {
  const settings = config();
  if (!settings.apiKey) throw new Error('云托管尚未配置 AI API Key');
  const content = [{ type: 'text', text: userText }];
  if (image) {
    content.push({
      type: 'image_url',
      image_url: {
        url: `data:${image.mime || 'image/jpeg'};base64,${image.buffer.toString('base64')}`
      }
    });
  }
  const body = {
    model: settings.model,
    max_tokens: settings.maxTokens > 0 ? settings.maxTokens : 8192,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content }
    ],
    temperature: 0.2
  };
  if (/(^|\.)deepseek\.com/i.test(new URL(settings.baseUrl).hostname)) {
    body.thinking = { type: 'disabled' };
  }
  if (useJson) body.response_format = { type: 'json_object' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), settings.timeout * 1000);
  let response;
  try {
    response = await fetch(`${settings.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.apiKey}`
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw new Error(`AI 请求超时（${settings.timeout} 秒）`);
    }
    throw new Error(`AI 网络请求失败：${error.message || error}`);
  } finally {
    clearTimeout(timer);
  }

  const raw = await response.text();
  if (!response.ok) {
    let detail = raw;
    try {
      detail = JSON.parse(raw).error?.message || raw;
    } catch (_) {
      // 保留原文。
    }
    throw new Error(`AI 接口返回 ${response.status}：${String(detail).slice(0, 300)}`);
  }
  const data = JSON.parse(raw);
  const message = data.choices?.[0]?.message?.content;
  const text = Array.isArray(message)
    ? message.map((item) => typeof item === 'string' ? item : item.text || '').join('')
    : message;
  return {
    parsed: extractJson(text),
    raw: String(text || ''),
    finish: data.choices?.[0]?.finish_reason || ''
  };
}

async function askJson(systemPrompt, userText, image, validate) {
  let first;
  try {
    first = await requestOnce(systemPrompt, userText, image, true);
    if (first.parsed && (!validate || validate(first.parsed))) return first.parsed;
  } catch (error) {
    first = { raw: '', finish: '', error };
  }
  try {
    const second = await requestOnce(systemPrompt, userText, image, false);
    if (second.parsed && (!validate || validate(second.parsed))) return second.parsed;
    first = second;
  } catch (error) {
    if (!first.error) first.error = error;
  }
  let reason = first.error ? first.error.message : 'AI 未返回标准 JSON';
  if (first.finish === 'length') reason = 'AI 输出被长度限制截断';
  const error = new Error(reason);
  error.raw = String(first.raw || '').slice(0, 3000);
  throw error;
}

function mockResult(batch, essay) {
  const points = batch.points || [];
  const missingIndex = essay.no % 4 === 0 ? Math.max(0, points.length - 1) : -1;
  const score = missingIndex >= 0 ? 14 : 18;
  const dimensions = missingIndex >= 0
    ? { content: 5, language: 6, structure: 2, handwriting: 1 }
    : { content: 8, language: 6, structure: 2, handwriting: 2 };
  return normalizeResult({
    transcription: `I want to tell you about an old thing in my home.\nIt was given to me by my family and it means a lot to me.\nI hope we can share more stories together.`,
    wordCount: 72,
    essayTitle: 'An Old Thing',
    firstSentence: 'I want to tell you about an old thing in my home.',
    score,
    tier: score >= 16 ? '二档（良好）' : '三档（合格）',
    dimensions,
    pointsDetail: points.map((point, index) => ({
      point,
      covered: index !== missingIndex,
      note: index === missingIndex ? '正文中没有写清这一项' : '已写到核心信息'
    })),
    deductions: score >= 16 ? [] : ['缺少一个核心要点，按规则降档'],
    problems: score >= 16
      ? ['个别句子衔接较简单', '部分表达可以增加细节']
      : ['漏写一个核心要点', '主体段细节不足'],
    suggestions: ['补充与要点一致的具体事例', '检查时态并在结尾写清感受'],
    errors: [
      { text: 'I want to tell you', fix: '', type: '语法', note: '表达正确，模拟测试占位' }
    ],
    plagiarism: { verdict: 'clean', kind: '', note: '' },
    teacherNote: '模拟模式结果，仅用于联调，不代表真实评分。',
    comment: '文章能围绕主题表达想法，建议补足要点并增加具体细节。'
  });
}

async function gradeEssay(batch, essay) {
  const settings = config();
  if (settings.mock) {
    await new Promise((resolve) => setTimeout(resolve, 450));
    return mockResult(batch, essay);
  }
  if (!essay.imageUrl) throw new Error('这篇作文缺少临时图片地址，请重新上传');
  const image = await fetchImage(essay.imageUrl);
  const parsed = await askJson(
    `${RUBRIC}\n\n${OUTPUT_CONTRACT}`,
    buildUserText(batch, essay),
    image,
    isValidGrading
  );
  return normalizeResult(parsed);
}

async function parseQuestion(imageUrl) {
  if (config().mock) {
    return {
      title: 'Give new life to old things',
      titleCn: '给旧物新的生命',
      points: ['旧物的名称与来历', '焕新的原因与方式', '你的感受或收获'],
      wordLimit: '100 词左右',
      format: '记叙文',
      raw: '模拟题目识别结果'
    };
  }
  const image = await fetchImage(imageUrl);
  const parsed = await askJson(QUESTION_PROMPT, '请识别这张图片中的英语作文题目与写作要点，只返回 JSON。', image, (value) => {
    return !!(value && (cleanText(value.title) ||
      (Array.isArray(value.points) && value.points.length) ||
      cleanText(value.raw)));
  });
  return {
    title: cleanText(parsed.title || parsed.titleEn, 300),
    titleCn: cleanText(parsed.titleCn, 500),
    points: stringArray(parsed.points || parsed.requirements, 20, 500),
    wordLimit: cleanText(parsed.wordLimit || parsed.words, 100),
    format: cleanText(parsed.format || parsed.genre || parsed.type, 100),
    raw: cleanText(parsed.raw || parsed.transcription || parsed.text, 3000)
  };
}

module.exports = {
  config,
  gradeEssay,
  parseQuestion,
  fetchImage
};
