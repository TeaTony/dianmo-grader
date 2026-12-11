const api = require('../../utils/api');
const { deleteBatchConfirmed } = require('../../utils/batch-actions');

const app = getApp();

Page({
  data: {
    loading: true,
    error: '',
    configured: false,
    authorized: false,
    batches: [],
    classes: [],
    deletingId: '',
    waitSeconds: 0,
    waitProgress: 0,
    waitHint: '正在连接云服务…',
    joining: false,
    joinName: '',
    joinCode: '',
    applying: false,
    application: null,
    isAdmin: false,
    adminPendingCount: 0,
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

  onHide() {
    this.stopWaitUi();
  },

  onUnload() {
    this.stopWaitUi();
  },

  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },

  /* 等待卡片：假进度条 + 已等待秒数。
     前段走得快（10 秒内到 30%），之后放缓，上限 90%，成功后整卡消失。 */
  startWaitUi() {
    this.stopWaitUi();
    this.waitStartedAt = Date.now();
    this.tickWaitUi();
    this.waitTimer = setInterval(() => this.tickWaitUi(), 500);
  },

  stopWaitUi() {
    if (this.waitTimer) clearInterval(this.waitTimer);
    this.waitTimer = null;
  },

  tickWaitUi() {
    const seconds = Math.floor((Date.now() - this.waitStartedAt) / 1000);
    const progress = seconds >= 90
      ? 90
      : seconds >= 10
        ? 30 + Math.round((seconds - 10) * 0.8)
        : seconds * 3;
    let hint = '正在连接云服务…';
    if (seconds >= 60) hint = `云服务启动比平时慢，已等待 ${seconds} 秒，可以先去忙别的`;
    else if (seconds >= 15) hint = `云服务正在启动，已等待 ${seconds} 秒`;
    this.setData({ waitSeconds: seconds, waitProgress: progress, waitHint: hint });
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
    this.startWaitUi();
    try {
      const body = await api.connect('/api/state');
      this.stopWaitUi();
      const me = body.me || {};
      // 批次新的在前；迁移导入的数据会插在队首，这里统一按创建时间倒排
      const batches = (body.batches || [])
        .slice()
        .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))
        .map((batch) => {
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
        isAdmin: !!me.isAdmin,
        adminPendingCount: Number(me.adminPendingCount) || 0,
        application: me.application || null,
        batches,
        stats: {
          batches: batches.length,
          essays: batches.reduce((sum, batch) => sum + batch.essayCount, 0),
          reviewed: batches.reduce((sum, batch) => sum + batch.reviewed, 0)
        }
      });
      this.loadClasses();
    } catch (error) {
      this.stopWaitUi();
      this.setData({
        loading: false,
        error: error.message || String(error)
      });
    }
  },

  /* 班级列表给首页直接填班级用，拉不到不拦着，仍可手动输入 */
  async loadClasses() {
    try {
      const body = await api.get('/api/roster');
      this.setData({ classes: body.roster.classes || [] });
    } catch (_) {
      // 静默失败，点按时再试一次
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

  /* 点批次卡上的班级名：有名单班级先弹选择，再留手动输入兜底 */
  async pickClass(event) {
    if (!api.ensureLoaded()) return;
    const id = event.currentTarget.dataset.id;
    const batch = this.data.batches.find((item) => item.id === id);
    if (!batch) return;
    if (!this.data.classes.length) await this.loadClasses();
    const classes = this.data.classes;
    if (!classes.length) {
      this.promptClassName(batch);
      return;
    }
    const names = classes.slice(0, 5).map((item) => item.name);
    wx.showActionSheet({
      itemList: names.concat(['手动输入…']),
      success: (res) => {
        if (res.tapIndex < names.length) {
          this.updateBatchClass(batch, { classId: classes[res.tapIndex].id });
        } else {
          this.promptClassName(batch);
        }
      }
    });
  },

  promptClassName(batch) {
    wx.showModal({
      title: '填写班级',
      content: batch.className || '',
      editable: true,
      placeholderText: '如 九二班',
      success: (res) => {
        if (!res.confirm) return;
        const name = String(res.content || '').trim();
        if (!name) {
          api.toast('班级名不能为空');
          return;
        }
        // classId 置空 + className 一起传，服务端会解除名单绑定并记住手动名
        this.updateBatchClass(batch, { classId: '', className: name });
      }
    });
  },

  async updateBatchClass(batch, patch) {
    try {
      const body = await api.call('/api/batch/update', Object.assign({ id: batch.id }, patch));
      const className = (body.batch && body.batch.className) || '';
      const batches = this.data.batches.map((item) =>
        item.id === batch.id ? Object.assign({}, item, { className }) : item
      );
      this.setData({ batches });
      api.toast('班级已更新', 'success');
    } catch (error) {
      api.toast(error.message || '更新失败');
    }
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

  onJoinName(event) {
    this.setData({ joinName: event.detail.value });
  },

  onJoinCode(event) {
    this.setData({ joinCode: event.detail.value });
  },

  /* 申请开通：复用首页名字输入框；无口令老师走这条路等管理员通过 */
  async applyAccess() {
    if (this.data.applying) return;
    const name = String(this.data.joinName || '').trim();
    if (!name) return api.toast('先在上面填好名字');
    this.setData({ applying: true });
    try {
      const body = await api.call('/api/access/apply', { displayName: name });
      this.setData({ application: body.application });
      api.toast(body.already ? '已有申请在等开通' : '申请已提交', 'success');
    } catch (error) {
      api.toast(error.message || '申请失败');
    } finally {
      this.setData({ applying: false });
    }
  },

  openAccessAdmin() {
    if (!api.ensureLoaded()) return;
    wx.navigateTo({ url: '/pages/access-admin/access-admin' });
  },

  async joinAccess() {
    if (this.data.joining) return;
    const name = String(this.data.joinName || '').trim();
    const code = String(this.data.joinCode || '').trim();
    if (!name) return api.toast('请填写名字');
    if (!code) return api.toast('请输入口令');
    this.setData({ joining: true });
    try {
      await api.call('/api/access/join', { code, displayName: name });
      api.toast('已加入', 'success');
      await this.load();
    } catch (error) {
      api.toast(error.message || '加入失败');
    } finally {
      this.setData({ joining: false });
    }
  },

  retry() {
    this.load();
  }
});

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
