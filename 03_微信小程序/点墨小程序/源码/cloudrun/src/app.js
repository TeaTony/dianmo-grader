'use strict';

const { authenticate } = require('./auth');
const { parseQuestion, editComment } = require('./ai');
const { effectiveResult } = require('./result');
const { importState } = require('./import-once');
const { uid, sendJson, readJsonBody, cleanText } = require('./util');
const domain = require('./domain');
const roster = require('./roster');
const stats = require('./stats');

function errorPayload(error) {
  return {
    ok: false,
    error: cleanText(error && error.message || error || '操作失败', 1000)
  };
}

function uploadPath(ownerKey, kind, batchId, ext) {
  const safeKind = kind === 'essay' ? 'essay' : 'question';
  const safeBatch = safeKind === 'essay' && batchId
    ? `/${cleanText(batchId, 80).replace(/[^a-zA-Z0-9_-]/g, '')}`
    : '';
  const safeExt = ['jpg', 'jpeg', 'png', 'webp'].includes(ext) ? ext : 'jpg';
  return `dianmo/users/${ownerKey.slice(0, 24)}/${safeKind}${safeBatch}/${uid()}.${safeExt}`;
}

function imageUrlAllowed(value) {
  try {
    const url = new URL(String(value || ''));
    if (url.protocol !== 'https:' && !(process.env.DIANMO_TEST_MODE === '1' && url.protocol === 'http:')) {
      return false;
    }
    const host = url.hostname.toLowerCase();
    if (host.endsWith('.myqcloud.com') || host.endsWith('.qcloud.la') || host.endsWith('.tcb.qcloud.la')) {
      return true;
    }
    if (process.env.DIANMO_TEST_MODE === '1' && ['127.0.0.1', 'localhost'].includes(host)) {
      return true;
    }
    const allowed = String(process.env.DIANMO_IMAGE_HOSTS || '')
      .split(/[\s,，;；]+/)
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean);
    return allowed.some((item) => host === item || host.endsWith(`.${item}`));
  } catch (_) {
    return false;
  }
}

function createHandler(store) {
  return async function handler(req, res) {
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        service: 'dianmo-cloudrun',
        at: new Date().toISOString(),
        importState: importState()
      });
    }

    const auth = await authenticate(req);
    if (!auth.ok) return sendJson(res, 401, { ok: false, error: auth.error });

    if (url.pathname === '/api/state') {
      try {
        const me = { authorized: true, openid: auth.openid };
        const workspace = await store.read(auth.ownerKey);
        return sendJson(res, 200, {
          ok: true,
          me,
          batches: workspace.batches.map(domain.batchSummary)
        });
      } catch (error) {
        return sendJson(res, 500, errorPayload(error));
      }
    }

    let body = {};
    if (req.method !== 'GET') {
      try {
        // 名单导入的 base64 文件体放宽到 12MB（文件本身限 5MB）
        const limit = url.pathname === '/api/student/import' ? 12 * 1024 * 1024 : undefined;
        body = await readJsonBody(req, limit);
      } catch (error) {
        return sendJson(res, error.status || 400, errorPayload(error));
      }
    }

    try {
      if (url.pathname === '/api/upload/ticket' && req.method === 'POST') {
        const kind = body.kind === 'essay' ? 'essay' : 'question';
        if (kind === 'essay' && !body.batchId) {
          throw Object.assign(new Error('上传作文前需要批次 ID'), { status: 400 });
        }
        const ext = cleanText(body.ext || 'jpg', 10).toLowerCase().replace(/[^a-z0-9]/g, '');
        return sendJson(res, 200, {
          ok: true,
          path: uploadPath(auth.ownerKey, kind, body.batchId, ext)
        });
      }

      if (url.pathname === '/api/question/parse' && req.method === 'POST') {
        if (!imageUrlAllowed(body.imageUrl)) {
          throw Object.assign(new Error('试卷图片地址无效'), { status: 400 });
        }
        const question = await parseQuestion(body.imageUrl);
        return sendJson(res, 200, { ok: true, question });
      }

      if (url.pathname === '/api/batch/create' && req.method === 'POST') {
        const created = await domain.createBatch(store, auth.ownerKey, body);
        return sendJson(res, 200, { ok: true, batch: created.result });
      }

      if (url.pathname === '/api/batch/update' && req.method === 'POST') {
        const updated = await domain.updateBatch(store, auth.ownerKey, body);
        // 批次刚挂上班级：之前识别过但没绑定的作文排队重扫（串行，不拦返回）
        (updated.result.rescanIds || []).forEach((essayId) => {
          domain.scheduleAutoIdentity(store, auth.ownerKey, body.id, essayId);
        });
        return sendJson(res, 200, { ok: true, batch: updated.result.batch });
      }

      if (url.pathname === '/api/batch/delete' && req.method === 'POST') {
        const deleted = await domain.deleteBatch(store, auth.ownerKey, body.id);
        return sendJson(res, 200, Object.assign({ ok: true }, deleted.result));
      }

      if (url.pathname === '/api/batch/get' && req.method === 'GET') {
        const batch = await domain.getBatch(store, auth.ownerKey, url.searchParams.get('id'));
        // 名单一起带回：作文列表显示学生名、绑定弹窗都要用
        const workspace = await store.read(auth.ownerKey);
        return sendJson(res, 200, {
          ok: true,
          batch,
          classes: workspace.classes.map((item) => ({ id: item.id, name: item.name })),
          students: roster.listRoster(workspace).students
        });
      }

      if (url.pathname === '/api/essay/register' && req.method === 'POST') {
        if (!imageUrlAllowed(body.imageUrl)) {
          throw Object.assign(new Error('作文图片地址无效'), { status: 400 });
        }
        if (body.idImageUrl && !imageUrlAllowed(body.idImageUrl)) {
          throw Object.assign(new Error('原图地址无效'), { status: 400 });
        }
        const registered = await domain.registerEssay(store, auth.ownerKey, body);
        // 登记成功就排队认一遍卷面姓名：串行后台跑，不拦上传返回
        if (!registered.result.duplicate && body.idImageUrl) {
          domain.scheduleAutoIdentity(store, auth.ownerKey, body.batchId, registered.result.essay.id);
        }
        return sendJson(res, 200, {
          ok: true,
          essay: registered.result.essay,
          duplicate: registered.result.duplicate
        });
      }

      /* 单独识别一篇的姓名 / 班级 / 考号（整页原图 + 班级名单核定），登记时已自动跑过，
         这里供老师事后重认；force = 以这次识别为准，手动绑定过的也允许改。 */
      if (url.pathname === '/api/essay/identity' && req.method === 'POST') {
        if (body.imageUrl && !imageUrlAllowed(body.imageUrl)) {
          throw Object.assign(new Error('原图地址无效'), { status: 400 });
        }
        const scanned = await domain.scanEssayIdentity(store, auth.ownerKey, body);
        return sendJson(res, 200, {
          ok: true,
          essay: scanned.essay,
          skipped: scanned.skipped,
          reason: scanned.reason || '',
          matchedBy: scanned.matchedBy,
          note: scanned.note,
          name: scanned.name || ''
        });
      }

      if (url.pathname === '/api/essay/delete' && req.method === 'POST') {
        await domain.deleteEssay(store, auth.ownerKey, body);
        return sendJson(res, 200, { ok: true });
      }

      if (url.pathname === '/api/essay/bind' && req.method === 'POST') {
        const bound = await domain.bindEssay(store, auth.ownerKey, body);
        return sendJson(res, 200, { ok: true, essay: bound.result.essay });
      }

      if (url.pathname === '/api/essay/bind-order' && req.method === 'POST') {
        const ordered = await domain.bindBatchByOrder(store, auth.ownerKey, body);
        return sendJson(res, 200, { ok: true, result: ordered.result });
      }

      /* 确认卷面认出的姓名（可改）：名单里有就绑，没有就入名单；
         批次没挂班级时按传入班名建班并挂到批次上。 */
      if (url.pathname === '/api/essay/confirm-name' && req.method === 'POST') {
        const confirmed = await domain.confirmEssayName(store, auth.ownerKey, body);
        // 刚把班挂上：同批识别过但没绑定的作文排队重扫（串行，不拦返回）
        (confirmed.result.rescanIds || []).forEach((essayId) => {
          domain.scheduleAutoIdentity(store, auth.ownerKey, body.batchId, essayId);
        });
        return sendJson(res, 200, {
          ok: true,
          essay: confirmed.result.essay,
          student: confirmed.result.student,
          createdStudent: confirmed.result.createdStudent,
          createdClass: confirmed.result.createdClass
        });
      }

      /* ---------- 班级与学生名单 ---------- */

      if (url.pathname === '/api/roster' && req.method === 'GET') {
        const workspace = await store.read(auth.ownerKey);
        return sendJson(res, 200, { ok: true, roster: roster.listRoster(workspace) });
      }

      if (url.pathname === '/api/class/create' && req.method === 'POST') {
        const created = await roster.createClass(store, auth.ownerKey, body);
        return sendJson(res, 200, { ok: true, class: created.result.class });
      }

      if (url.pathname === '/api/class/update' && req.method === 'POST') {
        const updated = await roster.updateClass(store, auth.ownerKey, body);
        return sendJson(res, 200, { ok: true, class: updated.result.class });
      }

      if (url.pathname === '/api/class/delete' && req.method === 'POST') {
        await roster.deleteClass(store, auth.ownerKey, cleanText(body.id, 80));
        return sendJson(res, 200, { ok: true });
      }

      if (url.pathname === '/api/student/create' && req.method === 'POST') {
        const created = await roster.createStudent(store, auth.ownerKey, body);
        return sendJson(res, 200, { ok: true, student: created.result.student });
      }

      if (url.pathname === '/api/student/update' && req.method === 'POST') {
        const updated = await roster.updateStudent(store, auth.ownerKey, body);
        return sendJson(res, 200, { ok: true, student: updated.result.student });
      }

      if (url.pathname === '/api/student/delete' && req.method === 'POST') {
        const removed = await roster.deleteStudent(store, auth.ownerKey, cleanText(body.id, 80));
        return sendJson(res, 200, { ok: true, unbound: removed.result.unbound });
      }

      if (url.pathname === '/api/student/import' && req.method === 'POST') {
        const imported = await roster.importStudents(store, auth.ownerKey, body);
        return sendJson(res, 200, { ok: true, result: imported.result });
      }

      /* ---------- 统计与学生档案 ---------- */

      if (url.pathname === '/api/student/profile' && req.method === 'GET') {
        const workspace = await store.read(auth.ownerKey);
        const profile = stats.studentProfile(workspace, url.searchParams.get('id'));
        return sendJson(res, 200, { ok: true, profile });
      }

      if (url.pathname === '/api/stats/classes' && req.method === 'GET') {
        const workspace = await store.read(auth.ownerKey);
        return sendJson(res, 200, { ok: true, overview: stats.classOverview(workspace) });
      }

      if (url.pathname === '/api/grade/start' && req.method === 'POST') {
        const batch = await domain.startGrade(store, auth.ownerKey, body.batchId, body.imageUrls || {}, {
          regrade: !!body.regrade
        });
        return sendJson(res, 200, { ok: true, batch });
      }

      if (url.pathname === '/api/grade/refresh' && req.method === 'POST') {
        const refreshed = await domain.refreshGradeUrls(store, auth.ownerKey, body.batchId, body.imageUrls || {});
        return sendJson(res, 200, { ok: true, updated: refreshed.updated });
      }

      if (url.pathname === '/api/grade/status' && req.method === 'GET') {
        const batch = await domain.getGradeStatus(store, auth.ownerKey, url.searchParams.get('batchId'));
        return sendJson(res, 200, { ok: true, batch });
      }

      if (url.pathname === '/api/review' && req.method === 'POST') {
        const saved = await domain.saveReview(store, auth.ownerKey, body);
        return sendJson(res, 200, { ok: true, essay: saved.result.essay });
      }

      if (url.pathname === '/api/comment/edit' && req.method === 'POST') {
        const draft = cleanText(body.draft, 1000);
        if (!draft) throw Object.assign(new Error('请先输入一句简单评语'), { status: 400 });
        const batch = await domain.getBatch(store, auth.ownerKey, body.batchId);
        const essay = (batch.essays || []).find((item) => item.id === body.essayId);
        if (!essay) throw Object.assign(new Error('作文记录不存在'), { status: 404 });
        const result = effectiveResult(essay);
        // 老师改过识别文字但还没保存复核时，优先用页面带来的最新原文
        const override = cleanText(body.transcription, 12000);
        if (result && override) result.transcription = override;
        const comment = await editComment(batch, essay, result, draft);
        return sendJson(res, 200, { ok: true, comment });
      }

      if (url.pathname === '/api/annotate/locate' && req.method === 'POST') {
        if (!imageUrlAllowed(body.imageUrl)) {
          throw Object.assign(new Error('作文图片地址无效'), { status: 400 });
        }
        const located = await domain.locateEssayAnnotations(store, auth.ownerKey, body);
        return sendJson(res, 200, {
          ok: true,
          essay: located.result.essay,
          located: located.result.located,
          missed: located.result.missed,
          coarse: located.result.coarse,
          detail: located.result.detail
        });
      }

      if (url.pathname === '/api/annotate/save' && req.method === 'POST') {
        const saved = await domain.saveEssayAnnotations(store, auth.ownerKey, body);
        return sendJson(res, 200, { ok: true, essay: saved.result.essay });
      }

      if (url.pathname === '/api/export.csv' && req.method === 'POST') {
        const exported = await domain.exportCsv(store, auth.ownerKey, body.id);
        return sendJson(res, 200, { ok: true, filename: exported.filename, csv: exported.csv });
      }

      if (url.pathname === '/api/export.docx' && req.method === 'POST') {
        const exported = await domain.exportDocx(store, auth.ownerKey, body.id);
        return sendJson(res, 200, {
          ok: true,
          filename: exported.filename,
          base64: exported.base64,
          size: exported.size
        });
      }

      if (url.pathname === '/api/essay/model' && req.method === 'POST') {
        const made = await domain.essayModel(store, auth.ownerKey, body);
        return sendJson(res, 200, { ok: true, essay: made.result.essay, modelEssay: made.result.modelEssay });
      }

      if (url.pathname === '/api/batch/analysis' && req.method === 'POST') {
        const made = await domain.batchAnalysis(store, auth.ownerKey, cleanText(body.batchId, 80));
        return sendJson(res, 200, { ok: true, batch: made.result.batch, analysis: made.result.analysis });
      }

      if (url.pathname === '/api/archive.csv' && req.method === 'POST') {
        const workspace = await store.read(auth.ownerKey);
        const matrix = stats.archiveMatrix(workspace, cleanText(body.classId, 80));
        return sendJson(res, 200, { ok: true, filename: matrix.filename, csv: matrix.csv });
      }

      return sendJson(res, 404, { ok: false, error: '接口不存在' });
    } catch (error) {
      return sendJson(res, error.status || 500, errorPayload(error));
    }
  };
}

module.exports = {
  createHandler,
  imageUrlAllowed
};
