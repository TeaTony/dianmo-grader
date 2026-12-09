const api = require('../../utils/api');

const TIERS = ['一档', '二档', '三档', '四档', '五档'];
const DIMENSIONS = [
  { key: 'content', label: '内容' },
  { key: 'language', label: '语言' },
  { key: 'structure', label: '结构' },
  { key: 'handwriting', label: '书写' }
];

Page({
  data: {
    id: '',
    loading: true,
    error: '',
    student: null,
    stats: null,
    statCells: [],
    dimensionCells: [],
    classAvgText: '',
    records: [],
    sheet: {
      visible: false,
      name: '',
      seatNo: '',
      saving: false
    }
  },

  onLoad(options) {
    this.setData({ id: decodeURIComponent(options.id || '') });
  },

  onShow() {
    this.load();
  },

  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },

  async load() {
    if (!this.data.id) return;
    this.setData({ loading: true, error: '' });
    try {
      const body = await api.get('/api/student/profile', { id: this.data.id });
      const profile = body.profile || {};
      const stats = profile.stats || {};
      const tiers = (stats.tierDist || []).map((count, index) => ({
        label: TIERS[index],
        count
      }));
      const statCells = [
        { label: '已批作文', value: `${stats.count || 0} 篇` },
        { label: '最高', value: stats.max === null || stats.max === undefined ? '—' : `${stats.max} 分` },
        { label: '最低', value: stats.min === null || stats.min === undefined ? '—' : `${stats.min} 分` },
        {
          label: '最近变化',
          value: stats.delta === null || stats.delta === undefined ? '—' : describeDelta(stats.delta)
        }
      ];
      const dimensionCells = DIMENSIONS.map((item) => {
        const value = stats.dimensions ? stats.dimensions[item.key] : null;
        return {
          label: item.label,
          value: value === null || value === undefined ? '—' : `${value}`
        };
      });
      const records = (profile.records || []).slice().reverse().map((record) => Object.assign({}, record, {
        dateText: formatDate(record.date),
        tierShort: shortTier(record.tier)
      }));
      const classAvg = profile.classAvg;
      this.setData({
        loading: false,
        student: Object.assign({}, profile.student, { tiers }),
        stats,
        statCells,
        dimensionCells,
        classAvgText: classAvg === null || classAvg === undefined
          ? ''
          : `同班其他同学平均 ${classAvg} 分（${profile.classSample} 篇样本）`,
        records
      });
    } catch (error) {
      this.setData({ loading: false, error: error.message || String(error) });
    }
  },

  /* ---------- 编辑基本信息 ---------- */

  openEdit() {
    const student = this.data.student;
    if (!student) return;
    this.setData({
      sheet: {
        visible: true,
        name: student.name,
        seatNo: student.seatNo || '',
        saving: false
      }
    });
  },

  closeSheet() {
    this.setData({ 'sheet.visible': false });
  },

  stopBubble() {},

  onSheetName(event) {
    this.setData({ 'sheet.name': event.detail.value });
  },

  onSheetSeat(event) {
    this.setData({ 'sheet.seatNo': event.detail.value });
  },

  async saveSheet() {
    const sheet = this.data.sheet;
    if (sheet.saving) return;
    const name = String(sheet.name || '').trim();
    if (!name) {
      api.toast('请填写姓名');
      return;
    }
    this.setData({ 'sheet.saving': true });
    try {
      await api.call('/api/student/update', {
        id: this.data.id,
        name,
        seatNo: String(sheet.seatNo || '').trim()
      });
      this.setData({ 'sheet.visible': false, 'sheet.saving': false });
      api.toast('已保存', 'success');
      await this.load();
    } catch (error) {
      this.setData({ 'sheet.saving': false });
      api.toast(error.message || '保存失败');
    }
  },

  openRecord(event) {
    const { batchId, essayId } = event.currentTarget.dataset;
    if (!batchId || !essayId) return;
    wx.navigateTo({
      url: `/pages/essay-detail/essay-detail?batchId=${encodeURIComponent(batchId)}&essayId=${encodeURIComponent(essayId)}`
    });
  },

  retry() {
    this.load();
  }
});

function describeDelta(delta) {
  if (delta > 0) return `↑${delta}`;
  if (delta < 0) return `↓${Math.abs(delta)}`;
  return '持平';
}

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${month}-${day}`;
}

function shortTier(tier) {
  const text = String(tier || '');
  if (!text) return '';
  if (/^一档/.test(text)) return TIERS[0];
  if (/^二档/.test(text)) return TIERS[1];
  if (/^三档/.test(text)) return TIERS[2];
  if (/^四档/.test(text)) return TIERS[3];
  if (/^五档/.test(text)) return TIERS[4];
  return text.slice(0, 4);
}
