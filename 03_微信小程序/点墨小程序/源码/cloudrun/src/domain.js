'use strict';

const { uid, cleanText, stringArray, safeFileBase } = require('./util');
const { gradeEssay, locateAnnotations, shortBatchTitle, essayModelEssay, classAnalysis, readIdentity } = require('./ai');
const { reconcileWithRoster, digitsOf } = require('./identity');
const {
  effectiveResult, dimensionTotal, deriveIdentifier, countEnglishWords, isEmptyResult, effectiveModelEssay,
  batchMaxScore, dimensionMaxes, dimensionMaxText
} = require('./result');
const { buildReportDocx } = require('./docx');

const activeJobs = new Map();

function findBatch(workspace, batchId) {
  return workspace.batches.find((batch) => batch.id === batchId);
}

function cloudPathFromFileId(fileId) {
  const match = /^cloud:\/\/[^/]+\/(.+)$/.exec(String(fileId || ''));
  return match ? match[1] : '';
}

/* 错误清单的指纹：纠错内容改了，旧批注的位置就指向别的句子，靠它作废旧标记。
   算法与点墨 1.0 批注打印分支的 annotateSig() 一致。 */
function annotateSigOf(errors) {
  const parts = (Array.isArray(errors) ? errors : []).map((error) => {
    const text = String((error && error.text) || '');
    const fix = String((error && error.fix) || '');
    return text + '>' + fix;
  });
  const source = parts.join('|');
  let hash = 2166136261;
  for (let i = 0; i < source.length; i += 1) {
    hash ^= source.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36) + '-' + source.length;
}

function errorsOf(essay) {
  const result = effectiveResult(essay);
  return result && Array.isArray(result.errors) ? result.errors : [];
}

/* 给作文对象补上批注的派生状态：annotateStale 表示批注与当前纠错清单不再对应。 */
function annotateMeta(essay) {
  const errors = errorsOf(essay);
  const annotate = essay.annotate && Array.isArray(essay.annotate.items) ? essay.annotate : null;
  return {
    annotate,
    annotateStale: !!(annotate && errors.length && annotate.sig !== annotateSigOf(errors))
  };
}

function publicBatch(batch) {
  const clone = JSON.parse(JSON.stringify(batch));
  if (clone && Array.isArray(clone.essays)) {
    clone.essays.forEach((essay) => Object.assign(essay, annotateMeta(essay)));
  } else if (clone && (clone.fileId !== undefined || clone.ai !== undefined)) {
    Object.assign(clone, annotateMeta(clone));
  }
  return clone;
}

function batchSummary(batch) {
  const essays = batch.essays || [];
  return {
    id: batch.id,
    title: batch.title,
    shortTitle: batch.shortTitle || '',
    className: batch.className || '',
    createdAt: batch.createdAt,
    essayCount: essays.length,
    graded: essays.filter((essay) => essay.status === 'done').length,
    reviewed: essays.filter((essay) => essay.reviewed).length,
    gradeState: batch.gradeJob && batch.gradeJob.state || 'idle'
  };
}

/* 起名是纯文本小请求，不值得让「创建批次」等批改级的超时；12 秒拿不到就退回截断题干。 */
function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('批次起名超时')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/* 批次展示名：试卷识别结果里带了就用；没带就让 AI 起一个，起不出来退回截断题干。失败不拦建批次。 */
async function resolveShortTitle(title, points, provided) {
  const given = cleanText(provided, 30);
  if (given) return given;
  try {
    const named = await withTimeout(shortBatchTitle(title, points), 12000);
    if (named) return named;
  } catch (_) {
    // 起名失败继续用截断题干。
  }
  return cleanText(String(title).split(/[，。；、！？!?.,;\n（("”‘’]/).filter(Boolean)[0], 14);
}

async function createBatch(store, ownerKey, body) {
  const title = cleanText(body.title, 2000) || '未命名作文题';
  const points = stringArray(body.points, 20, 1000);
  const shortTitle = await resolveShortTitle(title, points, body.shortTitle);
  return store.mutate(ownerKey, (workspace) => {
    const klass = resolveClass(workspace, body.classId);
    const batch = {
      id: uid('b_'),
      title,
      shortTitle,
      classId: klass ? klass.id : '',
      className: klass ? klass.name : cleanText(body.className, 80),
      wordLimit: cleanText(body.wordLimit, 80),
      format: cleanText(body.format, 80),
      // 本题满分：AI 仍按 25 分制批改，出分后按比例折算；留空默认 25
      maxScore: batchMaxScore(body),
      points,
      createdAt: new Date().toISOString(),
      essays: [],
      gradeJob: {
        state: 'idle',
        total: 0,
        completed: 0
      }
    };
    if (!batch.points.length) throw Object.assign(new Error('请至少填写一个核心要点'), { status: 400 });
    workspace.batches.unshift(batch);
    return publicBatch(batch);
  });
}

/* 批次与名单里的班级挂钩：classId 有值时必须真实存在，班级名做展示快照。 */
function resolveClass(workspace, classId) {
  const id = cleanText(classId, 80);
  if (!id) return null;
  const klass = workspace.classes.find((item) => item.id === id);
  if (!klass) throw Object.assign(new Error('所选班级不存在，请重新选择'), { status: 400 });
  return klass;
}

async function getBatch(store, ownerKey, batchId) {
  const workspace = await store.read(ownerKey);
  const batch = findBatch(workspace, batchId);
  if (!batch) throw Object.assign(new Error('批次不存在'), { status: 404 });
  return publicBatch(batch);
}

async function updateBatch(store, ownerKey, body) {
  return store.mutate(ownerKey, (workspace) => {
    const batch = findBatch(workspace, body.id);
    if (!batch) throw Object.assign(new Error('批次不存在'), { status: 404 });
    // 批次从「没挂班级」到「挂上班级」的那一刻，之前识别过但没绑定的作文（有原图、非手动绑定）
    // 就有名单可对了——返回这批作文 id，由路由层排队重扫
    const prevClassId = batch.classId || '';
    if (body.title !== undefined) batch.title = cleanText(body.title, 2000) || '未命名作文题';
    if (body.shortTitle !== undefined) batch.shortTitle = cleanText(body.shortTitle, 30);
    if (body.classId !== undefined) {
      const klass = resolveClass(workspace, body.classId);
      batch.classId = klass ? klass.id : '';
      // 清绑定时允许顺带写入手动班级名，首页直接填班级走这条路径
      batch.className = klass ? klass.name : cleanText(body.className, 80);
    } else if (body.className !== undefined) {
      batch.className = cleanText(body.className, 80);
    }
    if (body.wordLimit !== undefined) batch.wordLimit = cleanText(body.wordLimit, 80);
    if (body.format !== undefined) batch.format = cleanText(body.format, 80);
    if (body.maxScore !== undefined) {
      // 折算只发生在批改落库那一刻：改满分不影响已出的分，
      // 要按新满分重新出分走整批重批（前端保存后会主动问一次）
      batch.maxScore = batchMaxScore({ maxScore: body.maxScore });
    }
    if (body.points !== undefined) {
      const points = stringArray(body.points, 20, 500);
      if (!points.length) throw Object.assign(new Error('请至少填写一个核心要点'), { status: 400 });
      batch.points = points;
    }
    const rescanIds = !prevClassId && batch.classId
      ? batch.essays
        .filter((essay) => essay.idFileId && !essay.studentId && !(essay.identity && essay.identity.source === 'manual'))
        .map((essay) => essay.id)
      : [];
    return { batch: publicBatch(batch), rescanIds };
  });
}

async function deleteBatch(store, ownerKey, batchId) {
  return store.mutate(ownerKey, (workspace) => {
    const index = workspace.batches.findIndex((batch) => batch.id === batchId);
    if (index === -1) throw Object.assign(new Error('批次不存在'), { status: 404 });
    const batch = workspace.batches[index];
    if (batch.gradeJob && batch.gradeJob.state === 'running') {
      throw Object.assign(new Error('本批仍在批改，请等待结束后再删除'), { status: 409 });
    }
    // 正文图和识别姓名用的原图都在云存储里，一并返回给客户端清理
    const fileIds = (batch.essays || []).flatMap((essay) => [essay.fileId, essay.idFileId]).filter(Boolean);
    workspace.batches.splice(index, 1);
    return { deleted: true, fileIds };
  });
}

async function registerEssay(store, ownerKey, body) {
  return store.mutate(ownerKey, (workspace) => {
    const batch = findBatch(workspace, body.batchId);
    if (!batch) throw Object.assign(new Error('批次不存在'), { status: 404 });
    const fileId = cleanText(body.fileId, 1000);
    // 旧版小程序只回传 fileId。云文件 ID 本身包含 cloudPath，可由服务端提取，
    // 这样服务端单独发布即可兼容已经审核上线的旧客户端。
    const cloudPath = cleanText(body.cloudPath, 1000) || cloudPathFromFileId(fileId);
    if (!fileId || !cloudPath) {
      throw Object.assign(new Error('缺少作文图片信息'), { status: 400 });
    }
    if (!fileId.endsWith(`/${cloudPath}`)) {
      throw Object.assign(new Error('作文图片路径与上传凭证不一致'), { status: 400 });
    }
    if (batch.essays.some((essay) => essay.fileId === fileId)) {
      return { essay: batch.essays.find((essay) => essay.fileId === fileId), duplicate: true };
    }
    // 整页原图（识别姓名 / 班级 / 考号用）：正文图裁掉了身份栏，认姓名必须有原图。
    // 旧版客户端不带这几个字段，此时只是没有原图可认，登记流程照常走完。
    const idFileId = cleanText(body.idFileId, 1000);
    const idCloudPath = cleanText(body.idCloudPath, 1000) || cloudPathFromFileId(idFileId);
    const idImageUrl = cleanText(body.idImageUrl, 4000);
    if (!idFileId !== !idCloudPath) {
      throw Object.assign(new Error('原图上传信息不完整'), { status: 400 });
    }
    if (idFileId && !idFileId.endsWith(`/${idCloudPath}`)) {
      throw Object.assign(new Error('原图路径与上传凭证不一致'), { status: 400 });
    }
    const nextNo = batch.essays.reduce((max, essay) => Math.max(max, Number(essay.no) || 0), 0) + 1;
    const essay = {
      id: uid('e_'),
      no: nextNo,
      studentId: '',
      fileId,
      cloudPath,
      imageUrl: cleanText(body.imageUrl, 4000),
      idFileId,
      idCloudPath,
      idImageUrl,
      fileName: cleanText(body.fileName, 200),
      crop: body.crop && typeof body.crop === 'object' ? body.crop : null,
      status: 'pending',
      ai: null,
      aiError: '',
      review: null,
      reviewed: false,
      annotate: null,
      annotateError: '',
      identifier: { title: '', firstSentence: '' },
      identity: null,
      nameCandidates: [],
      idScan: null,
      idError: '',
      createdAt: new Date().toISOString()
    };
    batch.essays.push(essay);
    return { essay: publicBatch(essay), duplicate: false };
  });
}

async function startGrade(store, ownerKey, batchId, imageUrls, options = {}) {
  const mutation = await store.mutate(ownerKey, (workspace) => {
    const batch = findBatch(workspace, batchId);
    if (!batch) throw Object.assign(new Error('批次不存在'), { status: 404 });
    if (batch.gradeJob && batch.gradeJob.state === 'running') {
      return { alreadyRunning: true, batch: publicBatch(batch) };
    }
    // regrade：题目/要求改过后整批重来，已出分（含手工修订）的结果一并作废
    const regrade = !!options.regrade;
    const candidates = regrade
      ? batch.essays.slice()
      : batch.essays.filter((essay) => essay.status === 'pending' || essay.status === 'error');
    if (!candidates.length) {
      throw Object.assign(new Error('没有待批改的作文'), { status: 400 });
    }
    candidates.forEach((essay) => {
      if (imageUrls && imageUrls[essay.id]) essay.imageUrl = cleanText(imageUrls[essay.id], 4000);
      if (!essay.imageUrl) {
        throw Object.assign(new Error(`${essay.no} 号作文缺少临时图片地址`), { status: 400 });
      }
      essay.status = 'queued';
      essay.aiError = '';
      if (regrade) {
        essay.ai = null;
        essay.review = null;
        essay.reviewed = false;
        essay.annotate = null;
        essay.annotateError = '';
        essay.identifier = { title: '', firstSentence: '' };
      }
    });
    batch.gradeJob = {
      state: 'running',
      total: candidates.length,
      completed: 0,
      current: 0,
      startedAt: new Date().toISOString(),
      finishedAt: ''
    };
    return { alreadyRunning: false, batch: publicBatch(batch) };
  });
  if (!mutation.result.alreadyRunning) {
    setImmediate(() => runGradeJob(store, ownerKey, batchId));
  }
  return mutation.result.batch;
}

async function runGradeJob(store, ownerKey, batchId) {
  const jobKey = `${ownerKey}:${batchId}`;
  if (activeJobs.has(jobKey)) return activeJobs.get(jobKey);
  const promise = (async () => {
    try {
      await store.mutate(ownerKey, (workspace) => {
        const batch = findBatch(workspace, batchId);
        if (!batch || !batch.gradeJob || batch.gradeJob.state !== 'running') return;
        batch.essays.forEach((essay) => {
          if (essay.status === 'grading') essay.status = 'queued';
        });
      });

      while (true) {
        const claim = await store.mutate(ownerKey, (workspace) => {
          const batch = findBatch(workspace, batchId);
          if (!batch || !batch.gradeJob || batch.gradeJob.state !== 'running') {
            return { done: true };
          }
          const essay = batch.essays.find((item) => item.status === 'queued');
          if (!essay) {
            batch.gradeJob.state = 'done';
            batch.gradeJob.current = 0;
            batch.gradeJob.finishedAt = new Date().toISOString();
            return { done: true };
          }
          essay.status = 'grading';
          batch.gradeJob.current = essay.no;
          return {
            done: false,
            batch: publicBatch(batch),
            essay: publicBatch(essay)
          };
        });
        if (claim.result.done) break;

        const { batch, essay } = claim.result;
        try {
          const result = await gradeEssay(batch, essay);
          await store.mutate(ownerKey, (workspace) => {
            const currentBatch = findBatch(workspace, batchId);
            const currentEssay = currentBatch && currentBatch.essays.find((item) => item.id === essay.id);
            if (!currentBatch || !currentEssay || !currentBatch.gradeJob) return;
            currentEssay.ai = result;
            currentEssay.aiError = '';
            currentEssay.status = 'done';
            currentEssay.identifier = {
              title: result.essayTitle || '',
              firstSentence: result.firstSentence || ''
            };
            currentBatch.gradeJob.completed = Math.min(
              currentBatch.gradeJob.total,
              Number(currentBatch.gradeJob.completed || 0) + 1
            );
          });
          scheduleAutoAnnotate(store, ownerKey, batchId, essay.id);
        } catch (error) {
          await store.mutate(ownerKey, (workspace) => {
            const currentBatch = findBatch(workspace, batchId);
            const currentEssay = currentBatch && currentBatch.essays.find((item) => item.id === essay.id);
            if (!currentBatch || !currentEssay || !currentBatch.gradeJob) return;
            currentEssay.status = 'error';
            currentEssay.aiError = cleanText(error.message || error, 1000);
            currentBatch.gradeJob.completed = Math.min(
              currentBatch.gradeJob.total,
              Number(currentBatch.gradeJob.completed || 0) + 1
            );
            currentBatch.gradeJob.lastError = currentEssay.aiError;
          });
        }
      }
    } catch (error) {
      await store.mutate(ownerKey, (workspace) => {
        const batch = findBatch(workspace, batchId);
        if (!batch || !batch.gradeJob) return;
        batch.gradeJob.state = 'error';
        batch.gradeJob.lastError = cleanText(error.message || error, 1000);
        batch.gradeJob.finishedAt = new Date().toISOString();
      }).catch(() => {});
    } finally {
      activeJobs.delete(jobKey);
    }
  })();
  activeJobs.set(jobKey, promise);
  return promise;
}

async function getGradeStatus(store, ownerKey, batchId) {
  const workspace = await store.read(ownerKey);
  const batch = findBatch(workspace, batchId);
  if (!batch) throw Object.assign(new Error('批次不存在'), { status: 404 });
  if (batch.gradeJob && batch.gradeJob.state === 'running') {
    const jobKey = `${ownerKey}:${batchId}`;
    if (!activeJobs.has(jobKey)) setImmediate(() => runGradeJob(store, ownerKey, batchId));
  }
  return publicBatch(batch);
}

/* 批改串行，60 篇可能跑满临时链接的 1 小时有效期。
   小程序在进度轮询时给还没开始的作文续一次图片链接。 */
async function refreshGradeUrls(store, ownerKey, batchId, imageUrls) {
  const mutation = await store.mutate(ownerKey, (workspace) => {
    const batch = findBatch(workspace, batchId);
    if (!batch) throw Object.assign(new Error('批次不存在'), { status: 404 });
    if (!batch.gradeJob || batch.gradeJob.state !== 'running') return { updated: 0 };
    let updated = 0;
    batch.essays.forEach((essay) => {
      if (essay.status !== 'queued') return;
      const url = imageUrls && imageUrls[essay.id];
      if (!url) return;
      essay.imageUrl = cleanText(url, 4000);
      updated += 1;
    });
    return { updated };
  });
  return mutation.result;
}

/* 批改完成后的自动定位串行排队，避免一个批次里多张图并发请求 AI。 */
let annotateChain = Promise.resolve();

function scheduleAutoAnnotate(store, ownerKey, batchId, essayId) {
  annotateChain = annotateChain
    .then(() => autoAnnotate(store, ownerKey, batchId, essayId))
    .catch(() => {});
}

async function autoAnnotate(store, ownerKey, batchId, essayId) {
  let imageUrl = '';
  try {
    const workspace = await store.read(ownerKey);
    const batch = findBatch(workspace, batchId);
    const essay = batch && batch.essays.find((item) => item.id === essayId);
    if (!essay || !essay.imageUrl) return;
    const errors = errorsOf(essay);
    if (!errors.length) return;
    imageUrl = essay.imageUrl;
  } catch (error) {
    return;
  }
  try {
    await locateEssayAnnotations(store, ownerKey, { batchId, essayId, imageUrl });
  } catch (error) {
    await store.mutate(ownerKey, (workspace) => {
      const batch = findBatch(workspace, batchId);
      const essay = batch && batch.essays.find((item) => item.id === essayId);
      if (essay) essay.annotateError = cleanText(error.message || error, 300);
    }).catch(() => {});
  }
}

function numIn(value, lo, hi) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  return Math.max(lo, Math.min(hi, parsed));
}

function round4(value) {
  return Math.round(value * 10000) / 10000;
}

/* 教师拖动结果的收敛：i 必须落在纠错清单范围内，坐标裁剪到 0—1，
   输出数组永远与纠错清单等长（缺失的一律补 found:false），保证与 1.0 的存储口径一致。 */
function sanitizeAnnotateItems(raw, errorCount) {
  const list = Array.isArray(raw) ? raw.slice(0, 200) : [];
  const byIndex = new Map();
  list.forEach((item) => {
    if (!item || typeof item !== 'object') return;
    const index = Number(item.i);
    if (!Number.isInteger(index) || index < 0 || index >= errorCount || byIndex.has(index)) return;
    const found = item.found !== false;
    const x = numIn(item.x, 0, 1) || 0;
    const y = numIn(item.y, 0, 1) || 0;
    const w = found ? Math.min(numIn(item.w, 0.005, 1) || 0.15, 1 - x) : 0;
    const h = found ? Math.min(numIn(item.h, 0.004, 1) || 0.03, 1 - y) : 0;
    byIndex.set(index, {
      i: index,
      found,
      x: round4(x),
      y: round4(y),
      w: round4(Math.max(0.005, w)),
      h: round4(Math.max(0.004, h))
    });
  });
  const items = [];
  for (let i = 0; i < errorCount; i += 1) {
    items.push(byIndex.get(i) || { i, found: false, x: 0, y: 0, w: 0, h: 0 });
  }
  return items;
}

async function locateEssayAnnotations(store, ownerKey, body) {
  // AI 调用放在写锁外：定位一张图可能要十几秒，不能占着全局写锁。
  // 流程是「读快照 → 锁外调 AI → 落库前重新校验」。
  const workspace = await store.read(ownerKey);
  const batch = findBatch(workspace, body.batchId);
  if (!batch) throw Object.assign(new Error('批次不存在'), { status: 404 });
  const essay = batch.essays.find((item) => item.id === body.essayId);
  if (!essay) throw Object.assign(new Error('作文记录不存在'), { status: 404 });
  const errors = errorsOf(essay);
  if (!errors.length) {
    throw Object.assign(new Error('这篇还没有逐句纠错，先完成批改再定位'), { status: 400 });
  }
  const imageUrl = cleanText(body.imageUrl, 4000);
  if (!imageUrl) {
    throw Object.assign(new Error('缺少作文图片地址，请重新进入详情页后重试'), { status: 400 });
  }
  const located = await locateAnnotations(errors, imageUrl);
  return store.mutate(ownerKey, (fresh) => {
    const currentBatch = findBatch(fresh, body.batchId);
    const currentEssay = currentBatch && currentBatch.essays.find((item) => item.id === body.essayId);
    if (!currentBatch || !currentEssay) {
      throw Object.assign(new Error('这篇作文或所在批次已被删除，定位结果未保存'), { status: 404 });
    }
    const currentErrors = errorsOf(currentEssay);
    if (!currentErrors.length) {
      throw Object.assign(new Error('这篇还没有逐句纠错，先完成批改再定位'), { status: 400 });
    }
    if (currentErrors.length !== errors.length) {
      throw Object.assign(
        new Error('纠错清单在定位期间发生了变化，请重新定位'),
        { status: 409 }
      );
    }
    currentEssay.annotate = {
      version: 1,
      items: located.items,
      sig: annotateSigOf(currentErrors),
      updatedAt: new Date().toISOString()
    };
    currentEssay.annotateError = '';
    return {
      essay: publicBatch(currentEssay),
      located: located.locatedCount,
      missed: located.missedCount,
      // 只能整行标注、建议老师核一眼的条数（定位可靠时是 0）
      coarse: located.coarseCount || 0,
      // 诊断用：模型给的行号、匹配分、分级。只在响应里，不落库
      detail: located.detail || []
    };
  });
}

async function saveEssayAnnotations(store, ownerKey, body) {
  return store.mutate(ownerKey, (workspace) => {
    const batch = findBatch(workspace, body.batchId);
    if (!batch) throw Object.assign(new Error('批次不存在'), { status: 404 });
    const essay = batch.essays.find((item) => item.id === body.essayId);
    if (!essay) throw Object.assign(new Error('作文记录不存在'), { status: 404 });
    const errors = errorsOf(essay);
    const items = sanitizeAnnotateItems(body.items, errors.length);
    essay.annotate = {
      version: 1,
      items,
      sig: annotateSigOf(errors),
      updatedAt: new Date().toISOString()
    };
    essay.annotateError = '';
    return { essay: publicBatch(essay) };
  });
}

async function saveReview(store, ownerKey, body) {
  return store.mutate(ownerKey, (workspace) => {
    const batch = findBatch(workspace, body.batchId);
    if (!batch) throw Object.assign(new Error('批次不存在'), { status: 404 });
    const essay = batch.essays.find((item) => item.id === body.essayId);
    if (!essay) throw Object.assign(new Error('作文记录不存在'), { status: 404 });
    const review = body.review && typeof body.review === 'object' ? body.review : {};
    const dimensionsInput = review.dimensions || {};
    // 四维上限跟随批次满分折算为整数（如 20 分制：内容 0—8、结构 0—2）
    const dimensionLimits = dimensionMaxes(batchMaxScore(batch));
    const dimensionNames = { content: '内容', language: '语言', structure: '结构', handwriting: '书写' };
    const dimensions = {};
    for (const key of Object.keys(dimensionLimits)) {
      const value = Number(dimensionsInput[key]);
      if (!Number.isFinite(value) || value < 0 || value > dimensionLimits[key]) {
        throw Object.assign(new Error(
          `四维得分不合法：${dimensionNames[key]} 0—${dimensionMaxText(dimensionLimits[key])}`
        ), { status: 400 });
      }
      dimensions[key] = Math.round(value * 10) / 10;
    }
    // 总分只认四维合计，不再单独提交或单独生成
    const score = dimensions.content + dimensions.language + dimensions.structure + dimensions.handwriting;
    const transcription = cleanText(review.transcription, 12000);
    const pointsDetail = Array.isArray(review.pointsDetail)
      ? review.pointsDetail
      : (essay.ai && Array.isArray(essay.ai.pointsDetail) ? essay.ai.pointsDetail : []);
    const errors = Array.isArray(review.errors)
      ? review.errors
      : (essay.ai && Array.isArray(essay.ai.errors) ? essay.ai.errors : []);
    const deductions = Array.isArray(review.deductions)
      ? review.deductions
      : (essay.ai && Array.isArray(essay.ai.deductions) ? essay.ai.deductions : []);
    const normalized = Object.assign({}, essay.ai || {}, review, {
      score,
      tier: cleanText(review.tier, 50),
      dimensions,
      transcription,
      // 词数不信任识别时的旧值，永远按最终保存的原文重算
      wordCount: countEnglishWords(transcription),
      deductions: stringArray(deductions, 20, 500),
      problems: stringArray(review.problems, 20, 500),
      suggestions: stringArray(review.suggestions, 20, 500),
      comment: cleanText(review.comment, 1000),
      teacherNote: cleanText(review.teacherNote, 1000),
      pointsDetail: pointsDetail
        .map((point) => ({
          point: cleanText(point && point.point, 1000),
          covered: !!(point && point.covered),
          note: cleanText(point && point.note, 500)
        }))
        .filter((point) => point.point),
      errors: errors
        .map((error) => ({
          text: cleanText(error && error.text, 1000),
          fix: cleanText(error && error.fix, 1000),
          type: cleanText(error && error.type, 100),
          note: cleanText(error && error.note, 500)
        }))
        .filter((error) => error.text),
      confirmed: true
    });
    essay.review = normalized;
    essay.reviewed = true;
    // 批次列表展示的标题和首句同样以修订后的原文为准
    essay.identifier = deriveIdentifier(transcription);
    return { essay: publicBatch(essay) };
  });
}

async function deleteEssay(store, ownerKey, body) {
  return store.mutate(ownerKey, (workspace) => {
    const batch = findBatch(workspace, body.batchId);
    if (!batch) throw Object.assign(new Error('批次不存在'), { status: 404 });
    const index = batch.essays.findIndex((item) => item.id === body.essayId);
    if (index === -1) throw Object.assign(new Error('作文记录不存在'), { status: 404 });
    const [removed] = batch.essays.splice(index, 1);
    return { deleted: true, fileId: removed.fileId, idFileId: removed.idFileId || '' };
  });
}

/* 绑定 / 解绑一篇作文：studentId 为空串表示解绑。
   学生身份只是元数据，不进入 AI 批改（评分提示词只用题目、要点和编号）。
   老师手动点的绑定记成 identity.source = 'manual'：之后自动识别不得改，
   只有老师再点「识别姓名」（force）才会以新识别为准。 */
async function bindEssay(store, ownerKey, body) {
  return store.mutate(ownerKey, (workspace) => {
    const batch = findBatch(workspace, body.batchId);
    if (!batch) throw Object.assign(new Error('批次不存在'), { status: 404 });
    const essay = batch.essays.find((item) => item.id === body.essayId);
    if (!essay) throw Object.assign(new Error('作文记录不存在'), { status: 404 });
    const studentId = cleanText(body.studentId, 80);
    const student = studentId
      ? workspace.students.find((item) => item.id === studentId)
      : null;
    if (studentId && !student) {
      throw Object.assign(new Error('学生不存在，请刷新名单后重试'), { status: 400 });
    }
    essay.studentId = studentId;
    if (student) {
      const klass = workspace.classes.find((item) => item.id === student.classId);
      essay.identity = {
        name: student.name,
        className: klass ? klass.name : '',
        seatNo: student.seatNo || '',
        source: 'manual',
        updatedAt: new Date().toISOString()
      };
    } else {
      essay.identity = null;
    }
    essay.nameCandidates = [];
    return { essay: publicBatch(essay) };
  });
}

/* 按名单顺序绑定：学号小的学生对应序号靠前的作文。
   mode 'fill' 只补没有绑定的作文；'all' 全部重排（会覆盖手工调整）。 */
async function bindBatchByOrder(store, ownerKey, body) {
  return store.mutate(ownerKey, (workspace) => {
    const batch = findBatch(workspace, body.batchId);
    if (!batch) throw Object.assign(new Error('批次不存在'), { status: 404 });
    if (!batch.classId) {
      throw Object.assign(new Error('这个批次没有选班级，先在「改题目」里选上班级'), { status: 400 });
    }
    const roster = require('./roster');
    const students = roster
      .sortStudents(workspace.students.filter((item) => item.classId === batch.classId))
      .slice(0, 500);
    if (!students.length) {
      throw Object.assign(new Error('该班名单是空的，先去「班级与学生」导入名单'), { status: 400 });
    }
    const essays = (batch.essays || []).slice().sort((a, b) => (Number(a.no) || 0) - (Number(b.no) || 0));
    // fill 与 all 都按整批顺序对号：第 i 篇作文对应名单第 i 个学生。
    // fill 只写没有绑定的作文，已手工调整过的保持不动。
    const fillOnly = body.mode !== 'all';
    let bound = 0;
    essays.forEach((essay, index) => {
      if (fillOnly && essay.studentId) return;
      if (index >= students.length) return;
      essay.studentId = students[index].id;
      bound += 1;
    });
    // 统计按操作后的真实状态算：还剩几篇没绑、几个学生没分到作文
    const essaysWithoutStudent = essays.filter((essay) => !essay.studentId).length;
    const usedStudents = new Set(
      essays.map((essay) => essay.studentId).filter(Boolean)
    );
    return {
      bound,
      essaysWithoutStudent,
      studentsWithoutEssay: students.length - usedStudents.size
    };
  });
}

/* ---------- 名单外姓名确认：入名单并绑定 ---------- */

/* 老师在绑定面板里确认卷面认出的姓名（可改）：
   - 名单里已有同名学生 → 直接绑定，绝不建第二条；
   - 没有 → 加进班级名单。批次已挂班级就进那个班；没挂时按传入班名找 /
     建新班并挂到批次上（班名前端只问一次，之后走这条路径不再问）。
   确认后的绑定与手动绑定同口径（identity.source = 'manual'），自动识别不会再改。 */
async function confirmEssayName(store, ownerKey, body) {
  const roster = require('./roster');
  const name = cleanText(body.name, 20);
  if (!roster.NAME_PATTERN.test(name)) {
    throw Object.assign(new Error('请填 2—4 字的姓名'), { status: 400 });
  }
  return store.mutate(ownerKey, (workspace) => {
    const batch = findBatch(workspace, body.batchId);
    if (!batch) throw Object.assign(new Error('批次不存在'), { status: 404 });
    const essay = batch.essays.find((item) => item.id === body.essayId);
    if (!essay) throw Object.assign(new Error('作文记录不存在'), { status: 404 });

    // 1. 班级：优先批次已挂的；没挂时按传入班名找，找不到就建新班并挂到批次上
    let klass = batch.classId
      ? workspace.classes.find((item) => item.id === batch.classId)
      : null;
    const className = cleanText(body.className, 40);
    let createdClass = false;
    if (!klass && className) {
      klass = workspace.classes.find((item) => item.name === className) || null;
    }
    if (!klass && className) {
      if (workspace.classes.length >= roster.MAX_CLASSES) {
        throw Object.assign(new Error('班级数量已达上限（50 个）'), { status: 409 });
      }
      klass = {
        id: uid('c_'),
        name: className,
        createdAt: new Date().toISOString()
      };
      workspace.classes.push(klass);
      createdClass = true;
    }
    if (!klass) {
      throw Object.assign(new Error('这个批次还没挂班级，先填一个班级名，名单按班级归档'), { status: 400 });
    }
    // 确认姓名顺手把班挂上时，同批其它识别过但没绑定的作文也有名单可对了——返回去排队重扫
    const attachedClass = !batch.classId;
    if (attachedClass) {
      batch.classId = klass.id;
      batch.className = klass.name;
    }

    // 2. 学生：同名直接绑，没有就入名单；卷面认到的考号顺手补进空着的学号
    const seatNo = cleanText(body.seatNo, 32).replace(/[^\d]/g, '').slice(0, 8);
    let student = workspace.students.find((item) => item.classId === klass.id && item.name === name);
    let createdStudent = false;
    if (!student) {
      if (workspace.students.length >= roster.MAX_STUDENTS) {
        throw Object.assign(new Error('学生数量已达上限'), { status: 409 });
      }
      student = {
        id: uid('s_'),
        classId: klass.id,
        name,
        seatNo,
        createdAt: new Date().toISOString()
      };
      workspace.students.push(student);
      createdStudent = true;
    } else if (!student.seatNo && seatNo) {
      student.seatNo = seatNo;
    }

    // 3. 绑定（与手动绑定同口径）
    essay.studentId = student.id;
    essay.identity = {
      name: student.name,
      className: klass.name,
      seatNo: student.seatNo || '',
      source: 'manual',
      updatedAt: new Date().toISOString()
    };
    essay.nameCandidates = [];
    const rescanIds = attachedClass
      ? batch.essays
        .filter((item) => item.id !== essay.id && item.idFileId && !item.studentId
          && !(item.identity && item.identity.source === 'manual'))
        .map((item) => item.id)
      : [];
    return {
      essay: publicBatch(essay),
      student: { id: student.id, classId: klass.id, name: student.name, seatNo: student.seatNo || '' },
      createdStudent,
      createdClass,
      rescanIds
    };
  });
}

/* ---------- 卷首身份识别（姓名 / 班级 / 考号） ---------- */

/* 把一次识别 + 名单核定的结果落到作文上，返回是否落了库。
   cur.source === 'manual'（老师手动绑定过）时不动，除非 force（老师自己点了「识别姓名」）。
   名单核定的姓名优先：考号是数字，最不容易认错；冲突时也先按考号定，另一种读法留作候选。 */
function applyIdentityToEssay(essay, merged, read, force) {
  const cur = essay.identity || {};
  const has = (v) => !!String(v === undefined || v === null ? '' : v).trim();
  if (cur.source === 'manual' && !force) return false;
  const rosterName = merged.matchedBy && has(merged.rosterName) ? merged.rosterName : '';
  let name;
  if (force) name = has(rosterName) ? rosterName : (has(read.name) ? read.name : cur.name);
  else if (has(rosterName)) name = rosterName;
  else name = has(cur.name) ? cur.name : read.name;
  const nameOut = String(name || '');
  const classOut = String((force
    ? (has(merged.className) ? merged.className : cur.className)
    : (has(cur.className) ? cur.className : merged.className)) || '');
  const seatOut = String((force
    ? (has(merged.seatNo) ? merged.seatNo : cur.seatNo)
    : (has(cur.seatNo) ? cur.seatNo : merged.seatNo)) || '');
  let source = cur.source || 'none';
  if (has(rosterName) && nameOut === rosterName) source = 'roster';
  else if (!has(cur.name) && has(nameOut)) source = 'ai';
  essay.identity = {
    name: nameOut,
    className: classOut,
    seatNo: seatOut,
    source,
    updatedAt: new Date().toISOString()
  };
  essay.nameCandidates = (merged.candidates || []).filter((c) => c.name !== nameOut);
  essay.idScan = {
    at: new Date().toISOString(),
    read: { name: read.name, className: read.className, seatNo: read.seatNo },
    matchedBy: merged.matchedBy || '',
    note: merged.note || '',
    evidence: merged.evidence || ''
  };
  essay.idError = '';
  return true;
}

/* 按名单核定的姓名 / 考号找到要绑的学生：只在批次挂的班级里找，
   姓名（名单核定过的写法）优先，考号兜底。找不到返回 ''，不硬绑。 */
function rosterStudentOf(workspace, batch, merged) {
  const name = String(merged.rosterName || '').trim();
  const seat = String(merged.seatNo || '').trim();
  if (!name && !seat) return null;
  const inClass = batch.classId
    ? workspace.students.filter((item) => item.classId === batch.classId)
    : workspace.students;
  return inClass.find((item) => (name && item.name === name) || (seat && digitsMatch(item.seatNo, seat))) || null;
}

function digitsMatch(a, b) {
  const left = String(a || '').replace(/[^\d]/g, '');
  const right = String(b || '').replace(/[^\d]/g, '');
  return !!left && left === right;
}

/* 名单外姓名的自动入班：本班同名直接复用（绝不建第二条）；
   没有就建档，卷面认到的考号只在没被同班别人占用时才补上。 */
function autoAddRosterStudent(workspace, classId, name, seatNo) {
  const seat = String(seatNo || '').replace(/[^\d]/g, '').slice(0, 8);
  let student = workspace.students.find((item) => item.classId === classId && item.name === name);
  let created = false;
  if (!student) {
    const seatTaken = !!seat && workspace.students.some((item) =>
      item.classId === classId && item.seatNo && digitsOf(item.seatNo) === seat
    );
    student = {
      id: uid('s_'),
      classId,
      name,
      seatNo: seatTaken ? '' : seat,
      createdAt: new Date().toISOString()
    };
    workspace.students.push(student);
    created = true;
  } else if (!student.seatNo && seat) {
    const seatTaken = workspace.students.some((item) =>
      item.id !== student.id && item.classId === classId && item.seatNo && digitsOf(item.seatNo) === seat
    );
    if (!seatTaken) student.seatNo = seat;
  }
  return { student, created };
}

/* 读原图 → 认身份 → 名单核定 → 落库绑定。AI 请求在写锁外跑，落库前重新校验。
   body: { batchId, essayId, imageUrl?, force? }
   imageUrl 不传就用登记时存的原图地址（临时链接 1 小时过期，过期后由前端续了再调）。 */
async function scanEssayIdentity(store, ownerKey, body) {
  const workspace = await store.read(ownerKey);
  const batch = findBatch(workspace, body.batchId);
  if (!batch) throw Object.assign(new Error('批次不存在'), { status: 404 });
  const essay = batch.essays.find((item) => item.id === body.essayId);
  if (!essay) throw Object.assign(new Error('作文记录不存在'), { status: 404 });
  if (essay.identity && essay.identity.source === 'manual' && !body.force) {
    return {
      essay: publicBatch(essay),
      skipped: true,
      reason: 'manual',
      matchedBy: '',
      note: '这篇是老师手动绑定的，自动识别不改动；要重新认请在面板里再点一次「识别姓名」'
    };
  }
  const imageUrl = cleanText(body.imageUrl, 4000) || essay.idImageUrl;
  if (!imageUrl) {
    throw Object.assign(new Error(
      '这篇没有可识别的原图（可能是旧版上传或原图没传上）。重新上传作文照片后才能识别姓名'
    ), { status: 400 });
  }

  // 本班名单附进请求，辅助模型辨认潦草手写；没有名单就裸认
  const classId = batch.classId
    ? batch.classId
    : (workspace.classes.find((item) => item.name === batch.className) || {}).id || '';
  const classStudents = classId
    ? workspace.students.filter((item) => item.classId === classId)
    : workspace.students;
  const hasRoster = classStudents.length > 0;
  const rosterLines = classStudents
    .slice(0, 200)
    .map((item) => (item.seatNo ? `${item.seatNo} ${item.name}` : item.name));

  const read = await readIdentity(imageUrl, rosterLines, hasRoster);
  const merged = reconcileWithRoster(workspace.students, workspace.classes, batch, read);

  const mutation = await store.mutate(ownerKey, (fresh) => {
    const currentBatch = findBatch(fresh, body.batchId);
    const currentEssay = currentBatch && currentBatch.essays.find((item) => item.id === body.essayId);
    if (!currentBatch || !currentEssay) {
      throw Object.assign(new Error('识别已完成，但这篇作文或所在批次已被删除，结果未能保存'), { status: 404 });
    }
    const applied = applyIdentityToEssay(currentEssay, merged, read, !!body.force);
    // 名单核定出姓名 → 按名单绑定；认出名字但名单外 → 默认按卷面名字入本班名单并绑定
    // （自动识别口径，界面标注「自动识别」，老师可改绑 / 改名）；批次没挂班级时没法入名单，
    // 留待绑定面板 / 详情页的「确认姓名」流程（问一次班名）。force 重认什么都没认出来才解绑。
    if (applied && merged.rosterName) {
      const student = rosterStudentOf(fresh, currentBatch, merged);
      currentEssay.studentId = student ? student.id : '';
    } else if (applied && String(merged.name || '').trim() && currentBatch.classId) {
      const auto = autoAddRosterStudent(fresh, currentBatch.classId, merged.name, merged.seatNo);
      currentEssay.studentId = auto.student.id;
      if (currentEssay.idScan) {
        currentEssay.idScan.autoAdded = auto.created;
        currentEssay.idScan.note = [
          merged.note,
          `卷面名字不在名单里，已自动按「${merged.name}」加入班级名单并绑定（可修改）`
        ].filter(Boolean).join('；');
      }
    } else if (applied && forceScan(body) && !String(merged.name || '').trim()) {
      currentEssay.studentId = '';
    }
    return {
      essay: publicBatch(currentEssay),
      skipped: false,
      matchedBy: merged.matchedBy || '',
      note: merged.note || '',
      name: String((currentEssay.identity || {}).name || '')
    };
  });
  return mutation.result;
}

function forceScan(body) {
  return !!(body && body.force);
}

/* 登记后的自动识别排队：一个批次里多张图串行请求 AI，避免上传一批 20 张就并发 20 个请求。
   识别失败（没原图 / AI 出错）静默吞掉：不拦上传，老师点「识别姓名」可以重跑。 */
let idChain = Promise.resolve();

function scheduleAutoIdentity(store, ownerKey, batchId, essayId) {
  idChain = idChain
    .then(() => scanEssayIdentity(store, ownerKey, { batchId, essayId }))
    .catch(() => {});
  return idChain;
}

/* 导出时按作文上的 studentId 查名单；旧数据没绑定就留空列。 */
async function studentsMapOf(store, ownerKey) {
  const { listRoster } = require('./roster');
  const workspace = await store.read(ownerKey);
  const map = new Map();
  workspace.students.forEach((student) => {
    const klass = workspace.classes.find((item) => item.id === student.classId);
    map.set(student.id, {
      name: student.name,
      seatNo: student.seatNo || '',
      className: klass ? klass.name : ''
    });
  });
  return map;
}

async function exportCsv(store, ownerKey, batchId) {
  const batch = await getBatch(store, ownerKey, batchId);
  const students = await studentsMapOf(store, ownerKey);
  const rows = [[
    '编号', '姓名', '学号', '最终得分', '档次', '内容', '语言', '结构', '书写',
    '四维合计', '词数', '核心问题', '改进建议', '复查状态'
  ]];
  batch.essays.forEach((essay) => {
    const result = effectiveResult(essay) || {};
    const dimensions = result.dimensions || {};
    const student = students.get(essay.studentId) || {};
    rows.push([
      `${essay.no} 号`,
      student.name || '',
      student.seatNo || '',
      result.score === undefined ? '' : result.score,
      result.tier || '',
      dimensions.content === undefined ? '' : dimensions.content,
      dimensions.language === undefined ? '' : dimensions.language,
      dimensions.structure === undefined ? '' : dimensions.structure,
      dimensions.handwriting === undefined ? '' : dimensions.handwriting,
      result.dimensions ? dimensionTotal(result) : '',
      result.wordCount || '',
      (result.problems || []).join('；'),
      (result.suggestions || []).join('；'),
      essay.reviewed ? '已编辑' : (essay.status === 'done' ? '待编辑' :
        essay.status === 'error' ? '批改失败' : '未批改')
    ]);
  });
  const csv = rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
  return {
    filename: `${safeFileBase(batch.shortTitle || batch.title)}_${safeFileBase(batch.className || '未填班级')}_成绩表.csv`,
    csv
  };
}

async function exportDocx(store, ownerKey, batchId) {
  const batch = await getBatch(store, ownerKey, batchId);
  const students = await studentsMapOf(store, ownerKey);
  const buffer = buildReportDocx(batch, batch.essays || [], students);
  if (buffer.length > 700 * 1024) {
    throw Object.assign(new Error('本批报告较大，请减少一次导出的作文数量后重试'), { status: 413 });
  }
  return {
    filename: `${safeFileBase(batch.shortTitle || batch.title)}_${safeFileBase(batch.className || '未填班级')}_学生报告.docx`,
    base64: buffer.toString('base64'),
    size: buffer.length
  };
}

function csvCell(value) {
  let text = String(value === undefined || value === null ? '' : value);
  if (/^[=+\-@\t\r]/.test(text.trimStart())) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/* ---------- 适配水平优化范文 ---------- */

async function essayModel(store, ownerKey, body) {
  // 模型调用放在写锁外：生成一篇范文可能要十几秒，不能占着全局写锁
  const workspace = await store.read(ownerKey);
  const batch = findBatch(workspace, body.batchId);
  if (!batch) throw Object.assign(new Error('批次不存在'), { status: 404 });
  const essay = batch.essays.find((item) => item.id === body.essayId);
  if (!essay) throw Object.assign(new Error('作文记录不存在'), { status: 404 });
  const result = effectiveResult(essay);
  if (!result || isEmptyResult(result)) {
    throw Object.assign(new Error('这篇还没有批改结果，先完成批改再生成范文'), { status: 400 });
  }
  const built = await essayModelEssay(batch, essay, result);
  return store.mutate(ownerKey, (fresh) => {
    const currentBatch = findBatch(fresh, body.batchId);
    const currentEssay = currentBatch && currentBatch.essays.find((item) => item.id === body.essayId);
    if (!currentBatch || !currentEssay) {
      throw Object.assign(new Error('这篇作文或所在批次已被删除，范文未能保存'), { status: 404 });
    }
    // 教师在复核里改过范文时不覆盖：以老师拍板的为准
    const reviewText = currentEssay.reviewed && currentEssay.review && currentEssay.review.modelEssay
      ? String(currentEssay.review.modelEssay).trim() : '';
    if (!reviewText) {
      currentEssay.modelEssayRes = {
        text: built.text,
        notes: built.notes,
        keyPhrases: built.keyPhrases,
        at: new Date().toISOString()
      };
    }
    return { essay: publicBatch(currentEssay), modelEssay: built };
  });
}

/* ---------- AI 班级共性分析与教学建议 ---------- */

async function batchAnalysis(store, ownerKey, batchId) {
  const workspace = await store.read(ownerKey);
  const batch = findBatch(workspace, batchId);
  if (!batch) throw Object.assign(new Error('批次不存在'), { status: 404 });
  const scored = (batch.essays || []).some((essay) => {
    const r = effectiveResult(essay);
    return r && r.score !== undefined && !isEmptyResult(r);
  });
  if (!scored) throw Object.assign(new Error('这个批次还没有批改结果，先批改再生成共性分析'), { status: 400 });
  const built = await classAnalysis(batch);
  return store.mutate(ownerKey, (fresh) => {
    const currentBatch = findBatch(fresh, batchId);
    if (!currentBatch) throw Object.assign(new Error('批次已被删除，分析未能保存'), { status: 404 });
    currentBatch.classAnalysis = {
      commonStrengths: built.commonStrengths,
      commonProblems: built.commonProblems,
      guidance: built.guidance,
      at: new Date().toISOString()
    };
    return { batch: publicBatch(currentBatch), analysis: currentBatch.classAnalysis };
  });
}

module.exports = {
  batchSummary,
  createBatch,
  getBatch,
  updateBatch,
  deleteBatch,
  registerEssay,
  startGrade,
  getGradeStatus,
  refreshGradeUrls,
  saveReview,
  locateEssayAnnotations,
  saveEssayAnnotations,
  deleteEssay,
  bindEssay,
  bindBatchByOrder,
  confirmEssayName,
  autoAddRosterStudent,
  scanEssayIdentity,
  scheduleAutoIdentity,
  exportCsv,
  exportDocx,
  essayModel,
  batchAnalysis,
  effectiveModelEssay
};
