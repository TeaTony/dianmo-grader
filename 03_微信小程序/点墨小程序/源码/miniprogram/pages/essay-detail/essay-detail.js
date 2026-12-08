const api = require('../../utils/api');
const { buildAnnotatedEssayHtml } = require('../../utils/essay-annotations');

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
    annotatedHtml: '',
    reviewed: false,
    tiers: TIERS,
    tierIndex: 1,
    saving: false,
    aiEditing: false,
    form: {
      score: '',
      content: '',
      language: '',
      structure: '',
      handwriting: '',
      comment: '',
      problems: '',
      suggestions: '',
      deductions: '',
      teacherNote: '',
      transcription: '',
      pointsDetail: [],
      errors: []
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
      const foundTierIndex = TIERS.indexOf(tier);
      const tierIndex = foundTierIndex >= 0 ? foundTierIndex : 1;
      const pointsDetail = Array.isArray(result && result.pointsDetail)
        ? result.pointsDetail.map((point) => ({
          point: String(point && point.point || ''),
          covered: !!(point && point.covered),
          note: String(point && point.note || '')
        }))
        : [];
      const errors = Array.isArray(result && result.errors)
        ? result.errors.map((error) => ({
          text: String(error && error.text || ''),
          fix: String(error && error.fix || ''),
          type: String(error && error.type || ''),
          note: String(error && error.note || '')
        }))
        : [];
      const transcription = String(result && result.transcription || '');
      this.setData({
        loading: false,
        batch: body.batch,
        essay,
        result,
        annotatedHtml: buildAnnotatedEssayHtml(transcription, errors),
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
          suggestions: result && result.suggestions ? result.suggestions.join('\n') : '',
          deductions: result && result.deductions ? result.deductions.join('\n') : '',
          teacherNote: (result && result.teacherNote) || '',
          transcription,
          pointsDetail,
          errors
        }
      }, () => this.syncEssayEditor());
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

  onEditorReady() {
    this.createSelectorQuery()
      .select('#essayEditor')
      .context((res) => {
        this.editorContext = res && res.context;
        this.syncEssayEditor();
      })
      .exec();
  },

  syncEssayEditor() {
    if (!this.editorContext || !this.data.annotatedHtml) return;
    this.editorContext.setContents({
      html: this.data.annotatedHtml,
      success: () => this.editorContext.scrollTop({ scrollTop: 0 })
    });
  },

  onEssayInput(event) {
    this.setData({ 'form.transcription': String(event.detail && event.detail.text || '') });
  },

  onPointInput(event) {
    const index = Number(event.currentTarget.dataset.index);
    const field = event.currentTarget.dataset.field;
    if (!Number.isInteger(index) || !this.data.form.pointsDetail[index]) return;
    this.setData({
      [`form.pointsDetail[${index}].${field}`]: event.detail.value
    });
  },

  onPointCovered(event) {
    const index = Number(event.currentTarget.dataset.index);
    if (!Number.isInteger(index) || !this.data.form.pointsDetail[index]) return;
    this.setData({
      [`form.pointsDetail[${index}].covered`]: !!event.detail.value
    });
  },

  onErrorInput(event) {
    const index = Number(event.currentTarget.dataset.index);
    const field = event.currentTarget.dataset.field;
    if (!Number.isInteger(index) || !this.data.form.errors[index]) return;
    this.setData({
      [`form.errors[${index}].${field}`]: event.detail.value
    });
  },

  async aiEditComment() {
    const draft = String(this.data.form.comment || '').trim();
    if (!draft) {
      api.toast('先写一句简单评语');
      return;
    }
    if (this.data.aiEditing) return;
    this.setData({ aiEditing: true });
    try {
      const body = await api.call('/api/comment/edit', {
        batchId: this.data.batchId,
        essayId: this.data.essayId,
        draft
      }, 'POST', { timeout: 60000 });
      this.setData({ 'form.comment': body.comment || draft });
      api.toast('评语已生成，可继续修改', 'success');
    } catch (error) {
      api.toast(error.message || 'AI 编辑失败');
    } finally {
      this.setData({ aiEditing: false });
    }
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
        deductions: lines(form.deductions),
        teacherNote: String(form.teacherNote || '').trim(),
        transcription: String(form.transcription || '').trim(),
        pointsDetail: (form.pointsDetail || []).map((point) => ({
          point: String(point.point || '').trim(),
          covered: !!point.covered,
          note: String(point.note || '').trim()
        })).filter((point) => point.point),
        errors: (form.errors || []).map((error) => ({
          text: String(error.text || '').trim(),
          fix: String(error.fix || '').trim(),
          type: String(error.type || '').trim(),
          note: String(error.note || '').trim()
        })).filter((error) => error.text),
        confirmed: true,
        reviewedAt: new Date().toISOString()
      });
      await api.call('/api/review', {
        batchId: this.data.batchId,
        essayId: this.data.essayId,
        review
      });
      api.toast('修改已保存', 'success');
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
