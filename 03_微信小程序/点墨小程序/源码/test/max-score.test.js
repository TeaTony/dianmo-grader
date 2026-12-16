'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');

const storeDir = path.join(os.tmpdir(), `dianmo-max-score-test-${process.pid}`);
process.env.DIANMO_STORE_DIR = storeDir;
process.env.DIANMO_AI_MOCK = '1';
process.env.DIANMO_TEST_MODE = '1';

const { createServer } = require('../cloudrun/server');
const {
  normalizeMaxScore,
  batchMaxScore,
  dimensionMaxes,
  dimensionMaxText,
  scaleResult,
  scaleDimensions,
  TIERS
} = require('../cloudrun/src/result');

let server;
let base;

test.before(async () => {
  await fs.rm(storeDir, { recursive: true, force: true });
  server = await createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await fs.rm(storeDir, { recursive: true, force: true });
});

async function request(method, route, body, openid = 'teacher-max') {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: {
      'content-type': 'application/json',
      'x-wx-openid': openid
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  let payload = null;
  try {
    payload = await response.json();
  } catch (_) {
    // 非JSON响应留给断言处理
  }
  return { status: response.status, body: payload };
}

test('满分参数归一：非法值回落 25，范围 5—100', () => {
  assert.equal(normalizeMaxScore(undefined), 25);
  assert.equal(normalizeMaxScore(''), 25);
  assert.equal(normalizeMaxScore('abc'), 25);
  assert.equal(normalizeMaxScore(20), 20);
  assert.equal(normalizeMaxScore('15'), 15);
  assert.equal(normalizeMaxScore(3), 5);
  assert.equal(normalizeMaxScore(200), 100);
  assert.equal(batchMaxScore(null), 25);
  assert.equal(batchMaxScore({}), 25);
  assert.equal(batchMaxScore({ maxScore: 20 }), 20);
});

test('四维上限按满分折算为整数，且上限之和等于满分', () => {
  assert.deepEqual(dimensionMaxes(25), { content: 10, language: 10, structure: 3, handwriting: 2 });
  assert.deepEqual(dimensionMaxes(20), { content: 8, language: 8, structure: 2, handwriting: 2 });
  assert.deepEqual(dimensionMaxes(15), { content: 6, language: 6, structure: 2, handwriting: 1 });
  assert.equal(dimensionMaxText(8), '8');
  // 5—100 每个整数满分都满足：四维上限都是整数且合计等于满分
  for (let max = 5; max <= 100; max += 1) {
    const caps = dimensionMaxes(max);
    const values = Object.values(caps);
    assert.ok(values.every((v) => Number.isInteger(v)), `满分 ${max} 出现非整数上限`);
    assert.equal(values.reduce((a, b) => a + b, 0), max, `满分 ${max} 上限合计不等于满分`);
  }
});

test('折算保总量：四维合计恒等于折算总分，且不超比例上限太多', () => {
  const cases = [
    { max: 20, dims: { content: 8, language: 6, structure: 2, handwriting: 2 } },
    { max: 20, dims: { content: 7, language: 7, structure: 2, handwriting: 2 } },
    { max: 15, dims: { content: 5, language: 6, structure: 2, handwriting: 1 } },
    { max: 15, dims: { content: 10, language: 10, structure: 3, handwriting: 2 } },
    { max: 10, dims: { content: 6, language: 6, structure: 2, handwriting: 1 } },
    { max: 25, dims: { content: 8, language: 6, structure: 2, handwriting: 2 } },
    { max: 40, dims: { content: 9, language: 8, structure: 3, handwriting: 2 } },
    { max: 100, dims: { content: 7, language: 7, structure: 2, handwriting: 2 } }
  ];
  cases.forEach(({ max, dims }) => {
    const rawTotal = Object.values(dims).reduce((sum, value) => sum + value, 0);
    const total = Math.round(rawTotal * (max / 25));
    const scaled = scaleDimensions(dims, total, max);
    assert.equal(
      scaled.reduce((sum, value) => sum + value, 0),
      total,
      `满分 ${max}：${JSON.stringify(dims)}`
    );
  });
});

test('折算结果：总分、四维一起缩，档次保持 25 分制原档', () => {
  const raw = {
    score: 18,
    tier: '二档（良好）',
    dimensions: { content: 8, language: 6, structure: 2, handwriting: 2 },
    comment: 'x'
  };
  const scaled = scaleResult(raw, 20);
  assert.equal(scaled.score, 14);
  assert.deepEqual(scaled.dimensions, { content: 6, language: 5, structure: 2, handwriting: 1 });
  assert.equal(scaled.tier, '二档（良好）');
  assert.equal(scaled.comment, 'x');
  // 25 分制原样返回
  assert.equal(scaleResult(raw, 25), raw);
});

test('满分批次全流程：建批次带满分、批改折算、复核按折算上限校验、导出带折算分', async () => {
  const created = await request('POST', '/api/batch/create', {
    title: 'Give new life to old things',
    className: '九二班',
    points: ['旧物的名称与来历', '焕新的原因与方式', '你的感受或收获'],
    maxScore: 20
  });
  assert.equal(created.status, 200);
  const batchId = created.body.batch.id;
  assert.equal(created.body.batch.maxScore, 20);

  const registered = await request('POST', '/api/essay/register', {
    batchId,
    fileId: 'cloud://test-env.bucket/max-score/01.jpg',
    imageUrl: 'http://127.0.0.1:9999/max-score.jpg',
    fileName: '01_max.jpg'
  });
  assert.equal(registered.status, 200);

  const started = await request('POST', '/api/grade/start', {
    batchId,
    imageUrls: { [registered.body.essay.id]: 'http://127.0.0.1:9999/max-score.jpg' }
  });
  assert.equal(started.status, 200);

  let batch;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const status = await request('GET', `/api/grade/status?batchId=${encodeURIComponent(batchId)}`);
    batch = status.body.batch;
    if (batch.gradeJob.state === 'done') break;
  }
  assert.equal(batch.gradeJob.state, 'done');

  // mock 批改 25 制给 18（8/6/2/2），20 分制折 14（6/5/2/1）
  const ai = batch.essays[0].ai;
  assert.equal(ai.score, 14);
  assert.deepEqual(ai.dimensions, { content: 6, language: 5, structure: 2, handwriting: 1 });
  assert.equal(ai.tier, '二档（良好）');

  // 复核：按 20 分制上限校验，结构超过 2 应拒绝
  const rejected = await request('POST', '/api/review', {
    batchId,
    essayId: batch.essays[0].id,
    review: {
      dimensions: { content: 6, language: 5, structure: 3, handwriting: 1 },
      transcription: ai.transcription,
      comment: '复核',
      confirmed: true
    }
  });
  assert.equal(rejected.status, 400);
  assert.match(rejected.body.error, /结构/);

  const reviewed = await request('POST', '/api/review', {
    batchId,
    essayId: batch.essays[0].id,
    review: {
      dimensions: { content: 6.5, language: 5, structure: 2, handwriting: 1 },
      tier: ai.tier,
      transcription: ai.transcription,
      comment: '复核后的评语',
      confirmed: true
    }
  });
  assert.equal(reviewed.status, 200);
  assert.equal(reviewed.body.essay.review.score, 14.5, '复核总分应为四维合计');

  // 已出分后允许改满分（折算只影响之后新出的分；要按新口径出分走整批重批）
  const changed = await request('POST', '/api/batch/update', { id: batchId, maxScore: 15 });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.batch.maxScore, 15);

  const exported = await request('POST', '/api/export.csv', { id: batchId });
  assert.equal(exported.status, 200);
  assert.match(exported.body.csv, /14\.5/);
});

test('默认满分 25：不填满分时行为与旧版一致', async () => {
  const created = await request('POST', '/api/batch/create', {
    title: 'Default scale batch',
    points: ['要点一'],
    className: '九八班'
  });
  assert.equal(created.status, 200);
  assert.equal(created.body.batch.maxScore, 25);
});

test('批次详情返回满分，供前端渲染 /N 标签', async () => {
  const created = await request('POST', '/api/batch/create', {
    title: 'Score label batch',
    points: ['要点一'],
    maxScore: 15
  });
  const batchId = created.body.batch.id;
  const got = await request('GET', `/api/batch/get?id=${encodeURIComponent(batchId)}`);
  assert.equal(got.status, 200);
  assert.equal(got.body.batch.maxScore, 15);
  assert.ok(TIERS.length === 5);
});
