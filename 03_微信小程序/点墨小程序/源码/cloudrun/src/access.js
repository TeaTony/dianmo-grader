'use strict';

/* 口令加入：环境变量配置口令（多个用逗号/空格分隔），老师在小程序首页输口令＋名字
   自动加入名单，名单落库（文件模式 access.json / 线上 MySQL dianmo_access）。
   口令本身只在环境变量，不进代码与数据库。 */

const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const { sha256, cleanText, uid } = require('./util');

/* ---------- 口令 ---------- */

function normalizeAccessCode(value) {
  return String(value || '').trim().toUpperCase().replace(/[\s-]+/g, '');
}

function accessCodesFromEnv() {
  const raw = process.env.DIANMO_ACCESS_CODES || process.env.DIANMO_ACCESS_CODE || '';
  const seen = new Set();
  const codes = [];
  for (const item of String(raw).split(/[\s,，;；]+/)) {
    const code = normalizeAccessCode(item);
    if (!code) continue;
    if (!/^[A-Z0-9]{4,32}$/.test(code)) continue;
    if (seen.has(code)) continue;
    seen.add(code);
    codes.push(code);
  }
  return codes;
}

function codesMatch(input, valid) {
  return input.length === valid.length &&
    crypto.timingSafeEqual(Buffer.from(input), Buffer.from(valid));
}

/* ---------- 限流（每 openid 15 分钟 8 次失败） ---------- */

const joinAttempts = new Map();
const JOIN_WINDOW_MS = 15 * 60 * 1000;
const JOIN_MAX_FAILS = 8;

function joinBlocked(key) {
  const item = joinAttempts.get(key);
  if (!item) return false;
  if (Date.now() > item.resetAt) {
    joinAttempts.delete(key);
    return false;
  }
  return item.count >= JOIN_MAX_FAILS;
}

function joinFailed(key) {
  const now = Date.now();
  const item = joinAttempts.get(key);
  if (!item || now > item.resetAt) {
    joinAttempts.set(key, { count: 1, resetAt: now + JOIN_WINDOW_MS });
  } else {
    item.count++;
  }
}

function joinClear(key) {
  joinAttempts.delete(key);
}

// MARKER-STORES

/* ---------- 名单存储 ---------- */

class FileAccessStore {
  constructor(baseDir) {
    this.dir = baseDir;
    this.file = path.join(baseDir, 'access.json');
    this.lock = Promise.resolve();
  }

  async init() {
    await fs.mkdir(this.dir, { recursive: true });
  }

  /* 每次操作都重读文件：名单可能被别的进程（或控制台手工）改动 */
  async loadAll() {
    try {
      const parsed = JSON.parse(await fs.readFile(this.file, 'utf8'));
      return {
        users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
        applications: parsed.applications && typeof parsed.applications === 'object' ? parsed.applications : {}
      };
    } catch (_) {
      return { users: {}, applications: {} };
    }
  }

  async saveDoc(doc) {
    const payload = JSON.stringify({ version: 1, users: doc.users, applications: doc.applications }, null, 2);
    const temp = `${this.file}.tmp-${process.pid}-${Date.now()}`;
    await fs.writeFile(temp, payload, 'utf8');
    await fs.rename(temp, this.file);
  }

  async isAllowed(openid) {
    const doc = await this.loadAll();
    return !!doc.users[openid];
  }

  async join(record) {
    const release = await this.acquire();
    try {
      const doc = await this.loadAll();
      const existing = doc.users[record.openid];
      const already = !!existing;
      doc.users[record.openid] = {
        ownerKey: record.ownerKey,
        displayName: record.displayName,
        codeHash: record.codeHash,
        joinedAt: existing ? existing.joinedAt : new Date().toISOString()
      };
      await this.saveDoc(doc);
      return { already };
    } finally {
      release();
    }
  }

  async remove(openid) {
    const release = await this.acquire();
    try {
      const doc = await this.loadAll();
      if (!doc.users[openid]) return false;
      delete doc.users[openid];
      await this.saveDoc(doc);
      return true;
    } finally {
      release();
    }
  }

  async list() {
    const doc = await this.loadAll();
    return Object.entries(doc.users).map(([openid, record]) => ({ openid, ...record }));
  }

  async createApplication(record) {
    const release = await this.acquire();
    try {
      const doc = await this.loadAll();
      const existingPending = Object.values(doc.applications)
        .find((item) => item.openid === record.openid && item.status === 'pending');
      if (existingPending) {
        return { created: false, application: existingPending };
      }
      doc.applications[record.id] = {
        id: record.id,
        openid: record.openid,
        displayName: record.displayName,
        status: 'pending',
        createdAt: new Date().toISOString(),
        decidedAt: null
      };
      await this.saveDoc(doc);
      return { created: true, application: doc.applications[record.id] };
    } finally {
      release();
    }
  }

  async latestApplicationFor(openid) {
    const doc = await this.loadAll();
    const items = Object.values(doc.applications)
      .filter((item) => item.openid === openid)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return items[0] || null;
  }

  async listApplications(limit) {
    const doc = await this.loadAll();
    return Object.entries(doc.applications)
      .map(([id, item]) => ({ id, ...item }))
      .sort((a, b) =>
        (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1) ||
        String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, Math.max(1, Number(limit) || 50));
  }

  async countPendingApplications() {
    const doc = await this.loadAll();
    return Object.values(doc.applications).filter((item) => item.status === 'pending').length;
  }

  async decideApplication(id, status) {
    const release = await this.acquire();
    try {
      const doc = await this.loadAll();
      const item = doc.applications[id];
      if (!item || item.status !== 'pending') return null;
      item.status = status;
      item.decidedAt = new Date().toISOString();
      await this.saveDoc(doc);
      return item;
    } finally {
      release();
    }
  }

  acquire() {
    const previous = this.lock;
    let release;
    this.lock = new Promise((resolve) => { release = resolve; });
    return (async () => {
      await previous;
      return release;
    })();
  }
}

// MARKER-MYSQL

class MysqlAccessStore {
  constructor(config) {
    this.config = config;
    this.pool = null;
  }

  async init() {
    let mysql;
    try {
      mysql = require('mysql2/promise');
    } catch (_) {
      throw new Error('已配置 MySQL，但依赖 mysql2 未安装');
    }
    this.pool = mysql.createPool({
      host: this.config.host,
      port: this.config.port,
      user: this.config.user,
      password: this.config.password,
      database: this.config.database,
      waitForConnections: true,
      connectionLimit: 2,
      enableKeepAlive: true,
      charset: 'utf8mb4'
    });
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS dianmo_access (
        openid VARCHAR(128) NOT NULL PRIMARY KEY,
        owner_key CHAR(64) NOT NULL,
        display_name VARCHAR(60) NOT NULL DEFAULT '',
        code_hash CHAR(64) NOT NULL DEFAULT '',
        joined_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await this.pool.query('CREATE TABLE IF NOT EXISTS dianmo_access_applications (id VARCHAR(40) NOT NULL PRIMARY KEY, openid VARCHAR(128) NOT NULL, display_name VARCHAR(60) NOT NULL DEFAULT \'\', status VARCHAR(16) NOT NULL DEFAULT \'pending\', created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, decided_at TIMESTAMP NULL, KEY idx_app_status (status), KEY idx_app_openid (openid)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
  }

  async isAllowed(openid) {
    const [rows] = await this.pool.execute(
      'SELECT 1 FROM dianmo_access WHERE openid = ? LIMIT 1',
      [openid]
    );
    return rows.length > 0;
  }

  async join(record) {
    const [rows] = await this.pool.execute(
      'SELECT openid FROM dianmo_access WHERE openid = ? LIMIT 1',
      [record.openid]
    );
    const already = rows.length > 0;
    await this.pool.execute(`
      INSERT INTO dianmo_access (openid, owner_key, display_name, code_hash)
      VALUES (?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE display_name = VALUES(display_name), code_hash = VALUES(code_hash)
    `, [record.openid, record.ownerKey, record.displayName, record.codeHash]);
    return { already };
  }

  async remove(openid) {
    const [result] = await this.pool.execute(
      'DELETE FROM dianmo_access WHERE openid = ?',
      [openid]
    );
    return result.affectedRows > 0;
  }

  async list() {
    const [rows] = await this.pool.execute(
      'SELECT openid, owner_key AS ownerKey, display_name AS displayName, code_hash AS codeHash, joined_at AS joinedAt FROM dianmo_access ORDER BY joined_at'
    );
    return rows;
  }

  async createApplication(record) {
    const [rows] = await this.pool.execute(
      'SELECT id, openid, display_name AS displayName, status, created_at AS createdAt, decided_at AS decidedAt FROM dianmo_access_applications WHERE openid = ? AND status = \'pending\' LIMIT 1',
      [record.openid]
    );
    if (rows.length) {
      return { created: false, application: rows[0] };
    }
    await this.pool.execute(
      'INSERT INTO dianmo_access_applications (id, openid, display_name) VALUES (?, ?, ?)',
      [record.id, record.openid, record.displayName]
    );
    const [created] = await this.pool.execute(
      'SELECT id, openid, display_name AS displayName, status, created_at AS createdAt, decided_at AS decidedAt FROM dianmo_access_applications WHERE id = ? LIMIT 1',
      [record.id]
    );
    return { created: true, application: created[0] };
  }

  async latestApplicationFor(openid) {
    const [rows] = await this.pool.execute(
      'SELECT id, openid, display_name AS displayName, status, created_at AS createdAt, decided_at AS decidedAt FROM dianmo_access_applications WHERE openid = ? ORDER BY created_at DESC LIMIT 1',
      [openid]
    );
    return rows[0] || null;
  }

  async listApplications(limit) {
    // LIMIT 参数在 mysql2 预处理语句里有类型坑，这里用 query() 并先转数字
    const [rows] = await this.pool.query(
      'SELECT id, display_name AS displayName, status, created_at AS createdAt, decided_at AS decidedAt FROM dianmo_access_applications ORDER BY (status = \'pending\') DESC, created_at DESC LIMIT ?',
      [Math.max(1, Math.min(200, Number(limit) || 50))]
    );
    return rows;
  }

  async countPendingApplications() {
    const [rows] = await this.pool.execute(
      'SELECT COUNT(*) AS n FROM dianmo_access_applications WHERE status = \'pending\''
    );
    return Number(rows[0] && rows[0].n) || 0;
  }

  async decideApplication(id, status) {
    const [result] = await this.pool.execute(
      'UPDATE dianmo_access_applications SET status = ?, decided_at = CURRENT_TIMESTAMP WHERE id = ? AND status = \'pending\'',
      [status, id]
    );
    if (!result.affectedRows) return null;
    const [rows] = await this.pool.execute(
      'SELECT id, openid, display_name AS displayName, status, created_at AS createdAt, decided_at AS decidedAt FROM dianmo_access_applications WHERE id = ? LIMIT 1',
      [id]
    );
    return rows[0] || null;
  }
}

// MARKER-FACTORY

function parseMysqlAddress(value) {
  const text = String(value || '').trim();
  if (!text) return { host: '', port: 3306 };
  const idx = text.indexOf(':');
  if (idx === -1) return { host: text, port: 3306 };
  const rest = text.slice(idx + 1);
  if (!/^\d+$/.test(rest)) return { host: text, port: 3306 };
  return { host: text.slice(0, idx), port: Number(rest) };
}

async function createAccessStore() {
  if (process.env.MYSQL_ADDRESS) {
    const address = parseMysqlAddress(process.env.MYSQL_ADDRESS);
    const store = new MysqlAccessStore({
      host: address.host,
      port: address.port,
      user: process.env.MYSQL_USERNAME || process.env.MYSQL_USER || '',
      password: process.env.MYSQL_PASSWORD || '',
      database: process.env.DIANMO_MYSQL_DATABASE || 'dianmo'
    });
    await store.init();
    return store;
  }
  const baseDir = process.env.DIANMO_STORE_DIR || path.join(process.cwd(), 'data');
  const store = new FileAccessStore(baseDir);
  await store.init();
  return store;
}

/* ---------- 加入流程 ---------- */

async function handleAccessJoin({ access, openid, body }) {
  if (!openid) {
    return { status: 401, payload: { ok: false, error: '未取得微信身份，请从小程序内重新进入' } };
  }
  const key = 'join|' + openid;
  if (joinBlocked(key)) {
    return { status: 429, payload: { ok: false, error: '尝试次数过多，请 15 分钟后再试' } };
  }
  const rawName = String((body && body.displayName) || '').trim();
  const displayName = cleanText(rawName, 20);
  const code = normalizeAccessCode(body && body.code);
  if (!code) {
    return { status: 400, payload: { ok: false, error: '请输入口令' } };
  }
  if (!rawName) {
    return { status: 400, payload: { ok: false, error: '请填写名字' } };
  }
  if (rawName.length > 20) {
    return { status: 400, payload: { ok: false, error: '名字请控制在 20 字以内' } };
  }
  const codes = accessCodesFromEnv();
  if (!codes.length) {
    return { status: 400, payload: { ok: false, error: '口令未配置，请联系管理员' } };
  }
  const matched = codes.some((valid) => codesMatch(code, valid));
  if (!matched) {
    joinFailed(key);
    console.log('[dianmo-access] join-failed', {
      name: displayName,
      at: new Date().toISOString()
    });
    return { status: 400, payload: { ok: false, error: '口令不正确' } };
  }
  joinClear(key);
  const record = await access.join({
    openid,
    ownerKey: sha256(openid),
    displayName,
    codeHash: sha256(code)
  });
  console.log('[dianmo-access] joined', {
    name: displayName,
    again: record.already,
    at: new Date().toISOString()
  });
  return {
    status: 200,
    payload: { ok: true, joined: true, already: record.already, displayName }
  };
}

/* ---------- 申请开通 ---------- */

// 管理员圈定：环境变量逗号分隔 openid；DIANMO_ALLOW_ALL 为联调便利同样视为管理员
function adminOpenids() {
  return new Set(
    String(process.env.DIANMO_ADMIN_OPENIDS || '')
      .split(/[\s,，;；]+/)
      .map((item) => item.trim())
      .filter(Boolean)
  );
}

function isAdminOpenid(openid) {
  return adminOpenids().has(String(openid || '')) || process.env.DIANMO_ALLOW_ALL === '1';
}

function publicApplication(item) {
  if (!item) return null;
  return {
    id: item.id,
    displayName: item.displayName,
    status: item.status,
    createdAt: item.createdAt,
    decidedAt: item.decidedAt
  };
}

const APPLY_WINDOW_MS = 15 * 60 * 1000;
const APPLY_MAX = 5;
const applyAttempts = new Map();

function applyBlocked(key) {
  const item = applyAttempts.get(key);
  if (!item) return false;
  if (Date.now() > item.resetAt) {
    applyAttempts.delete(key);
    return false;
  }
  return item.count >= APPLY_MAX;
}

function applyFailed(key) {
  const now = Date.now();
  const item = applyAttempts.get(key);
  if (!item || now > item.resetAt) {
    applyAttempts.set(key, { count: 1, resetAt: now + APPLY_WINDOW_MS });
  } else {
    item.count++;
  }
}

async function handleAccessApply({ access, openid, body }) {
  if (!openid) {
    return { status: 401, payload: { ok: false, error: '未取得微信身份，请从小程序内重新进入' } };
  }
  const key = 'apply|' + openid;
  if (applyBlocked(key)) {
    return { status: 429, payload: { ok: false, error: '尝试次数过多，请 15 分钟后再试' } };
  }
  const rawName = String((body && body.displayName) || '').trim();
  if (!rawName) {
    return { status: 400, payload: { ok: false, error: '请填写名字' } };
  }
  if (rawName.length > 20) {
    return { status: 400, payload: { ok: false, error: '名字请控制在 20 字以内' } };
  }
  const result = await access.createApplication({
    id: uid('app'),
    openid,
    displayName: cleanText(rawName, 20)
  });
  applyFailed(key);
  if (!result.created) {
    return {
      status: 200,
      payload: { ok: true, already: true, application: publicApplication(result.application) }
    };
  }
  console.log('[dianmo-access] applied', { name: rawName, at: new Date().toISOString() });
  return {
    status: 200,
    payload: { ok: true, created: true, application: publicApplication(result.application) }
  };
}

module.exports = {
  createAccessStore,
  handleAccessJoin,
  handleAccessApply,
  isAdminOpenid,
  publicApplication,
  normalizeAccessCode,
  accessCodesFromEnv
};
