'use strict';

/* 口令加入：环境变量配置口令（多个用逗号/空格分隔），老师在小程序首页输口令＋名字
   自动加入名单，名单落库（文件模式 access.json / 线上 MySQL dianmo_access）。
   口令本身只在环境变量，不进代码与数据库。 */

const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const { sha256, cleanText } = require('./util');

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
  async load() {
    try {
      const parsed = JSON.parse(await fs.readFile(this.file, 'utf8'));
      return parsed.users && typeof parsed.users === 'object' ? parsed.users : {};
    } catch (_) {
      return {};
    }
  }

  async save(users) {
    const payload = JSON.stringify({ version: 1, users }, null, 2);
    const temp = `${this.file}.tmp-${process.pid}-${Date.now()}`;
    await fs.writeFile(temp, payload, 'utf8');
    await fs.rename(temp, this.file);
  }

  async isAllowed(openid) {
    const users = await this.load();
    return !!users[openid];
  }

  async join(record) {
    const release = await this.acquire();
    try {
      const users = await this.load();
      const existing = users[record.openid];
      const already = !!existing;
      users[record.openid] = {
        ownerKey: record.ownerKey,
        displayName: record.displayName,
        codeHash: record.codeHash,
        joinedAt: existing ? existing.joinedAt : new Date().toISOString()
      };
      await this.save(users);
      return { already };
    } finally {
      release();
    }
  }

  async remove(openid) {
    const release = await this.acquire();
    try {
      const users = await this.load();
      if (!users[openid]) return false;
      delete users[openid];
      await this.save(users);
      return true;
    } finally {
      release();
    }
  }

  async list() {
    const users = await this.load();
    return Object.entries(users).map(([openid, record]) => ({ openid, ...record }));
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

module.exports = {
  createAccessStore,
  handleAccessJoin,
  normalizeAccessCode,
  accessCodesFromEnv
};
