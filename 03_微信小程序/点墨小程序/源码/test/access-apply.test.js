'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');

const storeDir = path.join(os.tmpdir(), `dianmo-apply-test-${process.pid}`);
process.env.DIANMO_STORE_DIR = storeDir;
process.env.DIANMO_AI_MOCK = '1';
process.env.DIANMO_TEST_MODE = '1';
process.env.DIANMO_ALLOWED_OPENIDS = 'teacher-a,admin-a';
process.env.DIANMO_ADMIN_OPENIDS = 'admin-a';
process.env.DIANMO_ACCESS_CODES = 'CLASS2026';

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

function headers(openid) {
  return {
    'content-type': 'application/json',
    'x-dianmo-test-openid': openid
  };
}

async function request(method, route, body, openid) {
  const response = await fetch(base + route, {
    method,
    headers: headers(openid),
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: response.status, data: await response.json() };
}

// MARKER-TESTS

test('申请 → 管理员通过 → 直接可进（通过即开通）', async () => {
  const before = await request('GET', '/api/state', undefined, 'apply-t1');
  assert.equal(before.data.me.authorized, false);
  assert.equal(before.data.me.application, null);

  const apply = await request('POST', '/api/access/apply', { displayName: '陈老师' }, 'apply-t1');
  assert.equal(apply.status, 200, JSON.stringify(apply.data));
  assert.equal(apply.data.created, true);
  assert.equal(apply.data.application.status, 'pending');
  const appId = apply.data.application.id;

  const state = await request('GET', '/api/state', undefined, 'apply-t1');
  assert.equal(state.data.me.application.status, 'pending');
  assert.equal(state.data.me.application.displayName, '陈老师');

  // 非管理员看不到申请列表
  const forbidden = await request('GET', '/api/access/applications', undefined, 'apply-t1');
  assert.equal(forbidden.status, 403);

  // 管理员看到申请
  const list = await request('GET', '/api/access/applications', undefined, 'admin-a');
  assert.equal(list.status, 200);
  const row = list.data.applications.find((item) => item.id === appId);
  assert.ok(row, '管理员列表应包含该申请');
  assert.equal(row.displayName, '陈老师');

  // 通过后立即进名单
  const decide = await request('POST', '/api/access/applications/decide',
    { id: appId, action: 'approve' }, 'admin-a');
  assert.equal(decide.status, 200, JSON.stringify(decide.data));
  const after = await request('GET', '/api/state', undefined, 'apply-t1');
  assert.equal(after.data.me.authorized, true, '通过即开通');

  // 已处理的申请再审批应报错
  const again = await request('POST', '/api/access/applications/decide',
    { id: appId, action: 'approve' }, 'admin-a');
  assert.equal(again.status, 400);
});

test('重复申请幂等，不产生第二张待审单', async () => {
  const first = await request('POST', '/api/access/apply', { displayName: '刘老师' }, 'apply-t2');
  assert.equal(first.data.created, true);
  const second = await request('POST', '/api/access/apply', { displayName: '刘老师' }, 'apply-t2');
  assert.equal(second.status, 200);
  assert.equal(second.data.already, true);
  assert.equal(second.data.application.id, first.data.application.id);
  const list = await request('GET', '/api/access/applications', undefined, 'admin-a');
  const rows = list.data.applications.filter((item) =>
    item.displayName === '刘老师' && item.status === 'pending');
  assert.equal(rows.length, 1);
});

test('拒绝后可重新申请', async () => {
  const apply = await request('POST', '/api/access/apply', { displayName: '赵老师' }, 'apply-t3');
  const appId = apply.data.application.id;
  const reject = await request('POST', '/api/access/applications/decide',
    { id: appId, action: 'reject' }, 'admin-a');
  assert.equal(reject.status, 200);
  const state = await request('GET', '/api/state', undefined, 'apply-t3');
  assert.equal(state.data.me.authorized, false);
  assert.equal(state.data.me.application.status, 'rejected');

  const reapply = await request('POST', '/api/access/apply', { displayName: '赵老师' }, 'apply-t3');
  assert.equal(reapply.data.created, true, '拒绝后允许重新申请');
});

test('申请名字校验与申请次数限流', async () => {
  const noName = await request('POST', '/api/access/apply', {}, 'apply-t4');
  assert.equal(noName.status, 400);
  const long = await request('POST', '/api/access/apply', {
    displayName: '一二三四五六七八九十一二三四五六七八九十一'
  }, 'apply-t4');
  assert.equal(long.status, 400);

  for (let i = 0; i < 5; i++) {
    await request('POST', '/api/access/apply', { displayName: '孙老师' }, 'apply-t4');
  }
  const limited = await request('POST', '/api/access/apply', { displayName: '孙老师' }, 'apply-t4');
  assert.equal(limited.status, 429, '15 分钟内最多 5 次申请');
});

test('管理员字段随 /api/state 返回，普通老师为 false', async () => {
  const adminState = await request('GET', '/api/state', undefined, 'admin-a');
  assert.equal(adminState.data.me.isAdmin, true);
  assert.equal(typeof adminState.data.me.adminPendingCount, 'number');

  const teacherState = await request('GET', '/api/state', undefined, 'teacher-a');
  assert.equal(teacherState.data.me.isAdmin, false);
});

test('口令路径不受影响：申请过的用户仍可用口令直接进', async () => {
  const join = await request('POST', '/api/access/join', {
    code: 'CLASS2026',
    displayName: '周老师'
  }, 'apply-t5');
  assert.equal(join.status, 200);
  const state = await request('GET', '/api/state', undefined, 'apply-t5');
  assert.equal(state.data.me.authorized, true);
});
