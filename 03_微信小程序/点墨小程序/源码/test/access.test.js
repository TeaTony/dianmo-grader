'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');

const storeDir = path.join(os.tmpdir(), `dianmo-access-test-${process.pid}`);
process.env.DIANMO_STORE_DIR = storeDir;
process.env.DIANMO_AI_MOCK = '1';
process.env.DIANMO_TEST_MODE = '1';
process.env.DIANMO_ALLOWED_OPENIDS = 'teacher-a';
process.env.DIANMO_ACCESS_CODES = 'CLASS2026, ONCE-CODE';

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

test('正确口令加入后即可使用，数据按 openid 隔离', async () => {
  const before = await request('GET', '/api/state', undefined, 'new-teacher');
  assert.equal(before.status, 200);
  assert.equal(before.data.me.authorized, false);

  const join = await request('POST', '/api/access/join', {
    code: ' class-2026 ',       // 小写、空格，应归一化命中
    displayName: '陈老师'
  }, 'new-teacher');
  assert.equal(join.status, 200, JSON.stringify(join.data));
  assert.equal(join.data.joined, true);

  const after = await request('GET', '/api/state', undefined, 'new-teacher');
  assert.equal(after.status, 200);
  assert.equal(after.data.me.authorized, true);
  assert.equal(after.data.me.openid, 'new-teacher');
});

test('再次加入幂等，不报错', async () => {
  const again = await request('POST', '/api/access/join', {
    code: 'CLASS2026',
    displayName: '陈老师'
  }, 'new-teacher');
  assert.equal(again.status, 200);
  assert.equal(again.data.already, true);
});

test('多口令并存：第二个口令也能进', async () => {
  const join = await request('POST', '/api/access/join', {
    code: 'once-code',
    displayName: '刘老师'
  }, 'another-teacher');
  assert.equal(join.status, 200, JSON.stringify(join.data));
  const state = await request('GET', '/api/state', undefined, 'another-teacher');
  assert.equal(state.data.me.authorized, true);
});

test('缺名字或缺口令都拒绝', async () => {
  assert.equal((await request('POST', '/api/access/join', { code: 'CLASS2026' }, 'x-1')).status, 400);
  assert.equal((await request('POST', '/api/access/join', { displayName: '王老师' }, 'x-1')).status, 400);
  const long = await request('POST', '/api/access/join', {
    code: 'CLASS2026',
    displayName: '一二三四五六七八九十一二三四五六七八九十一'
  }, 'x-1');
  assert.equal(long.status, 400);
});

test('错误口令拒绝，但失败不锁定直到第 9 次', async () => {
  for (let i = 0; i < 8; i++) {
    const bad = await request('POST', '/api/access/join', {
      code: 'WRONGCODE',
      displayName: '李老师'
    }, 'wrong-teacher');
    assert.equal(bad.status, 400);
    assert.match(bad.data.error, /口令不正确/);
  }
  const limited = await request('POST', '/api/access/join', {
    code: 'CLASS2026',
    displayName: '李老师'
  }, 'wrong-teacher');
  assert.equal(limited.status, 429);
});

test('限流按 openid 隔离，别人不受影响', async () => {
  const other = await request('POST', '/api/access/join', {
    code: 'CLASS2026',
    displayName: '赵老师'
  }, 'fresh-teacher');
  assert.equal(other.status, 200);
});

test('口令未配置时给出明确提示', async () => {
  const saved = process.env.DIANMO_ACCESS_CODES;
  delete process.env.DIANMO_ACCESS_CODES;
  try {
    const none = await request('POST', '/api/access/join', {
      code: 'CLASS2026',
      displayName: '孙老师'
    }, 'no-env-teacher');
    assert.equal(none.status, 400);
    assert.match(none.data.error, /口令未配置/);
  } finally {
    process.env.DIANMO_ACCESS_CODES = saved;
  }
});

test('从名单移除后立即失去权限，环境变量白名单不受影响', async () => {
  const { createAccessStore } = require('../cloudrun/src/access');
  const manual = await createAccessStore();
  assert.equal(await manual.remove('another-teacher'), true);
  const state = await request('GET', '/api/state', undefined, 'another-teacher');
  assert.equal(state.data.me.authorized, false, '移除后应失去权限');

  const whitelisted = await request('GET', '/api/state', undefined, 'teacher-a');
  assert.equal(whitelisted.data.me.authorized, true, '环境变量白名单仍生效');
});
