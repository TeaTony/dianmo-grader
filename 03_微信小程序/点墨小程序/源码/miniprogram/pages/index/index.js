const api = require('../../utils/api');
const { deleteBatchConfirmed } = require('../../utils/batch-actions');

const app = getApp();

Page({
  data: {
    loading: true,
    error: '',
    configured: false,
    authorized: false,
    openid: '',
    batches: [],
    deletingId: '',
    stats: {
      batches: 0,
      essays: 0,
      reviewed: 0
    }
  },

  onLoad() {
    this.setData({ configured: app.globalData.configured });
  },

  onShow() {
    this.load();
  },

  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },

  async load() {
    if (!app.globalData.configured) {
      this.setData({
        loading: false,
        configured: false,
        error: app.globalData.configError || ''
      });
      return;
    }
    this.setData({ loading: true, error: '' });
    try {
      const body = await api.get('/api/state');
      const me = body.me || {};
      const batches = (body.batches || []).map((batch) => {
        const essayCount = Number(batch.essayCount) || 0;
        const reviewed = Number(batch.reviewed) || 0;
        const done = Number(batch.graded) || 0;
        return Object.assign({}, batch, {
          essayCount,
          done,
          reviewed,
          progress: essayCount ? Math.round((done / essayCount) * 100) : 0,
          dateText: formatDate(batch.createdAt)
        });
      });
      app.globalData.me = me;
      this.setData({
        loading: false,
        authorized: !!me.authorized,
        openid: me.openid || '',
        batches,
        stats: {
          batches: batches.length,
          essays: batches.reduce((sum, batch) => sum + batch.essayCount, 0),
          reviewed: batches.reduce((sum, batch) => sum + batch.reviewed, 0)
        }
      });
    } catch (error) {
      this.setData({
        loading: false,
        error: error.message || String(error)
      });
    }
  },

  createBatch() {
    if (!api.ensureLoaded()) return;
    wx.navigateTo({ url: '/pages/batch-create/batch-create' });
  },

  goClasses() {
    if (!api.ensureLoaded()) return;
    wx.navigateTo({ url: '/pages/classes/classes' });
  },

  openBatch(event) {
    const id = event.currentTarget.dataset.id;
    if (!id) return;
    wx.navigateTo({ url: `/pages/batch-detail/batch-detail?id=${encodeURIComponent(id)}` });
  },

  async deleteBatch(event) {
    const id = event.currentTarget.dataset.id;
    const title = event.currentTarget.dataset.title || '';
    const batch = this.data.batches.find((item) => item.id === id);
    if (!id || this.data.deletingId) return;
    this.setData({ deletingId: id });
    try {
      const result = await deleteBatchConfirmed(id, title, batch && batch.gradeState === 'running');
      if (!result) return;
      await this.load();
      if (result.cleanup && (result.cleanup.failed || result.cleanup.skipped)) {
        wx.showModal({
          title: '批次已删除',
          content: '批改记录已删除，但部分云端作文图片未能自动清理。请稍后在云存储中检查。',
          showCancel: false
        });
      } else {
        api.toast('批次已删除', 'success');
      }
    } catch (error) {
      api.toast(error.message || '删除失败');
    } finally {
      this.setData({ deletingId: '' });
    }
  },

  copyOpenid() {
    if (!this.data.openid) return;
    wx.setClipboardData({
      data: this.data.openid,
      success: () => api.toast('已复制，请发给管理员加入名单', 'success')
    });
  },

  retry() {
    this.load();
  }
});

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${month}-${day}`;
}
