const api = require('../../utils/api');

const TIERS = ['一档（优秀）', '二档（良好）', '三档（合格）', '四档（较差）', '五档（极差）'];

Page({
  data: {
    batchId: '',
    essayId: '',
    loading: true,
    error: '',
    batch: null,
    essay: null,
    result: null,
    reviewed: false,
    tiers: TIERS,
    tierIndex: 1,
    saving: false,
    form: {
      score: '',
      content: '',
      language: '',
      structure: '',
      handwriting: '',
      comment: '',
      problems: '',
      suggestions: ''
    }
  },

  onLoad(options) {
    this.setData({
      batchId: decodeURIComponent(options.batchId || ''),
      essayId: decodeURIComponent(options.essayId || '')
    });
    this.load();
  },

  async load() {
    try {
      const body = await api.get('/api/batch/get', { id: this.data.batchId });
      const essay = (body.batch.essays || []).find((item) => item.id === this.data.essayId);
      if (!essay) throw new Error('作文记录不存在');
      const reviewed = !!(essay.review && essay.review.confirmed);
      const result = reviewed ? essay.review : essay.ai;
      const dimensions = (result && result.dimensions) || {};
      const tier = (result && result.tier) || TIERS[1];
      const tierIndex = Math.max(0, TIERS.indexOf(tier));
      this.setData({
        loading: false,
        batch: body.batch,
        essay,
        result,
        reviewed,
        tierIndex,
        form: {
          score: result && result.score !== undefined ? String(result.score) : '',
          content: dimensions.content !== undefined ? String(dimensions.content) : '',
          language: dimensions.language !== undefined ? String(dimensions.language) : '',
          structure: dimensions.structure !== undefined ? String(dimensions.structure) : '',
          handwriting: dimensions.handwriting !== undefined ? String(dimensions.handwriting) : '',
          comment: (result && result.comment) || '',
          problems: result && result.problems ? result.problems.join('\n') : '',
          suggestions: result && result.suggestions ? result.suggestions.join('\n') : ''
        }
      });
      wx.setNavigationBarTitle({ title: `${essay.no} 号作文` });
    } catch (error) {
      this.setData({ loading: false, error: error.message || String(error) });
    }
  },

  onFieldInput(event) {
    const field = event.currentTarget.dataset.field;
    this.setData({ [`form.${field}`]: event.detail.value });
  },

  onTierChange(event) {
    this.setData({ tierIndex: Number(event.detail.value) });
  },

  async saveReview() {
    if (this.data.saving) return;
    const form = this.data.form;
    const score = Number(form.score);
    const dims = {
      content: Number(form.content),
      language: Number(form.language),
      structure: Number(form.structure),
      handwriting: Number(form.handwriting)
    };
    if (!Number.isFinite(score) || score < 0 || score > 25) {
      api.toast('总分应为 0—25 的整数');
      return;
    }
    if (Object.values(dims).some((value) => !Number.isFinite(value))) {
      api.toast('请把四个维度分填完整');
      return;
    }
    const total = dims.content + dims.language + dims.structure + dims.handwriting;
    if (total !== score) {
      const confirm = await modalConfirm(
        '分数口径不一致',
        `四维合计为 ${total} 分，总分为 ${score} 分。仍要按当前总分保存吗？`
      );
      if (!confirm) return;
    }
    this.setData({ saving: true });
    try {
      const ai = this.data.essay.ai || {};
      const review = Object.assign({}, this.data.result || ai, {
        score: Math.round(score),
        tier: TIERS[this.data.tierIndex],
        dimensions: dims,
        comment: form.comment.trim(),
        problems: lines(form.problems),
        suggestions: lines(form.suggestions),
        confirmed: true,
        reviewedAt: new Date().toISOString()
      });
      await api.call('/api/review', {
        batchId: this.data.batchId,
        essayId: this.data.essayId,
        review
      });
      api.toast('复核已保存', 'success');
      await this.load();
    } catch (error) {
      api.toast(error.message || '保存失败');
      this.setData({ saving: false });
    }
  }
});

function lines(value) {
  return String(value || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function modalConfirm(title, content) {
  return new Promise((resolve) => {
    wx.showModal({
      title,
      content,
      confirmText: '继续保存',
      success: (res) => resolve(!!res.confirm),
      fail: () => resolve(false)
    });
  });
}
