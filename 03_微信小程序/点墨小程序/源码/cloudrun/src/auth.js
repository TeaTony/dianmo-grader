'use strict';

const { sha256 } = require('./util');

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

/* 体验版阶段不做名单门槛：能打开体验版的人就是公众平台的体验成员，
   云端只认微信注入的 openid，按 openid 隔离各人数据。 */
async function authenticate(req) {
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
  return {
    ok: true,
    authorized: true,
    openid,
    ownerKey: sha256(openid)
  };
}

module.exports = {
  authenticate
};
