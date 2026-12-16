const api = require('../../utils/api');
const { chooseImages } = require('../../utils/media');
const config = require('../../config');

Page({
  data: {
    title: '',
    shortTitle: '',
    className: '',
    classes: [],
    classOptions: ['不选班级'],
    classIndex: 0,
    wordLimit: '',
    format: '',
    maxScore: '',
    points: [''],
    questionImage: '',
    parsing: false,
    submitting: false
  },

  onShow() {
    this.loadClasses();
  },

  async loadClasses() {
    try {
      const body = await api.get('/api/roster');
      const classes = body.roster.classes || [];
      // 刷新后保持原来选中的班级
      const previousId = this.data.classIndex > 0
        ? (this.data.classes[this.data.classIndex - 1] || {}).id
        : '';
      const foundAt = classes.findIndex((item) => item.id === previousId);
      this.setData({
        classes,
        classOptions: ['不选班级'].concat(classes.map((item) => item.name)),
        classIndex: foundAt >= 0 ? foundAt + 1 : 0
      });
    } catch (_) {
      // 名单拉不到时保留手动输入，不拦建批次
    }
  },

  onClassPick(event) {
    this.setData({ classIndex: Number(event.detail.value) || 0 });
  },

  goClasses() {
    wx.navigateTo({ url: '/pages/classes/classes' });
  },

  onTitleInput(event) {
    this.setData({ title: event.detail.value });
  },

  onShortTitleInput(event) {
    this.setData({ shortTitle: event.detail.value });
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

  onMaxScoreInput(event) {
    this.setData({ maxScore: event.detail.value });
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
      const selected = await chooseImages(1);
      const file = selected[0];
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
      const body = await api.call('/api/question/parse', { imageUrl }, 'POST', {
        timeout: config.requestTimeout
      });
      const question = body.question || {};
      const points = Array.isArray(question.points) && question.points.length ? question.points : [''];
      this.setData({
        title: question.title || this.data.title,
        shortTitle: question.shortTitle || this.data.shortTitle,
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
      const usePicker = this.data.classes.length > 0;
      const payload = {
        title,
        shortTitle: this.data.shortTitle.trim(),
        wordLimit: this.data.wordLimit.trim(),
        format: this.data.format.trim(),
        points
      };
      const maxScore = Number(this.data.maxScore);
      if (Number.isFinite(maxScore) && maxScore > 0) payload.maxScore = maxScore;
      if (usePicker) {
        // 选了具体班级就挂 classId，批改完可以按名单顺序绑定学生
        payload.classId = this.data.classIndex > 0
          ? this.data.classes[this.data.classIndex - 1].id
          : '';
      } else {
        payload.className = this.data.className.trim();
      }
      const body = await api.call('/api/batch/create', payload);
      wx.redirectTo({
        url: `/pages/batch-detail/batch-detail?id=${encodeURIComponent(body.batch.id)}`
      });
    } catch (error) {
      this.setData({ submitting: false });
      api.toast(error.message || '创建失败');
    }
  }
});
