'use strict';

const { uid, cleanText, stringArray, safeFileBase } = require('./util');
const { gradeEssay } = require('./ai');
const { effectiveResult, dimensionTotal } = require('./result');
const { buildReportDocx } = require('./docx');

const activeJobs = new Map();

function findBatch(workspace, batchId) {
  return workspace.batches.find((batch) => batch.id === batchId);
}

function cloudPathFromFileId(fileId) {
  const match = /^cloud:\/\/[^/]+\/(.+)$/.exec(String(fileId || ''));
  return match ? match[1] : '';
}

function publicBatch(batch) {
  return JSON.parse(JSON.stringify(batch));
}

function batchSummary(batch) {
  const essays = batch.essays || [];
  return {
    id: batch.id,
    title: batch.title,
    className: batch.className || '',
    createdAt: batch.createdAt,
    essayCount: essays.length,
    graded: essays.filter((essay) => essay.status === 'done').length,
    reviewed: essays.filter((essay) => essay.reviewed).length,
    gradeState: batch.gradeJob && batch.gradeJob.state || 'idle'
  };
}

async function createBatch(store, ownerKey, body) {
  return store.mutate(ownerKey, (workspace) => {
    const batch = {
      id: uid('b_'),
      title: cleanText(body.title, 2000) || '未命名作文题',
      className: cleanText(body.className, 80),
      wordLimit: cleanText(body.wordLimit, 80),
      format: cleanText(body.format, 80),
      points: stringArray(body.points, 20, 1000),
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
    if (body.title !== undefined) batch.title = cleanText(body.title, 2000) || '未命名作文题';
    if (body.className !== undefined) batch.className = cleanText(body.className, 80);
    if (body.wordLimit !== undefined) batch.wordLimit = cleanText(body.wordLimit, 80);
    if (body.format !== undefined) batch.format = cleanText(body.format, 80);
    if (body.points !== undefined) {
      const points = stringArray(body.points, 20, 500);
      if (!points.length) throw Object.assign(new Error('请至少填写一个核心要点'), { status: 400 });
      batch.points = points;
    }
    return publicBatch(batch);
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
    const fileIds = (batch.essays || []).map((essay) => essay.fileId).filter(Boolean);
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
    const nextNo = batch.essays.reduce((max, essay) => Math.max(max, Number(essay.no) || 0), 0) + 1;
    const essay = {
      id: uid('e_'),
      no: nextNo,
      fileId,
      cloudPath,
      imageUrl: cleanText(body.imageUrl, 4000),
      fileName: cleanText(body.fileName, 200),
      crop: body.crop && typeof body.crop === 'object' ? body.crop : null,
      status: 'pending',
      ai: null,
      aiError: '',
      review: null,
      reviewed: false,
      identifier: { title: '', firstSentence: '' },
      createdAt: new Date().toISOString()
    };
    batch.essays.push(essay);
    return { essay: publicBatch(essay), duplicate: false };
  });
}

async function startGrade(store, ownerKey, batchId, imageUrls) {
  const mutation = await store.mutate(ownerKey, (workspace) => {
    const batch = findBatch(workspace, batchId);
    if (!batch) throw Object.assign(new Error('批次不存在'), { status: 404 });
    if (batch.gradeJob && batch.gradeJob.state === 'running') {
      return { alreadyRunning: true, batch: publicBatch(batch) };
    }
    const candidates = batch.essays.filter((essay) => essay.status === 'pending' || essay.status === 'error');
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

async function saveReview(store, ownerKey, body) {
  return store.mutate(ownerKey, (workspace) => {
    const batch = findBatch(workspace, body.batchId);
    if (!batch) throw Object.assign(new Error('批次不存在'), { status: 404 });
    const essay = batch.essays.find((item) => item.id === body.essayId);
    if (!essay) throw Object.assign(new Error('作文记录不存在'), { status: 404 });
    const review = body.review && typeof body.review === 'object' ? body.review : {};
    const score = Number(review.score);
    if (!Number.isFinite(score) || score < 0 || score > 25) {
      throw Object.assign(new Error('总分应为 0—25 的整数'), { status: 400 });
    }
    const dimensions = review.dimensions || {};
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
      score: Math.round(score),
      tier: cleanText(review.tier, 50),
      dimensions: {
        content: Number(dimensions.content) || 0,
        language: Number(dimensions.language) || 0,
        structure: Number(dimensions.structure) || 0,
        handwriting: Number(dimensions.handwriting) || 0
      },
      transcription,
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
    return { deleted: true, fileId: removed.fileId };
  });
}

async function exportCsv(store, ownerKey, batchId) {
  const batch = await getBatch(store, ownerKey, batchId);
  const rows = [[
    '编号', '最终得分', '档次', '内容', '语言', '结构', '书写',
    '四维合计', '词数', '核心问题', '改进建议', '复查状态'
  ]];
  batch.essays.forEach((essay) => {
    const result = effectiveResult(essay) || {};
    const dimensions = result.dimensions || {};
    rows.push([
      `${essay.no} 号`,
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
    filename: `${safeFileBase(batch.title)}_${safeFileBase(batch.className || '未填班级')}_成绩表.csv`,
    csv
  };
}

async function exportDocx(store, ownerKey, batchId) {
  const batch = await getBatch(store, ownerKey, batchId);
  const buffer = buildReportDocx(batch, batch.essays || []);
  if (buffer.length > 700 * 1024) {
    throw Object.assign(new Error('本批报告较大，请减少一次导出的作文数量后重试'), { status: 413 });
  }
  return {
    filename: `${safeFileBase(batch.title)}_${safeFileBase(batch.className || '未填班级')}_学生报告.docx`,
    base64: buffer.toString('base64'),
    size: buffer.length
  };
}

function csvCell(value) {
  let text = String(value === undefined || value === null ? '' : value);
  if (/^[=+\-@\t\r]/.test(text.trimStart())) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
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
  saveReview,
  deleteEssay,
  exportCsv,
  exportDocx
};
