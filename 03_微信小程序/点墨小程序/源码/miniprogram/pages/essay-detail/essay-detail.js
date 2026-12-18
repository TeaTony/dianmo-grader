const api = require('../../utils/api');
const { buildAnnotatedEssayHtml, buildErrorContext } = require('../../utils/essay-annotations');

const TIERS = ['一档（优秀）', '二档（良好）', '三档（合格）', '四档（较差）', '五档（极差）'];
// 总分只由四维合计得出，不再单独录入或单独生成
const DIMENSIONS = [
  { key: 'content', label: '内容', max: 10 },
  { key: 'language', label: '语言', max: 10 },
  { key: 'structure', label: '结构', max: 3 },
  { key: 'handwriting', label: '书写', max: 2 }
];
const DIMENSION_KEYS = DIMENSIONS.map((item) => item.key);
// 批次满分：留空按 25；四维上限按比例折算为整数（20 分制 8 / 8 / 2 / 2），只影响展示与录入
function batchMaxOf(batch) {
  const value = Number(batch && batch.maxScore);
  return Number.isFinite(value) && value >= 5 && value <= 100 ? Math.round(value) : 25;
}
function dimMaxOf(maxScore) {
  const raw = DIMENSIONS.map((item) => item.max * (maxScore / 25));
  const caps = raw.map((value) => Math.floor(value));
  let rest = maxScore - caps.reduce((sum, value) => sum + value, 0);
  const order = raw
    .map((value, index) => ({ index, frac: value - Math.floor(value) }))
    .sort((a, b) => b.frac - a.frac || a.index - b.index);
  for (let i = 0; rest > 0 && i < order.length; i += 1) {
    caps[order[i].index] += 1;
    rest -= 1;
  }
  const out = {};
  DIMENSIONS.forEach((item, index) => { out[item.key] = caps[index]; });
  return out;
}
function dimMaxTextOf(maxScore) {
  const caps = dimMaxOf(maxScore);
  const texts = {};
  DIMENSIONS.forEach((item) => { texts[item.key] = String(caps[item.key]); });
  return texts;
}
// 红框的可触摸下限（px）：AI 返回的框太小时放大到这个尺寸，否则拖不到
const MIN_BOX_W = 24;
const MIN_BOX_H = 16;

Page({
  data: {
    batchId: '',
    essayId: '',
    loading: true,
    error: '',
    activeTab: 'overview',
    modelNotes: [],
    modelKeyPhrases: [],
    modelResAt: '',
    modelGenerating: false,
    coveredCount: 0,
    batch: null,
    essay: null,
    maxScore: 25,
    dimMaxText: { content: '10', language: '10', structure: '3', handwriting: '2' },
    studentText: '',
    boundStudent: null,
    boundAuto: false,
    classes: [],
    rosterStudents: [],
    bindSheet: { visible: false, list: [] },
    confirming: false,
    result: null,
    annotatedHtml: '',
    reviewed: false,
    tiers: TIERS,
    tierIndex: 1,
    saving: false,
    dirty: false,
    aiEditing: false,
    imageUrl: '',
    imgReady: false,
    stageW: 0,
    stageH: 0,
    adjusting: false,
    relocating: false,
    savingAnno: false,
    annoMissing: true,
    annoStale: false,
    annotateError: '',
    annoItems: [],
    errorPopup: {
      visible: false,
      title: '',
      found: false,
      hasFix: false,
      wrong: [],
      fixed: [],
      type: '',
      note: ''
    },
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
      modelEssay: '',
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

  onUnload() {
    // 页面卸载时收掉离开提醒（保存成功已关过一次也一样安全）
    if (this.unloadAlertOn && typeof wx.disableAlertBeforeUnload === 'function') {
      this.unloadAlertOn = false;
      wx.disableAlertBeforeUnload({});
    }
  },

  /* 未保存标记：任意表单改动置脏并挂返回拦截；保存成功 / 重新载入清除 */
  markDirty() {
    if (this.data.dirty) return;
    this.setData({ dirty: true });
    if (!this.unloadAlertOn && typeof wx.enableAlertBeforeUnload === 'function') {
      this.unloadAlertOn = true;
      wx.enableAlertBeforeUnload({
        message: '这篇作文有未保存的修改，离开后修改会丢失。'
      });
    }
  },

  clearDirty() {
    if (this.data.dirty) this.setData({ dirty: false });
    if (this.unloadAlertOn && typeof wx.disableAlertBeforeUnload === 'function') {
      this.unloadAlertOn = false;
      wx.disableAlertBeforeUnload({});
    }
  },

  /* AI 生成完成：轻振动并滚到结果卡片，让老师一眼看到新内容 */
  nudgeResult(selector) {
    if (typeof wx.vibrateShort === 'function') {
      wx.vibrateShort({ type: 'light', fail: () => {} });
    }
    wx.pageScrollTo({ selector, duration: 250, fail: () => {} });
  },

  async load() {
    try {
      const body = await api.get('/api/batch/get', { id: this.data.batchId });
      const essay = (body.batch.essays || []).find((item) => item.id === this.data.essayId);
      if (!essay) throw new Error('作文记录不存在');
      // 已绑定的学生只做展示，不参与 AI 批改
      const bound = (body.students || []).find((item) => item.id === essay.studentId);
      const studentText = bound
        ? `${bound.name}${bound.seatNo ? `（${bound.seatNo} 号）` : ''}`
        : '';
      const boundStudent = bound
        ? { id: bound.id, name: bound.name, seatNo: bound.seatNo || '', classId: bound.classId || '' }
        : null;
      // 自动按卷面名字入班绑定的（非名单核定 / 手动），标注出来提醒老师核一眼
      const boundAuto = !!(bound && essay.identity && essay.identity.source === 'ai');
      // 绑定弹层名单：批次挂了班就只看这个班，没挂班看全部
      const batchClassId = body.batch.classId || '';
      const rosterStudents = (body.students || [])
        .filter((item) => !batchClassId || item.classId === batchClassId)
        .map((item) => ({
          id: item.id,
          name: item.name,
          seatNo: item.seatNo || '',
          bound: item.id === essay.studentId
        }));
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
      const dimsForm = {
        content: dimensions.content !== undefined ? String(dimensions.content) : '',
        language: dimensions.language !== undefined ? String(dimensions.language) : '',
        structure: dimensions.structure !== undefined ? String(dimensions.structure) : '',
        handwriting: dimensions.handwriting !== undefined ? String(dimensions.handwriting) : ''
      };
      // 总分为四维合计；旧记录维度缺失时才退回原来存的总分
      const scoreText = sumDimensions(dimsForm) ||
        (result && result.score !== undefined ? String(result.score) : '');
      this.setData({
        loading: false,
        batch: body.batch,
        essay,
        maxScore: batchMaxOf(body.batch),
        dimMaxText: dimMaxTextOf(batchMaxOf(body.batch)),
        studentText,
        boundStudent,
        boundAuto,
        classes: body.classes || [],
        rosterStudents,
        bindSheet: { visible: false, list: rosterStudents },
        result,
        annotatedHtml: buildAnnotatedEssayHtml(transcription, errors),
        reviewed,
        tierIndex,
        modelNotes: (essay.modelEssayRes && essay.modelEssayRes.notes) || [],
        modelKeyPhrases: (essay.modelEssayRes && essay.modelEssayRes.keyPhrases) || [],
        modelResAt: (essay.modelEssayRes && essay.modelEssayRes.at) || '',
        coveredCount: pointsDetail.filter((point) => point.covered).length,
        imgReady: false,
        imageUrl: '',
        errorPopup: {
          visible: false,
          title: '',
          found: false,
          hasFix: false,
          wrong: [],
          fixed: [],
          type: '',
          note: ''
        },
        form: {
          score: scoreText,
          content: dimsForm.content,
          language: dimsForm.language,
          structure: dimsForm.structure,
          handwriting: dimsForm.handwriting,
          comment: (result && result.comment) || '',
          problems: result && result.problems ? result.problems.join('\n') : '',
          suggestions: result && result.suggestions ? result.suggestions.join('\n') : '',
          deductions: result && result.deductions ? result.deductions.join('\n') : '',
          teacherNote: (result && result.teacherNote) || '',
          transcription,
          modelEssay: modelEssayTextOf(essay),
          pointsDetail,
          errors
        }
      }, () => this.syncEssayEditor());
      wx.setNavigationBarTitle({
        title: studentText ? `${essay.no} 号 · ${studentText}` : `${essay.no} 号作文`
      });
      this.annoSource = essay;
      this.applyAnnotateFromEssay(essay);
      this.ensureAnnoImage(essay);
      this.clearDirty();
    } catch (error) {
      this.setData({ loading: false, error: error.message || String(error) });
    }
  },

  /* ---------- 改学生的姓名 / 班级 ---------- */

  /* 学生行常显入口：已绑定 → 改姓名 / 班级；
     未绑定 → 确认卷面认出的姓名（可改，名单外自动入名单）或从名单里选。 */
  studentTap() {
    if (this.data.boundStudent) this.editStudent();
    else this.unboundSheet();
  },

  unboundSheet() {
    const essay = this.data.essay || {};
    const items = [];
    const actions = [];
    if (essay.identity && essay.identity.name) {
      items.push(`确认卷面认出的「${essay.identity.name}」`);
      actions.push('confirm');
    }
    items.push('从名单里选一个学生');
    actions.push('pick');
    wx.showActionSheet({
      itemList: items,
      success: (res) => {
        if (actions[res.tapIndex] === 'confirm') this.confirmNameFlow();
        else this.openBindSheet();
      }
    });
  },

  /* 与批次页绑定面板同口径：预填识别名可改；批次没挂班级时先问一次班名。 */
  async confirmNameFlow() {
    if (this.data.confirming) return;
    this.setData({ confirming: true });
    try {
      if (!(this.data.batch && this.data.batch.classId)) {
        const className = this.pickedClassName
          || await promptText('这些作文归到哪个班？', this.data.batch.className || '', '如 九二班');
        if (!className) return;
        this.pickedClassName = className;
      }
      const name = await promptText(
        '确认卷面姓名',
        (this.data.essay && this.data.essay.identity && this.data.essay.identity.name) || '',
        '2—4 字姓名'
      );
      if (!name) return;
      const body = await api.call('/api/essay/confirm-name', {
        batchId: this.data.batchId,
        essayId: this.data.essayId,
        name,
        seatNo: (this.data.essay && this.data.essay.identity && this.data.essay.identity.seatNo) || '',
        className: this.pickedClassName || ''
      });
      api.toast(body.createdStudent ? `已加入名单并绑定「${body.student.name}」` : `已绑定「${body.student.name}」`, 'success');
      await this.load();
    } catch (error) {
      api.toast(error.message || '确认失败');
    } finally {
      this.setData({ confirming: false });
    }
  },

  openBindSheet() {
    this.setData({ bindSheet: { visible: true, list: this.data.rosterStudents } });
  },

  closeBindSheet() {
    this.setData({ 'bindSheet.visible': false });
  },

  stopBubble() {},

  async pickStudent(event) {
    const studentId = event.currentTarget.dataset.id;
    try {
      await api.call('/api/essay/bind', {
        batchId: this.data.batchId,
        essayId: this.data.essayId,
        studentId: studentId || ''
      });
      this.setData({ 'bindSheet.visible': false });
      api.toast(studentId ? '已绑定' : '已取消绑定', 'success');
      await this.load();
    } catch (error) {
      api.toast(error.message || '绑定失败');
    }
  },

  /* 改的是名单里的学生档案：名单、成绩表、学生报告跟着一起更新，
     绑定的还是同一个 studentId，其他批次的这篇也同步。 */
  editStudent() {
    const student = this.data.boundStudent;
    if (!student) return;
    wx.showActionSheet({
      itemList: ['改姓名', '改班级'],
      success: (res) => {
        if (res.tapIndex === 0) this.promptStudentName(student);
        else if (res.tapIndex === 1) this.pickStudentClass(student);
      }
    });
  },

  async promptStudentName(student) {
    const name = await promptText('改姓名', student.name, '2—4 字姓名');
    if (!name || name === student.name) return;
    try {
      await api.call('/api/student/update', { id: student.id, name });
      api.toast('已改名，名单和报告同步更新', 'success');
      await this.load();
    } catch (error) {
      api.toast(error.message || '改名失败');
    }
  },

  pickStudentClass(student) {
    const classes = this.data.classes || [];
    const names = classes.slice(0, 5).map((item) => item.name);
    if (!names.length) {
      this.promptNewClass(student);
      return;
    }
    wx.showActionSheet({
      itemList: names.concat(['手动输入…']),
      success: (res) => {
        if (res.tapIndex < names.length) {
          this.applyStudentClass(student, classes[res.tapIndex].id);
        } else {
          this.promptNewClass(student);
        }
      }
    });
  },

  async promptNewClass(student) {
    const name = await promptText('新建班级', '', '如 九二班');
    if (!name) return;
    try {
      const created = await api.call('/api/class/create', { name });
      await this.applyStudentClass(student, created.class.id);
    } catch (error) {
      api.toast(error.message || '建班失败');
    }
  },

  async applyStudentClass(student, classId) {
    if (classId === student.classId) return;
    try {
      await api.call('/api/student/update', { id: student.id, classId });
      api.toast('已换班', 'success');
      await this.load();
    } catch (error) {
      api.toast(error.message || '换班失败');
    }
  },

  onFieldInput(event) {
    const field = event.currentTarget.dataset.field;
    this.setData({ [`form.${field}`]: event.detail.value });
    this.markDirty();
  },

  // 改任何一项维度分，总分立即按四项合计重算
  onDimensionInput(event) {
    const field = event.currentTarget.dataset.field;
    if (DIMENSION_KEYS.indexOf(field) === -1) return;
    const value = event.detail.value;
    const next = Object.assign({}, this.data.form, { [field]: value });
    this.setData({
      [`form.${field}`]: value,
      'form.score': sumDimensions(next)
    });
    this.markDirty();
  },

  onTierChange(event) {
    this.setData({ tierIndex: Number(event.detail.value) });
    this.markDirty();
  },

  onTabChange(event) {
    const tab = event.currentTarget.dataset.tab;
    if (!tab || tab === this.data.activeTab) return;
    this.setData({ activeTab: tab }, () => {
      if (tab === 'essay') this.ensureEssayTab();
    });
  },

  // 原文纠错面板默认隐藏（display:none），首次进入时补编辑器灌稿和批注测距
  ensureEssayTab() {
    if (!this.editorSynced) {
      this.createSelectorQuery()
        .select('#essayEditor')
        .context((res) => {
          this.editorContext = (res && res.context) || this.editorContext;
          this.syncEssayEditor();
        })
        .exec();
    }
    if (!this.data.imageUrl || this.data.imgReady) return;
    if (this.annoRatio) {
      this.measureAnnoStage();
      return;
    }
    // 个别机型图片在隐藏面板里不触发 bindload，用 getImageInfo 兜底拿原始尺寸
    wx.getImageInfo({
      src: this.data.imageUrl,
      success: (res) => {
        if (this.annoRatio || !res.width || !res.height) return;
        this.annoRatio = { width: res.width, height: res.height };
        this.measureAnnoStage();
      },
      fail: () => {}
    });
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
      success: () => {
        this.editorSynced = true;
        this.editorContext.scrollTop({ scrollTop: 0 });
      }
    });
  },

  onEssayInput(event) {
    this.setData({ 'form.transcription': String(event.detail && event.detail.text || '') });
    this.markDirty();
  },

  onPointInput(event) {
    const index = Number(event.currentTarget.dataset.index);
    const field = event.currentTarget.dataset.field;
    if (!Number.isInteger(index) || !this.data.form.pointsDetail[index]) return;
    this.setData({
      [`form.pointsDetail[${index}].${field}`]: event.detail.value
    });
    this.markDirty();
  },

  onPointToggle(event) {
    const index = Number(event.currentTarget.dataset.index);
    const point = this.data.form.pointsDetail[index];
    if (!Number.isInteger(index) || !point) return;
    this.setData({
      [`form.pointsDetail[${index}].covered`]: !point.covered
    }, () => this.updateCoveredCount());
    this.markDirty();
  },

  updateCoveredCount() {
    const covered = (this.data.form.pointsDetail || [])
      .filter((point) => point.covered).length;
    this.setData({ coveredCount: covered });
  },

  onErrorInput(event) {
    const index = Number(event.currentTarget.dataset.index);
    const field = event.currentTarget.dataset.field;
    if (!Number.isInteger(index) || !this.data.form.errors[index]) return;
    this.setData({
      [`form.errors[${index}].${field}`]: event.detail.value
    });
    this.markDirty();
  },

  /* ---------- 作文图片批注：数据 ---------- */

  // 批注数据统一从作文记录重建；老师调整中点取消也走这里回滚
  applyAnnotateFromEssay(essay) {
    const result = essay && (essay.review && essay.review.confirmed ? essay.review : essay.ai);
    const errors = (result && Array.isArray(result.errors)) ? result.errors : [];
    const annotate = essay && essay.annotate && Array.isArray(essay.annotate.items)
      ? essay.annotate
      : null;
    const rawItems = annotate ? annotate.items : [];
    const annoItems = errors.map((_, index) => {
      const item = rawItems.find((entry) => Number(entry && entry.i) === index) || null;
      const found = !!(item && item.found);
      return {
        i: index,
        found,
        x: found ? Number(item.x) || 0 : 0,
        y: found ? Number(item.y) || 0 : 0,
        w: found ? Number(item.w) || 0 : 0,
        h: found ? Number(item.h) || 0 : 0,
        left: 0,
        top: 0,
        width: 0,
        height: 0,
        style: ''
      };
    });
    this.setData({
      annoItems,
      annoMissing: !annotate,
      annoStale: !!(essay && essay.annotateStale),
      annotateError: (essay && essay.annotateError) || ''
    }, () => this.layoutBoxes());
  },

  ensureAnnoImage(essay) {
    if (!essay || !essay.fileId) return;
    api.getTempUrls([essay.fileId]).then((map) => {
      const url = map && map[essay.fileId];
      if (url && essay === this.annoSource) this.setData({ imageUrl: url });
    }).catch(() => {
      // 图片拿不到时卡片会提示，不影响其余批改信息
    });
  },

  layoutBoxes() {
    const stageW = this.data.stageW;
    const stageH = this.data.stageH;
    if (!stageW || !stageH) return;
    const annoItems = this.data.annoItems.map((item) => this.withPx(item, stageW, stageH));
    this.setData({ annoItems });
  },

  withPx(item, stageW, stageH) {
    const left = clamp(item.x * stageW, 0, Math.max(0, stageW - MIN_BOX_W));
    const top = clamp(item.y * stageH, 0, Math.max(0, stageH - MIN_BOX_H));
    const width = clamp(item.w * stageW, MIN_BOX_W, stageW - left);
    const height = clamp(item.h * stageH, MIN_BOX_H, stageH - top);
    return Object.assign({}, item, {
      left,
      top,
      width,
      height,
      style: boxStyle(left, top, width, height)
    });
  },

  onAnnoImageLoad(event) {
    const detail = event.detail || {};
    if (!detail.width || !detail.height) return;
    this.annoRatio = { width: detail.width, height: detail.height };
    this.measureAnnoStage(detail);
  },

  // 图片可能在隐藏面板里加载，届时量不到宽度；切到原文纠错页会再调一次
  measureAnnoStage(detail) {
    const ratio = detail || this.annoRatio;
    if (!ratio) return;
    this.createSelectorQuery()
      .select('.anno-stage')
      .boundingClientRect((rect) => {
        const stageW = rect && rect.width ? rect.width : 0;
        if (!stageW || !this.annoRatio || this.annoRatio.width !== ratio.width) return;
        const stageH = stageW * ratio.height / ratio.width;
        this.setData({ imgReady: true, stageW, stageH }, () => this.layoutBoxes());
      })
      .exec();
  },

  /* ---------- 作文图片批注：查看 ---------- */

  onBoxTap(event) {
    if (this.data.adjusting) return;
    const index = Number(event.currentTarget.dataset.index);
    const error = this.data.form.errors[index];
    if (!error) return;
    const context = buildErrorContext(this.data.form.transcription, error);
    this.setData({
      errorPopup: {
        visible: true,
        title: `纠错 ${index + 1}`,
        found: context.found,
        hasFix: context.hasFix,
        wrong: context.wrong,
        fixed: context.fixed,
        type: error.type || '',
        note: error.note || ''
      }
    });
  },

  closeErrorPopup() {
    this.setData({ 'errorPopup.visible': false });
  },

  noop() {},

  /* ---------- 作文图片批注：调整 ---------- */

  startAdjust() {
    if (!this.data.imgReady) {
      api.toast('图片还没加载好');
      return;
    }
    this.gesture = null;
    this.setData({ adjusting: true });
  },

  cancelAdjust() {
    this.gesture = null;
    this.applyAnnotateFromEssay(this.annoSource || this.data.essay);
    this.setData({ adjusting: false });
  },

  async finishAdjust() {
    if (this.data.savingAnno) return;
    const stageW = this.data.stageW;
    const stageH = this.data.stageH;
    if (!stageW || !stageH) {
      this.setData({ adjusting: false });
      return;
    }
    const items = this.data.annoItems.map((item) => {
      if (!item.found) return { i: item.i, found: false };
      return {
        i: item.i,
        found: true,
        x: round4(clamp(item.left / stageW, 0, 1)),
        y: round4(clamp(item.top / stageH, 0, 1)),
        w: round4(clamp(item.width / stageW, 0.005, 1)),
        h: round4(clamp(item.height / stageH, 0.004, 1))
      };
    });
    this.setData({ savingAnno: true });
    try {
      const body = await api.call('/api/annotate/save', {
        batchId: this.data.batchId,
        essayId: this.data.essayId,
        items
      });
      this.annoSource = body.essay;
      this.applyAnnotateFromEssay(body.essay);
      this.setData({ adjusting: false });
      api.toast('批注位置已保存', 'success');
    } catch (error) {
      api.toast(error.message || '保存失败');
    } finally {
      this.setData({ savingAnno: false });
    }
  },

  onBoxTouchStart(event) {
    const target = event.currentTarget.dataset || {};
    const item = this.data.annoItems[Number(target.index)];
    const touch = event.touches && event.touches[0];
    if (!item || !touch || !item.found) return;
    this.gesture = {
      index: Number(target.index),
      resize: target.role === 'resize',
      startX: touch.pageX,
      startY: touch.pageY,
      left: item.left,
      top: item.top,
      width: item.width,
      height: item.height
    };
  },

  onBoxTouchMove(event) {
    const gesture = this.gesture;
    if (!gesture) return;
    const touch = event.touches && event.touches[0];
    if (!touch) return;
    const stageW = this.data.stageW;
    const stageH = this.data.stageH;
    const dx = touch.pageX - gesture.startX;
    const dy = touch.pageY - gesture.startY;
    let left = gesture.left;
    let top = gesture.top;
    let width = gesture.width;
    let height = gesture.height;
    if (gesture.resize) {
      width = clamp(gesture.width + dx, MIN_BOX_W, stageW - gesture.left);
      height = clamp(gesture.height + dy, MIN_BOX_H, stageH - gesture.top);
    } else {
      left = clamp(gesture.left + dx, 0, stageW - gesture.width);
      top = clamp(gesture.top + dy, 0, stageH - gesture.height);
    }
    const path = `annoItems[${gesture.index}]`;
    this.setData({
      [`${path}.left`]: left,
      [`${path}.top`]: top,
      [`${path}.width`]: width,
      [`${path}.height`]: height,
      [`${path}.style`]: boxStyle(left, top, width, height)
    });
  },

  onBoxTouchEnd() {
    this.gesture = null;
  },

  onBoxDelete(event) {
    const index = Number(event.currentTarget.dataset.index);
    if (!this.data.annoItems[index]) return;
    this.setData({ [`annoItems[${index}].found`]: false });
  },

  onMissingTap(event) {
    const index = Number(event.currentTarget.dataset.index);
    const item = this.data.annoItems[index];
    if (!item) return;
    const stageW = this.data.stageW || 1;
    const stageH = this.data.stageH || 1;
    const w = 0.3;
    const h = 0.06;
    const merged = this.withPx(Object.assign({}, item, {
      found: true,
      x: round4((1 - w) / 2),
      y: round4((1 - h) / 2),
      w,
      h
    }), stageW, stageH);
    this.setData({
      [`annoItems[${index}]`]: merged,
      adjusting: true
    });
  },

  /* ---------- 作文图片批注：重新定位 ---------- */

  async relocateAnno() {
    if (this.data.relocating) return;
    const essay = this.annoSource || this.data.essay;
    if (!essay || !essay.fileId) {
      api.toast('找不到作文图片');
      return;
    }
    const confirmed = await new Promise((resolve) => {
      wx.showModal({
        title: 'AI 定位批注',
        content: this.data.annoMissing || this.data.annoStale
          ? '将调用 AI 在作文图片上标出每条纠错的位置，继续吗？'
          : '将重新调用 AI 定位，覆盖当前所有批注位置，继续吗？',
        success: (res) => resolve(!!res.confirm),
        fail: () => resolve(false)
      });
    });
    if (!confirmed) return;
    this.setData({ relocating: true });
    try {
      const urls = await api.getTempUrls([essay.fileId]);
      const imageUrl = urls && urls[essay.fileId];
      if (!imageUrl) throw new Error('图片临时地址获取失败，请稍后重试');
      const body = await api.call('/api/annotate/locate', {
        batchId: this.data.batchId,
        essayId: this.data.essayId,
        imageUrl
      }, 'POST', { timeout: 120000 });
      this.annoSource = body.essay;
      this.applyAnnotateFromEssay(body.essay);
      const missed = Number(body.missed) || 0;
      const coarse = Number(body.coarse) || 0;
      if (missed) {
        api.toast(`已定位 ${body.located} 条，${missed} 条可手动补框`, 'success');
      } else if (coarse) {
        api.toast(`已定位 ${body.located} 条，其中 ${coarse} 条只标到整行，建议核对`, 'success');
      } else {
        api.toast('定位完成', 'success');
      }
    } catch (error) {
      api.toast(error.message || '定位失败');
    } finally {
      this.setData({ relocating: false });
    }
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
        draft,
        // 带上编辑中的识别文字：改错没保存时，评语也以修订后的原文为准
        transcription: String(this.data.form.transcription || '').trim()
      }, 'POST', { timeout: 60000 });
      this.setData({ 'form.comment': body.comment || draft }, () => {
        this.nudgeResult('#commentCard');
      });
      this.markDirty();
      api.toast('评语已生成，可继续修改', 'success');
    } catch (error) {
      api.toast(error.message || 'AI 编辑失败');
    } finally {
      this.setData({ aiEditing: false });
    }
  },

  /* ---------- 适配水平优化范文 ---------- */

  async generateModel() {
    if (this.data.modelGenerating) return;
    if (!this.data.result) {
      api.toast('先完成批改再生成范文');
      return;
    }
    this.setData({ modelGenerating: true });
    try {
      const body = await api.call('/api/essay/model', {
        batchId: this.data.batchId,
        essayId: this.data.essayId
      }, 'POST', { timeout: 120000 });
      const res = body.modelEssay || {};
      this.setData({
        'form.modelEssay': res.text || '',
        modelNotes: res.notes || [],
        modelKeyPhrases: res.keyPhrases || [],
        modelResAt: (body.essay && body.essay.modelEssayRes && body.essay.modelEssayRes.at) || ''
      }, () => {
        this.nudgeResult('#modelCard');
      });
      this.markDirty();
      api.toast('范文已生成，可继续修改后保存', 'success');
    } catch (error) {
      api.toast(error.message || '范文生成失败');
    } finally {
      this.setData({ modelGenerating: false });
    }
  },

  async saveReview() {
    if (this.data.saving) return;
    const form = this.data.form;
    const dims = {};
    for (const item of DIMENSIONS) {
      const raw = String(form[item.key] === undefined || form[item.key] === null ? '' : form[item.key]).trim();
      const value = Number(raw);
      if (!raw || !Number.isFinite(value)) {
        api.toast('请把四个维度分填完整');
        return;
      }
      if (!Number.isInteger(value) || value < 0 || value > item.max) {
        api.toast(`${item.label}分应为 0—${item.max} 的整数`);
        return;
      }
      dims[item.key] = value;
    }
    const total = dims.content + dims.language + dims.structure + dims.handwriting;
    this.setData({ 'form.score': String(total), saving: true });
    try {
      const ai = this.data.essay.ai || {};
      const review = Object.assign({}, this.data.result || ai, {
        score: total,
        tier: TIERS[this.data.tierIndex],
        dimensions: dims,
        comment: form.comment.trim(),
        problems: lines(form.problems),
        suggestions: lines(form.suggestions),
        deductions: lines(form.deductions),
        teacherNote: String(form.teacherNote || '').trim(),
        transcription: String(form.transcription || '').trim(),
        modelEssay: String(form.modelEssay || '').trim(),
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
      const body = await api.call('/api/review', {
        batchId: this.data.batchId,
        essayId: this.data.essayId,
        review
      });
      // 不整页重载：局部回填保存后的作文与批注状态，保留滚动位置和表单
      const savedEssay = body && body.essay;
      if (savedEssay) {
        this.annoSource = savedEssay;
        this.setData({ essay: savedEssay, reviewed: true, result: review });
        this.applyAnnotateFromEssay(savedEssay);
      } else {
        this.setData({ reviewed: true, result: review });
      }
      this.clearDirty();
      api.toast('修改已保存，成绩表和学生报告已同步', 'success');
    } catch (error) {
      api.toast(error.message || '保存失败');
    } finally {
      // 保存成功后会重新拉取数据，按钮状态也要收回来，不能一直停在“正在保存”
      this.setData({ saving: false });
    }
  }
});

/* 可编辑弹窗：返回去掉首尾空白的输入内容，取消或留空返回空串 */
function promptText(title, content, placeholder) {
  return new Promise((resolve) => {
    wx.showModal({
      title,
      content: String(content || ''),
      editable: true,
      placeholderText: placeholder || '',
      success: (res) => resolve(res.confirm ? String(res.content || '').trim() : ''),
      fail: () => resolve('')
    });
  });
}

function lines(value) {
  return String(value || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

/* 范文口径：教师复核里改过的优先，其次单独生成的 modelEssayRes */
function modelEssayTextOf(essay) {
  const result = essay && (essay.review && essay.review.confirmed ? essay.review : essay.ai);
  if (essay && essay.reviewed && result && result.modelEssay && String(result.modelEssay).trim()) {
    return String(result.modelEssay);
  }
  if (essay && essay.modelEssayRes && essay.modelEssayRes.text && String(essay.modelEssayRes.text).trim()) {
    return String(essay.modelEssayRes.text);
  }
  return String((result && result.modelEssay) || '');
}

// 四项都是有效数字时返回合计，任一为空或非法就返回空串，页面显示“—”
function sumDimensions(form) {
  let total = 0;
  for (const key of DIMENSION_KEYS) {
    const raw = String(form[key] === undefined || form[key] === null ? '' : form[key]).trim();
    if (!raw) return '';
    const value = Number(raw);
    if (!Number.isFinite(value)) return '';
    total += value;
  }
  return String(total);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(Math.max(min, max), value));
}

function round4(value) {
  return Math.round(value * 10000) / 10000;
}

function boxStyle(left, top, width, height) {
  return 'left:' + left + 'px;top:' + top + 'px;width:' + width + 'px;height:' + height + 'px;';
}
