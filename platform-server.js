#!/usr/bin/env node
'use strict';

const http = require('http');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { PlatformDB, ROLE_ADMIN, ROLE_TEACHER } = require('./platform-db');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_ROOT = process.env.DIANMO_DATA_DIR || path.join(ROOT, 'data');
const USERS_DIR = path.join(DATA_ROOT, 'users');
const TRASH_DIR = path.join(DATA_ROOT, 'platform-trash');
const BACKUP_ROOT = path.join(DATA_ROOT, 'platform-backups');
const PLATFORM_DB_FILE = path.join(DATA_ROOT, 'platform.db');
const MASTER_KEY_FILE = path.join(DATA_ROOT, '.master.key');
const HOST = '127.0.0.1';
let PORT = Number(process.env.PORT || 8787);
const COOKIE_NAME = 'dianmo_session';
const COOKIE_MAX_AGE = 7 * 24 * 60 * 60;
const MAX_BODY = 32 * 1024 * 1024;

fs.mkdirSync(DATA_ROOT, { recursive: true });
fs.mkdirSync(USERS_DIR, { recursive: true });
fs.mkdirSync(TRASH_DIR, { recursive: true });
fs.mkdirSync(BACKUP_ROOT, { recursive: true });
for (const privateDir of [DATA_ROOT, USERS_DIR, TRASH_DIR, BACKUP_ROOT]) {
  try { fs.chmodSync(privateDir, 0o700); } catch (_) { /* Windows / read-only FS */ }
}

const store = new PlatformDB(PLATFORM_DB_FILE);
try { fs.chmodSync(PLATFORM_DB_FILE, 0o600); } catch (_) { /* Windows */ }
const workers = new Map();
const workerLog = [];
const loginAttempts = new Map();
let masterKeyCache = null;
setInterval(() => {
  try { store.cleanupSessions(); } catch (_) { /* ignore */ }
}, 60 * 60 * 1000).unref();

function sendJson(res, code, obj) {
  if (res.headersSent) return;
  const data = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(data);
}

function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i < 0) return;
    const key = part.slice(0, i).trim();
    const val = part.slice(i + 1).trim();
    if (key) {
      try { out[key] = decodeURIComponent(val); }
      catch (_) { out[key] = val; }
    }
  });
  return out;
}

function sessionToken(req) {
  return parseCookies(req)[COOKIE_NAME] || '';
}

function setSessionCookie(res, token, maxAge) {
  const parts = [
    COOKIE_NAME + '=' + encodeURIComponent(token),
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=' + maxAge
  ];
  if (process.env.DIANMO_COOKIE_SECURE === '1') parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res) {
  setSessionCookie(res, '', 0);
}

function authFromReq(req) {
  return store.getSession(sessionToken(req));
}

function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (contentType !== 'application/json') {
      req.resume();
      reject(new Error('请求必须使用 application/json'));
      return;
    }
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('请求内容过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new Error('JSON 必须是对象'));
          return;
        }
        resolve(parsed);
      } catch (_) { reject(new Error('JSON 格式不正确')); }
    });
    req.on('error', reject);
  });
}

function clientIp(req) {
  return String(req.socket && req.socket.remoteAddress || '');
}

function loginKey(req, username) {
  return clientIp(req) + '|' + String(username || '').trim().toLowerCase();
}

function loginBlocked(key) {
  const item = loginAttempts.get(key);
  if (!item) return false;
  if (Date.now() > item.resetAt) {
    loginAttempts.delete(key);
    return false;
  }
  return item.count >= 8;
}

function loginFailed(key) {
  const now = Date.now();
  const item = loginAttempts.get(key);
  if (!item || now > item.resetAt) {
    loginAttempts.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 });
  } else {
    item.count++;
  }
}

function safeName(name) {
  return String(name || 'file').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 120);
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' +
    p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

function dataDirFor(user) {
  const raw = user && (user.data_dir || user.dataDir);
  if (!raw) throw new Error('用户数据目录无效');
  const dir = path.join(USERS_DIR, path.basename(raw));
  if (!dir.startsWith(USERS_DIR + path.sep)) throw new Error('用户数据目录越界');
  return dir;
}

function masterKey() {
  if (masterKeyCache) return masterKeyCache;
  let raw;
  try {
    raw = fs.readFileSync(MASTER_KEY_FILE, 'utf8').trim();
  } catch (err) {
    if (err.code !== 'ENOENT') throw new Error('主密钥文件无法读取，请检查文件权限');
    let hasEncryptedSettings = false;
    try {
      fs.readdirSync(USERS_DIR, { withFileTypes: true }).forEach(function (entry) {
        if (!entry.isDirectory()) return;
        try {
          const settings = JSON.parse(fs.readFileSync(path.join(USERS_DIR, entry.name, 'settings.json'), 'utf8'));
          if (settings && settings.__encrypted === true) hasEncryptedSettings = true;
        } catch (_) { /* 没有设置文件或不是密文 */ }
      });
    } catch (_) { /* USERS_DIR 会在启动时创建 */ }
    if (hasEncryptedSettings) {
      throw new Error('主密钥缺失，但存在加密教师设置。请从平台备份恢复 .master.key，拒绝自动覆盖');
    }
    const key = crypto.randomBytes(32);
    try {
      fs.writeFileSync(MASTER_KEY_FILE, key.toString('hex'), { mode: 0o600, flag: 'wx' });
      try { fs.chmodSync(MASTER_KEY_FILE, 0o600); } catch (_) { /* ignore */ }
      masterKeyCache = key;
      return key;
    } catch (writeErr) {
      if (writeErr.code === 'EEXIST') return masterKey();
      throw new Error('无法创建主密钥文件');
    }
  }
  if (!/^[0-9a-f]{64}$/i.test(raw)) {
    throw new Error('主密钥文件损坏，拒绝覆盖。请从平台备份恢复 .master.key');
  }
  try { fs.chmodSync(MASTER_KEY_FILE, 0o600); } catch (_) { /* Windows */ }
  masterKeyCache = Buffer.from(raw, 'hex');
  return masterKeyCache;
}

function settingsKeyFor(user) {
  return crypto.createHmac('sha256', masterKey()).update('dianmo-settings:' + user.id).digest('hex');
}

async function migrateSettingsEncryption(user) {
  if (!user || user.role !== ROLE_TEACHER) return;
  const file = path.join(dataDirFor(user), 'settings.json');
  let value;
  try {
    value = JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch (_) {
    return;
  }
  if (!value || typeof value !== 'object') return;
  if (value.__encrypted === true) {
    try { await fsp.chmod(file, 0o600); } catch (_) { /* Windows */ }
    return;
  }
  const key = Buffer.from(settingsKeyFor(user), 'hex');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  const encrypted = {
    __encrypted: true,
    version: 1,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64')
  };
  const tmp = file + '.encrypt-' + process.pid + '-' + Date.now();
  await fsp.writeFile(tmp, JSON.stringify(encrypted, null, 2), { mode: 0o600 });
  await fsp.rename(tmp, file);
  try { await fsp.chmod(file, 0o600); } catch (_) { /* Windows */ }
}

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.display_name || user.displayName || user.username,
    role: user.role,
    status: user.status,
    createdAt: user.created_at || user.createdAt || null,
    updatedAt: user.updated_at || user.updatedAt || null,
    lastLoginAt: user.last_login_at || user.lastLoginAt || null,
    deletedAt: user.deleted_at || user.deletedAt || null
  };
}

async function readJson(file, fallback) {
  try { return JSON.parse(await fsp.readFile(file, 'utf8')); }
  catch (_) { return fallback; }
}

async function directoryStats(dir) {
  let files = 0;
  let bytes = 0;
  async function walk(current) {
    let entries;
    try { entries = await fsp.readdir(current, { withFileTypes: true }); }
    catch (_) { return; }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) {
        files++;
        try { bytes += (await fsp.stat(full)).size; } catch (_) { /* ignore */ }
      }
    }
  }
  await walk(dir);
  return { files, bytes };
}

async function userSummary(user) {
  const dir = dataDirFor(user);
  const db = await readJson(path.join(dir, 'db.json'), { batches: [] });
  const students = await readJson(path.join(dir, 'students.json'), { students: [] });
  const workspace = await readJson(path.join(dir, 'workspace.json'), {});
  const batches = Array.isArray(db.batches) ? db.batches : [];
  const storage = await directoryStats(dir);
  const worker = workers.get(user.id);
  return {
    ...publicUser(user),
    stats: {
      batches: batches.length,
      essays: batches.reduce((n, b) => n + (Array.isArray(b.essays) ? b.essays.length : 0), 0),
      students: Array.isArray(students.students) ? students.students.length : 0,
      tasks: Array.isArray(workspace.tasks) ? workspace.tasks.length : 0,
      classes: Array.isArray(workspace.classes) ? workspace.classes.length : 0,
      files: storage.files,
      bytes: storage.bytes
    },
    worker: worker ? { running: true, port: worker.port } : { running: false }
  };
}

async function copyLegacyData(destDir) {
  await fsp.mkdir(destDir, { recursive: true });
  const items = [
    'db.json', 'students.json', 'rosters.json', 'settings.json', 'prompt.txt',
    'uploads', 'backup', 'rubric-skill'
  ];
  const copied = [];
  for (const name of items) {
    const src = path.join(DATA_ROOT, name);
    try {
      await fsp.access(src);
      await fsp.cp(src, path.join(destDir, name), { recursive: true, force: false, errorOnExist: false });
      copied.push(name);
    } catch (_) { /* absent or already copied */ }
  }
  return copied;
}

async function nextFreePort() {
  const net = require('net');
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.on('error', reject);
    probe.listen(0, HOST, () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
}

async function workerHealthy(port, token) {
  return new Promise((resolve) => {
    const req = http.request({
      host: HOST,
      port,
      path: '/api/state',
      method: 'GET',
      headers: {
        Host: HOST + ':' + port,
        'x-dianmo-worker-token': token
      },
      timeout: 800
    }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
    req.end();
  });
}

async function ensureWorker(user) {
  const existing = workers.get(user.id);
  if (existing && existing.child.exitCode === null && await workerHealthy(existing.port, existing.token)) {
    return existing;
  }
  if (existing) {
    try { existing.child.kill('SIGTERM'); } catch (_) { /* ignore */ }
    workers.delete(user.id);
  }
  const dir = dataDirFor(user);
  await fsp.mkdir(dir, { recursive: true });
  try { await fsp.chmod(dir, 0o700); } catch (_) { /* Windows */ }
  await migrateSettingsEncryption(user);
  const port = await nextFreePort();
  const token = crypto.randomBytes(24).toString('hex');
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js'), '--no-open'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HOST,
      DIANMO_DATA_DIR: dir,
      DIANMO_WORKER_TOKEN: token,
      DIANMO_SETTINGS_KEY: settingsKeyFor(user)
    },
    stdio: ['ignore', 'ignore', 'pipe']
  });
  child.stderr.on('data', (chunk) => {
    workerLog.push({ at: new Date().toISOString(), userId: user.id, line: String(chunk).slice(0, 2000) });
    if (workerLog.length > 200) workerLog.shift();
  });
  child.on('exit', () => {
    const saved = workers.get(user.id);
    if (saved && saved.child === child) workers.delete(user.id);
  });
  const record = { port, token, child };
  workers.set(user.id, record);
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 120));
    if (child.exitCode !== null) throw new Error('教师服务启动失败');
    if (await workerHealthy(port, token)) return record;
  }
  try { child.kill('SIGTERM'); } catch (_) { /* ignore */ }
  workers.delete(user.id);
  throw new Error('教师服务启动超时');
}

function stopWorker(userId) {
  const worker = workers.get(userId);
  if (!worker) return;
  try { worker.child.kill('SIGTERM'); } catch (_) { /* ignore */ }
  workers.delete(userId);
}

async function proxyToWorker(req, res, user) {
  const worker = await ensureWorker(user);
  await new Promise((resolve, reject) => {
    const headers = { ...req.headers };
    headers.Host = HOST + ':' + worker.port;
    headers['x-dianmo-worker-token'] = worker.token;
    delete headers.connection;
    const upstream = http.request({
      host: HOST,
      port: worker.port,
      path: req.url || '/',
      method: req.method,
      headers
    }, (upRes) => {
      const outHeaders = { ...upRes.headers };
      delete outHeaders.connection;
      res.writeHead(upRes.statusCode || 500, outHeaders);
      upRes.pipe(res);
      upRes.on('end', resolve);
      upRes.on('error', reject);
    });
    upstream.on('error', reject);
    req.pipe(upstream);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

async function servePublicFile(res, name) {
  const file = path.join(PUBLIC_DIR, name);
  if (!file.startsWith(PUBLIC_DIR + path.sep)) {
    sendJson(res, 403, { ok: false, error: 'forbidden' });
    return;
  }
  try {
    const data = await fsp.readFile(file);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(data);
  } catch (_) {
    sendJson(res, 404, { ok: false, error: '文件不存在' });
  }
}

async function handleAuthApi(req, res, pathname) {
  if (pathname === '/api/auth/bootstrap-status' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, needsSetup: !store.hasAdmin() });
  }
  if (pathname === '/api/auth/bootstrap' && req.method === 'POST') {
    if (store.hasAdmin()) return sendJson(res, 409, { ok: false, error: '平台已初始化' });
    const body = await readBody(req, 16 * 1024);
    const result = await withAudit(null, 'platform.bootstrap', null, async () => {
      const [admin, teacher] = store.createUsersAtomically([
        {
          username: body.adminUsername,
          displayName: body.adminDisplayName || '平台管理员',
          password: body.adminPassword,
          role: ROLE_ADMIN
        },
        {
          username: body.teacherUsername,
          displayName: body.teacherDisplayName || '教师',
          password: body.teacherPassword,
          role: ROLE_TEACHER
        }
      ]);
      const legacy = await copyLegacyData(dataDirFor(teacher));
      await migrateSettingsEncryption(teacher);
      return { admin, teacher, migrated: legacy };
    });
    const session = store.createSession(result.admin.id);
    store.markLogin(result.admin.id);
    setSessionCookie(res, session.token, COOKIE_MAX_AGE);
    return sendJson(res, 200, {
      ok: true,
      csrf: session.csrf,
      user: publicUser(result.admin),
      teacher: publicUser(result.teacher),
      migrated: result.migrated
    });
  }
  if (pathname === '/api/auth/login' && req.method === 'POST') {
    const body = await readBody(req, 16 * 1024);
    const username = String(body.username || '').trim().slice(0, 64);
    const password = typeof body.password === 'string' ? body.password : '';
    const key = loginKey(req, username);
    if (loginBlocked(key)) return sendJson(res, 429, { ok: false, error: '登录失败次数过多，请 15 分钟后再试' });
    const user = store.verifyPassword(username, password);
    if (!user) {
      loginFailed(key);
      await withAudit(null, 'auth.login_failed', null, async () => null, {
        targetType: 'username',
        details: { username: String(body.username || '').slice(0, 80) }
      }).catch(() => {});
      return sendJson(res, 401, { ok: false, error: '用户名或密码错误' });
    }
    loginAttempts.delete(key);
    const session = store.createSession(user.id);
    store.markLogin(user.id);
    setSessionCookie(res, session.token, COOKIE_MAX_AGE);
    store.audit({ actorId: user.id, action: 'auth.login', targetUserId: user.id, ip: clientIp(req) });
    return sendJson(res, 200, { ok: true, csrf: session.csrf, user: publicUser(user) });
  }
  if (pathname === '/api/auth/session' && req.method === 'GET') {
    const auth = authFromReq(req);
    if (!auth) return sendJson(res, 401, { ok: false, error: '未登录' });
    return sendJson(res, 200, { ok: true, csrf: auth.csrf, user: publicUser(auth.user) });
  }
  if (pathname === '/api/auth/logout' && req.method === 'POST') {
    const auth = authFromReq(req);
    if (auth) {
      store.audit({ actorId: auth.user.id, action: 'auth.logout', targetUserId: auth.user.id, ip: clientIp(req) });
      store.deleteSession(sessionToken(req));
    }
    clearSessionCookie(res);
    return sendJson(res, 200, { ok: true });
  }
  return sendJson(res, 404, { ok: false, error: '未知认证接口' });
}

async function withAudit(actorId, action, targetUser, fn, meta = {}) {
  try {
    const result = await fn();
    store.audit({
      actorId,
      action,
      targetUserId: targetUser && targetUser.id || meta.targetUserId || null,
      targetType: meta.targetType || (targetUser ? 'user' : null),
      targetId: meta.targetId || null,
      details: meta.details || {},
      ip: meta.ip || null
    });
    return result;
  } catch (err) {
    store.audit({
      actorId,
      action: action + '.failed',
      targetUserId: targetUser && targetUser.id || meta.targetUserId || null,
      targetType: meta.targetType || null,
      targetId: meta.targetId || null,
      details: { error: String(err.message || err), ...(meta.details || {}) },
      ip: meta.ip || null
    });
    throw err;
  }
}

async function userDataSnapshot(user) {
  const dir = dataDirFor(user);
  const db = await readJson(path.join(dir, 'db.json'), { batches: [] });
  const students = await readJson(path.join(dir, 'students.json'), { students: [] });
  const rosters = await readJson(path.join(dir, 'rosters.json'), { classes: [] });
  const workspace = await readJson(path.join(dir, 'workspace.json'), {});
  return {
    user: publicUser(user),
    database: db,
    students,
    rosters,
    workspace,
    files: await directoryStats(dir)
  };
}

async function handleAdminApi(req, res, pathname, url, auth) {
  if (url.searchParams.get('_csrf') === '__never__') { /* keep query parser referenced */ }
  if (auth.user.role !== ROLE_ADMIN) return sendJson(res, 403, { ok: false, error: '需要平台管理员权限' });

  if (pathname === '/api/admin/overview' && req.method === 'GET') {
    const users = store.listUsers();
    let students = 0;
    let batches = 0;
    let files = 0;
    let bytes = 0;
    for (const user of users) {
      const s = await userSummary(user);
      students += s.stats.students;
      batches += s.stats.batches;
      files += s.stats.files;
      bytes += s.stats.bytes;
    }
    return sendJson(res, 200, {
      ok: true,
      counts: {
        users: users.filter((u) => !u.deleted_at).length,
        admins: users.filter((u) => u.role === ROLE_ADMIN && !u.deleted_at).length,
        teachers: users.filter((u) => u.role === ROLE_TEACHER && !u.deleted_at).length,
        students,
        batches,
        files,
        bytes
      },
      workers: [...workers.keys()]
    });
  }

  if (pathname === '/api/admin/users' && req.method === 'GET') {
    const users = store.listUsers();
    const rows = [];
    for (const user of users) rows.push(await userSummary(user));
    return sendJson(res, 200, { ok: true, users: rows });
  }

  if (pathname === '/api/admin/user' && req.method === 'GET') {
    const user = store.getUserById(url.searchParams.get('id'));
    if (!user) return sendJson(res, 404, { ok: false, error: '用户不存在' });
    const snapshot = await withAudit(auth.user.id, 'admin.user.view_data', user, async () => userDataSnapshot(user), {
      ip: clientIp(req)
    });
    return sendJson(res, 200, { ok: true, data: snapshot });
  }

  const body = req.method === 'POST' ? await readBody(req) : {};

  if (pathname === '/api/admin/user/create' && req.method === 'POST') {
    const user = await withAudit(auth.user.id, 'admin.user.create', null, async () => {
      const created = store.createUser({
        username: body.username,
        displayName: body.displayName,
        password: body.password,
        role: body.role
      });
      await fsp.mkdir(dataDirFor(created), { recursive: true });
      return created;
    }, { ip: clientIp(req), details: { username: body.username, role: body.role } });
    return sendJson(res, 200, { ok: true, user: publicUser(user) });
  }

  if (pathname === '/api/admin/user/update' && req.method === 'POST') {
    const target = store.getUserById(body.id);
    if (!target) return sendJson(res, 404, { ok: false, error: '用户不存在' });
    const user = await withAudit(auth.user.id, 'admin.user.update', target, async () => {
      return store.updateUser(target.id, {
        displayName: body.displayName,
        role: body.role,
        status: body.status
      });
    }, { ip: clientIp(req), details: { displayName: body.displayName, role: body.role, status: body.status } });
    if (user.status !== 'active') stopWorker(user.id);
    return sendJson(res, 200, { ok: true, user: publicUser(user) });
  }

  if (pathname === '/api/admin/user/reset-password' && req.method === 'POST') {
    const target = store.getUserById(body.id);
    if (!target) return sendJson(res, 404, { ok: false, error: '用户不存在' });
    await withAudit(auth.user.id, 'admin.user.reset_password', target, async () => {
      store.resetPassword(target.id, body.password);
      stopWorker(target.id);
    }, { ip: clientIp(req) });
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/admin/user/enter' && req.method === 'POST') {
    const target = store.getUserById(body.id);
    if (!target || target.deleted_at || target.status !== 'active') {
      return sendJson(res, 404, { ok: false, error: '用户不可进入' });
    }
    await withAudit(auth.user.id, 'admin.user.enter_workspace', target, async () => null, {
      ip: clientIp(req)
    });
    const targetSession = store.createSession(target.id);
    setSessionCookie(res, targetSession.token, COOKIE_MAX_AGE);
    return sendJson(res, 200, { ok: true, user: publicUser(target) });
  }

  if (pathname === '/api/admin/user/delete' && req.method === 'POST') {
    const target = store.getUserById(body.id);
    if (!target) return sendJson(res, 404, { ok: false, error: '用户不存在' });
    const user = await withAudit(auth.user.id, 'admin.user.delete', target, async () => {
      stopWorker(target.id);
      return store.softDeleteUser(target.id);
    }, { ip: clientIp(req) });
    return sendJson(res, 200, { ok: true, user: publicUser(user) });
  }

  if (pathname === '/api/admin/user/restore' && req.method === 'POST') {
    const target = store.getUserById(body.id);
    if (!target) return sendJson(res, 404, { ok: false, error: '用户不存在' });
    const user = await withAudit(auth.user.id, 'admin.user.restore', target, async () => store.restoreUser(target.id), {
      ip: clientIp(req)
    });
    return sendJson(res, 200, { ok: true, user: publicUser(user) });
  }

  if (pathname === '/api/admin/audit' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, logs: store.listAudit(url.searchParams.get('limit')) });
  }

  if (pathname === '/api/admin/backup' && req.method === 'POST') {
    const dir = path.join(BACKUP_ROOT, 'platform-' + stamp());
    await withAudit(auth.user.id, 'admin.backup.create', null, async () => {
      await fsp.mkdir(dir, { recursive: true });
      try { await fsp.chmod(dir, 0o700); } catch (_) { /* Windows */ }
      store.backupTo(path.join(dir, 'platform.db'));
      masterKey();
      await fsp.copyFile(MASTER_KEY_FILE, path.join(dir, '.master.key'));
      try { await fsp.chmod(path.join(dir, '.master.key'), 0o600); } catch (_) { /* Windows */ }
      await fsp.cp(USERS_DIR, path.join(dir, 'users'), { recursive: true, force: false, errorOnExist: false });
    }, { ip: clientIp(req), details: { path: dir } });
    return sendJson(res, 200, { ok: true, path: dir });
  }

  return sendJson(res, 404, { ok: false, error: '未知管理员接口' });
}

function requiresCsrf(req, pathname) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return false;
  return !['/api/auth/login', '/api/auth/bootstrap'].includes(pathname);
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const host = String(req.headers.host || '').toLowerCase();
  if (host !== HOST + ':' + PORT && host !== 'localhost:' + PORT) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('forbidden');
    return;
  }
  const url = new URL(req.url || '/', 'http://' + HOST + ':' + PORT);
  const pathname = url.pathname;
  try {
    if (pathname.startsWith('/api/auth/')) return await handleAuthApi(req, res, pathname);
    if (pathname === '/favicon.ico') {
      res.writeHead(204, { 'Cache-Control': 'public, max-age=86400' });
      return res.end();
    }

    const auth = authFromReq(req);
    if (requiresCsrf(req, pathname)) {
      if (!auth || req.headers['x-dianmo-csrf'] !== auth.csrf) {
        return sendJson(res, 403, { ok: false, error: 'CSRF 校验失败，请刷新页面后重试' });
      }
    }

    if (pathname.startsWith('/api/admin/')) {
      if (!auth) return sendJson(res, 401, { ok: false, error: '未登录' });
      return await handleAdminApi(req, res, pathname, url, auth);
    }

    if (pathname === '/login' || pathname === '/login.html') return await servePublicFile(res, 'login.html');
    if (pathname === '/login.js') return await servePublicFile(res, 'login.js');
    if (pathname === '/login.css') return await servePublicFile(res, 'login.css');
    if (pathname === '/auth-client.js') return await servePublicFile(res, 'auth-client.js');
    if (pathname === '/styles.css') return await servePublicFile(res, 'styles.css');
    if (pathname === '/admin' || pathname === '/admin.html') {
      if (!auth) {
        res.writeHead(302, { Location: '/login?next=admin' });
        return res.end();
      }
      if (auth.user.role !== ROLE_ADMIN) return sendJson(res, 403, { ok: false, error: '需要平台管理员权限' });
      return await servePublicFile(res, 'admin.html');
    }
    if (pathname === '/admin.js') {
      if (!auth || auth.user.role !== ROLE_ADMIN) return sendJson(res, 403, { ok: false, error: '需要平台管理员权限' });
      return await servePublicFile(res, 'admin.js');
    }
    if (pathname === '/admin.css') return await servePublicFile(res, 'admin.css');

    if (!auth) {
      if (pathname === '/') {
        res.writeHead(302, { Location: '/login' });
        return res.end();
      }
      return sendJson(res, 401, { ok: false, error: '未登录' });
    }
    if (auth.user.role === ROLE_ADMIN && pathname === '/') {
      res.writeHead(302, { Location: '/admin' });
      return res.end();
    }
    return await proxyToWorker(req, res, auth.user);
  } catch (err) {
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: String(err.message || err) });
    else res.end();
  }
});

function openBrowser(url) {
  const { exec } = require('child_process');
  const cmd = process.platform === 'darwin' ? 'open "' + url + '"'
    : process.platform === 'win32' ? 'start "" "' + url + '"'
      : 'xdg-open "' + url + '"';
  exec(cmd, () => {});
}

server.listen(PORT, HOST, () => {
  PORT = server.address().port;
  console.log('\n  点墨平台服务已启动');
  console.log('  访问地址：http://' + HOST + ':' + PORT);
  console.log('  数据目录：' + DATA_ROOT);
  console.log(store.hasAdmin()
    ? '  使用平台账户登录\n'
    : '  首次使用请在浏览器创建平台管理员账户\n');
  if (process.argv.indexOf('--no-open') === -1) openBrowser('http://' + HOST + ':' + PORT);
});

function shutdown() {
  for (const id of [...workers.keys()]) stopWorker(id);
  try { store.close(); } catch (_) { /* ignore */ }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
