'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pages = [];
let app;
let batchDetailPage;
let batchCreatePage;
let essayDetailPage;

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

test('小程序脚本可以加载并注册七个页面', () => {
  require('../miniprogram/app');
  assert.ok(app);
  require('../miniprogram/pages/index/index');
  require('../miniprogram/pages/batch-create/batch-create');
  batchCreatePage = pages[1];
  require('../miniprogram/pages/batch-detail/batch-detail');
  batchDetailPage = pages[2];
  require('../miniprogram/pages/essay-detail/essay-detail');
  essayDetailPage = pages[3];
  require('../miniprogram/pages/classes/classes');
  require('../miniprogram/pages/class-detail/class-detail');
  require('../miniprogram/pages/student-profile/student-profile');
  assert.equal(pages.length, 7);
  assert.ok(essayDetailPage);
  assert.ok(pages[4].load, '班级页应可加载');
  assert.ok(pages[5].load, '班级名单页应可加载');
  assert.ok(pages[6].load, '学生档案页应可加载');
});

test('批改痕迹叠加在学生原文上且保留原文顺序', () => {
  const { buildAnnotatedEssayHtml } = require('../miniprogram/utils/essay-annotations');
  const html = buildAnnotatedEssayHtml(
    'I go to school yesterday.\nThen I was happy.',
    [
      { text: 'go to school' },
      { text: 'was', fix: 'am' }
    ]
  );
  assert.match(html, /background:#fff1f2/);
  assert.ok(html.indexOf('go to school') < html.indexOf('Then I'));
  assert.match(html, /yesterday\./);
});

test('修改单项得分后总分按四维合计联动', () => {
  const page = Object.assign({}, essayDetailPage, {
    data: { form: { content: '6', language: '7', structure: '2', handwriting: '2', score: '17' } },
    setData(patch) {
      Object.keys(patch).forEach((key) => {
        const parts = key.split('.');
        let target = this.data;
        for (let index = 0; index < parts.length - 1; index += 1) {
          target = target[parts[index]];
        }
        target[parts[parts.length - 1]] = patch[key];
      });
    }
  });
  page.onDimensionInput({
    currentTarget: { dataset: { field: 'language' } },
    detail: { value: '9' }
  });
  assert.equal(page.data.form.language, '9');
  assert.equal(page.data.form.score, '19');

  page.onDimensionInput({
    currentTarget: { dataset: { field: 'structure' } },
    detail: { value: '' }
  });
  assert.equal(page.data.form.score, '', '维度没填全时总分显示占位符而不是残缺合计');
});

test('保存复核按四维合计落分，成功后按钮状态收回', async () => {
  const originalCall = app.call;
  const originalShowToast = global.wx.showToast;
  let reviewPayload;
  app.call = async (route, options) => {
    if (route === '/api/review') reviewPayload = options.data.review;
    return { ok: true };
  };
  global.wx.showToast = () => {};

  const page = Object.assign({}, essayDetailPage, {
    data: {
      saving: false,
      batchId: 'b_test',
      essayId: 'e_test',
      tierIndex: 1,
      essay: { ai: {} },
      result: { dimensions: { content: 7, language: 8, structure: 2, handwriting: 2 } },
      form: {
        // 总分故意填错，保存时必须按四维合计覆盖
        score: '12',
        content: '7',
        language: '8',
        structure: '2',
        handwriting: '2',
        comment: '',
        problems: '',
        suggestions: '',
        deductions: '',
        teacherNote: '',
        transcription: '',
        pointsDetail: [],
        errors: []
      }
    },
    setData(patch) {
      Object.keys(patch).forEach((key) => {
        const parts = key.split('.');
        let target = this.data;
        for (let index = 0; index < parts.length - 1; index += 1) {
          target = target[parts[index]];
        }
        target[parts[parts.length - 1]] = patch[key];
      });
    },
    async load() {}
  });

  try {
    await page.saveReview();
    assert.equal(reviewPayload.score, 19, '保存的总分应为四维合计');
    assert.deepEqual(reviewPayload.dimensions, { content: 7, language: 8, structure: 2, handwriting: 2 });
    assert.equal(page.data.saving, false, '保存完成后不能一直停在“正在保存”');
  } finally {
    app.call = originalCall;
    global.wx.showToast = originalShowToast;
  }
});

test('纠错弹窗标出原句错误处和改后句的改动处', () => {
  const { buildErrorContext } = require('../miniprogram/utils/essay-annotations');
  const context = buildErrorContext(
    'Last Sunday I go to the park with my friend. We took many photos there.',
    { text: 'go', fix: 'went' }
  );
  assert.equal(context.found, true);
  assert.equal(context.wrong.map((segment) => segment.text).join(''), 'Last Sunday I go to the park with my friend.');
  assert.deepEqual(
    context.wrong.filter((segment) => segment.mark).map((segment) => segment.text),
    ['go']
  );
  assert.equal(context.fixed.map((segment) => segment.text).join(''), 'Last Sunday I went to the park with my friend.');
  assert.deepEqual(
    context.fixed.filter((segment) => segment.mark).map((segment) => segment.text),
    ['went']
  );
});

test('纠错弹窗在原文找不到片段时退回片段本身', () => {
  const { buildErrorContext } = require('../miniprogram/utils/essay-annotations');
  const context = buildErrorContext('Another sentence.', { text: 'go school', fix: 'went to school' });
  assert.equal(context.found, false);
  assert.deepEqual(
    context.wrong.map((segment) => segment.text),
    ['go school']
  );
  assert.equal(context.wrong[0].mark, true);
  assert.deepEqual(
    context.fixed.map((segment) => segment.text),
    ['went to school']
  );
  assert.equal(context.fixed[0].mark, true);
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
      return {
        fillRect() {},
        drawImage() {},
        getImageData(x, y, width, height) {
          return { data: new Uint8ClampedArray(width * height * 4).fill(255) };
        }
      };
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
    data: { id: 'b_test', essays: [], picked: [], uploading: false },
    setData(patch) {
      Object.assign(this.data, patch);
    }
  });

  try {
    await page.chooseEssays();
    assert.equal(page.data.picked.length, 1, '选择后先进入待上传列表');
    await page.uploadPicked();
  } finally {
    app.call = originalCall;
    app.globalData.configured = originalConfigured;
  }

  const register = calls.find((item) => item.route === '/api/essay/register');
  assert.ok(register, '应当调用作文登记接口');
  assert.equal(register.data.fileId, fileId);
  assert.equal(register.data.cloudPath, cloudPath);
});

test('选择照片单次最多 20 张，取消时不再重开相册', async () => {
  const { chooseImages } = require('../miniprogram/utils/media');
  const originalMedia = global.wx.chooseMedia;
  const originalImage = global.wx.chooseImage;
  let mediaCount = 0;
  let legacyCalls = 0;
  global.wx.chooseMedia = async ({ count }) => {
    mediaCount = count;
    return { tempFiles: [] };
  };
  global.wx.chooseImage = async () => {
    legacyCalls += 1;
    return { tempFiles: [] };
  };
  try {
    await chooseImages(60);
    assert.equal(mediaCount, 20);
    global.wx.chooseMedia = async () => {
      throw { errMsg: 'chooseMedia:fail cancel' };
    };
    assert.deepEqual(await chooseImages(20), []);
    assert.equal(legacyCalls, 0);
  } finally {
    global.wx.chooseMedia = originalMedia;
    global.wx.chooseImage = originalImage;
  }
});

test('取临时链接超过 50 个时自动分片', async () => {
  const api = require('../miniprogram/utils/api');
  const original = global.wx.cloud.getTempFileURL;
  const sizes = [];
  global.wx.cloud.getTempFileURL = async ({ fileList }) => {
    sizes.push(fileList.length);
    return {
      fileList: fileList.map((item) => ({
        status: 0,
        fileID: item.fileID,
        tempFileURL: `https://example.myqcloud.com/${item.fileID.split('/').pop()}`
      }))
    };
  };
  try {
    const ids = Array.from({ length: 60 }, (_, index) => `cloud://env/dianmo/f${index}.jpg`);
    const map = await api.getTempUrls(ids);
    assert.deepEqual(sizes, [50, 10]);
    assert.equal(Object.keys(map).length, 60);
  } finally {
    global.wx.cloud.getTempFileURL = original;
  }
});

test('读取请求遇到冷启动系统错误后会自动重试一次', async () => {
  const api = require('../miniprogram/utils/api');
  const originalCall = app.call;
  let attempts = 0;
  app.call = async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('cloud.callContainer:fail 102002 system error');
    return { ok: true, me: { authorized: true } };
  };

  try {
    const body = await api.get('/api/state');
    assert.equal(body.me.authorized, true);
    assert.equal(attempts, 2);
  } finally {
    app.call = originalCall;
  }
});

test('题目照片识别能完成上传和解析', async () => {
  const originalCall = app.call;
  const originalUploadFile = app.uploadFile;
  const originalConfigured = app.globalData.configured;
  const calls = [];
  app.globalData.configured = true;
  app.call = async (route, options) => {
    calls.push({ route, options });
    if (route === '/api/upload/ticket') return { ok: true, path: 'dianmo/users/test/question/q.jpg' };
    if (route === '/api/question/parse') {
      return {
        ok: true,
        question: {
          title: 'A Chinese Cultural Activity Center',
          points: ['从四种设想中选两种', '介绍活动和弘扬方式'],
          wordLimit: '80—100 词',
          format: '邮件'
        }
      };
    }
    throw new Error(`未模拟接口：${route}`);
  };
  app.uploadFile = async () => ({ fileID: 'cloud://test-env.bucket/dianmo/users/test/question/q.jpg' });
  global.wx.chooseMedia = async () => ({ tempFiles: [{ tempFilePath: '/tmp/question.jpg' }] });
  global.wx.compressImage = async () => ({ tempFilePath: '/tmp/question-compressed.jpg' });
  global.wx.cloud.getTempFileURL = async () => ({
    fileList: [{
      status: 0,
      fileID: 'cloud://test-env.bucket/dianmo/users/test/question/q.jpg',
      tempFileURL: 'https://example.myqcloud.com/question.jpg'
    }]
  });
  global.wx.showToast = () => {};

  const page = Object.assign({}, batchCreatePage, {
    data: { title: '', points: [''], parsing: false },
    setData(patch) {
      Object.assign(this.data, patch);
    }
  });

  try {
    await page.chooseQuestionPhoto();
    assert.equal(page.data.title, 'A Chinese Cultural Activity Center');
    assert.equal(page.data.points.length, 2);
    const parseCall = calls.find((item) => item.route === '/api/question/parse');
    assert.ok(parseCall, '应当调用题目解析接口');
    assert.equal(parseCall.options.timeout, 60000);
  } finally {
    app.call = originalCall;
    app.uploadFile = originalUploadFile;
    app.globalData.configured = originalConfigured;
  }
});

test('正文裁图能区分单页和双页答题卡', () => {
  const { detectEssayBodyRect } = require('../miniprogram/utils/image');
  const makeLines = (width, height, ratios) => {
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    ratios.forEach((ratio) => {
      const start = Math.round(height * ratio);
      for (let offset = 0; offset < 2; offset++) {
        for (let x = 0; x < width; x++) {
          const index = ((start + offset) * width + x) * 4;
          data[index] = 0;
          data[index + 1] = 0;
          data[index + 2] = 0;
        }
      }
    });
    return data;
  };

  const portrait = detectEssayBodyRect(
    1000,
    1400,
    360,
    504,
    makeLines(360, 504, [0.25, 0.29, 0.33, 0.37])
  );
  assert.equal(portrait.meta.mode, 'single-page');
  assert.equal(portrait.x, 25);
  assert.ok(Math.abs(portrait.y / 1400 - 0.17) < 0.01);

  const spread = detectEssayBodyRect(
    2000,
    1400,
    360,
    504,
    makeLines(360, 504, [0.2, 0.24, 0.28, 0.32])
  );
  assert.equal(spread.meta.mode, 'spread-right-page');
  assert.equal(spread.x, 1020);
  assert.ok(Math.abs(spread.y / 1400 - 0.12) < 0.01);
});

test('四个备选设想合并成一条任选两项的核心要点', () => {
  const { normalizeQuestion } = require('../cloudrun/src/ai');
  const result = normalizeQuestion({
    title: 'A Chinese Cultural Activity Center',
    points: [
      '介绍你最心仪的两种设想',
      '从四种设想中选择两种进行介绍',
      '音乐欣赏角落',
      '中国节日展会',
      '传统艺术工坊',
      '传统美食体验区',
      '介绍可以进行的活动'
    ],
    choiceOptions: [
      '音乐欣赏角落（the Music Appreciation Corner）',
      '中国节日展会（the Chinese Festival Fair）',
      '传统艺术工坊（the Traditional Art Workshop）',
      '传统美食体验区（the Traditional Food Experience Area）'
    ],
    choiceRule: '从四种设想中选择两种',
    wordLimit: '80—100 词',
    format: '书信/邮件'
  });

  assert.equal(result.points.length, 3);
  assert.match(result.points[0], /从四种设想中选择两种/);
  assert.match(result.points[0], /音乐欣赏角落/);
  assert.match(result.points[0], /中国节日展会/);
  assert.match(result.points[0], /传统艺术工坊/);
  assert.match(result.points[0], /传统美食体验区/);
  assert.deepEqual(result.points.slice(1), ['介绍你最心仪的两种设想', '介绍可以进行的活动']);
});

test('删除批次会同时清理云端作文图片', async () => {
  const { deleteBatchConfirmed } = require('../miniprogram/utils/batch-actions');
  const originalCall = app.call;
  const originalDeleteFile = global.wx.cloud.deleteFile;
  const calls = [];
  app.call = async (route, options) => {
    calls.push({ route, data: options && options.data });
    return { ok: true, deleted: true, fileIds: ['cloud://env.bucket/essay.jpg'] };
  };
  global.wx.showModal = (options) => options.success({ confirm: true });
  global.wx.cloud.deleteFile = ({ fileList, success }) => {
    success({ fileList: fileList.map((fileID) => ({ fileID, status: 0 })) });
  };

  try {
    const result = await deleteBatchConfirmed('b_test', '测试批次', false);
    assert.equal(result.deleted, true);
    assert.equal(result.cleanup.deleted, 1);
    assert.equal(result.cleanup.failed, 0);
  } finally {
    app.call = originalCall;
    global.wx.cloud.deleteFile = originalDeleteFile;
  }

  assert.deepEqual(calls[0], {
    route: '/api/batch/delete',
    data: { id: 'b_test' }
  });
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
