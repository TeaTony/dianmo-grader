const api = require('../../utils/api');

const TIERS = ['一档', '二档', '三档', '四档', '五档'];

Page({
  data: {
    loading: true,
    error: '',
    classes: [],
    unboundEssays: 0,
    adding: false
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
      const body = await api.get('/api/stats/classes');
      const classes = (body.overview.classes || []).map((klass) => {
        const tiers = (klass.tierDist || []).map((count, index) => ({
          label: TIERS[index],
          count
        }));
        return Object.assign({}, klass, {
          metaText: describeClass(klass),
          tiers,
          hasStats: klass.essayCount > 0
        });
      });
      this.setData({
        loading: false,
        classes,
        unboundEssays: Number(body.overview.unboundEssays) || 0
      });
    } catch (error) {
      this.setData({ loading: false, error: error.message || String(error) });
    }
  },

  addClass() {
    if (this.data.adding) return;
    wx.showModal({
      title: '新建班级',
      editable: true,
      placeholderText: '如 九二班',
      success: async (result) => {
        if (!result.confirm) return;
        const name = String(result.content || '').trim();
        if (!name) {
          api.toast('请填写班级名称');
          return;
        }
        this.setData({ adding: true });
        try {
          await api.call('/api/class/create', { name });
          api.toast('班级已创建', 'success');
          await this.load();
        } catch (error) {
          api.toast(error.message || '创建失败');
        } finally {
          this.setData({ adding: false });
        }
      }
    });
  },

  openClass(event) {
    const id = event.currentTarget.dataset.id;
    if (!id) return;
    wx.navigateTo({
      url: `/pages/class-detail/class-detail?id=${encodeURIComponent(id)}`
    });
  },

  retry() {
    this.load();
  }
});

function describeClass(klass) {
  const parts = [`${klass.studentCount} 名学生`];
  if (klass.essayCount > 0) {
    parts.push(`${klass.essayCount} 篇已批`);
    parts.push(`平均 ${klass.avg} 分`);
  }
  if (klass.pending > 0) parts.push(`${klass.pending} 篇待出分`);
  return parts.join(' · ');
}
