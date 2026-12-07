const api = require('../../utils/api');

Page({
  data: {
    title: '',
    className: '',
    wordLimit: '',
    format: '',
    points: [''],
    questionImage: '',
    parsing: false,
    submitting: false
  },

  onTitleInput(event) {
    this.setData({ title: event.detail.value });
  },

  onClassInput(event) {
    this.setData({ className: event.detail.value });
  },

  onWordInput(event) {
    this.setData({ wordLimit: event.detail.value });
  },

  onFormatInput(event) {
    this.setData({ format: event.detail.value });
  },

  onPointInput(event) {
    const index = Number(event.currentTarget.dataset.index);
    const points = this.data.points.slice();
    points[index] = event.detail.value;
    this.setData({ points });
  },

  addPoint() {
    this.setData({ points: this.data.points.concat(['']) });
  },

  removePoint(event) {
    const index = Number(event.currentTarget.dataset.index);
    const points = this.data.points.slice();
    if (points.length === 1) points[0] = '';
    else points.splice(index, 1);
    this.setData({ points });
  },

  async chooseQuestionPhoto() {
    if (!api.ensureLoaded()) return;
    try {
      const selected = await wx.chooseMedia({
        count: 1,
        mediaType: ['image'],
        sourceType: ['album', 'camera'],
        sizeType: ['compressed']
      });
      const file = selected.tempFiles && selected.tempFiles[0];
      if (!file) return;
      this.setData({ parsing: true });
      let filePath = file.tempFilePath;
      try {
        const compressed = await wx.compressImage({
          src: filePath,
          quality: 72
        });
        filePath = compressed.tempFilePath || filePath;
      } catch (_) {
        // 压缩失败时仍可继续使用原图。
      }
      const uploaded = await api.uploadImage(filePath, 'question', '');
      const urlMap = await api.getTempUrls([uploaded.fileId]);
      const imageUrl = urlMap[uploaded.fileId];
      if (!imageUrl) throw new Error('未能取得试卷照片临时地址');
      const body = await api.call('/api/question/parse', { imageUrl });
      const question = body.question || {};
      const points = Array.isArray(question.points) && question.points.length ? question.points : [''];
      this.setData({
        title: question.title || this.data.title,
        wordLimit: question.wordLimit || this.data.wordLimit,
        format: question.format || this.data.format,
        points,
        questionImage: uploaded.fileId,
        parsing: false
      });
      api.toast('题目已识别，请核对后创建', 'success');
    } catch (error) {
      this.setData({ parsing: false });
      api.toast(error.message || error.errMsg || '识别失败');
    }
  },

  async submit() {
    if (this.data.submitting) return;
    const title = this.data.title.trim();
    const points = this.data.points.map((point) => String(point).trim()).filter(Boolean);
    if (!title) {
      api.toast('请填写作文题目');
      return;
    }
    if (!points.length) {
      api.toast('请至少填写一个核心要点');
      return;
    }
    this.setData({ submitting: true });
    try {
      const body = await api.call('/api/batch/create', {
        title,
        className: this.data.className.trim(),
        wordLimit: this.data.wordLimit.trim(),
        format: this.data.format.trim(),
        points
      });
      wx.redirectTo({
        url: `/pages/batch-detail/batch-detail?id=${encodeURIComponent(body.batch.id)}`
      });
    } catch (error) {
      this.setData({ submitting: false });
      api.toast(error.message || '创建失败');
    }
  }
});
