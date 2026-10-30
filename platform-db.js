'use strict';

const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ROLE_ADMIN = 'platform_admin';
const ROLE_TEACHER = 'teacher';

function nowIso() {
  return new Date().toISOString();
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64, {
    N: 32768,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024
  }).toString('hex');
}

function normalizeUsername(username) {
  return String(username || '').trim().toLowerCase();
}

function validateUsername(username) {
  return /^[a-z0-9_.-]{3,32}$/.test(username);
}

function validatePassword(password) {
  return typeof password === 'string' && password.length >= 8 && password.length <= 128;
}

class PlatformDB {
  constructor(file) {
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode=WAL');
    this.db.exec('PRAGMA foreign_keys=ON');
    this.migrate();
  }

  migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        role TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        data_dir TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_login_at TEXT,
        deleted_at TEXT
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        csrf_token TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
      CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        actor_id TEXT,
        action TEXT NOT NULL,
        target_user_id TEXT,
        target_type TEXT,
        target_id TEXT,
        details_json TEXT NOT NULL DEFAULT '{}',
        ip TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_logs(actor_id);
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
  }

  close() {
    this.db.close();
  }

  backupTo(file) {
    this.db.prepare('VACUUM INTO ?').run(String(file));
  }

  hasAdmin() {
    return !!this.db.prepare(
      "SELECT id FROM users WHERE role=? AND deleted_at IS NULL LIMIT 1"
    ).get(ROLE_ADMIN);
  }

  countAdmins() {
    return Number(this.db.prepare(
      "SELECT COUNT(*) AS n FROM users WHERE role=? AND status='active' AND deleted_at IS NULL"
    ).get(ROLE_ADMIN).n || 0);
  }

  createUser(input) {
    const username = normalizeUsername(input.username);
    const displayName = String(input.displayName || '').trim();
    const password = String(input.password || '');
    const role = input.role === ROLE_ADMIN ? ROLE_ADMIN : ROLE_TEACHER;
    if (!validateUsername(username)) throw new Error('用户名需为 3–32 位字母、数字、点、下划线或短横线');
    if (!validatePassword(password)) throw new Error('密码需为 8–128 位');
    if (!displayName) throw new Error('显示名称不能为空');
    if (this.getUserByUsername(username)) throw new Error('用户名已存在');

    const id = crypto.randomUUID();
    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = hashPassword(password, salt);
    const dirName = input.dataDir || ('u_' + id);
    const at = nowIso();
    this.db.prepare(`
      INSERT INTO users
      (id, username, display_name, password_hash, password_salt, role, status, data_dir, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
    `).run(id, username, displayName, passwordHash, salt, role, dirName, at, at);
    return this.getUserById(id);
  }

  createUsersAtomically(inputs) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const users = inputs.map((input) => this.createUser(input));
      this.db.exec('COMMIT');
      return users;
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch (_) { /* ignore */ }
      throw err;
    }
  }

  getUserById(id) {
    return this.db.prepare('SELECT * FROM users WHERE id=?').get(String(id || '')) || null;
  }

  getUserByUsername(username) {
    return this.db.prepare('SELECT * FROM users WHERE username=?').get(normalizeUsername(username)) || null;
  }

  listUsers() {
    return this.db.prepare(`
      SELECT id, username, display_name, role, status, data_dir, created_at, updated_at,
             last_login_at, deleted_at
      FROM users
      ORDER BY deleted_at IS NOT NULL, created_at
    `).all();
  }

  updateUser(id, patch) {
    const user = this.getUserById(id);
    if (!user) throw new Error('用户不存在');
    const displayName = patch.displayName === undefined ? user.display_name : String(patch.displayName).trim();
    const role = patch.role === undefined ? user.role : (patch.role === ROLE_ADMIN ? ROLE_ADMIN : ROLE_TEACHER);
    const status = patch.status === undefined ? user.status : (patch.status === 'disabled' ? 'disabled' : 'active');
    if (!displayName) throw new Error('显示名称不能为空');
    if (user.role === ROLE_ADMIN && (role !== ROLE_ADMIN || status !== 'active') && this.countAdmins() <= 1) {
      throw new Error('不能禁用或降级最后一个平台管理员');
    }
    this.db.prepare(`
      UPDATE users SET display_name=?, role=?, status=?, updated_at=?
      WHERE id=?
    `).run(displayName, role, status, nowIso(), user.id);
    if (status === 'disabled') this.deleteUserSessions(user.id);
    return this.getUserById(user.id);
  }

  verifyPassword(username, password) {
    if (typeof password !== 'string' || password.length < 1 || password.length > 128) return null;
    const user = this.getUserByUsername(username);
    if (!user || user.deleted_at || user.status !== 'active') return null;
    const actual = Buffer.from(hashPassword(password, user.password_salt), 'hex');
    const expected = Buffer.from(user.password_hash, 'hex');
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
    return user;
  }

  resetPassword(id, password) {
    if (!validatePassword(password)) throw new Error('密码需为 8–128 位');
    const user = this.getUserById(id);
    if (!user || user.deleted_at) throw new Error('用户不存在');
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashPassword(password, salt);
    this.db.prepare(`
      UPDATE users SET password_hash=?, password_salt=?, updated_at=? WHERE id=?
    `).run(hash, salt, nowIso(), user.id);
    this.deleteUserSessions(user.id);
    return true;
  }

  softDeleteUser(id) {
    const user = this.getUserById(id);
    if (!user) throw new Error('用户不存在');
    if (user.role === ROLE_ADMIN && this.countAdmins() <= 1) {
      throw new Error('不能删除最后一个平台管理员');
    }
    const at = nowIso();
    this.db.prepare('UPDATE users SET deleted_at=?, status=?, updated_at=? WHERE id=?')
      .run(at, 'disabled', at, id);
    this.deleteUserSessions(id);
    return this.getUserById(id);
  }

  restoreUser(id) {
    const user = this.getUserById(id);
    if (!user) throw new Error('用户不存在');
    this.db.prepare('UPDATE users SET deleted_at=NULL, status=?, updated_at=? WHERE id=?')
      .run('active', nowIso(), id);
    return this.getUserById(id);
  }

  markLogin(id) {
    this.db.prepare('UPDATE users SET last_login_at=?, updated_at=? WHERE id=?')
      .run(nowIso(), nowIso(), id);
  }

  createSession(userId) {
    const user = this.getUserById(userId);
    if (!user || user.deleted_at || user.status !== 'active') throw new Error('账户不可登录');
    const token = crypto.randomBytes(32).toString('base64url');
    const csrf = crypto.randomBytes(24).toString('base64url');
    const at = nowIso();
    const expires = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    this.db.prepare(`
      INSERT INTO sessions(token_hash, user_id, csrf_token, created_at, expires_at, last_seen_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(hashToken(token), user.id, csrf, at, expires, at);
    return { token, csrf, expires, user };
  }

  getSession(token) {
    if (!token) return null;
    const row = this.db.prepare(`
      SELECT s.token_hash, s.csrf_token, s.expires_at, u.*
      FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.token_hash=? AND s.expires_at>?
        AND u.deleted_at IS NULL AND u.status='active'
      LIMIT 1
    `).get(hashToken(token), nowIso());
    if (!row) return null;
    this.db.prepare('UPDATE sessions SET last_seen_at=? WHERE token_hash=?')
      .run(nowIso(), row.token_hash);
    return {
      tokenHash: row.token_hash,
      csrf: row.csrf_token,
      expiresAt: row.expires_at,
      user: {
        id: row.id,
        username: row.username,
        displayName: row.display_name,
        role: row.role,
        status: row.status,
        dataDir: row.data_dir,
        createdAt: row.created_at,
        lastLoginAt: row.last_login_at
      }
    };
  }

  deleteSession(token) {
    if (!token) return;
    this.db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hashToken(token));
  }

  deleteUserSessions(userId) {
    this.db.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
  }

  cleanupSessions() {
    this.db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(nowIso());
  }

  audit(entry) {
    this.db.prepare(`
      INSERT INTO audit_logs
      (actor_id, action, target_user_id, target_type, target_id, details_json, ip, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      entry.actorId || null,
      String(entry.action || 'unknown'),
      entry.targetUserId || null,
      entry.targetType || null,
      entry.targetId || null,
      JSON.stringify(entry.details || {}),
      entry.ip || null,
      nowIso()
    );
  }

  listAudit(limit) {
    const n = Math.max(1, Math.min(500, Number(limit) || 100));
    return this.db.prepare(`
      SELECT a.*, u.display_name AS actor_name, u.username AS actor_username
      FROM audit_logs a
      LEFT JOIN users u ON u.id=a.actor_id
      ORDER BY a.id DESC
      LIMIT ?
    `).all(n).map((row) => ({
      ...row,
      details: (() => {
        try { return JSON.parse(row.details_json || '{}'); } catch (_) { return {}; }
      })()
    }));
  }
}

module.exports = {
  PlatformDB,
  ROLE_ADMIN,
  ROLE_TEACHER,
  SESSION_TTL_MS,
  validateUsername,
  validatePassword
};
