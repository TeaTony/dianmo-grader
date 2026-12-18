'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');

const storeDir = path.join(os.tmpdir(), `dianmo-identity-test-${process.pid}`);
process.env.DIANMO_STORE_DIR = storeDir;
process.env.DIANMO_AI_MOCK = '1';
process.env.DIANMO_TEST_MODE = '1';

const { createServer } = require('../cloudrun/server');
const {
  normalizeIdentityRead,
  nameSimilarity,
  reconcileWithRoster
} = require('../cloudrun/src/identity');
const { autoAddRosterStudent } = require('../cloudrun/src/domain');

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

function headers(openid = 'teacher-id') {
  return {
    'content-type': 'application/json',
    'x-dianmo-test-openid': openid
  };
}

async function request(method, route, body, openid = 'teacher-id') {
  const response = await fetch(base + route, {
    method,
    headers: headers(openid),
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: response.status, body: await response.json() };
}

async function waitUntil(fn, timeout = 4000) {
  const start = Date.now();
  for (;;) {
    if (await fn()) return;
    if (Date.now() - start > timeout) throw new Error('等待身份识别完成超时');
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
}

/* ---------- 纯函数：读数归一化 ---------- */

test('识别读数归一化：去括号、留数字考号、候选去重', () => {
  const read = normalizeIdentityRead({
    name: '（苏晓美）',
    class: '九（2）班',
    seat: '24号',
    candidates: ['苏晓雯', '苏晓美', '苏晓梅', '苏晓美'],
    note: '卷首左上角',
    found: true
  });
  assert.equal(read.name, '苏晓美');
  assert.equal(read.className, '九（2）班');
  assert.equal(read.seatNo, '24');
  // 候选只在自己内部去重，不拿 name 过滤——交给名单核定后再剔
  assert.deepEqual(read.candidates, ['苏晓雯', '苏晓美', '苏晓梅']);
  assert.equal(read.found, true);
});

test('姓名相似度：同字 1 分，错一两个字按比例', () => {
  assert.equal(nameSimilarity('苏晓美', '苏晓美'), 1);
  assert.ok(Math.abs(nameSimilarity('苏晓美', '苏晓梅') - 2 / 3) < 1e-9);
  assert.equal(nameSimilarity('苏晓美', ''), 0);
});

/* ---------- 纯函数：名单核定 ---------- */

const rosterStudents = [
  { id: 's_a', classId: 'c_92', name: '苏晓梅', seatNo: '24' },
  { id: 's_b', classId: 'c_92', name: '同学乙', seatNo: '25' },
  { id: 's_d', classId: 'c_92', name: '苏晓兰', seatNo: '40' },
  { id: 's_c', classId: 'c_98', name: '同学丙', seatNo: '24' }
];
const rosterClasses = [
  { id: 'c_92', name: '九二班' },
  { id: 'c_98', name: '九八班' }
];

test('名单核定：考号命中直接采信名单写法', () => {
  const merged = reconcileWithRoster(rosterStudents, rosterClasses, { classId: 'c_92', className: '九二班' }, {
    name: '苏晓美', className: '', seatNo: '24', candidates: [], evidence: '', found: true
  });
  assert.equal(merged.matchedBy, 'seat');
  assert.equal(merged.rosterName, '苏晓梅');
});

test('名单核定：考号指向 A 但字更像 B 时判冲突并给候选', () => {
  // 24 号是苏晓梅，但认出的字与同班「苏晓兰」完全同字（1.0）→ 冲突，两边都摆出来
  const merged = reconcileWithRoster(rosterStudents, rosterClasses, { classId: 'c_92', className: '九二班' }, {
    name: '苏晓兰', className: '', seatNo: '24', candidates: [], evidence: '', found: true
  });
  assert.equal(merged.matchedBy, 'conflict');
  assert.equal(merged.rosterName, '苏晓梅');
  assert.match(merged.note, /请核对/);
  assert.deepEqual(merged.candidates.map((c) => c.name).slice(0, 2), ['苏晓梅', '苏晓兰']);
});

test('名单核定：没有考号时按姓名相似度核定', () => {
  const merged = reconcileWithRoster(rosterStudents, rosterClasses, { classId: 'c_92', className: '九二班' }, {
    name: '同学乙', className: '', seatNo: '', candidates: [], evidence: '', found: true
  });
  assert.equal(merged.matchedBy, 'name');
  assert.equal(merged.rosterName, '同学乙');
});

test('名单核定：批次没挂班级时按卷面班级找名单', () => {
  const merged = reconcileWithRoster(rosterStudents, rosterClasses, { classId: '', className: '' }, {
    name: '同学丙', className: '九八班', seatNo: '', candidates: [], evidence: '', found: true
  });
  assert.equal(merged.matchedBy, 'name');
  assert.equal(merged.rosterName, '同学丙');
});

test('名单核定：卷面班级对不上时不按批次班级硬绑', () => {
  const merged = reconcileWithRoster(rosterStudents, rosterClasses, { classId: 'c_92', className: '九二班' }, {
    name: '', className: '初三9班', seatNo: '24', candidates: [], evidence: '', found: true
  });
  // 初三9班 不是任何名单班名：不拿批次班（九二班）顶替去按 24 号绑苏晓梅——可能是别班的卷子
  assert.equal(merged.matchedBy, '');
  assert.equal(merged.rosterName, '');
  assert.match(merged.note, /名单/);
});

test('名单核定：卷面没写班级时考号跨班唯一命中才采信', () => {
  // 批次班先兜上：24 号按九二班名单核定
  const ambiguous = reconcileWithRoster(rosterStudents, rosterClasses, { classId: 'c_92', className: '九二班' }, {
    name: '', className: '', seatNo: '24', candidates: [], evidence: '', found: true
  });
  assert.equal(ambiguous.matchedBy, 'seat');
  assert.equal(ambiguous.rosterName, '苏晓梅');

  const onlyOne = reconcileWithRoster(
    [rosterStudents[3]],
    [rosterClasses[1]],
    { classId: '', className: '' },
    { name: '', className: '', seatNo: '24', candidates: [], evidence: '', found: true }
  );
  // 批次没挂班、名单里只有九八班：24 号跨班唯一命中同学丙
  assert.equal(onlyOne.matchedBy, 'seat');
  assert.equal(onlyOne.rosterName, '同学丙');
});

test('名单核定：没有名单时提示先建名单，不硬定姓名', () => {
  const merged = reconcileWithRoster([], [], { classId: '', className: '未建班' }, {
    name: '苏晓美', className: '', seatNo: '24', candidates: [], evidence: '', found: true
  });
  assert.equal(merged.matchedBy, '');
  assert.equal(merged.rosterName, '');
  assert.match(merged.note, /名单/);
});

/* ---------- 接口：登记带原图 → 自动识别 → 名单核定 → 自动绑定 ---------- */

test('登记原图后自动识别姓名并按名单绑定', async () => {
  const cls = await request('POST', '/api/class/create', { name: '九二班' });
  assert.equal(cls.body.ok, true);
  const classId = cls.body.class.id;
  const createdA = await request('POST', '/api/student/create', { classId, name: '同学甲', seatNo: '24' });
  const createdB = await request('POST', '/api/student/create', { classId, name: '同学乙', seatNo: '25' });
  assert.equal(createdA.body.ok, true);
  assert.equal(createdB.body.ok, true);
  const batch = await request('POST', '/api/batch/create', {
    title: 'My Zootopia', classId, points: ['要点一']
  });
  const batchId = batch.body.batch.id;

  const ticket = await request('POST', '/api/upload/ticket', { kind: 'essay', batchId, ext: 'jpg' });
  const cloudPath = ticket.body.path;
  const fileId = `cloud://test-env.bucket/${cloudPath}`;
  const idPath = `${cloudPath}_id.jpg`;
  const idFileId = `cloud://test-env.bucket/${idPath}`;
  const registered = await request('POST', '/api/essay/register', {
    batchId,
    fileId,
    imageUrl: 'http://127.0.0.1:9999/body.jpg',
    idFileId,
    idCloudPath: idPath,
    idImageUrl: 'http://127.0.0.1:9999/full.jpg',
    fileName: 'wxfile://tmp_1.jpg'
  });
  assert.equal(registered.status, 200);

  // 登记后后台自动识别：模拟识别返回「同学甲 / 24 号」，应按名单绑到同学甲
  let essay = null;
  await waitUntil(async () => {
    const got = await request('GET', `/api/batch/get?id=${batchId}`);
    essay = got.body.batch.essays[0];
    return !!(essay.identity && essay.identity.name);
  });
  assert.equal(essay.identity.name, '同学甲');
  assert.equal(essay.identity.seatNo, '24');
  assert.equal(essay.identity.source, 'roster');
  assert.equal(essay.idScan.matchedBy, 'seat');
  const students = (await request('GET', '/api/roster')).body.roster.students;
  const studentA = students.find((item) => item.name === '同学甲');
  assert.equal(essay.studentId, studentA.id);

  /* 手动改绑后：不 force 的识别不碰手动结果 */
  const bound = await request('POST', '/api/essay/bind', {
    batchId, essayId: essay.id, studentId: students.find((item) => item.name === '同学乙').id
  });
  assert.equal(bound.body.essay.identity.source, 'manual');
  const skipped = await request('POST', '/api/essay/identity', { batchId, essayId: essay.id });
  assert.equal(skipped.status, 200);
  assert.equal(skipped.body.skipped, true);
  assert.equal(skipped.body.essay.studentId, students.find((item) => item.name === '同学乙').id);

  /* force 重认：以这次识别为准，绑回同学甲 */
  const forced = await request('POST', '/api/essay/identity', {
    batchId, essayId: essay.id, imageUrl: 'http://127.0.0.1:9999/full.jpg', force: true
  });
  assert.equal(forced.status, 200);
  assert.equal(forced.body.skipped, false);
  assert.equal(forced.body.matchedBy, 'seat');
  assert.equal(forced.body.name, '同学甲');
  assert.equal(forced.body.essay.studentId, studentA.id);
});

test('旧客户端登记（无原图）时识别接口给可读的错误', async () => {
  const roster = (await request('GET', '/api/roster')).body.roster;
  const classId = roster.classes.find((item) => item.name === '九二班').id;
  const batch = await request('POST', '/api/batch/create', {
    title: '无原图批次', classId, points: ['要点一']
  });
  const batchId = batch.body.batch.id;
  const ticket = await request('POST', '/api/upload/ticket', { kind: 'essay', batchId, ext: 'jpg' });
  const registered = await request('POST', '/api/essay/register', {
    batchId,
    fileId: `cloud://test-env.bucket/${ticket.body.path}`,
    imageUrl: 'http://127.0.0.1:9999/body.jpg'
  });
  assert.equal(registered.status, 200);
  const scanned = await request('POST', '/api/essay/identity', {
    batchId, essayId: registered.body.essay.id
  });
  assert.equal(scanned.status, 400);
  assert.match(scanned.body.error, /原图/);
});

test('删除批次时原图 fileId 一并返回清理', async () => {
  const batch = await request('POST', '/api/batch/create', {
    title: '清理原图', points: ['要点一']
  });
  const batchId = batch.body.batch.id;
  const ticket = await request('POST', '/api/upload/ticket', { kind: 'essay', batchId, ext: 'jpg' });
  await request('POST', '/api/essay/register', {
    batchId,
    fileId: `cloud://test-env.bucket/${ticket.body.path}`,
    imageUrl: 'http://127.0.0.1:9999/body.jpg',
    idFileId: `cloud://test-env.bucket/${ticket.body.path}_id.jpg`,
    idCloudPath: `${ticket.body.path}_id.jpg`,
    idImageUrl: 'http://127.0.0.1:9999/full.jpg'
  });
  const removed = await request('POST', '/api/batch/delete', { id: batchId });
  assert.equal(removed.status, 200);
  assert.deepEqual(removed.body.fileIds.filter((id) => id.endsWith('_id.jpg')).length, 1);
});

/* ---------- 接口：确认名单外姓名 → 入名单 → 绑定 ---------- */

async function registerWithId(batchId, openid = 'teacher-id2') {
  const ticket = await request('POST', '/api/upload/ticket', { kind: 'essay', batchId, ext: 'jpg' }, openid);
  const registered = await request('POST', '/api/essay/register', {
    batchId,
    fileId: `cloud://test-env.bucket/${ticket.body.path}`,
    imageUrl: 'http://127.0.0.1:9999/body.jpg',
    idFileId: `cloud://test-env.bucket/${ticket.body.path}_id.jpg`,
    idCloudPath: `${ticket.body.path}_id.jpg`,
    idImageUrl: 'http://127.0.0.1:9999/full.jpg'
  }, openid);
  assert.equal(registered.status, 200);
  return registered.body.essay;
}

test('确认名单外姓名：没挂班级时建班挂批次，学生入名单并绑定', async () => {
  const batch = await request('POST', '/api/batch/create', {
    title: '确认姓名批次', points: ['要点一']
  }, 'teacher-id2');
  const batchId = batch.body.batch.id;
  const essay = await registerWithId(batchId);

  // 没名单：自动识别认出名字但不绑定，等老师确认
  let current = null;
  await waitUntil(async () => {
    const got = await request('GET', `/api/batch/get?id=${batchId}`, undefined, 'teacher-id2');
    current = got.body.batch.essays[0];
    return !!(current.identity && current.identity.name);
  });
  assert.equal(current.studentId, '');

  const confirmed = await request('POST', '/api/essay/confirm-name', {
    batchId, essayId: essay.id, name: '王小华', seatNo: '18', className: '九三班'
  }, 'teacher-id2');
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.body.createdClass, true);
  assert.equal(confirmed.body.createdStudent, true);
  assert.equal(confirmed.body.essay.identity.source, 'manual');
  assert.equal(confirmed.body.essay.identity.className, '九三班');
  assert.ok(confirmed.body.essay.studentId);

  // 班级挂到批次上，之后不再问班名
  const got = await request('GET', `/api/batch/get?id=${batchId}`, undefined, 'teacher-id2');
  assert.ok(got.body.batch.classId);
  assert.equal(got.body.batch.className, '九三班');
  // 名单里有了王小华
  const roster = (await request('GET', '/api/roster', undefined, 'teacher-id2')).body.roster;
  const added = roster.students.find((item) => item.name === '王小华');
  assert.ok(added);
  assert.equal(added.seatNo, '18');
});

test('确认姓名：同名学生只建一条，批次已挂班级时不建新班', async () => {
  // teacher-id2 只有一个批次（九三班已在上一个用例挂上）
  const state = await request('GET', '/api/state', undefined, 'teacher-id2');
  const batch = state.body.batches[0];
  const roster0 = (await request('GET', '/api/roster', undefined, 'teacher-id2')).body.roster;
  const klass = roster0.classes.find((item) => item.name === '九三班');
  assert.ok(klass);
  const essay = await registerWithId(batch.id);

  // 第二篇确认同名 → 复用王小华，不重复建档；传了别的班名也不建新班（批次已挂班）
  const confirmed = await request('POST', '/api/essay/confirm-name', {
    batchId: batch.id, essayId: essay.id, name: '王小华', className: '随便填也不建新班'
  }, 'teacher-id2');
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.body.createdClass, false);
  assert.equal(confirmed.body.createdStudent, false);
  assert.equal(confirmed.body.student.classId, klass.id);
  const roster = (await request('GET', '/api/roster', undefined, 'teacher-id2')).body.roster;
  assert.equal(roster.students.filter((item) => item.name === '王小华').length, 1);
});

test('确认姓名：名单里已有同名学生直接绑，绝不建第二条', async () => {
  const state = await request('GET', '/api/state', undefined, 'teacher-id2');
  const batch = state.body.batches[0];
  const roster0 = (await request('GET', '/api/roster', undefined, 'teacher-id2')).body.roster;
  const classId = roster0.classes.find((item) => item.name === '九三班').id;
  await request('POST', '/api/student/create', { classId, name: '李小华', seatNo: '30' }, 'teacher-id2');
  const essay = await registerWithId(batch.id);
  const confirmed = await request('POST', '/api/essay/confirm-name', {
    batchId: batch.id, essayId: essay.id, name: '李小华'
  }, 'teacher-id2');
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.body.createdStudent, false);
  assert.equal(confirmed.body.student.seatNo, '30');
  const roster = (await request('GET', '/api/roster', undefined, 'teacher-id2')).body.roster;
  assert.equal(roster.students.filter((item) => item.name === '李小华').length, 1);
});

test('确认姓名：姓名不合法返回 400', async () => {
  const state = await request('GET', '/api/state', undefined, 'teacher-id2');
  const batch = state.body.batches[0];
  const essay = await registerWithId(batch.id);
  const bad = await request('POST', '/api/essay/confirm-name', {
    batchId: batch.id, essayId: essay.id, name: 'Tom99'
  }, 'teacher-id2');
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /2—4 字/);
});

/* ---------- 挂上班级后自动重扫同批未绑定作文 ---------- */

test('确认姓名挂上班级后，同批没绑定的作文自动重扫入班', async () => {
  const batch = await request('POST', '/api/batch/create', {
    title: '挂班重扫批次', points: ['要点一']
  }, 'teacher-id4');
  const batchId = batch.body.batch.id;
  const essay1 = await registerWithId(batchId, 'teacher-id4');
  const essay2 = await registerWithId(batchId, 'teacher-id4');
  // 批次没挂班级：两篇都识别了但没人可绑
  await waitUntil(async () => {
    const got = await request('GET', `/api/batch/get?id=${batchId}`, undefined, 'teacher-id4');
    return got.body.batch.essays.every((item) => item.identity && item.identity.name);
  });

  // 确认第一篇姓名并建班：第二篇应排队重扫并自动入班绑定
  const confirmed = await request('POST', '/api/essay/confirm-name', {
    batchId, essayId: essay1.id, name: '王小华', className: '九五班'
  }, 'teacher-id4');
  assert.equal(confirmed.status, 200);

  await waitUntil(async () => {
    const got = await request('GET', `/api/batch/get?id=${batchId}`, undefined, 'teacher-id4');
    const second = got.body.batch.essays.find((item) => item.id === essay2.id);
    return !!second.studentId;
  });
  const got = await request('GET', `/api/batch/get?id=${batchId}`, undefined, 'teacher-id4');
  const second = got.body.batch.essays.find((item) => item.id === essay2.id);
  assert.equal(second.identity.name, '同学甲');
  assert.equal(second.idScan.autoAdded, true);
});

test('批次改挂班级后，同批没绑定的作文自动重扫入班', async () => {
  const cls = await request('POST', '/api/class/create', { name: '九六班' }, 'teacher-id5');
  assert.equal(cls.body.ok, true);
  const classId = cls.body.class.id;
  const batch = await request('POST', '/api/batch/create', {
    title: '改挂班级批次', points: ['要点一']
  }, 'teacher-id5');
  const batchId = batch.body.batch.id;
  const essay = await registerWithId(batchId, 'teacher-id5');
  await waitUntil(async () => {
    const got = await request('GET', `/api/batch/get?id=${batchId}`, undefined, 'teacher-id5');
    return !!(got.body.batch.essays[0].identity && got.body.batch.essays[0].identity.name);
  });

  const updated = await request('POST', '/api/batch/update', { id: batchId, classId }, 'teacher-id5');
  assert.equal(updated.status, 200);

  await waitUntil(async () => {
    const got = await request('GET', `/api/batch/get?id=${batchId}`, undefined, 'teacher-id5');
    return !!got.body.batch.essays[0].studentId;
  });
  const got = await request('GET', `/api/batch/get?id=${batchId}`, undefined, 'teacher-id5');
  assert.equal(got.body.batch.essays[0].identity.name, '同学甲');
  assert.equal(got.body.batch.className, '九六班');
});

/* ---------- 名单外姓名自动入班绑定 ---------- */

test('批次挂了班级时，名单外姓名自动入班并绑定', async () => {
  const cls = await request('POST', '/api/class/create', { name: '九三班' }, 'teacher-id3');
  assert.equal(cls.body.ok, true);
  const classId = cls.body.class.id;
  const batch = await request('POST', '/api/batch/create', {
    title: '自动入班批次', classId, points: ['要点一']
  }, 'teacher-id3');
  const batchId = batch.body.batch.id;
  await registerWithId(batchId, 'teacher-id3');

  // 空名单 + 模拟识别「同学甲 / 24」：名单核定不到 → 自动按卷面名字入班并绑定
  let essay = null;
  await waitUntil(async () => {
    const got = await request('GET', `/api/batch/get?id=${batchId}`, undefined, 'teacher-id3');
    essay = got.body.batch.essays[0];
    return !!(essay.identity && essay.identity.name);
  });
  assert.ok(essay.studentId, '名单外姓名应自动入班绑定');
  assert.equal(essay.identity.name, '同学甲');
  assert.equal(essay.identity.source, 'ai');
  assert.equal(essay.idScan.autoAdded, true);
  assert.match(essay.idScan.note, /自动/);
  const roster = (await request('GET', '/api/roster', undefined, 'teacher-id3')).body.roster;
  const added = roster.students.find((item) => item.name === '同学甲');
  assert.ok(added);
  assert.equal(added.classId, classId);
  assert.equal(added.seatNo, '24', '考号没被占用时应顺手补上');
});

test('自动入班：同名复用，考号被同班占用时不补', () => {
  const workspace = {
    students: [
      { id: 's1', classId: 'c1', name: '同学甲', seatNo: '' },
      { id: 's2', classId: 'c1', name: '同学乙', seatNo: '24' }
    ]
  };
  const reused = autoAddRosterStudent(workspace, 'c1', '同学甲', '24');
  assert.equal(reused.created, false);
  assert.equal(reused.student.id, 's1');
  assert.equal(reused.student.seatNo, '', '24 号已被同学乙占用，不补考号');

  const created = autoAddRosterStudent(workspace, 'c1', '同学丙', '24');
  assert.equal(created.created, true);
  assert.equal(created.student.seatNo, '', '新建时 24 号被占也不补');

  const withSeat = autoAddRosterStudent(workspace, 'c1', '同学丁', '30');
  assert.equal(withSeat.student.seatNo, '30', '考号空闲时正常补上');
});
