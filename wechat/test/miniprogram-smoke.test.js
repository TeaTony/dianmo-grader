'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pages = [];
let app;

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
  require('../miniprogram/pages/essay-detail/essay-detail');
  assert.equal(pages.length, 4);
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
