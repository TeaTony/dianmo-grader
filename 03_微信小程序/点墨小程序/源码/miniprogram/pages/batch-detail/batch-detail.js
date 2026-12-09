const api = require('../../utils/api');
const { deleteBatchConfirmed } = require('../../utils/batch-actions');
const { cropEssayImage } = require('../../utils/image');
const { chooseImages } = require('../../utils/media');

const MAX_ESSAYS = 60;
const PICK_ONCE = 20;
const URL_REFRESH_INTERVAL = 15 * 60 * 1000;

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
    gradeText: ''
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
    const essays = (batch.essays || []).map((essay) => Object.assign({}, essay, {
      statusText: statusText(essay),
      scoreText: effectiveResult(essay)
        ? `${effectiveResult(essay).score} 分`
        : '未出分'
    }));
    const graded = essays.filter((essay) => essay.status === 'done' || essay.status === 'error').length;
    const percent = job.total ? Math.min(100, Math.round(((job.completed || 0) / job.total) * 100)) : essays.length
      ? Math.round((graded / essays.length) * 100)
      : 0;
    this.setData({
      loading: false,
      error: '',
      batch,
      essays,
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
    try {
      const urlMap = await api.getTempUrls(pending.map((essay) => essay.fileId));
      const imageUrls = {};
      pending.forEach((essay) => {
        if (urlMap[essay.fileId]) imageUrls[essay.id] = urlMap[essay.fileId];
      });
      await api.call('/api/grade/start', {
        batchId: this.data.id,
        imageUrls
      });
      this.setData({ starting: false, gradeState: 'running' });
      this.urlRefreshedAt = Date.now();
      this.schedulePoll(100);
    } catch (error) {
      this.setData({ starting: false });
      api.toast(error.message || '无法开始批改');
    }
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
