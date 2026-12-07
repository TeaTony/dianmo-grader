const api = require('../../utils/api');

const app = getApp();

Page({
  data: {
    loading: true,
    error: '',
    configured: false,
    authorized: false,
    openid: '',
    batches: [],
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
        const essays = batch.essays || [];
        const reviewed = essays.filter((essay) => essay.reviewed).length;
        const done = essays.filter((essay) => essay.status === 'done').length;
        return Object.assign({}, batch, {
          essayCount: essays.length,
          done,
          reviewed,
          progress: essays.length ? Math.round(((done + reviewed) / (essays.length * 2)) * 100) : 0,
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

  openBatch(event) {
    const id = event.currentTarget.dataset.id;
    if (!id) return;
    wx.navigateTo({ url: `/pages/batch-detail/batch-detail?id=${encodeURIComponent(id)}` });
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
