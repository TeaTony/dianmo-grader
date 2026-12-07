'use strict';

const fs = require('fs/promises');
const path = require('path');
const { sha256 } = require('./util');

function emptyWorkspace() {
  return {
    version: 1,
    batches: [],
    createdAt: new Date().toISOString(),
    updatedAt: ''
  };
}

function normalizeWorkspace(value) {
  const workspace = value && typeof value === 'object' ? value : {};
  return {
    version: 1,
    batches: Array.isArray(workspace.batches) ? workspace.batches : [],
    createdAt: workspace.createdAt || new Date().toISOString(),
    updatedAt: workspace.updatedAt || ''
  };
}

class FileStore {
  constructor(baseDir) {
    this.baseDir = baseDir;
    this.locks = new Map();
  }

  async init() {
    await fs.mkdir(this.baseDir, { recursive: true });
  }

  fileOf(ownerKey) {
    return path.join(this.baseDir, `${sha256(ownerKey).slice(0, 32)}.json`);
  }

  async read(ownerKey) {
    const file = this.fileOf(ownerKey);
    try {
      return normalizeWorkspace(JSON.parse(await fs.readFile(file, 'utf8')));
    } catch (error) {
      if (error.code === 'ENOENT') {
        return normalizeWorkspace(emptyWorkspace());
      }
      if (error instanceof SyntaxError) {
        throw new Error('该教师的数据文件已损坏，请从备份恢复');
      }
      throw error;
    }
  }

  async mutate(ownerKey, mutator) {
    const previous = this.locks.get(ownerKey) || Promise.resolve();
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const current = previous.then(() => gate);
    this.locks.set(ownerKey, current);
    await previous;
    try {
      const workspace = await this.read(ownerKey);
      const result = await mutator(workspace);
      workspace.updatedAt = new Date().toISOString();
      const file = this.fileOf(ownerKey);
      const temp = `${file}.tmp-${process.pid}-${Date.now()}`;
      await fs.writeFile(temp, JSON.stringify(workspace), 'utf8');
      await fs.rename(temp, file);
      return { workspace, result };
    } finally {
      release();
      if (this.locks.get(ownerKey) === current) {
        this.locks.delete(ownerKey);
      }
    }
  }
}

class MysqlStore {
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
      connectionLimit: 6,
      enableKeepAlive: true,
      charset: 'utf8mb4'
    });
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS dianmo_workspaces (
        owner_key CHAR(64) NOT NULL PRIMARY KEY,
        payload LONGTEXT NOT NULL,
        revision BIGINT NOT NULL DEFAULT 1,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  }

  async read(ownerKey) {
    const [rows] = await this.pool.execute(
      'SELECT payload FROM dianmo_workspaces WHERE owner_key = ? LIMIT 1',
      [ownerKey]
    );
    if (!rows.length) {
      return normalizeWorkspace(emptyWorkspace());
    }
    return normalizeWorkspace(JSON.parse(rows[0].payload));
  }

  async mutate(ownerKey, mutator) {
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      let workspace;
      const [rows] = await connection.execute(
        'SELECT payload FROM dianmo_workspaces WHERE owner_key = ? FOR UPDATE',
        [ownerKey]
      );
      if (rows.length) {
        workspace = normalizeWorkspace(JSON.parse(rows[0].payload));
      } else {
        workspace = normalizeWorkspace(emptyWorkspace());
      }
      const result = await mutator(workspace);
      workspace.updatedAt = new Date().toISOString();
      const payload = JSON.stringify(workspace);
      await connection.execute(`
        INSERT INTO dianmo_workspaces (owner_key, payload, revision)
        VALUES (?, ?, 1)
        ON DUPLICATE KEY UPDATE
          payload = VALUES(payload),
          revision = revision + 1
      `, [ownerKey, payload]);
      await connection.commit();
      return { workspace, result };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }
}

function parseMysqlAddress(value) {
  const text = String(value || '').trim();
  if (!text) return { host: '', port: 3306 };
  const match = /^([^:]+)(?::(\d+))?$/.exec(text);
  return match
    ? { host: match[1], port: Number(match[2] || 3306) }
    : { host: text, port: 3306 };
}

async function createStore() {
  let store;
  if (process.env.MYSQL_ADDRESS) {
    const address = parseMysqlAddress(process.env.MYSQL_ADDRESS);
    store = new MysqlStore({
      host: address.host,
      port: address.port,
      user: process.env.MYSQL_USERNAME || process.env.MYSQL_USER || '',
      password: process.env.MYSQL_PASSWORD || '',
      database: process.env.DIANMO_MYSQL_DATABASE || 'dianmo'
    });
  } else {
    const baseDir = process.env.DIANMO_STORE_DIR || path.join(process.cwd(), 'data');
    store = new FileStore(baseDir);
  }
  await store.init();
  return store;
}

module.exports = {
  createStore,
  normalizeWorkspace,
  emptyWorkspace
};
