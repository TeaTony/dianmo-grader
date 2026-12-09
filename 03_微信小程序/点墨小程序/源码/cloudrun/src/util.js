'use strict';

const crypto = require('crypto');

function uid(prefix = '') {
  return prefix + crypto.randomUUID().replace(/-/g, '').slice(0, 20);
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readJsonBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('请求内容过大'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (_) {
        reject(Object.assign(new Error('请求 JSON 格式不正确'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function cleanText(value, max = 1000) {
  return String(value === undefined || value === null ? '' : value).trim().slice(0, max);
}

function stringArray(value, maxItems = 20, maxLength = 500) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => cleanText(item, maxLength))
    .filter(Boolean)
    .slice(0, maxItems);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function safeFileBase(value, fallback = '点墨成绩表') {
  const text = cleanText(value, 80).replace(/[\\/:*?"<>|]/g, '_');
  return text || fallback;
}

module.exports = {
  uid,
  sha256,
  sendJson,
  readJsonBody,
  cleanText,
  stringArray,
  sleep,
  safeFileBase
};
