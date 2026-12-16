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

/* docx 是 deflateRaw 的 zip：解开 document.xml 才能对报告正文做断言 */
function docxDocumentXml(base64) {
  const zlib = require('node:zlib');
  const buf = Buffer.from(base64, 'base64');
  let offset = 0;
  while (offset + 30 <= buf.length) {
    if (buf.readUInt32LE(offset) !== 0x04034b50) break;
    const method = buf.readUInt16LE(offset + 8);
    const size = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const name = buf.slice(offset + 30, offset + 30 + nameLen).toString('utf8');
    const dataStart = offset + 30 + nameLen + extraLen;
    if (name === 'word/document.xml') {
      const raw = buf.slice(dataStart, dataStart + size);
      return method === 8 ? zlib.inflateRawSync(raw).toString('utf8') : raw.toString('utf8');
    }
    offset = dataStart + size;
  }
  return '';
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

test('新 openid 无需开通直接可用，工作区初始为空', async () => {
  const response = await request('GET', '/api/state', undefined, 'teacher-c');
  assert.equal(response.status, 200);
  assert.equal(response.body.ok, true);
  assert.equal(response.body.me.authorized, true);
  assert.equal(response.body.me.openid, 'teacher-c');
  assert.deepEqual(response.body.batches, []);

  const created = await request('POST', '/api/batch/create', {
    title: '新教师第一批',
    points: ['测试']
  }, 'teacher-c');
  assert.equal(created.status, 200);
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

  // 老师修订识别文字（AI 认错单词 + 补了一句），以人工文本为准
  const correctedTranscription =
    'My old thing is a watch.\nIt was from my grandpa and it still works.';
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
      transcription: correctedTranscription,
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
  assert.equal(reviewed.body.essay.review.transcription, correctedTranscription, '识别文字修订应原样保存（含换行）');
  assert.equal(reviewed.body.essay.review.wordCount, 15, '词数应按修订后的文本重算');
  assert.equal(
    reviewed.body.essay.identifier.firstSentence,
    'My old thing is a watch.',
    '批次列表首句应以修订后的文本为准'
  );

  // 未保存的修订原文也能用于评语扩写
  const editedComment = await request('POST', '/api/comment/edit', {
    batchId,
    essayId: batch.essays[0].id,
    draft: '补上修订后的细节',
    transcription: 'Teacher corrected the transcription before saving.'
  });
  assert.equal(editedComment.status, 200);
  assert.match(editedComment.body.comment, /补上修订后的细节/);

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

test('批注定位：批改后自动定位、手动保存、纠错变化后过期', async () => {
  const created = await request('POST', '/api/batch/create', {
    title: '批注定位测试',
    points: ['要点一']
  });
  assert.equal(created.status, 200);
  const batchId = created.body.batch.id;

  const ticket = await request('POST', '/api/upload/ticket', { kind: 'essay', batchId, ext: 'jpg' });
  const fileId = `cloud://test-env.bucket/${ticket.body.path}`;
  const registered = await request('POST', '/api/essay/register', {
    batchId,
    fileId,
    imageUrl: 'http://127.0.0.1:9999/anno.jpg',
    fileName: 'anno-test.jpg'
  });
  assert.equal(registered.status, 200);
  const essayId = registered.body.essay.id;

  const started = await request('POST', '/api/grade/start', {
    batchId,
    imageUrls: { [essayId]: 'http://127.0.0.1:9999/anno.jpg' }
  });
  assert.equal(started.status, 200);

  let batch;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const status = await request('GET', `/api/grade/status?batchId=${encodeURIComponent(batchId)}`);
    batch = status.body.batch;
    if (batch.gradeJob.state === 'done' && batch.essays[0].annotate) break;
  }
  assert.equal(batch.gradeJob.state, 'done');
  const essay = batch.essays[0];
  assert.ok(essay.annotate, '批改完成后应自动定位批注');
  assert.equal(essay.annotate.version, 1);
  assert.equal(essay.annotate.items.length, essay.ai.errors.length);
  assert.equal(essay.annotate.items[0].found, true);
  assert.equal(essay.annotate.items[0].i, 0, 'items 必须带 i 供小程序按编号匹配');
  assert.equal(essay.annotateStale, false);

  const errorCount = essay.ai.errors.length;

  const located = await request('POST', '/api/annotate/locate', {
    batchId,
    essayId,
    imageUrl: 'http://127.0.0.1:9999/anno.jpg'
  });
  assert.equal(located.status, 200);
  assert.equal(located.body.essay.annotate.items.length, errorCount);
  assert.equal(located.body.essay.annotate.items[0].found, true);
  assert.equal(located.body.located + located.body.missed, errorCount);

  const badLocate = await request('POST', '/api/annotate/locate', {
    batchId,
    essayId,
    imageUrl: 'ftp://example.com/anno.jpg'
  });
  assert.equal(badLocate.status, 400);

  const saved = await request('POST', '/api/annotate/save', {
    batchId,
    essayId,
    items: [{ i: 0, found: true, x: 0.11, y: 0.22, w: 0.3, h: 0.04 }]
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.essay.annotate.items[0].x, 0.11);
  assert.equal(saved.body.essay.annotate.items[0].y, 0.22);

  const badSaved = await request('POST', '/api/annotate/save', {
    batchId,
    essayId,
    items: [
      { i: 0, found: true, x: 5, y: -3, w: 0.2, h: 0.05 },
      { i: 99, found: true, x: 0.1, y: 0.1, w: 0.2, h: 0.05 }
    ]
  });
  assert.equal(badSaved.status, 200);
  assert.equal(badSaved.body.essay.annotate.items.length, errorCount, '越界条目应丢弃并补齐等长数组');
  assert.ok(badSaved.body.essay.annotate.items[0].x >= 0 && badSaved.body.essay.annotate.items[0].x <= 1);
  assert.ok(badSaved.body.essay.annotate.items[0].y >= 0 && badSaved.body.essay.annotate.items[0].y <= 1);

  const result = essay.ai;
  const reviewed = await request('POST', '/api/review', {
    batchId,
    essayId,
    review: {
      score: result.score,
      tier: result.tier,
      dimensions: result.dimensions,
      comment: result.comment,
      deductions: result.deductions,
      problems: result.problems,
      suggestions: result.suggestions,
      pointsDetail: result.pointsDetail,
      errors: [{ text: 'changed error', fix: 'changed fix', type: '语法', note: '' }],
      transcription: result.transcription,
      confirmed: true
    }
  });
  assert.equal(reviewed.status, 200);
  assert.equal(reviewed.body.essay.annotateStale, true, '纠错清单变化后批注应标记为过期');

  const fetched = await request('GET', `/api/batch/get?id=${encodeURIComponent(batchId)}`);
  assert.equal(fetched.status, 200);
  assert.equal(fetched.body.batch.essays[0].annotateStale, true);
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

test('批改中续期只更新排队中的作文图片链接', async () => {
  const domain = require('../cloudrun/src/domain');
  const workspace = {
    batches: [{
      id: 'b_refresh',
      gradeJob: { state: 'running' },
      essays: [
        { id: 'e1', status: 'queued', imageUrl: 'https://old/1.jpg' },
        { id: 'e2', status: 'grading', imageUrl: 'https://old/2.jpg' },
        { id: 'e3', status: 'queued', imageUrl: 'https://old/3.jpg' }
      ]
    }]
  };
  const store = { mutate: async (_key, mutator) => ({ result: await mutator(workspace) }) };
  const result = await domain.refreshGradeUrls(store, 'owner', 'b_refresh', {
    e1: 'https://new/1.jpg',
    e2: 'https://new/2.jpg',
    e3: 'https://new/3.jpg'
  });
  assert.equal(result.updated, 2);
  assert.equal(workspace.batches[0].essays[0].imageUrl, 'https://new/1.jpg');
  assert.equal(workspace.batches[0].essays[1].imageUrl, 'https://old/2.jpg');
  assert.equal(workspace.batches[0].essays[2].imageUrl, 'https://new/3.jpg');
});

test('批改没有在跑时续期接口不写入', async () => {
  const created = await request('POST', '/api/batch/create', {
    title: '续期测试批次',
    points: ['测试要点']
  });
  assert.equal(created.status, 200);
  const refreshed = await request('POST', '/api/grade/refresh', {
    batchId: created.body.batch.id,
    imageUrls: { e1: 'https://new/1.jpg' }
  });
  assert.equal(refreshed.status, 200);
  assert.equal(refreshed.body.updated, 0);
});

test('编辑题目后重批：regrade 按新题目出分，旧的手工修订作废', async () => {
  const created = await request('POST', '/api/batch/create', {
    title: '原题目：An old thing',
    points: ['原要点一', '原要点二']
  });
  assert.equal(created.status, 200);
  const batchId = created.body.batch.id;

  const ticket = await request('POST', '/api/upload/ticket', { kind: 'essay', batchId, ext: 'jpg' });
  const fileId = `cloud://test-env.bucket/${ticket.body.path}`;
  const registered = await request('POST', '/api/essay/register', {
    batchId,
    fileId,
    imageUrl: 'http://127.0.0.1:9999/regrade.jpg',
    fileName: 'regrade-test.jpg'
  });
  assert.equal(registered.status, 200);
  const essayId = registered.body.essay.id;

  const firstStart = await request('POST', '/api/grade/start', {
    batchId,
    imageUrls: { [essayId]: 'http://127.0.0.1:9999/regrade.jpg' }
  });
  assert.equal(firstStart.status, 200);

  let batch;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const status = await request('GET', `/api/grade/status?batchId=${encodeURIComponent(batchId)}`);
    batch = status.body.batch;
    if (batch.gradeJob.state === 'done') break;
  }
  assert.equal(batch.gradeJob.state, 'done');
  assert.equal(batch.essays[0].ai.pointsDetail.length, 2);

  const result = batch.essays[0].ai;
  const reviewed = await request('POST', '/api/review', {
    batchId,
    essayId,
    review: {
      score: result.score,
      tier: result.tier,
      dimensions: result.dimensions,
      comment: '手工修订',
      deductions: result.deductions,
      problems: result.problems,
      suggestions: result.suggestions,
      pointsDetail: result.pointsDetail,
      errors: result.errors,
      transcription: result.transcription,
      confirmed: true
    }
  });
  assert.equal(reviewed.status, 200);
  assert.equal(reviewed.body.essay.reviewed, true);

  const updated = await request('POST', '/api/batch/update', {
    id: batchId,
    title: '新题目：A Chinese Cultural Activity Center',
    className: '九二班',
    wordLimit: '80—100 词',
    format: '书信/邮件',
    points: ['新要点一', '新要点二', '新要点三']
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.batch.title, '新题目：A Chinese Cultural Activity Center');
  assert.equal(updated.body.batch.points.length, 3);

  // 不带 regrade 时已出分的作文不算待批改
  const plainStart = await request('POST', '/api/grade/start', {
    batchId,
    imageUrls: { [essayId]: 'http://127.0.0.1:9999/regrade.jpg' }
  });
  assert.equal(plainStart.status, 400);

  const reStart = await request('POST', '/api/grade/start', {
    batchId,
    imageUrls: { [essayId]: 'http://127.0.0.1:9999/regrade.jpg' },
    regrade: true
  });
  assert.equal(reStart.status, 200);
  assert.equal(reStart.body.batch.gradeJob.state, 'running');
  assert.equal(reStart.body.batch.essays[0].status, 'queued');
  assert.equal(reStart.body.batch.essays[0].reviewed, false, '重批应作废手工修订');
  assert.ok(!reStart.body.batch.essays[0].ai, '重批应清掉旧 AI 结果');

  for (let attempt = 0; attempt < 50; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const status = await request('GET', `/api/grade/status?batchId=${encodeURIComponent(batchId)}`);
    batch = status.body.batch;
    if (batch.gradeJob.state === 'done') break;
  }
  assert.equal(batch.gradeJob.state, 'done');
  assert.equal(batch.essays[0].status, 'done');
  assert.equal(batch.essays[0].ai.pointsDetail.length, 3, '重批应按新要点数量出分');
  assert.equal(batch.essays[0].ai.pointsDetail[0].point, '新要点一');
  assert.equal(batch.essays[0].reviewed, false);
});

test('批次短标题：显式传入优先，未传时自动生成', async () => {
  const named = await request('POST', '/api/batch/create', {
    title: '你校将开设一个中国文化活动中心，假设你是李小明',
    shortTitle: '文化活动中心',
    points: ['测试要点']
  }, 'teacher-b');
  assert.equal(named.status, 200);
  assert.equal(named.body.batch.shortTitle, '文化活动中心');

  // mock 模式走截断兜底，验证字段存在且长度受控
  const auto = await request('POST', '/api/batch/create', {
    title: '你校将开设一个中国文化活动中心，假设你是李小明',
    points: ['测试要点']
  }, 'teacher-b');
  assert.equal(auto.status, 200);
  const shortTitle = String(auto.body.batch.shortTitle || '');
  assert.ok(shortTitle.length >= 1 && shortTitle.length <= 30);

  const state = await request('GET', '/api/state', undefined, 'teacher-b');
  const summary = state.body.batches.find((item) => item.id === auto.body.batch.id);
  assert.equal(summary.shortTitle, shortTitle);
});

test('范文生成：批改后生成、复核改过的不被覆盖、报告带上范文段', async () => {
  const created = await request('POST', '/api/batch/create', {
    title: 'Give new life to old things',
    points: ['旧物的名称与来历', '焕新的原因与方式', '你的感受或收获']
  }, 'teacher-model');
  assert.equal(created.status, 200);
  const batchId = created.body.batch.id;

  const ticket = await request('POST', '/api/upload/ticket', { kind: 'essay', batchId, ext: 'jpg' }, 'teacher-model');
  const fileId = `cloud://test-env.bucket/${ticket.body.path}`;
  await request('POST', '/api/essay/register', {
    batchId,
    fileId,
    imageUrl: 'http://127.0.0.1:9999/model.jpg',
    fileName: '01_model.jpg'
  }, 'teacher-model');
  const started = await request('POST', '/api/grade/start', {
    batchId,
    imageUrls: { [fileId]: 'http://127.0.0.1:9999/model.jpg' }
  }, 'teacher-model');
  assert.equal(started.status, 200);
  let batch = null;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const status = await request('GET', `/api/grade/status?batchId=${encodeURIComponent(batchId)}`, undefined, 'teacher-model');
    batch = status.body.batch;
    if (batch.gradeJob.state === 'done') break;
  }
  assert.equal(batch.gradeJob.state, 'done');
  const essayId = batch.essays[0].id;

  // 没批改的批次不能生成（用空批次验证拦截）
  const emptyCreated = await request('POST', '/api/batch/create', {
    title: '空批次', points: ['测试']
  }, 'teacher-model');
  const emptyBlocked = await request('POST', '/api/essay/model', {
    batchId: emptyCreated.body.batch.id, essayId: 'nope'
  }, 'teacher-model');
  assert.equal(emptyBlocked.status, 404);

  const made = await request('POST', '/api/essay/model', { batchId, essayId }, 'teacher-model');
  assert.equal(made.status, 200);
  assert.ok(made.body.essay.modelEssayRes.text.length > 20);
  assert.ok(Array.isArray(made.body.essay.modelEssayRes.notes));
  assert.ok(Array.isArray(made.body.essay.modelEssayRes.keyPhrases));

  // 教师在复核里改了范文 → effectiveModelEssay 以老师改的为准，再生成不覆盖
  const reviewed = await request('POST', '/api/review', {
    batchId,
    essayId,
    review: Object.assign({}, made.body.essay.ai, {
      confirmed: true,
      modelEssay: 'Teacher wrote this essay version.'
    })
  }, 'teacher-model');
  assert.equal(reviewed.status, 200);
  const again = await request('POST', '/api/essay/model', { batchId, essayId }, 'teacher-model');
  assert.equal(again.status, 200);
  assert.equal(again.body.essay.modelEssayRes.text, made.body.essay.modelEssayRes.text, '复核过的范文不被再生成覆盖');

  // 报告 DOCX 里带上「为你改写的范文」段（老师改的版本）
  const docx = await request('POST', '/api/export.docx', { id: batchId }, 'teacher-model');
  assert.equal(docx.status, 200);
  const xml = docxDocumentXml(docx.body.base64);
  assert.ok(xml.includes('为你改写的范文'), '报告应包含范文段');
  assert.ok(xml.includes('Teacher wrote this essay version.'), '报告范文应为教师修订版');
});

test('AI 班级共性分析：生成后挂在批次上，batch/get 能取回', async () => {
  const created = await request('POST', '/api/batch/create', {
    title: 'Give new life to old things',
    points: ['旧物的名称与来历']
  }, 'teacher-analysis');
  const batchId = created.body.batch.id;
  const before = await request('POST', '/api/batch/analysis', { batchId }, 'teacher-analysis');
  assert.equal(before.status, 400, '没有批改结果时应拒绝生成');

  const ticket = await request('POST', '/api/upload/ticket', { kind: 'essay', batchId, ext: 'jpg' }, 'teacher-analysis');
  const fileId = `cloud://test-env.bucket/${ticket.body.path}`;
  await request('POST', '/api/essay/register', {
    batchId, fileId, imageUrl: 'http://127.0.0.1:9999/analysis.jpg', fileName: '01_a.jpg'
  }, 'teacher-analysis');
  await request('POST', '/api/grade/start', {
    batchId, imageUrls: { [fileId]: 'http://127.0.0.1:9999/analysis.jpg' }
  }, 'teacher-analysis');
  for (let attempt = 0; attempt < 50; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const status = await request('GET', `/api/grade/status?batchId=${encodeURIComponent(batchId)}`, undefined, 'teacher-analysis');
    if (status.body.batch.gradeJob.state === 'done') break;
  }

  const made = await request('POST', '/api/batch/analysis', { batchId }, 'teacher-analysis');
  assert.equal(made.status, 200);
  assert.ok(made.body.analysis.commonProblems.length >= 1);
  assert.ok(made.body.analysis.guidance.length >= 1);

  const got = await request('GET', `/api/batch/get?id=${encodeURIComponent(batchId)}`, undefined, 'teacher-analysis');
  assert.equal(got.status, 200);
  assert.ok(got.body.batch.classAnalysis);
  assert.ok(got.body.batch.classAnalysis.guidance.length >= 1);
});

test('成绩归档表：一个班的学生 × 各次作文矩阵，按学号排序', async () => {
  const openid = 'teacher-archive';
  const cls = await request('POST', '/api/class/create', { name: '九八班' }, openid);
  assert.equal(cls.status, 200);
  const classId = cls.body.class.id;
  const imported = await request('POST', '/api/student/import', {
    classId,
    text: '1 李小明\n2 王小华',
    filename: 'roster.txt'
  }, openid);
  assert.equal(imported.status, 200);

  // 两次作文：第一名学生两次都出分，第二名学生只有第一次出分
  const batchIds = [];
  for (let n = 0; n < 2; n += 1) {
    const created = await request('POST', '/api/batch/create', {
      title: `归档表测试第 ${n + 1} 次`, classId, points: ['测试要点']
    }, openid);
    const batchId = created.body.batch.id;
    batchIds.push(batchId);
    const roster = await request('GET', '/api/roster', undefined, openid);
    const students = roster.body.roster.students.filter((s) => s.classId === classId);
    const list = students.map((s) => s.id);
    for (const studentId of list) {
      const ticket = await request('POST', '/api/upload/ticket', { kind: 'essay', batchId, ext: 'jpg' }, openid);
      const fileId = `cloud://test-env.bucket/${ticket.body.path}`;
      const registered = await request('POST', '/api/essay/register', {
        batchId, fileId, imageUrl: 'http://127.0.0.1:9999/a.jpg', fileName: `${studentId}.jpg`
      }, openid);
      await request('POST', '/api/essay/bind', { batchId, essayId: registered.body.essay.id, studentId }, openid);
    }
    const got = await request('GET', `/api/batch/get?id=${encodeURIComponent(batchId)}`, undefined, openid);
    const imageUrls = {};
    (got.body.batch.essays || []).forEach((essay) => { imageUrls[essay.id] = 'http://127.0.0.1:9999/a.jpg'; });
    await request('POST', '/api/grade/start', { batchId, imageUrls }, openid);
    for (let attempt = 0; attempt < 50; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const status = await request('GET', `/api/grade/status?batchId=${encodeURIComponent(batchId)}`, undefined, openid);
      if (status.body.batch.gradeJob.state === 'done') break;
    }
  }

  const csv = await request('POST', '/api/archive.csv', { classId }, openid);
  assert.equal(csv.status, 200);
  assert.match(csv.body.filename, /九八班_成绩归档表\.csv/);
  const lines = csv.body.csv.split('\r\n').filter(Boolean);
  assert.ok(lines[0].includes('姓名') && lines[0].includes('学号'), '表头应有姓名与学号列');
  assert.equal(lines.length, 3, '表头 + 两名学生');
  assert.ok(lines[1].includes('李小明'));
  assert.ok(lines[2].includes('王小华'));
  const badClass = await request('POST', '/api/archive.csv', { classId: 'nope' }, openid);
  assert.equal(badClass.status, 404);
});
