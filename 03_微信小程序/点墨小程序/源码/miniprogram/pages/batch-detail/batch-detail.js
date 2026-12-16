const api = require('../../utils/api');
const { deleteBatchConfirmed } = require('../../utils/batch-actions');
const { cropEssayImage } = require('../../utils/image');
const { chooseImages } = require('../../utils/media');

const MAX_ESSAYS = 60;
const PICK_ONCE = 20;
const URL_REFRESH_INTERVAL = 15 * 60 * 1000;
const TIERS = ['一档', '二档', '三档', '四档', '五档'];

Page({
  data: {
    id: '',
    loading: true,
    error: '',
    batch: null,
    essays: [],
    picked: [],
    uploading: false,
    uploadText: '',
    starting: false,
    deleting: false,
    gradeState: 'idle',
    gradePercent: 0,
    gradeText: '',
    // 名单与统计：batch/get 一起返回
    students: [],
    classes: [],
    edit: {
      visible: false,
      saving: false,
      shortTitle: '',
      title: '',
      classId: '',
      className: '',
      wordLimit: '',
      format: '',
      points: ['']
    },
    bindSheet: {
      visible: false,
      essayId: '',
      essayNo: 0,
      list: []
    },
    stats: {
      hasStats: false,
      count: 0,
      avg: '—',
      max: '—',
      min: '—',
      ungraded: 0,
      tiers: []
    },
    // 登分表：编号 / 姓名 / 考号 / 得分 / 档次，一键复制进 Excel
    scoreRows: [],
    scoreTsv: '',
    // 范文生成进度
    modelJob: { running: false, done: 0, total: 0 },
    modelMissing: 0,
    // AI 班级共性分析
    analysis: null,
    analysisLoading: false
  },

  pollTimer: null,

  onLoad(options) {
    this.setData({ id: decodeURIComponent(options.id || '') });
  },

  onShow() {
    this.load();
  },

  onHide() {
    this.stopPolling();
  },

  onUnload() {
    this.stopPolling();
  },

  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },

  async load() {
    if (!this.data.id) return;
    try {
      const body = await api.get('/api/batch/get', { id: this.data.id });
      this.setData({ students: body.students || [], classes: body.classes || [] });
      this.applyBatch(body.batch);
      if (body.batch.gradeJob && body.batch.gradeJob.state === 'running') {
        this.schedulePoll();
      }
    } catch (error) {
      this.setData({ loading: false, error: error.message || String(error) });
    }
  },

  applyBatch(batch) {
    const job = batch.gradeJob || {};
    const studentMap = {};
    (this.data.students || []).forEach((student) => {
      studentMap[student.id] = student;
    });
    const essays = (batch.essays || []).map((essay) => {
      const student = studentMap[essay.studentId];
      return Object.assign({}, essay, {
        statusText: statusText(essay),
        scoreText: effectiveResult(essay)
          ? `${effectiveResult(essay).score} 分`
          : '未出分',
        studentText: student
          ? `${student.name}${student.seatNo ? `（${student.seatNo} 号）` : ''}`
          : '未绑定学生',
        studentBound: !!student
      });
    });
    const graded = essays.filter((essay) => essay.status === 'done' || essay.status === 'error').length;
    const percent = job.total ? Math.min(100, Math.round(((job.completed || 0) / job.total) * 100)) : essays.length
      ? Math.round((graded / essays.length) * 100)
      : 0;
    // 登分表：按编号排序，姓名/考号来自绑定的名单
    const scoreRows = essays.slice().sort((a, b) => (a.no || 0) - (b.no || 0)).map((essay) => {
      const result = effectiveResult(essay);
      return {
        id: essay.id,
        no: essay.no,
        name: essay.studentId ? (studentMap[essay.studentId] || {}).name || '' : '',
        seatNo: essay.studentId ? (studentMap[essay.studentId] || {}).seatNo || '' : '',
        score: result && typeof result.score === 'number' ? String(result.score) : '',
        tier: result && result.tier ? String(result.tier).slice(0, 7) : '',
        status: essay.reviewed ? '已复核' : (essay.status === 'error' ? '批改失败' : (essay.status === 'done' ? '待复核' : '未批改'))
      };
    });
    const scoreTsv = ['编号\t姓名\t考号\t得分\t档次\t状态']
      .concat(scoreRows.map((row) => [row.no, row.name, row.seatNo, row.score, row.tier, row.status].join('\t')))
      .join('\n');
    const modelMissing = essays.filter((essay) => {
      const result = effectiveResult(essay);
      return result && essay.status === 'done' && !modelEssayText(essay);
    }).length;
    this.setData({
      loading: false,
      error: '',
      batch,
      essays,
      stats: batchStats(essays),
      scoreRows,
      scoreTsv,
      modelMissing,
      analysis: batch.classAnalysis || null,
      gradeState: job.state || 'idle',
      gradePercent: percent,
      gradeText: job.state === 'running'
        ? `正在批改 ${Math.min((job.completed || 0) + 1, job.total || essays.length)} / ${job.total || essays.length}`
        : (job.state === 'done' ? '本批批改结束' : '')
    });
  },

  async chooseEssays() {
    if (!api.ensureLoaded() || this.data.uploading) return;
    const picked = this.data.picked || [];
    const remain = MAX_ESSAYS - this.data.essays.length - picked.length;
    if (remain <= 0) {
      api.toast(`每批最多 ${MAX_ESSAYS} 篇`);
      return;
    }
    try {
      const files = await chooseImages(Math.min(PICK_ONCE, remain));
      if (!files.length) return;
      this.setData({ picked: picked.concat(files) });
    } catch (error) {
      api.toast(error.message || error.errMsg || '选择照片失败');
    }
  },

  async uploadPicked() {
    if (this.data.uploading) return;
    const files = this.data.picked || [];
    if (!files.length) return;
    this.setData({ uploading: true });
    let done = 0;
    try {
      for (let index = 0; index < files.length; index += 1) {
        this.setData({ uploadText: `正在上传 ${index + 1} / ${files.length}` });
        const cropped = await cropEssayImage(this, files[index].tempFilePath);
        const filePath = cropped.tempFilePath;
        const uploaded = await api.uploadImage(filePath, 'essay', this.data.id, (progress) => {
          this.setData({
            uploadText: `正在上传 ${index + 1} / ${files.length} · ${progress.progress}%`
          });
        });
        const urls = await api.getTempUrls([uploaded.fileId]);
        const imageUrl = urls[uploaded.fileId];
        if (!imageUrl) throw new Error('没有取得作文照片临时地址');
        await api.call('/api/essay/register', {
          batchId: this.data.id,
          fileId: uploaded.fileId,
          cloudPath: uploaded.cloudPath,
          imageUrl,
          fileName: files[index].tempFilePath.split('/').pop() || '',
          crop: cropped.crop
        });
        done += 1;
      }
    } catch (error) {
      // 已登记的作文保留，未上传的继续留在列表里，方便直接重试
      this.setData({ picked: files.slice(done), uploading: false, uploadText: '' });
      api.toast(error.message || error.errMsg || '上传失败');
      return;
    }
    this.setData({ picked: [], uploading: false, uploadText: '' });
    api.toast(`已上传 ${done} 篇`, 'success');
    await this.load();
  },

  async startGrade() {
    if (this.data.starting) return;
    const pending = this.data.essays.filter((essay) => essay.status === 'pending' || essay.status === 'error');
    if (!pending.length) {
      api.toast('没有待批改的作文');
      return;
    }
    this.setData({ starting: true });
    await this.beginGrade(pending, false, () => this.setData({ starting: false }));
  },

  /* 按新题目整批重批：服务端会作废旧评分和手工修订 */
  async startRegrade() {
    const targets = this.data.essays.filter((essay) => essay.fileId);
    if (!targets.length) return;
    this.setData({ starting: true });
    await this.beginGrade(targets, true, () => this.setData({ starting: false }));
  },

  async beginGrade(targets, regrade, resetLoading) {
    try {
      const urlMap = await api.getTempUrls(targets.map((essay) => essay.fileId));
      const imageUrls = {};
      targets.forEach((essay) => {
        if (urlMap[essay.fileId]) imageUrls[essay.id] = urlMap[essay.fileId];
      });
      const body = await api.call('/api/grade/start', {
        batchId: this.data.id,
        imageUrls,
        regrade
      });
      this.setData({ starting: false, gradeState: 'running' });
      this.applyBatch(body.batch);
      this.urlRefreshedAt = Date.now();
      this.schedulePoll(100);
    } catch (error) {
      resetLoading();
      api.toast(error.message || '无法开始批改');
    }
  },

  /* ---------- 编辑题目与要求 ---------- */

  startEdit() {
    const batch = this.data.batch || {};
    this.setData({
      edit: {
        visible: true,
        saving: false,
        shortTitle: batch.shortTitle || '',
        title: batch.title || '',
        classId: batch.classId || '',
        className: batch.className || '',
        wordLimit: batch.wordLimit || '',
        format: batch.format || '',
        points: (batch.points || []).length ? batch.points.slice() : ['']
      }
    });
  },

  cancelEdit() {
    this.setData({ 'edit.visible': false });
  },

  toggleEdit() {
    if (this.data.edit.visible) this.cancelEdit();
    else this.startEdit();
  },

  onEditInput(event) {
    const field = event.currentTarget.dataset.field;
    if (!field) return;
    this.setData({ [`edit.${field}`]: event.detail.value });
  },

  onEditPointInput(event) {
    const index = Number(event.currentTarget.dataset.index);
    this.setData({ [`edit.points[${index}]`]: event.detail.value });
  },

  onEditAddPoint() {
    this.setData({ 'edit.points': this.data.edit.points.concat(['']) });
  },

  onEditRemovePoint(event) {
    const index = Number(event.currentTarget.dataset.index);
    const points = this.data.edit.points.slice();
    if (points.length === 1) points[0] = '';
    else points.splice(index, 1);
    this.setData({ 'edit.points': points });
  },

  /* 班级：与首页一致，有名单先弹选择，再留手动输入兜底 */
  editPickClass() {
    const classes = this.data.classes;
    if (!classes.length) {
      this.promptEditClassName();
      return;
    }
    const names = classes.slice(0, 5).map((item) => item.name);
    wx.showActionSheet({
      itemList: names.concat(['手动输入…']),
      success: (res) => {
        if (res.tapIndex < names.length) {
          const chosen = classes[res.tapIndex];
          this.setData({ 'edit.classId': chosen.id, 'edit.className': chosen.name });
        } else {
          this.promptEditClassName();
        }
      }
    });
  },

  promptEditClassName() {
    wx.showModal({
      title: '填写班级',
      content: this.data.edit.className || '',
      editable: true,
      placeholderText: '如 九二班',
      success: (res) => {
        if (!res.confirm) return;
        const name = String(res.content || '').trim();
        if (!name) {
          api.toast('班级名不能为空');
          return;
        }
        this.setData({ 'edit.classId': '', 'edit.className': name });
      }
    });
  },

  async saveEdit() {
    if (this.data.edit.saving) return;
    const batch = this.data.batch || {};
    const title = this.data.edit.title.trim();
    const points = this.data.edit.points.map((point) => String(point).trim()).filter(Boolean);
    if (!title) {
      api.toast('请填写作文题目');
      return;
    }
    if (!points.length) {
      api.toast('请至少填写一个核心要点');
      return;
    }
    const patch = {
      id: this.data.id,
      title,
      shortTitle: this.data.edit.shortTitle.trim(),
      wordLimit: this.data.edit.wordLimit.trim(),
      format: this.data.edit.format.trim(),
      points
    };
    const origClassId = batch.classId || '';
    const origClassName = batch.className || '';
    const classId = this.data.edit.classId || '';
    const className = this.data.edit.className.trim();
    if (classId !== origClassId) {
      patch.classId = classId;
      if (!classId) patch.className = className;
    } else if (!classId && className !== origClassName) {
      patch.className = className;
    }

    this.setData({ 'edit.saving': true });
    try {
      const body = await api.call('/api/batch/update', patch);
      const relevant = patch.title !== (batch.title || '')
        || patch.wordLimit !== (batch.wordLimit || '')
        || patch.format !== (batch.format || '')
        || JSON.stringify(patch.points) !== JSON.stringify(batch.points || []);
      this.setData({ 'edit.visible': false, 'edit.saving': false });
      this.applyBatch(body.batch);
      api.toast('已保存', 'success');
      if (relevant) this.askRegrade(body.batch);
    } catch (error) {
      this.setData({ 'edit.saving': false });
      api.toast(error.message || '保存失败');
    }
  },

  /* 题目/要求改了才问；一篇都没出分时不用问，直接点「开始批改」就行 */
  askRegrade(batch) {
    if (this.data.gradeState === 'running') return;
    const essays = batch.essays || [];
    const done = essays.filter((essay) => essay.status === 'done').length;
    if (!essays.length || !done) return;
    wx.showModal({
      title: '按新题目重新批改？',
      content: `题目或评分要求已更新。要把这批 ${essays.length} 篇作文按新题目重新批改吗？之前的手工修改会被覆盖。`,
      confirmText: '重新批改',
      cancelText: '暂不',
      success: (result) => {
        if (result.confirm) this.startRegrade();
      }
    });
  },

  schedulePoll(delay = 2200) {
    this.stopPolling();
    this.pollTimer = setTimeout(() => this.poll(), delay);
  },

  stopPolling() {
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = null;
  },

  async poll() {
    try {
      const body = await api.get('/api/grade/status', { batchId: this.data.id });
      this.applyBatch(body.batch);
      if (body.batch.gradeJob && body.batch.gradeJob.state === 'running') {
        this.refreshQueuedUrls(body.batch).catch(() => {});
        this.schedulePoll();
      } else {
        this.stopPolling();
        if (body.batch.gradeJob && body.batch.gradeJob.state === 'done') {
          api.toast('批改完成，点开即可查看和修改', 'success');
        }
      }
    } catch (error) {
      this.setData({ gradeText: '进度连接失败，稍后自动重试' });
      this.schedulePoll(4000);
    }
  },

  // 临时图片链接 1 小时过期。60 篇串行批改可能跑满一小时，
  // 所以批改期间给还没开始的作文续一次链接。
  async refreshQueuedUrls(batch) {
    const queued = (batch.essays || []).filter((essay) => essay.status === 'queued' && essay.fileId);
    if (!queued.length) return;
    const now = Date.now();
    if (this.urlRefreshedAt && now - this.urlRefreshedAt < URL_REFRESH_INTERVAL) return;
    this.urlRefreshedAt = now;
    try {
      const map = await api.getTempUrls(queued.map((essay) => essay.fileId));
      const imageUrls = {};
      queued.forEach((essay) => {
        if (map[essay.fileId]) imageUrls[essay.id] = map[essay.fileId];
      });
      if (Object.keys(imageUrls).length) {
        await api.call('/api/grade/refresh', { batchId: this.data.id, imageUrls });
      }
    } catch (_) {
      // 续期失败不打断进度轮询，下一轮会再试
    }
  },

  openEssay(event) {
    const essayId = event.currentTarget.dataset.id;
    wx.navigateTo({
      url: `/pages/essay-detail/essay-detail?batchId=${encodeURIComponent(this.data.id)}&essayId=${encodeURIComponent(essayId)}`
    });
  },

  /* ---------- 绑定学生 ---------- */

  openBind(event) {
    const essayId = event.currentTarget.dataset.id;
    const essay = this.data.essays.find((item) => item.id === essayId);
    if (!essay) return;
    const classId = this.data.batch && this.data.batch.classId;
    const list = (this.data.students || [])
      .filter((student) => !classId || student.classId === classId)
      .map((student) => ({
        id: student.id,
        name: student.name,
        seatNo: student.seatNo || '',
        bound: essay.studentId === student.id
      }));
    this.setData({
      bindSheet: {
        visible: true,
        essayId,
        essayNo: essay.no,
        list
      }
    });
  },

  closeBind() {
    this.setData({ 'bindSheet.visible': false });
  },

  stopBubble() {},

  async pickStudent(event) {
    const { essayId, studentId } = event.currentTarget.dataset;
    if (!essayId) return;
    try {
      await api.call('/api/essay/bind', {
        batchId: this.data.id,
        essayId,
        studentId: studentId || ''
      });
      this.setData({ 'bindSheet.visible': false });
      api.toast(studentId ? '已绑定' : '已取消绑定', 'success');
      await this.load();
    } catch (error) {
      api.toast(error.message || '绑定失败');
    }
  },

  /* 按名单顺序绑定：学号小的学生对应序号靠前的作文。 */
  bindByOrder() {
    if (!this.data.essays.length) {
      api.toast('先上传作文照片');
      return;
    }
    wx.showActionSheet({
      itemList: ['只补没绑定的作文', '全部按名单顺序重排'],
      success: async (choice) => {
        if (choice.tapIndex === 1) {
          const confirmed = await new Promise((resolve) => {
            wx.showModal({
              title: '全部重排',
              content: '会按名单顺序覆盖这批里所有手工绑定，继续？',
              confirmText: '重排',
              success: (result) => resolve(!!result.confirm),
              fail: () => resolve(false)
            });
          });
          if (!confirmed) return;
        }
        try {
          const body = await api.call('/api/essay/bind-order', {
            batchId: this.data.id,
            mode: choice.tapIndex === 1 ? 'all' : 'fill'
          });
          const result = body.result || {};
          api.toast(`已绑定 ${result.bound} 篇`, 'success');
          await this.load();
        } catch (error) {
          api.toast(error.message || '绑定失败');
        }
      }
    });
  },

  async deleteBatch() {
    if (this.data.deleting || this.data.uploading || this.data.starting || this.data.gradeState === 'running') {
      return;
    }
    this.setData({ deleting: true });
    try {
      const result = await deleteBatchConfirmed(
        this.data.id,
        this.data.batch && this.data.batch.title,
        this.data.gradeState === 'running'
      );
      if (!result) return;
      this.stopPolling();
      if (result.cleanup && (result.cleanup.failed || result.cleanup.skipped)) {
        wx.showModal({
          title: '批次已删除',
          content: '批改记录已删除，但部分云端作文图片未能自动清理。请稍后在云存储中检查。',
          showCancel: false,
          success: () => wx.navigateBack()
        });
      } else {
        wx.navigateBack();
      }
    } catch (error) {
      api.toast(error.message || '删除失败');
    } finally {
      this.setData({ deleting: false });
    }
  },

  /* ---------- 登分表 ---------- */

  copyScoreTable() {
    if (!this.data.scoreTsv) {
      api.toast('这一批还没有可复制的登分数据');
      return;
    }
    wx.setClipboardData({
      data: this.data.scoreTsv,
      success: () => api.toast('登分表已复制，可直接粘贴进 Excel 或学校系统', 'success')
    });
  },

  /* ---------- 生成范文 ---------- */

  async generateModels() {
    if (this.data.modelJob.running) return;
    if (this.data.gradeState === 'running') {
      api.toast('等这批改完再生成范文');
      return;
    }
    const targets = this.data.essays.filter((essay) => {
      const result = effectiveResult(essay);
      return essay.status === 'done' && result && !modelEssayText(essay);
    });
    if (!targets.length) {
      api.toast('范文已齐，没有需要生成的');
      return;
    }
    this.setData({ modelJob: { running: true, done: 0, total: targets.length, percent: 0 } });
    let failed = 0;
    for (let index = 0; index < targets.length; index += 1) {
      this.setData({
        'modelJob.done': index,
        'modelJob.total': targets.length,
        'modelJob.percent': Math.round((index / targets.length) * 100)
      });
      try {
        await api.call('/api/essay/model', {
          batchId: this.data.id,
          essayId: targets[index].id
        }, 'POST', { timeout: 120000 });
      } catch (_) {
        failed += 1;
      }
    }
    this.setData({ modelJob: { running: false, done: targets.length, total: targets.length, percent: 100 } });
    api.toast(failed ? `范文生成完成，${targets.length - failed} 篇成功，${failed} 篇失败` : '范文已生成', failed ? '' : 'success');
    await this.load();
  },

  /* ---------- AI 班级共性分析 ---------- */

  async loadAnalysis() {
    if (this.data.analysisLoading) return;
    const batch = this.data.batch || {};
    const done = (batch.essays || []).some((essay) => essay.status === 'done');
    if (!done) {
      api.toast('这批还没有批改结果');
      return;
    }
    const regenerate = !!this.data.analysis;
    if (regenerate) {
      const confirmed = await new Promise((resolve) => {
        wx.showModal({
          title: '重新生成？',
          content: '会用当前这批最新的批改结果重新做一次共性分析，覆盖上一次。',
          success: (res) => resolve(!!res.confirm)
        });
      });
      if (!confirmed) return;
    }
    this.setData({ analysisLoading: true });
    try {
      const body = await api.call('/api/batch/analysis', { batchId: this.data.id }, 'POST', { timeout: 120000 });
      this.setData({ analysis: body.analysis || null, 'batch.classAnalysis': body.analysis || null });
      api.toast('共性分析已生成', 'success');
    } catch (error) {
      api.toast(error.message || '生成失败');
    } finally {
      this.setData({ analysisLoading: false });
    }
  },

  async exportCsv() {
    try {
      wx.showLoading({ title: '生成成绩表' });
      const body = await api.call('/api/export.csv', { id: this.data.id });
      wx.hideLoading();
      wx.showActionSheet({
        itemList: ['导出学生报告（Word）', '复制成绩表', '分享成绩表文件'],
        success: (choice) => {
          if (choice.tapIndex === 0) {
            this.exportWord();
          } else if (choice.tapIndex === 1) {
            wx.setClipboardData({
              data: body.csv,
              success: () => api.toast('成绩表已复制', 'success')
            });
          } else {
            this.saveCsv(body.filename, body.csv);
          }
        }
      });
    } catch (error) {
      wx.hideLoading();
      api.toast(error.message || '生成失败');
    }
  },

  async exportWord() {
    try {
      wx.showLoading({ title: '生成学生报告' });
      const body = await api.call('/api/export.docx', { id: this.data.id });
      const filePath = `${wx.env.USER_DATA_PATH}/${safeFileName(body.filename)}`;
      wx.getFileSystemManager().writeFile({
        filePath,
        data: wx.base64ToArrayBuffer(body.base64),
        success: () => {
          wx.hideLoading();
          wx.openDocument({
            filePath,
            fileType: 'docx',
            showMenu: true,
            fail: () => api.toast('报告已生成，但当前微信无法打开')
          });
        },
        fail: () => {
          wx.hideLoading();
          api.toast('保存报告失败');
        }
      });
    } catch (error) {
      wx.hideLoading();
      api.toast(error.message || '报告生成失败');
    }
  },

  saveCsv(filename, csv) {
    const target = `${wx.env.USER_DATA_PATH}/${safeFileName(filename)}`;
    wx.getFileSystemManager().writeFile({
      filePath: target,
      data: `\ufeff${csv}`,
      encoding: 'utf8',
      success: () => {
        if (wx.shareFileMessage) {
          wx.shareFileMessage({
            filePath: target,
            fileName: safeFileName(filename),
            fail: () => this.showFileFallback(target)
          });
        } else {
          this.showFileFallback(target);
        }
      },
      fail: () => api.toast('保存文件失败')
    });
  },

  showFileFallback(path) {
    wx.showModal({
      title: '文件已保存',
      content: `当前微信版本不能直接分享，可先用“复制到剪贴板”。文件位置：${path}`,
      showCancel: false
    });
  }
});

function effectiveResult(essay) {
  if (essay.review && essay.review.confirmed) return essay.review;
  return essay.ai || null;
}

/* 这篇的范文口径：教师复核里改过的优先，其次单独生成的 modelEssayRes */
function modelEssayText(essay) {
  const result = effectiveResult(essay);
  if (essay.reviewed && result && result.modelEssay && String(result.modelEssay).trim()) {
    return String(result.modelEssay);
  }
  if (essay.modelEssayRes && essay.modelEssayRes.text && String(essay.modelEssayRes.text).trim()) {
    return String(essay.modelEssayRes.text);
  }
  return String((result && result.modelEssay) || '');
}

/* 批次统计：平均/最高/最低 + 档次分布，全部按本页作文现算。 */
function batchStats(essays) {
  const scores = [];
  let ungraded = 0;
  (essays || []).forEach((essay) => {
    const result = effectiveResult(essay);
    if (result && typeof result.score === 'number') scores.push(result.score);
    else ungraded += 1;
  });
  const tiers = [0, 0, 0, 0, 0];
  scores.forEach((score) => {
    tiers[tierIndex(score)] += 1;
  });
  const avg = scores.length
    ? Math.round((scores.reduce((sum, value) => sum + value, 0) / scores.length) * 10) / 10
    : null;
  return {
    hasStats: scores.length > 0,
    count: scores.length,
    avg: avg === null ? '—' : avg,
    max: scores.length ? Math.max(...scores) : '—',
    min: scores.length ? Math.min(...scores) : '—',
    ungraded,
    tiers: TIERS.map((label, index) => ({ label, count: tiers[index] }))
  };
}

function tierIndex(score) {
  if (score >= 21) return 0;
  if (score >= 16) return 1;
  if (score >= 11) return 2;
  if (score >= 6) return 3;
  return 4;
}

function statusText(essay) {
  if (essay.reviewed) return '已编辑';
  if (essay.status === 'grading') return 'AI 批改中';
  if (essay.status === 'error') return '批改失败';
  if (essay.status === 'done') return '待查看';
  return '待批改';
}

function safeFileName(name) {
  return String(name || '点墨成绩表.csv').replace(/[\\/:*?"<>|]/g, '_');
}
