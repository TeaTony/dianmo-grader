'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pages = [];
let app;
let batchDetailPage;

global.wx = {
  cloud: {
    init() {},
    getTempFileURL() {},
    uploadFile() {},
    callContainer() {}
  },
  getFileSystemManager() {},
  env: { USER_DATA_PATH: '/tmp' }
};
global.App = (definition) => { app = definition; };
global.getApp = () => app;
global.Page = (definition) => { pages.push(definition); };

test('小程序脚本可以加载并注册四个页面', () => {
  require('../miniprogram/app');
  assert.ok(app);
  require('../miniprogram/pages/index/index');
  require('../miniprogram/pages/batch-create/batch-create');
  require('../miniprogram/pages/batch-detail/batch-detail');
  batchDetailPage = pages[2];
  require('../miniprogram/pages/essay-detail/essay-detail');
  assert.equal(pages.length, 4);
});

test('上传作文登记时同时回传 cloudPath', async () => {
  const cloudPath = 'dianmo/users/test/essay/b_test/upload.jpg';
  const fileId = `cloud://test-env.bucket/${cloudPath}`;
  const calls = [];
  const originalCall = app.call;
  const originalConfigured = app.globalData.configured;
  app.globalData.configured = true;
  app.call = async (route, options) => {
    calls.push({ route, data: options && options.data });
    if (route === '/api/upload/ticket') return { ok: true, path: cloudPath };
    if (route === '/api/essay/register') return { ok: true, essay: { id: 'e_test' } };
    if (route.startsWith('/api/batch/get')) {
      return {
        ok: true,
        batch: { id: 'b_test', title: '测试', points: [], essays: [], gradeJob: { state: 'idle' } }
      };
    }
    throw new Error(`未模拟接口：${route}`);
  };

  const canvas = {
    getContext() {
      return { fillRect() {}, drawImage() {} };
    },
    createImage() {
      const image = {};
      Object.defineProperty(image, 'src', {
        set() {
          setTimeout(() => image.onload(), 0);
        }
      });
      return image;
    }
  };
  const selectorQuery = {
    in() { return this; },
    select() { return this; },
    fields() { return this; },
    exec(callback) { callback([{ node: canvas }]); }
  };
  global.wx.chooseMedia = async () => ({
    tempFiles: [{ tempFilePath: '/tmp/original.jpg' }]
  });
  global.wx.getImageInfo = ({ success }) => success({ width: 1000, height: 1400 });
  global.wx.createSelectorQuery = () => selectorQuery;
  global.wx.canvasToTempFilePath = ({ success }) => success({ tempFilePath: '/tmp/cropped.jpg' });
  global.wx.cloud.uploadFile = ({ success }) => success({ fileID: fileId });
  global.wx.cloud.getTempFileURL = async () => ({
    fileList: [{ status: 0, fileID: fileId, tempFileURL: 'https://example.myqcloud.com/upload.jpg' }]
  });
  global.wx.showToast = () => {};

  const page = Object.assign({}, batchDetailPage, {
    data: { id: 'b_test', uploading: false },
    setData(patch) {
      Object.assign(this.data, patch);
    }
  });

  try {
    await page.chooseEssays();
  } finally {
    app.call = originalCall;
    app.globalData.configured = originalConfigured;
  }

  const register = calls.find((item) => item.route === '/api/essay/register');
  assert.ok(register, '应当调用作文登记接口');
  assert.equal(register.data.fileId, fileId);
  assert.equal(register.data.cloudPath, cloudPath);
});

test('WXML 标签成对闭合', () => {
  const pageRoot = path.join(root, 'miniprogram', 'pages');
  fs.readdirSync(pageRoot).forEach((page) => {
    const file = path.join(pageRoot, page, `${page}.wxml`);
    const source = fs.readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const stack = [];
    for (const match of source.matchAll(/<\/?([a-z][a-z0-9-]*)(?:\s[^<>]*?)?\s*\/?>/gi)) {
      const full = match[0];
      const tag = match[1].toLowerCase();
      if (full.startsWith('</')) {
        const open = stack.pop();
        assert.equal(open, tag, `${file} 的 </${tag}> 与 <${open}> 不匹配`);
      } else if (!full.endsWith('/>')) {
        stack.push(tag);
      }
    }
    assert.deepEqual(stack, [], `${file} 仍有未闭合标签：${stack.join(', ')}`);
  });
});
