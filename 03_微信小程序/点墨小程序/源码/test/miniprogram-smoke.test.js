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

// Node 里没有 canvas，裁图在模块边界打桩；页面加载时解构到的就是这个桩。
const imageUtil = require('../miniprogram/utils/image');
imageUtil.cropEssayImage = async () => ({
  tempFilePath: '/tmp/cropped.jpg',
  crop: { page: 1 }
});
imageUtil.prepareEssayImage = async () => ({
  body: { tempFilePath: '/tmp/cropped.jpg', crop: { page: 1 } },
  identityPath: '/tmp/identity.jpg'
});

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

  // 裁图已在模块边界打桩（见文件头），这里只需要选图和云上传两个真实交互
  global.wx.chooseMedia = async () => ({
    tempFiles: [{ tempFilePath: '/tmp/original.jpg' }]
  });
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
  // 整页原图一起上传：服务端单独认姓名要用
  assert.equal(register.data.idFileId, fileId);
  assert.equal(register.data.idCloudPath, cloudPath);
  assert.equal(register.data.idImageUrl, 'https://example.myqcloud.com/upload.jpg');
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

test('首页连接在冷启动期间反复重试，服务就绪后返回', async () => {
  const api = require('../miniprogram/utils/api');
  const originalCall = app.call;
  const originalRetryDelay = app.globalData.config.retryDelay;
  app.globalData.config.retryDelay = 5;
  let attempts = 0;
  app.call = async () => {
    attempts += 1;
    if (attempts < 4) throw new Error('cloud.callContainer:fail 102002 system error');
    return { ok: true, me: { authorized: true } };
  };

  try {
    const body = await api.connect('/api/state', { maxWait: 15000 });
    assert.equal(body.me.authorized, true);
    assert.equal(attempts, 4, '102002 期间应继续重试而不是立刻报错');
  } finally {
    app.call = originalCall;
    app.globalData.config.retryDelay = originalRetryDelay;
  }
});

test('首页连接超过等待上限后报可读的超时提示', async () => {
  const api = require('../miniprogram/utils/api');
  const originalCall = app.call;
  const originalRetryDelay = app.globalData.config.retryDelay;
  app.globalData.config.retryDelay = 5;
  app.call = async () => {
    throw new Error('cloud.callContainer:fail request timeout');
  };

  try {
    await assert.rejects(
      api.connect('/api/state', { maxWait: 60 }),
      /还没就绪/
    );
  } finally {
    app.call = originalCall;
    app.globalData.config.retryDelay = originalRetryDelay;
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

test('侧拍照片按 EXIF 方向标签转正的映射与尺寸', () => {
  const { orientationFix, normalizedSize } = require('../miniprogram/utils/image');
  // 方向正确或未知时不转
  assert.equal(orientationFix('up'), null);
  assert.equal(orientationFix(undefined), null);
  // 右横拍顺时针回 90 度，左横拍逆时针回 90 度，倒拍转 180 度
  assert.deepEqual(orientationFix('right'), { angle: 90 });
  assert.deepEqual(orientationFix('left'), { angle: -90 });
  assert.deepEqual(orientationFix('down'), { angle: 180 });
  // 镜像类等于同方向再加水平翻转
  assert.deepEqual(orientationFix('up-mirrored'), { angle: 0, flipH: true });
  assert.deepEqual(orientationFix('left-mirrored'), { angle: -90, flipH: true });

  // 横存的竖拍：宽高互换回到竖向，未超上限不缩放
  assert.deepEqual(normalizedSize(1200, 1600, orientationFix('right')), { width: 1600, height: 1200 });
  // 倒拍不换向，超长边压到 2560
  assert.deepEqual(normalizedSize(3024, 4032, orientationFix('down')), { width: 1920, height: 2560 });
  // 未超上限时不缩放（只在实际要转正时才会进这个函数）
  assert.deepEqual(normalizedSize(2000, 1500, null), { width: 2000, height: 1500 });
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

test('保存题目修改后弹窗确认，整批按新题目重批', async () => {
  const originalCall = app.call;
  const originalShowModal = global.wx.showModal;
  const originalShowToast = global.wx.showToast;
  const originalTempUrls = global.wx.cloud.getTempFileURL;
  const calls = [];
  const modals = [];
  const batchData = {
    id: 'b_edit',
    title: '旧题目',
    shortTitle: '',
    className: '九二班',
    wordLimit: '',
    format: '',
    points: ['旧要点'],
    gradeJob: { state: 'done', total: 1, completed: 1 },
    essays: [{
      id: 'e_1',
      no: 1,
      fileId: 'cloud://env/dianmo/f1.jpg',
      status: 'done',
      ai: { score: 18 },
      review: null,
      reviewed: false,
      identifier: { title: 'T', firstSentence: 'F' },
      studentId: ''
    }]
  };
  app.call = async (route, options) => {
    calls.push({ route, data: options && options.data });
    if (route === '/api/batch/update') {
      return { ok: true, batch: Object.assign({}, batchData, { title: '新题目', points: ['新要点'] }) };
    }
    if (route === '/api/grade/start') {
      return {
        ok: true,
        batch: Object.assign({}, batchData, {
          title: '新题目',
          points: ['新要点'],
          gradeJob: { state: 'running', total: 1, completed: 0 }
        })
      };
    }
    return { ok: true };
  };
  global.wx.showModal = (options) => {
    modals.push(options);
    options.success({ confirm: true });
  };
  global.wx.showToast = () => {};
  global.wx.cloud.getTempFileURL = async ({ fileList }) => ({
    fileList: fileList.map((item) => ({
      status: 0,
      fileID: item.fileID,
      tempFileURL: 'https://example.com/x.jpg'
    }))
  });

  const page = Object.assign({}, batchDetailPage, {
    data: {
      id: 'b_edit',
      gradeState: 'done',
      gradePercent: 100,
      gradeText: '本批批改结束',
      classes: [],
      students: [],
      batch: batchData,
      essays: batchData.essays,
      picked: [],
      uploading: false,
      starting: false,
      edit: {
        visible: true,
        saving: false,
        shortTitle: '',
        title: '新题目',
        classId: '',
        className: '九二班',
        wordLimit: '',
        format: '',
        points: ['新要点']
      },
      bindSheet: { visible: false, essayId: '', essayNo: 0, list: [] }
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
    schedulePoll() {},
    async load() {}
  });

  try {
    await page.saveEdit();
    // 弹窗确认后 startRegrade 异步发起，等它的请求落账
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.ok(calls.some((item) => item.route === '/api/batch/update'), '保存应调用 batch/update');
    assert.equal(modals.length, 1, '有已出分作文时应弹窗询问是否重批');
    assert.match(modals[0].title, /重新批改/);
    const start = calls.find((item) => item.route === '/api/grade/start');
    assert.ok(start, '确认后应发起整批重批');
    assert.equal(start.data.regrade, true, '重批必须带 regrade 标记');
    assert.equal(start.data.imageUrls.e_1, 'https://example.com/x.jpg');
    assert.equal(page.data.gradeState, 'running');
    assert.equal(page.data.edit.visible, false, '保存后应收回编辑区');
    assert.equal(page.data.starting, false, '重批发起后按钮状态要收回');
  } finally {
    app.call = originalCall;
    global.wx.showModal = originalShowModal;
    global.wx.showToast = originalShowToast;
    global.wx.cloud.getTempFileURL = originalTempUrls;
  }
});

test('绑定面板确认名单外姓名：问班名一次并调 confirm-name', async () => {
  const originalCall = app.call;
  const originalModal = global.wx.showModal;
  const modals = [];
  const calls = [];
  app.call = async (route, options) => {
    calls.push({ route, data: options && options.data });
    if (route === '/api/essay/confirm-name') {
      return {
        ok: true,
        essay: { id: 'e_1' },
        student: { id: 's_9', name: '王小华' },
        createdClass: true,
        createdStudent: true
      };
    }
    if (route.startsWith('/api/batch/get')) {
      return {
        ok: true,
        batch: { id: 'b_1', title: 'T', points: [], essays: [], gradeJob: { state: 'idle' } },
        classes: [],
        students: []
      };
    }
    throw new Error(`未模拟接口：${route}`);
  };
  // 第一问班名（批次没挂班级），第二问姓名（预填卷面认出的名字）
  global.wx.showModal = (options) => {
    modals.push(options);
    const answer = modals.length === 1 ? '九三班' : '王小华改';
    options.success({ confirm: true, content: answer });
  };

  const page = Object.assign({}, batchDetailPage, {
    data: {
      id: 'b_1',
      batch: { classId: '', className: '' },
      essays: [{
        id: 'e_1',
        no: 1,
        studentBound: false,
        studentId: '',
        identity: { name: '王小华', seatNo: '18' },
        nameCandidates: [],
        idFileId: 'cloud://x/1.jpg'
      }],
      students: [],
      picked: [],
      uploading: false,
      bindSheet: { visible: false, essayId: '', essayNo: 0, list: [] }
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
    assert.equal(page.fillBindSheet('e_1'), true);
    assert.equal(page.data.bindSheet.needConfirm, true, '认出名字且未绑定时应提示确认');
    await page.confirmName();
  } finally {
    app.call = originalCall;
    global.wx.showModal = originalModal;
  }

  assert.equal(modals.length, 2, '应先问班名再确认姓名');
  assert.match(modals[0].title, /哪个班/);
  assert.equal(modals[1].content, '王小华', '姓名弹窗应预填卷面认出的名字');
  const confirmed = calls.find((item) => item.route === '/api/essay/confirm-name');
  assert.ok(confirmed, '应当调用确认姓名接口');
  assert.equal(confirmed.data.name, '王小华改');
  assert.equal(confirmed.data.className, '九三班');
  assert.equal(confirmed.data.seatNo, '18');
});

test('详情页改学生姓名调用 student/update 并刷新', async () => {
  const originalCall = app.call;
  const originalSheet = global.wx.showActionSheet;
  const originalModal = global.wx.showModal;
  const originalToast = global.wx.showToast;
  const calls = [];
  app.call = async (route, options) => {
    calls.push({ route, data: options && options.data });
    if (route === '/api/student/update') return { ok: true };
    throw new Error(`未模拟接口：${route}`);
  };
  global.wx.showActionSheet = ({ success }) => success({ tapIndex: 0 });
  global.wx.showModal = (options) => options.success({ confirm: true, content: '李新名' });
  global.wx.showToast = () => {};

  const page = Object.assign({}, essayDetailPage, {
    data: {
      studentText: '李旧名',
      boundStudent: { id: 's_1', name: '李旧名', seatNo: '7', classId: 'c_1' },
      classes: []
    },
    setData(patch) {
      Object.assign(this.data, patch);
    },
    async load() {}
  });

  try {
    await page.promptStudentName(page.data.boundStudent);
  } finally {
    app.call = originalCall;
    global.wx.showActionSheet = originalSheet;
    global.wx.showModal = originalModal;
    global.wx.showToast = originalToast;
  }

  const updated = calls.find((item) => item.route === '/api/student/update');
  assert.ok(updated, '应当调用 student/update');
  assert.equal(updated.data.id, 's_1');
  assert.equal(updated.data.name, '李新名');
});

test('详情页未绑定时学生行给确认卷面姓名入口并调 confirm-name', async () => {
  const originalCall = app.call;
  const originalSheet = global.wx.showActionSheet;
  const originalModal = global.wx.showModal;
  const originalToast = global.wx.showToast;
  const calls = [];
  app.call = async (route, options) => {
    calls.push({ route, data: options && options.data });
    if (route === '/api/essay/confirm-name') {
      return { ok: true, essay: { id: 'e_1' }, student: { id: 's_9', name: '王小华' }, createdStudent: true };
    }
    throw new Error(`未模拟接口：${route}`);
  };
  // 弹层第一项 = 确认卷面认出的「王小华」；批次已挂班级，只问姓名不问班
  global.wx.showActionSheet = ({ success }) => success({ tapIndex: 0 });
  global.wx.showModal = (options) => options.success({ confirm: true, content: '王小华改' });
  global.wx.showToast = () => {};

  const page = Object.assign({}, essayDetailPage, {
    data: {
      batchId: 'b_1',
      essayId: 'e_1',
      batch: { classId: 'c_1', className: '九二班' },
      essay: { id: 'e_1', identity: { name: '王小华', seatNo: '18' } },
      boundStudent: null,
      confirming: false
    },
    setData(patch) {
      Object.assign(this.data, patch);
    },
    async load() {}
  });

  try {
    await page.unboundSheet();
  } finally {
    app.call = originalCall;
    global.wx.showActionSheet = originalSheet;
    global.wx.showModal = originalModal;
    global.wx.showToast = originalToast;
  }

  const confirmed = calls.find((item) => item.route === '/api/essay/confirm-name');
  assert.ok(confirmed, '应当调用确认姓名接口');
  assert.equal(confirmed.data.name, '王小华改');
  assert.equal(confirmed.data.seatNo, '18');
  assert.equal(confirmed.data.className, '', '批次已挂班级时不传班名');
});

test('批次页一键识别姓名：问班名、建班挂批次、逐篇重扫', async () => {
  const originalCall = app.call;
  const originalModal = global.wx.showModal;
  const originalToast = global.wx.showToast;
  const originalTempUrls = global.wx.cloud.getTempFileURL;
  const calls = [];
  const modals = [];
  app.call = async (route, options) => {
    calls.push({ route, data: options && options.data });
    if (route === '/api/class/create') return { ok: true, class: { id: 'c_95', name: '九五班' } };
    if (route === '/api/batch/update') return { ok: true, batch: { id: 'b_2', classId: 'c_95' } };
    if (route === '/api/essay/identity') {
      return { ok: true, essay: { id: 'e_1' }, matchedBy: '', name: '王小华', note: '' };
    }
    if (route.startsWith('/api/batch/get')) {
      return {
        ok: true,
        batch: { id: 'b_2', title: 'T', points: [], essays: [], gradeJob: { state: 'idle' } },
        classes: [],
        students: []
      };
    }
    throw new Error(`未模拟接口：${route}`);
  };
  global.wx.showModal = (options) => {
    modals.push(options);
    options.success({ confirm: true, content: '九五班' });
  };
  global.wx.showToast = () => {};
  global.wx.cloud.getTempFileURL = async ({ fileList }) => ({
    fileList: fileList.map((item) => ({
      status: 0,
      fileID: item.fileID,
      tempFileURL: `https://example.myqcloud.com/${item.fileID.split('/').pop()}`
    }))
  });

  const page = Object.assign({}, batchDetailPage, {
    data: {
      id: 'b_2',
      batch: { classId: '', className: '' },
      essays: [{
        id: 'e_1',
        no: 1,
        studentBound: false,
        studentId: '',
        identity: { name: '王小华', seatNo: '18' },
        nameCandidates: [],
        idFileId: 'cloud://x/1_id.jpg'
      }],
      classes: [],
      students: [],
      picked: [],
      uploading: false,
      idScanJob: { running: false, done: 0, total: 0 }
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
    await page.scanAllNames();
  } finally {
    app.call = originalCall;
    global.wx.showModal = originalModal;
    global.wx.showToast = originalToast;
    global.wx.cloud.getTempFileURL = originalTempUrls;
  }

  assert.equal(modals.length, 1, '批次没挂班级时应问一次班名');
  assert.match(modals[0].title, /哪个班/);
  assert.ok(calls.some((item) => item.route === '/api/class/create' && item.data.name === '九五班'), '应建班');
  assert.deepEqual(
    calls.find((item) => item.route === '/api/batch/update'),
    { route: '/api/batch/update', data: { id: 'b_2', classId: 'c_95' } },
    '应把班挂到批次上'
  );
  const scanned = calls.find((item) => item.route === '/api/essay/identity');
  assert.ok(scanned, '应逐篇调识别接口');
  assert.equal(scanned.data.essayId, 'e_1');
  assert.equal(scanned.data.imageUrl, 'https://example.myqcloud.com/1_id.jpg', '重扫要续一次原图临时链接');
  assert.equal(page.data.idScanJob.running, false, '结束后进度状态要收回');
});

test('WXML 标签成对闭合', () => {
  const pageRoot = path.join(root, 'miniprogram', 'pages');
  // 只遍历页面目录，跳过 .DS_Store、.mimosa 之类工具落下的隐藏物
  fs.readdirSync(pageRoot, { withFileTypes: true })
    .filter((item) => item.isDirectory() && !item.name.startsWith('.'))
    .forEach((item) => {
      const page = item.name;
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
