const api = require('../../utils/api');

Page({
  data: {
    loading: true,
    error: '',
    applications: []
  },

  onShow() {
    this.load();
  },

  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },

  async load() {
    this.setData({ loading: true, error: '' });
    try {
      const body = await api.get('/api/access/applications');
      const applications = (body.applications || []).map((item) =>
        Object.assign({}, item, { createdAtText: formatTime(item.createdAt) })
      );
      this.setData({ loading: false, applications });
    } catch (error) {
      this.setData({ loading: false, error: error.message || String(error) });
    }
  },

  async decide(event) {
    const id = event.currentTarget.dataset.id;
    const action = event.currentTarget.dataset.action;
    if (!id) return;
    const confirmTitle = action === 'approve' ? '通过申请' : '拒绝申请';
    const confirmed = await new Promise((resolve) => {
      wx.showModal({
        title: confirmTitle,
        content: action === 'approve'
          ? '通过后对方微信直接加入名单，重新进入即可使用。'
          : '拒绝后对方可以再次发起申请。',
        success: (res) => resolve(!!res.confirm)
      });
    });
    if (!confirmed) return;
    try {
      await api.call('/api/access/applications/decide', { id, action });
      api.toast(action === 'approve' ? '已通过' : '已拒绝', 'success');
      this.load();
    } catch (error) {
      api.toast(error.message || '操作失败');
    }
  }
});

function formatTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
