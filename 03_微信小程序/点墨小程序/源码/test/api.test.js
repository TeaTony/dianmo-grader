'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');

const storeDir = path.join(os.tmpdir(), `dianmo-cloudrun-test-${process.pid}`);
process.env.DIANMO_STORE_DIR = storeDir;
process.env.DIANMO_AI_MOCK = '1';
process.env.DIANMO_TEST_MODE = '1';
process.env.DIANMO_ALLOWED_OPENIDS = 'teacher-a,teacher-b';

const { createServer } = require('../cloudrun/server');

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

function headers(openid = 'teacher-a') {
  return {
    'content-type': 'application/json',
    'x-dianmo-test-openid': openid
  };
}

async function request(method, route, body, openid = 'teacher-a') {
  const response = await fetch(base + route, {
    method,
    headers: headers(openid),
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return {
    status: response.status,
    body: await response.json()
  };
}

test('未邀请教师只能看到自己的识别码', async () => {
  const response = await request('GET', '/api/state', undefined, 'teacher-c');
  assert.equal(response.status, 200);
  assert.equal(response.body.ok, true);
  assert.equal(response.body.me.authorized, false);
  assert.equal(response.body.me.openid, 'teacher-c');
  assert.deepEqual(response.body.batches, []);

  const forbidden = await request('POST', '/api/batch/create', {
    title: '不应创建',
    points: ['测试']
  }, 'teacher-c');
  assert.equal(forbidden.status, 403);
});

test('完整主流程：建批次、登记作文、异步批改、复核、导出', async () => {
  const created = await request('POST', '/api/batch/create', {
    title: 'Give new life to old things',
    className: '九二班',
    wordLimit: '100 词左右',
    format: '记叙文',
    points: ['旧物的名称与来历', '焕新的原因与方式', '你的感受或收获']
  });
  assert.equal(created.status, 200);
  const batchId = created.body.batch.id;
  assert.ok(batchId);

  const ticket = await request('POST', '/api/upload/ticket', {
    kind: 'essay',
    batchId,
    ext: 'jpg'
  });
  assert.equal(ticket.status, 200);
  assert.match(ticket.body.path, /^dianmo\/users\//);

  const fileId = `cloud://test-env.bucket/${ticket.body.path}`;
  const registered = await request('POST', '/api/essay/register', {
    batchId,
    fileId,
    imageUrl: 'http://127.0.0.1:9999/test.jpg',
    fileName: '01_test.jpg'
  });
  assert.equal(registered.status, 200);
  assert.equal(registered.body.essay.no, 1);

  const started = await request('POST', '/api/grade/start', {
    batchId,
    imageUrls: {
      [registered.body.essay.id]: 'http://127.0.0.1:9999/test.jpg'
    }
  });
  assert.equal(started.status, 200);
  assert.equal(started.body.batch.gradeJob.state, 'running');

  let batch;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const status = await request('GET', `/api/grade/status?batchId=${encodeURIComponent(batchId)}`);
    assert.equal(status.status, 200);
    batch = status.body.batch;
    if (batch.gradeJob.state === 'done') break;
  }
  assert.equal(batch.gradeJob.state, 'done');
  assert.equal(batch.essays[0].status, 'done');
  assert.ok(batch.essays[0].ai);
  assert.equal(batch.essays[0].ai.pointsDetail.length, 3);

  const result = batch.essays[0].ai;
  const generatedComment = await request('POST', '/api/comment/edit', {
    batchId,
    essayId: batch.essays[0].id,
    draft: '内容完整，注意时态'
  });
  assert.equal(generatedComment.status, 200);
  assert.match(generatedComment.body.comment, /时态/);

  const reviewed = await request('POST', '/api/review', {
    batchId,
    essayId: batch.essays[0].id,
    review: {
      score: result.score,
      tier: result.tier,
      dimensions: result.dimensions,
      comment: '教师复核后的评语',
      deductions: result.deductions,
      problems: result.problems,
      suggestions: result.suggestions,
      pointsDetail: result.pointsDetail,
      errors: result.errors,
      transcription: result.transcription,
      teacherNote: '重点提醒时态',
      confirmed: true
    }
  });
  assert.equal(reviewed.status, 200);
  assert.equal(reviewed.body.essay.reviewed, true);
  assert.equal(reviewed.body.essay.review.comment, '教师复核后的评语');
  assert.equal(reviewed.body.essay.review.teacherNote, '重点提醒时态');
  assert.equal(reviewed.body.essay.review.errors.length, result.errors.length);
  assert.equal(reviewed.body.essay.review.pointsDetail.length, result.pointsDetail.length);

  const exported = await request('POST', '/api/export.csv', { id: batchId });
  assert.equal(exported.status, 200);
  assert.match(exported.body.filename, /成绩表\.csv$/);
  assert.match(exported.body.csv, /已编辑/);

  const report = await request('POST', '/api/export.docx', { id: batchId });
  assert.equal(report.status, 200);
  assert.match(report.body.filename, /学生报告\.docx$/);
  const docx = Buffer.from(report.body.base64, 'base64');
  assert.equal(docx.slice(0, 2).toString('latin1'), 'PK');
  assert.ok(docx.length > 500);
});

test('不同教师的批次完全隔离', async () => {
  const state = await request('GET', '/api/state', undefined, 'teacher-b');
  assert.equal(state.status, 200);
  assert.equal(state.body.me.authorized, true);
  assert.deepEqual(state.body.batches, []);
});

test('删除批次返回待清理的云文件', async () => {
  const created = await request('POST', '/api/batch/create', {
    title: '待删除批次',
    points: ['测试要点']
  });
  assert.equal(created.status, 200);
  const batchId = created.body.batch.id;

  const ticket = await request('POST', '/api/upload/ticket', {
    kind: 'essay',
    batchId,
    ext: 'jpg'
  });
  const fileId = `cloud://test-env.bucket/${ticket.body.path}`;
  const registered = await request('POST', '/api/essay/register', {
    batchId,
    fileId,
    imageUrl: 'http://127.0.0.1:9999/test.jpg',
    fileName: 'delete-test.jpg'
  });
  assert.equal(registered.status, 200);

  const deleted = await request('POST', '/api/batch/delete', { id: batchId });
  assert.equal(deleted.status, 200);
  assert.equal(deleted.body.deleted, true);
  assert.deepEqual(deleted.body.fileIds, [fileId]);

  const state = await request('GET', '/api/state');
  assert.ok(!state.body.batches.some((batch) => batch.id === batchId));
});
