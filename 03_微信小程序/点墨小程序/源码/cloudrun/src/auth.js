'use strict';

const { sha256 } = require('./util');

function allowedOpenids() {
  return new Set(
    String(process.env.DIANMO_ALLOWED_OPENIDS || '')
      .split(/[\s,，;；]+/)
      .map((item) => item.trim())
      .filter(Boolean)
  );
}

function extractOpenid(req) {
  const header = req.headers['x-wx-openid'] ||
    req.headers['x-wx-from-openid'] ||
    '';
  if (header) return String(header).trim();
  if (process.env.DIANMO_TEST_MODE === '1') {
    return String(req.headers['x-dianmo-test-openid'] || '').trim();
  }
  return '';
}

function authenticate(req) {
  const openid = extractOpenid(req);
  if (!openid) {
    return {
      ok: false,
      authorized: false,
      openid: '',
      error: '未取得微信身份，请从小程序内重新进入'
    };
  }
  const source = req.headers['x-wx-source'];
  if (process.env.DIANMO_REQUIRE_WX_SOURCE === '1' && !source) {
    return {
      ok: false,
      authorized: false,
      openid,
      error: '请求不是由微信小程序发起'
    };
  }
  const allowed = allowedOpenids();
  const allowAll = process.env.DIANMO_ALLOW_ALL === '1';
  const authorized = allowAll || allowed.has(openid);
  return {
    ok: true,
    authorized,
    openid,
    ownerKey: sha256(openid),
    error: authorized ? '' : '当前微信尚未加入点墨邀请名单'
  };
}

module.exports = {
  authenticate,
  allowedOpenids
};
