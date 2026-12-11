'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');

const storeDir = path.join(os.tmpdir(), `dianmo-roster-test-${process.pid}`);
process.env.DIANMO_STORE_DIR = storeDir;
process.env.DIANMO_AI_MOCK = '1';
process.env.DIANMO_TEST_MODE = '1';

const { createServer } = require('../cloudrun/server');
const { zipSync } = require('../cloudrun/src/docx');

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

/* 用 docx.js 的零依赖 zipSync 拼一个最小 xlsx：sharedStrings + sheet1。 */
function buildRosterXlsx(rows) {
  const strings = [];
  const cellRefs = rows.map((row, rowNo) => {
    return row.map((cell, colNo) => {
      if (typeof cell === 'number') {
        return `<c r="${String.fromCharCode(65 + colNo)}${rowNo + 1}"><v>${cell}</v></c>`;
      }
      strings.push(String(cell));
      return `<c r="${String.fromCharCode(65 + colNo)}${rowNo + 1}" t="s"><v>${strings.length - 1}</v></c>`;
    }).join('');
  });
  const sheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
    cellRefs.map((cells, rowNo) => `<row r="${rowNo + 1}">${cells}</row>`).join('') +
    '</sheetData></worksheet>';
  const shared = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    strings.map((text) => `<si><t>${text}</t></si>`).join('') +
    '</sst>';
  return zipSync([
    { name: 'xl/worksheets/sheet1.xml', data: sheet },
    { name: 'xl/sharedStrings.xml', data: shared }
  ]);
}

async function registerEssay(batchId, fileName) {
  const ticket = await request('POST', '/api/upload/ticket', { kind: 'essay', batchId, ext: 'jpg' });
  const fileId = `cloud://test-env.bucket/${ticket.body.path}`;
  const registered = await request('POST', '/api/essay/register', {
    batchId,
    fileId,
    imageUrl: 'http://127.0.0.1:9999/test.jpg',
    fileName
  });
  assert.equal(registered.status, 200);
  return registered.body.essay;
}

test('班级与学生：建班、同名拦截、有学生禁删班', async () => {
  const created = await request('POST', '/api/class/create', { name: '九二班' });
  assert.equal(created.status, 200);
  assert.ok(created.body.class.id);

  const duplicated = await request('POST', '/api/class/create', { name: '九二班' });
  assert.equal(duplicated.status, 409);

  const renamed = await request('POST', '/api/class/update', {
    id: created.body.class.id,
    name: '初三（2）班'
  });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.class.name, '初三（2）班');

  const roster = await request('GET', '/api/roster');
  assert.equal(roster.body.roster.classes.length, 1);
  assert.equal(roster.body.roster.classes[0].studentCount, 0);

  // 班里有人时禁删班
  const tempStudent = await request('POST', '/api/student/create', {
    classId: created.body.class.id,
    name: '临时学生',
    seatNo: '1'
  });
  assert.equal(tempStudent.status, 200);
  const blocked = await request('POST', '/api/class/delete', { id: created.body.class.id });
  assert.equal(blocked.status, 409);

  // 清掉临时学生，把空班留给后面的用例
  const cleanup = await request('POST', '/api/student/delete', { id: tempStudent.body.student.id });
  assert.equal(cleanup.status, 200);
  assert.equal(cleanup.body.unbound, 0);
});

test('学生增改：重名拦截、删除后作文解除绑定', async () => {
  const roster = await request('GET', '/api/roster');
  const classId = roster.body.roster.classes[0].id;

  const created = await request('POST', '/api/student/create', {
    classId,
    name: '王同学',
    seatNo: '12'
  });
  assert.equal(created.status, 200);
  const studentId = created.body.student.id;

  const duplicated = await request('POST', '/api/student/create', {
    classId,
    name: '王同学'
  });
  assert.equal(duplicated.status, 409);

  const invalid = await request('POST', '/api/student/create', { classId, name: 'A' });
  assert.equal(invalid.status, 400);

  const updated = await request('POST', '/api/student/update', { id: studentId, seatNo: '24' });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.student.seatNo, '24');

  // 建批次 + 登记 + 绑定，删除学生后应解绑
  const batch = await request('POST', '/api/batch/create', {
    title: '解绑测试',
    classId,
    points: ['要点一']
  });
  const essay = await registerEssay(batch.body.batch.id, 'one.jpg');
  const bound = await request('POST', '/api/essay/bind', {
    batchId: batch.body.batch.id,
    essayId: essay.id,
    studentId
  });
  assert.equal(bound.status, 200);
  assert.equal(bound.body.essay.studentId, studentId);

  const removed = await request('POST', '/api/student/delete', { id: studentId });
  assert.equal(removed.status, 200);
  assert.equal(removed.body.unbound, 1);

  const detail = await request('GET', `/api/batch/get?id=${encodeURIComponent(batch.body.batch.id)}`);
  assert.equal(detail.body.batch.essays[0].studentId, '');
  assert.ok(detail.body.students, 'batch/get 应带名单');
});

test('xlsx 花名册导入：跳过表头、重名只补空学号', async () => {
  const roster = await request('GET', '/api/roster');
  const classId = roster.body.roster.classes[0].id;

  const xlsx = buildRosterXlsx([
    ['姓名', '学号'],
    ['李四丰', 7],
    ['王同学', 3],
    ['赵五'],            // 没有学号
    ['这是备注行，没有姓名'] // 应记为跳过
  ]);
  const first = await request('POST', '/api/student/import', {
    classId,
    filename: '名单.xlsx',
    dataBase64: xlsx.toString('base64')
  });
  assert.equal(first.status, 200);
  assert.equal(first.body.result.added, 3);
  assert.equal(first.body.result.skipped, 1);

  // 王同学已存在（建学生用例里删掉了，这里是导入新建的），重导入只合并
  const again = await request('POST', '/api/student/import', {
    classId,
    filename: '名单.xlsx',
    dataBase64: xlsx.toString('base64')
  });
  assert.equal(again.body.result.added, 0);
  assert.equal(again.body.result.merged, 3);

  const detail = await request('GET', '/api/roster');
  const students = detail.body.roster.students;
  assert.equal(students.length, 3);
  // 名单按学号数字排序：3、7，无学号按姓名排最后
  assert.deepEqual(students.map((item) => item.name), ['王同学', '李四丰', '赵五']);
  assert.equal(students[0].seatNo, '3');
});

test('csv 导入与学号重复提醒', async () => {
  const roster = await request('GET', '/api/roster');
  const classes = roster.body.roster.classes;
  const second = await request('POST', '/api/class/create', { name: '九八班' });
  const classId = second.body.class.id;

  const csv = Buffer.from('姓名,学号\n陈小梅,5\n陈小梅,\n周强,5\n', 'utf8');
  const imported = await request('POST', '/api/student/import', {
    classId,
    filename: 'mingdan.csv',
    dataBase64: csv.toString('base64')
  });
  assert.equal(imported.status, 200);
  assert.equal(imported.body.result.added, 2, '同班重名合并，不重复建档');
  assert.equal(imported.body.result.merged, 1);
  assert.equal(imported.body.result.duplicateSeatNo, 1, '不同学生学号重复要提醒');

  const unsupported = await request('POST', '/api/student/import', {
    classId,
    filename: '旧名单.xls',
    dataBase64: Buffer.from('x').toString('base64')
  });
  assert.equal(unsupported.status, 400);
  assert.match(unsupported.body.error, /\.xls/);

  assert.equal(classes.length + 1 >= 2, true);
});

test('按名单顺序绑定：fill 不动手工调整，all 全部重排', async () => {
  const roster = await request('GET', '/api/roster');
  const classId = roster.body.roster.classes[0].id;

  const batch = await request('POST', '/api/batch/create', {
    title: '顺序绑定测试',
    classId,
    points: ['要点一']
  });
  const batchId = batch.body.batch.id;
  const essayA = await registerEssay(batchId, 'a.jpg');
  const essayB = await registerEssay(batchId, 'b.jpg');

  const students = (await request('GET', '/api/roster')).body.roster.students
    .filter((item) => item.classId === classId);
  assert.ok(students.length >= 3);

  const filled = await request('POST', '/api/essay/bind-order', { batchId, mode: 'fill' });
  assert.equal(filled.status, 200);
  assert.equal(filled.body.result.bound, 2, '两篇作文各绑到名单前两位');
  assert.equal(filled.body.result.studentsWithoutEssay, students.length - 2);

  const detail = await request('GET', `/api/batch/get?id=${encodeURIComponent(batchId)}`);
  const byId = new Map(detail.body.batch.essays.map((item) => [item.id, item]));
  assert.equal(byId.get(essayA.id).studentId, students[0].id);
  assert.equal(byId.get(essayB.id).studentId, students[1].id);

  // 手工把 A 改绑到第三名学生，fill 不应覆盖
  await request('POST', '/api/essay/bind', {
    batchId,
    essayId: essayA.id,
    studentId: students[2].id
  });
  const refilled = await request('POST', '/api/essay/bind-order', { batchId, mode: 'fill' });
  assert.equal(refilled.body.result.bound, 0, '没有空绑时 fill 不写');
  const afterFill = await request('GET', `/api/batch/get?id=${encodeURIComponent(batchId)}`);
  const afterById = new Map(afterFill.body.batch.essays.map((item) => [item.id, item]));
  assert.equal(afterById.get(essayA.id).studentId, students[2].id, '手工绑定不被覆盖');

  // all 模式整批重排
  const rebound = await request('POST', '/api/essay/bind-order', { batchId, mode: 'all' });
  assert.equal(rebound.body.result.bound, 2);
  const afterAll = await request('GET', `/api/batch/get?id=${encodeURIComponent(batchId)}`);
  const allById = new Map(afterAll.body.batch.essays.map((item) => [item.id, item]));
  assert.equal(allById.get(essayA.id).studentId, students[0].id);
  assert.equal(allById.get(essayB.id).studentId, students[1].id);
});

test('学生档案：成绩记录、平均分、同班对照、404', async () => {
  const roster = await request('GET', '/api/roster');
  const classId = roster.body.roster.classes[0].id;
  const students = roster.body.roster.students.filter((item) => item.classId === classId);
  const studentId = students[0].id;

  const batch = await request('POST', '/api/batch/create', {
    title: '档案测试批次',
    classId,
    points: ['要点一', '要点二']
  });
  const batchId = batch.body.batch.id;
  const essayA = await registerEssay(batchId, 'p1.jpg');
  const essayB = await registerEssay(batchId, 'p2.jpg');

  await request('POST', '/api/grade/start', {
    batchId,
    imageUrls: {
      [essayA.id]: 'http://127.0.0.1:9999/p1.jpg',
      [essayB.id]: 'http://127.0.0.1:9999/p2.jpg'
    }
  });
  let done;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    done = await request('GET', `/api/grade/status?batchId=${encodeURIComponent(batchId)}`);
    if (done.body.batch.gradeJob.state === 'done') break;
  }
  assert.equal(done.body.batch.gradeJob.state, 'done');

  await request('POST', '/api/essay/bind', { batchId, essayId: essayA.id, studentId });
  await request('POST', '/api/essay/bind', { batchId, essayId: essayB.id, studentId });

  // 复核改成确定的分数：第一次 14，第二次 19，便于核对平均与 delta
  const essays = [essayA, essayB];
  const dimensionInputs = [
    { content: 5, language: 5, structure: 2, handwriting: 2 },
    { content: 7, language: 8, structure: 2, handwriting: 2 }
  ];
  for (let index = 0; index < 2; index += 1) {
    const saved = await request('POST', '/api/review', {
      batchId,
      essayId: essays[index].id,
      review: {
        dimensions: dimensionInputs[index],
        comment: '档案复核',
        transcription: 'I like my old watch.',
        confirmed: true
      }
    });
    assert.equal(saved.status, 200, `复核 ${index} 应成功：${saved.body.error || ''}`);
    assert.equal(saved.body.essay.review.score, index === 0 ? 14 : 19, '总分按四维合计');
  }

  const profile = await request('GET', `/api/student/profile?id=${encodeURIComponent(studentId)}`);
  assert.equal(profile.status, 200);
  const body = profile.body.profile;
  assert.equal(body.student.name, students[0].name);
  assert.equal(body.records.length, 2);
  assert.equal(body.records[0].score, 14);
  assert.equal(body.records[1].score, 19);
  assert.equal(body.stats.avg, 16.5);
  assert.equal(body.stats.delta, 5);
  assert.equal(body.stats.dimensions.content, 6, '两条记录内容维均值 (5+7)/2');
  assert.deepEqual(body.stats.tierDist, [0, 1, 1, 0, 0], '14 分三档、19 分二档');

  const missing = await request('GET', '/api/student/profile?id=s_not_exist');
  assert.equal(missing.status, 404);
});

test('班级统计：平均分、档次分布、未绑定计数', async () => {
  const overview = await request('GET', '/api/stats/classes');
  assert.equal(overview.status, 200);
  const klass = overview.body.overview.classes.find((item) => item.name === '初三（2）班');
  assert.ok(klass, '改名后的班级应该在统计里');
  assert.equal(klass.essayCount, 2);
  assert.equal(klass.avg, 16.5);
  assert.deepEqual(klass.tierDist, [0, 1, 1, 0, 0]);
  assert.ok(klass.students.some((item) => item.avg === 16.5));
  // 只有「解绑测试」批删学生后留下的 1 篇未绑定作文
  assert.equal(overview.body.overview.unboundEssays, 1);
});

test('成绩表 CSV 带姓名学号列', async () => {
  const roster = await request('GET', '/api/roster');
  const classId = roster.body.roster.classes[0].id;
  const students = roster.body.roster.students.filter((item) => item.classId === classId);
  const batches = (await request('GET', '/api/state')).body.batches;
  const batch = batches.find((item) => item.title === '档案测试批次');
  assert.ok(batch);

  const detail = await request('GET', `/api/batch/get?id=${encodeURIComponent(batch.id)}`);
  const firstEssay = detail.body.batch.essays[0];
  await request('POST', '/api/essay/bind', {
    batchId: batch.id,
    essayId: firstEssay.id,
    studentId: students[0].id
  });

  const exported = await request('POST', '/api/export.csv', { id: batch.id });
  assert.equal(exported.status, 200);
  const header = exported.body.csv.split('\r\n')[0];
  assert.match(header, /姓名/);
  assert.match(header, /学号/);
  assert.match(exported.body.csv, new RegExp(students[0].name));

  const report = await request('POST', '/api/export.docx', { id: batch.id });
  assert.equal(report.status, 200);
  assert.ok(Buffer.from(report.body.base64, 'base64').length > 500);
});

test('名单在教师之间完全隔离', async () => {
  const roster = await request('GET', '/api/roster', undefined, 'teacher-b');
  assert.equal(roster.status, 200);
  assert.deepEqual(roster.body.roster.classes, []);
  assert.deepEqual(roster.body.roster.students, []);

  // 不再设名单门槛，teacher-c 直接建班；但数据仍按 openid 各归各
  const created = await request('POST', '/api/class/create', { name: '新教师班' }, 'teacher-c');
  assert.equal(created.status, 200);
  const after = await request('GET', '/api/roster', undefined, 'teacher-b');
  assert.deepEqual(after.body.roster.classes, []);
});

test('批次改绑班级与未选班级时的提示', async () => {
  const second = await request('POST', '/api/class/create', { name: '对照班' });
  const classId = second.body.class.id;

  const batch = await request('POST', '/api/batch/create', {
    title: '无班级批次',
    points: ['要点一']
  });
  const batchId = batch.body.batch.id;

  const noClass = await request('POST', '/api/essay/bind-order', { batchId, mode: 'fill' });
  assert.equal(noClass.status, 400);
  assert.match(noClass.body.error, /没有选班级/);

  const updated = await request('POST', '/api/batch/update', { id: batchId, classId });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.batch.classId, classId);
  assert.equal(updated.body.batch.className, '对照班');

  // 空班导入名单前不能排序绑定
  const empty = await request('POST', '/api/essay/bind-order', { batchId, mode: 'fill' });
  assert.equal(empty.status, 400);
  assert.match(empty.body.error, /名单是空的/);

  const badClass = await request('POST', '/api/batch/update', { id: batchId, classId: 'c_none' });
  assert.equal(badClass.status, 400);

  // 首页直接填班级：清绑定 + 手动班级名一次完成
  const manual = await request('POST', '/api/batch/update', { id: batchId, classId: '', className: '临时班' });
  assert.equal(manual.status, 200);
  assert.equal(manual.body.batch.classId, '');
  assert.equal(manual.body.batch.className, '临时班');
});
