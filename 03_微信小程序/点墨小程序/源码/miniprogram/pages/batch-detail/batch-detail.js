const api = require('../../utils/api');
const { deleteBatchConfirmed } = require('../../utils/batch-actions');
const { prepareEssayImage } = require('../../utils/image');
const { chooseImages } = require('../../utils/media');

const MAX_ESSAYS = 60;
const PICK_ONCE = 20;
const URL_REFRESH_INTERVAL = 15 * 60 * 1000;
const TIERS = ['一档', '二档', '三档', '四档', '五档'];

Page({
  data: {
    id: '',
    loading: true,
    error: '',
    batch: null,
    essays: [],
    picked: [],
    uploading: false,
    uploadText: '',
    starting: false,
    deleting: false,
    gradeState: 'idle',
    gradePercent: 0,
    gradeText: '',
    // 名单与统计：batch/get 一起返回
    students: [],
    classes: [],
    edit: {
      visible: false,
      saving: false,
      shortTitle: '',
      title: '',
      classId: '',
      className: '',
      wordLimit: '',
      format: '',
      points: ['']
    },
    bindSheet: {
      visible: false,
      essayId: '',
      essayNo: 0,
      list: [],
      hasIdImage: false,
      scanning: false,
      confirming: false,
      needConfirm: false,
      idName: '',
      idSeat: '',
      idNote: '',
      candidates: []
    },
    stats: {
      hasStats: false,
      count: 0,
      avg: '—',
      max: '—',
      min: '—',
      ungraded: 0,
      tiers: []
    },
    // 范文生成进度
    modelJob: { running: false, done: 0, total: 0 },
    // 卷面姓名一键重扫进度
    idScanJob: { running: false, done: 0, total: 0 },
    modelMissing: 0,
    // AI 班级共性分析
    analysis: null,
    analysisLoading: false
  },

  pollTimer: null,

  onLoad(options) {
    this.setData({ id: decodeURIComponent(options.id || '') });
  },

  onShow() {
    this.load();
  },

  onHide() {
    this.stopPolling();
  },

  onUnload() {
    this.stopPolling();
  },

  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },

  async load() {
    if (!this.data.id) return;
    try {
      const body = await api.get('/api/batch/get', { id: this.data.id });
      this.setData({ students: body.students || [], classes: body.classes || [] });
      this.applyBatch(body.batch);
      if (body.batch.gradeJob && body.batch.gradeJob.state === 'running') {
        this.schedulePoll();
      }
    } catch (error) {
      this.setData({ loading: false, error: error.message || String(error) });
    }
  },

  applyBatch(batch) {
    const job = batch.gradeJob || {};
    const studentMap = {};
    (this.data.students || []).forEach((student) => {
      studentMap[student.id] = student;
    });
    const essays = (batch.essays || []).map((essay) => {
      const student = studentMap[essay.studentId];
      const hasIdRead = !!((essay.identity && essay.identity.name) ||
        (essay.nameCandidates || []).length);
      return Object.assign({}, essay, {
        statusText: statusText(essay),
        scoreText: effectiveResult(essay)
          ? `${effectiveResult(essay).score} 分`
          : '未出分',
        studentText: student
          ? `${student.name}${student.seatNo ? `（${student.seatNo} 号）` : ''}`
          : '未绑定学生',
        studentBound: !!student,
        // 自动按卷面名字入班绑定的（不是名单核定 / 手动绑定），标注出来提醒老师核一眼
        autoNamed: !!(student && essay.identity && essay.identity.source === 'ai'),
        // 卷面认出了名字但还没绑上（批次没挂班级 / force 清空），提醒老师去面板核对
        idUnsure: !student && hasIdRead
      });
    });
    const graded = essays.filter((essay) => essay.status === 'done' || essay.status === 'error').length;
    const percent = job.total ? Math.min(100, Math.round(((job.completed || 0) / job.total) * 100)) : essays.length
      ? Math.round((graded / essays.length) * 100)
      : 0;
    const modelMissing = essays.filter((essay) => {
      const result = effectiveResult(essay);
      return result && essay.status === 'done' && !modelEssayText(essay);
    }).length;
    this.setData({
      loading: false,
      error: '',
      batch,
      essays,
      stats: batchStats(essays),
      modelMissing,
      analysis: batch.classAnalysis || null,
      gradeState: job.state || 'idle',
      gradePercent: percent,
      gradeText: job.state === 'running'
        ? `正在批改 ${Math.min((job.completed || 0) + 1, job.total || essays.length)} / ${job.total || essays.length}`
        : (job.state === 'done' ? '本批批改结束' : '')
    });
  },

  async chooseEssays() {
    if (!api.ensureLoaded() || this.data.uploading) return;
    const picked = this.data.picked || [];
    const remain = MAX_ESSAYS - this.data.essays.length - picked.length;
    if (remain <= 0) {
      api.toast(`每批最多 ${MAX_ESSAYS} 篇`);
      return;
    }
    try {
      const files = await chooseImages(Math.min(PICK_ONCE, remain));
      if (!files.length) return;
      this.setData({ picked: picked.concat(files) });
    } catch (error) {
      api.toast(error.message || error.errMsg || '选择照片失败');
    }
  },

  async uploadPicked() {
    if (this.data.uploading) return;
    const files = this.data.picked || [];
    if (!files.length) return;
    this.setData({ uploading: true });
    let done = 0;
    let noId = 0;
    try {
      for (let index = 0; index < files.length; index += 1) {
        this.setData({ uploadText: `正在上传 ${index + 1} / ${files.length}` });
        const prepared = await prepareEssayImage(this, files[index].tempFilePath);
        const uploaded = await api.uploadImage(prepared.body.tempFilePath, 'essay', this.data.id, (progress) => {
          this.setData({
            uploadText: `正在上传 ${index + 1} / ${files.length} · ${progress.progress}%`
          });
        });
        // 整页原图：给服务端单独认姓名用。传失败不拦登记，只是这一篇不能自动认
        let idUpload = null;
        try {
          idUpload = await api.uploadImage(prepared.identityPath, 'essay', this.data.id);
        } catch (_) {
          idUpload = null;
        }
        const urls = await api.getTempUrls([uploaded.fileId, idUpload ? idUpload.fileId : ''].filter(Boolean));
        const imageUrl = urls[uploaded.fileId];
        if (!imageUrl) throw new Error('没有取得作文照片临时地址');
        const idImageUrl = idUpload ? (urls[idUpload.fileId] || '') : '';
        if (idUpload && !idImageUrl) {
          idUpload = null;
        }
        if (!idUpload) noId += 1;
        await api.call('/api/essay/register', {
          batchId: this.data.id,
          fileId: uploaded.fileId,
          cloudPath: uploaded.cloudPath,
          imageUrl,
          idFileId: idUpload ? idUpload.fileId : '',
          idCloudPath: idUpload ? idUpload.cloudPath : '',
          idImageUrl,
          fileName: files[index].tempFilePath.split('/').pop() || '',
          crop: prepared.body.crop
        });
        done += 1;
      }
    } catch (error) {
      // 已登记的作文保留，未上传的继续留在列表里，方便直接重试
      this.setData({ picked: files.slice(done), uploading: false, uploadText: '' });
      api.toast(error.message || error.errMsg || '上传失败');
      return;
    }
    this.setData({ picked: [], uploading: false, uploadText: '' });
    api.toast(noId ? `已上传 ${done} 篇，${noId} 篇原图没传上，不能自动认姓名` : `已上传 ${done} 篇`, 'success');
    await this.load();
  },

  async startGrade() {
    if (this.data.starting) return;
    const pending = this.data.essays.filter((essay) => essay.status === 'pending' || essay.status === 'error');
    if (!pending.length) {
      api.toast('没有待批改的作文');
      return;
    }
    this.setData({ starting: true });
    await this.beginGrade(pending, false, () => this.setData({ starting: false }));
  },

  /* 按新题目整批重批：服务端会作废旧评分和手工修订 */
  async startRegrade() {
    const targets = this.data.essays.filter((essay) => essay.fileId);
    if (!targets.length) return;
    this.setData({ starting: true });
    await this.beginGrade(targets, true, () => this.setData({ starting: false }));
  },

  async beginGrade(targets, regrade, resetLoading) {
    try {
      const urlMap = await api.getTempUrls(targets.map((essay) => essay.fileId));
      const imageUrls = {};
      targets.forEach((essay) => {
        if (urlMap[essay.fileId]) imageUrls[essay.id] = urlMap[essay.fileId];
      });
      const body = await api.call('/api/grade/start', {
        batchId: this.data.id,
        imageUrls,
        regrade
      });
      this.setData({ starting: false, gradeState: 'running' });
      this.applyBatch(body.batch);
      this.urlRefreshedAt = Date.now();
      this.schedulePoll(100);
    } catch (error) {
      resetLoading();
      api.toast(error.message || '无法开始批改');
    }
  },

  /* ---------- 编辑题目与要求 ---------- */

  startEdit() {
    const batch = this.data.batch || {};
    this.setData({
      edit: {
        visible: true,
        saving: false,
        shortTitle: batch.shortTitle || '',
        title: batch.title || '',
        classId: batch.classId || '',
        className: batch.className || '',
        wordLimit: batch.wordLimit || '',
        format: batch.format || '',
        maxScore: batch.maxScore ? String(batch.maxScore) : '',
        points: (batch.points || []).length ? batch.points.slice() : ['']
      }
    });
    this.editOrigin = this.editFingerprint();
  },

  /* 编辑态脏检查：题目/要求/满分/要点/班级任一变化即认为有未保存修改 */
  editFingerprint() {
    const edit = this.data.edit || {};
    return JSON.stringify({
      shortTitle: String(edit.shortTitle || '').trim(),
      title: String(edit.title || '').trim(),
      classId: String(edit.classId || ''),
      className: String(edit.className || '').trim(),
      wordLimit: String(edit.wordLimit || '').trim(),
      format: String(edit.format || '').trim(),
      maxScore: String(edit.maxScore || '').trim(),
      points: (edit.points || []).map((point) => String(point || '').trim())
    });
  },

  cancelEdit() {
    if (this.data.edit.saving) return;
    if (this.editOrigin && this.editFingerprint() !== this.editOrigin) {
      wx.showModal({
        title: '放弃未保存的修改？',
        content: '退出编辑后，刚才改的题目、要求或要点不会保存。',
        confirmText: '放弃',
        cancelText: '继续编辑',
        success: (res) => {
          if (res.confirm) this.discardEdit();
        }
      });
      return;
    }
    this.discardEdit();
  },

  discardEdit() {
    this.editOrigin = '';
    this.setData({ 'edit.visible': false });
  },

  toggleEdit() {
    if (this.data.edit.visible) this.cancelEdit();
    else this.startEdit();
  },

  onEditInput(event) {
    const field = event.currentTarget.dataset.field;
    if (!field) return;
    this.setData({ [`edit.${field}`]: event.detail.value });
  },

  onEditPointInput(event) {
    const index = Number(event.currentTarget.dataset.index);
    this.setData({ [`edit.points[${index}]`]: event.detail.value });
  },

  onEditAddPoint() {
    this.setData({ 'edit.points': this.data.edit.points.concat(['']) });
  },

  onEditRemovePoint(event) {
    const index = Number(event.currentTarget.dataset.index);
    const points = this.data.edit.points.slice();
    if (points.length === 1) points[0] = '';
    else points.splice(index, 1);
    this.setData({ 'edit.points': points });
  },

  /* 班级：与首页一致，有名单先弹选择，再留手动输入兜底 */
  editPickClass() {
    const classes = this.data.classes;
    if (!classes.length) {
      this.promptEditClassName();
      return;
    }
    const names = classes.slice(0, 5).map((item) => item.name);
    wx.showActionSheet({
      itemList: names.concat(['手动输入…']),
      success: (res) => {
        if (res.tapIndex < names.length) {
          const chosen = classes[res.tapIndex];
          this.setData({ 'edit.classId': chosen.id, 'edit.className': chosen.name });
        } else {
          this.promptEditClassName();
        }
      }
    });
  },

  promptEditClassName() {
    wx.showModal({
      title: '填写班级',
      content: this.data.edit.className || '',
      editable: true,
      placeholderText: '如 九二班',
      success: (res) => {
        if (!res.confirm) return;
        const name = String(res.content || '').trim();
        if (!name) {
          api.toast('班级名不能为空');
          return;
        }
        this.setData({ 'edit.classId': '', 'edit.className': name });
      }
    });
  },

  async saveEdit() {
    if (this.data.edit.saving) return;
    const batch = this.data.batch || {};
    const title = this.data.edit.title.trim();
    const points = this.data.edit.points.map((point) => String(point).trim()).filter(Boolean);
    if (!title) {
      api.toast('请填写作文题目');
      return;
    }
    if (!points.length) {
      api.toast('请至少填写一个核心要点');
      return;
    }
    const patch = {
      id: this.data.id,
      title,
      shortTitle: this.data.edit.shortTitle.trim(),
      wordLimit: this.data.edit.wordLimit.trim(),
      format: this.data.edit.format.trim(),
      maxScore: (this.data.edit.maxScore || '').trim(),
      points
    };
    const origClassId = batch.classId || '';
    const origClassName = batch.className || '';
    const classId = this.data.edit.classId || '';
    const className = this.data.edit.className.trim();
    if (classId !== origClassId) {
      patch.classId = classId;
      if (!classId) patch.className = className;
    } else if (!classId && className !== origClassName) {
      patch.className = className;
    }

    this.setData({ 'edit.saving': true });
    try {
      const body = await api.call('/api/batch/update', patch);
      const maxChanged = Number(patch.maxScore || 25) !== Number(batch.maxScore || 25);
      const relevant = patch.title !== (batch.title || '')
        || patch.wordLimit !== (batch.wordLimit || '')
        || patch.format !== (batch.format || '')
        || maxChanged
        || JSON.stringify(patch.points) !== JSON.stringify(batch.points || []);
      this.editOrigin = '';
      this.setData({ 'edit.visible': false, 'edit.saving': false });
      this.applyBatch(body.batch);
      api.toast('已保存', 'success');
      if (relevant) this.askRegrade(body.batch);
    } catch (error) {
      this.setData({ 'edit.saving': false });
      api.toast(error.message || '保存失败');
    }
  },

  /* 题目/要求改了才问；一篇都没出分时不用问，直接点「开始批改」就行 */
  askRegrade(batch) {
    if (this.data.gradeState === 'running') return;
    const essays = batch.essays || [];
    const done = essays.filter((essay) => essay.status === 'done').length;
    if (!essays.length || !done) return;
    wx.showModal({
      title: '按新口径重新批改？',
      content: `题目、要求或满分已更新。要把这批 ${essays.length} 篇作文重新批改吗？之前的手工修改会被覆盖，分数会按新满分折算。`,
      confirmText: '重新批改',
      cancelText: '暂不',
      success: (result) => {
        if (result.confirm) this.startRegrade();
      }
    });
  },

  schedulePoll(delay = 2200) {
    this.stopPolling();
    this.pollTimer = setTimeout(() => this.poll(), delay);
  },

  stopPolling() {
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = null;
  },

  async poll() {
    try {
      const body = await api.get('/api/grade/status', { batchId: this.data.id });
      this.applyBatch(body.batch);
      if (body.batch.gradeJob && body.batch.gradeJob.state === 'running') {
        this.refreshQueuedUrls(body.batch).catch(() => {});
        this.schedulePoll();
      } else {
        this.stopPolling();
        if (body.batch.gradeJob && body.batch.gradeJob.state === 'done') {
          api.toast('批改完成，点开即可查看和修改', 'success');
        }
      }
    } catch (error) {
      this.setData({ gradeText: '进度连接失败，稍后自动重试' });
      this.schedulePoll(4000);
    }
  },

  // 临时图片链接 1 小时过期。60 篇串行批改可能跑满一小时，
  // 所以批改期间给还没开始的作文续一次链接。
  async refreshQueuedUrls(batch) {
    const queued = (batch.essays || []).filter((essay) => essay.status === 'queued' && essay.fileId);
    if (!queued.length) return;
    const now = Date.now();
    if (this.urlRefreshedAt && now - this.urlRefreshedAt < URL_REFRESH_INTERVAL) return;
    this.urlRefreshedAt = now;
    try {
      const map = await api.getTempUrls(queued.map((essay) => essay.fileId));
      const imageUrls = {};
      queued.forEach((essay) => {
        if (map[essay.fileId]) imageUrls[essay.id] = map[essay.fileId];
      });
      if (Object.keys(imageUrls).length) {
        await api.call('/api/grade/refresh', { batchId: this.data.id, imageUrls });
      }
    } catch (_) {
      // 续期失败不打断进度轮询，下一轮会再试
    }
  },

  openEssay(event) {
    const essayId = event.currentTarget.dataset.id;
    wx.navigateTo({
      url: `/pages/essay-detail/essay-detail?batchId=${encodeURIComponent(this.data.id)}&essayId=${encodeURIComponent(essayId)}`
    });
  },

  /* ---------- 绑定学生 ---------- */

  openBind(event) {
    const essayId = event.currentTarget.dataset.id;
    if (!this.fillBindSheet(essayId)) return;
  },

  /* 绑定面板数据：名单 + 这篇的卷面识别结果（识别后 / 重认后重新填充） */
  fillBindSheet(essayId) {
    const essay = this.data.essays.find((item) => item.id === essayId);
    if (!essay) return false;
    const classId = this.data.batch && this.data.batch.classId;
    const list = (this.data.students || [])
      .filter((student) => !classId || student.classId === classId)
      .map((student) => ({
        id: student.id,
        name: student.name,
        seatNo: student.seatNo || '',
        bound: essay.studentId === student.id
      }));
    const identity = essay.identity || {};
    const scan = essay.idScan || {};
    this.setData({
      bindSheet: {
        visible: true,
        essayId,
        essayNo: essay.no,
        list,
        hasIdImage: !!essay.idFileId,
        scanning: false,
        confirming: false,
        needConfirm: !essay.studentBound && !!identity.name,
        autoNamed: essay.studentBound && identity.source === 'ai',
        idName: identity.name || '',
        idSeat: identity.seatNo || '',
        idNote: scan.note || '',
        candidates: essay.nameCandidates || []
      }
    });
    return true;
  },

  /* 名单外姓名确认：预填卷面认出的名字（可改）；
     批次没挂班级时先问一次班名，之后这条路径不再问（服务端会把班挂到批次上）。 */
  async confirmName() {
    const sheet = this.data.bindSheet;
    if (!sheet.essayId || sheet.confirming) return;
    const essay = this.data.essays.find((item) => item.id === sheet.essayId);
    if (!essay) return;
    this.setData({ 'bindSheet.confirming': true });
    try {
      let className = '';
      if (!(this.data.batch && this.data.batch.classId)) {
        className = this.pickedClassName || '';
        if (!className) {
          className = await promptText(
            '这些作文归到哪个班？',
            this.data.batch.className || '',
            '如 九二班'
          );
          if (!className) return;
          this.pickedClassName = className;
        }
        className = this.pickedClassName;
      }
      const name = await promptText(
        '确认卷面姓名',
        (essay.identity && essay.identity.name) || '',
        '2—4 字姓名'
      );
      if (!name) return;
      const body = await api.call('/api/essay/confirm-name', {
        batchId: this.data.id,
        essayId: essay.id,
        name,
        seatNo: (essay.identity && essay.identity.seatNo) || '',
        className: this.pickedClassName || ''
      });
      await this.load();
      this.fillBindSheet(essay.id);
      api.toast(
        body.createdClass
          ? `已建班并绑定「${body.student.name}」`
          : (body.createdStudent ? `已加入名单并绑定「${body.student.name}」` : `已绑定「${body.student.name}」`),
        'success'
      );
    } catch (error) {
      api.toast(error.message || '确认失败');
    } finally {
      this.setData({ 'bindSheet.confirming': false });
    }
  },

  closeBind() {
    this.setData({ 'bindSheet.visible': false });
  },

  stopBubble() {},

  async pickStudent(event) {
    const { essayId, studentId } = event.currentTarget.dataset;
    if (!essayId) return;
    try {
      await api.call('/api/essay/bind', {
        batchId: this.data.id,
        essayId,
        studentId: studentId || ''
      });
      this.setData({ 'bindSheet.visible': false });
      api.toast(studentId ? '已绑定' : '已取消绑定', 'success');
      await this.load();
    } catch (error) {
      api.toast(error.message || '绑定失败');
    }
  },

  /* 重认一次卷面姓名：续一次原图临时链接，服务端单独认一遍并按名单核定。
     force = 老师主动点的，手动绑定过的也以这次识别为准。 */
  async scanIdentity() {
    const sheet = this.data.bindSheet;
    if (!sheet.essayId || sheet.scanning) return;
    const essay = this.data.essays.find((item) => item.id === sheet.essayId);
    if (!essay || !essay.idFileId) {
      api.toast('这篇没有原图，重新上传后才能识别');
      return;
    }
    this.setData({ 'bindSheet.scanning': true });
    try {
      const urlMap = await api.getTempUrls([essay.idFileId]);
      const imageUrl = urlMap[essay.idFileId];
      if (!imageUrl) throw new Error('没有取得原图临时地址');
      const body = await api.call('/api/essay/identity', {
        batchId: this.data.id,
        essayId: essay.id,
        imageUrl,
        force: true
      }, 'POST', { timeout: 120000 });
      await this.load();
      this.fillBindSheet(essay.id);
      if (body.skipped) {
        api.toast(body.note || '这篇是手动绑定的，已保持不变');
      } else if (body.matchedBy === 'conflict') {
        api.toast('考号和姓名对不上，请在名单里点一下');
      } else if (body.matchedBy) {
        api.toast(`已认出并绑定「${body.name}」`, 'success');
      } else if (body.name) {
        api.toast(`认出「${body.name}」，名单里对不上，请手动选一下`);
      } else {
        api.toast('卷面上没认出姓名');
      }
    } catch (error) {
      api.toast(error.message || '识别失败');
    } finally {
      this.setData({ 'bindSheet.scanning': false });
    }
  },

  /* 一键重扫全批卷面姓名：只扫带原图、没绑定、非手动绑定的作文。
     批次没挂班级时先问一次班名（建班挂批次），挂上后识别结果就有名单可入。 */
  async scanAllNames() {
    if (this.data.idScanJob.running) return;
    const targets = this.data.essays.filter((essay) =>
      essay.idFileId && !essay.studentBound && !(essay.identity && essay.identity.source === 'manual'));
    if (!targets.length) {
      api.toast(this.data.essays.some((essay) => essay.idFileId)
        ? '没绑定的卷子里没有带原图的'
        : '先上传作文照片');
      return;
    }
    try {
      if (!(this.data.batch && this.data.batch.classId)) {
        const className = await promptText('这些作文归到哪个班？', this.data.batch.className || '', '如 九二班');
        if (!className) return;
        const classes = this.data.classes || [];
        const existing = classes.find((item) => item.name === className);
        let classId = existing ? existing.id : '';
        if (!classId) {
          const created = await api.call('/api/class/create', { name: className });
          classId = created.class.id;
        }
        await api.call('/api/batch/update', { id: this.data.id, classId });
      }
      this.setData({ idScanJob: { running: true, done: 0, total: targets.length } });
      const urlMap = await api.getTempUrls(targets.map((essay) => essay.idFileId));
      let failed = 0;
      for (let index = 0; index < targets.length; index += 1) {
        const essay = targets[index];
        try {
          const imageUrl = urlMap[essay.idFileId];
          if (!imageUrl) throw new Error('没有取得原图地址');
          await api.call('/api/essay/identity', {
            batchId: this.data.id,
            essayId: essay.id,
            imageUrl
          }, 'POST', { timeout: 120000 });
        } catch (_) {
          failed += 1;
        }
        this.setData({ 'idScanJob.done': index + 1 });
      }
      api.toast(failed
        ? `识别完成，${targets.length - failed} 篇成功，${failed} 篇失败`
        : `已识别 ${targets.length} 篇`, failed ? '' : 'success');
      await this.load();
    } catch (error) {
      api.toast(error.message || '识别失败');
    } finally {
      this.setData({ 'idScanJob.running': false });
    }
  },

  /* 按名单顺序绑定：学号小的学生对应序号靠前的作文。 */
  bindByOrder() {
    if (!this.data.essays.length) {
      api.toast('先上传作文照片');
      return;
    }
    wx.showActionSheet({
      itemList: ['只补没绑定的作文', '全部按名单顺序重排'],
      success: async (choice) => {
        if (choice.tapIndex === 1) {
          const confirmed = await new Promise((resolve) => {
            wx.showModal({
              title: '全部重排',
              content: '会按名单顺序覆盖这批里所有手工绑定，继续？',
              confirmText: '重排',
              success: (result) => resolve(!!result.confirm),
              fail: () => resolve(false)
            });
          });
          if (!confirmed) return;
        }
        try {
          const body = await api.call('/api/essay/bind-order', {
            batchId: this.data.id,
            mode: choice.tapIndex === 1 ? 'all' : 'fill'
          });
          const result = body.result || {};
          api.toast(`已绑定 ${result.bound} 篇`, 'success');
          await this.load();
        } catch (error) {
          api.toast(error.message || '绑定失败');
        }
      }
    });
  },

  async deleteBatch() {
    if (this.data.deleting || this.data.uploading || this.data.starting || this.data.gradeState === 'running') {
      return;
    }
    this.setData({ deleting: true });
    try {
      const result = await deleteBatchConfirmed(
        this.data.id,
        this.data.batch && this.data.batch.title,
        this.data.gradeState === 'running'
      );
      if (!result) return;
      this.stopPolling();
      if (result.cleanup && (result.cleanup.failed || result.cleanup.skipped)) {
        wx.showModal({
          title: '批次已删除',
          content: '批改记录已删除，但部分云端作文图片未能自动清理。请稍后在云存储中检查。',
          showCancel: false,
          success: () => wx.navigateBack()
        });
      } else {
        wx.navigateBack();
      }
    } catch (error) {
      api.toast(error.message || '删除失败');
    } finally {
      this.setData({ deleting: false });
    }
  },

  /* ---------- 生成范文 ---------- */

  async generateModels() {
    if (this.data.modelJob.running) return;
    if (this.data.gradeState === 'running') {
      api.toast('等这批改完再生成范文');
      return;
    }
    const targets = this.data.essays.filter((essay) => {
      const result = effectiveResult(essay);
      return essay.status === 'done' && result && !modelEssayText(essay);
    });
    if (!targets.length) {
      api.toast('范文已齐，没有需要生成的');
      return;
    }
    this.setData({ modelJob: { running: true, done: 0, total: targets.length, percent: 0 } });
    let failed = 0;
    for (let index = 0; index < targets.length; index += 1) {
      this.setData({
        'modelJob.done': index,
        'modelJob.total': targets.length,
        'modelJob.percent': Math.round((index / targets.length) * 100)
      });
      try {
        await api.call('/api/essay/model', {
          batchId: this.data.id,
          essayId: targets[index].id
        }, 'POST', { timeout: 120000 });
      } catch (_) {
        failed += 1;
      }
    }
    this.setData({ modelJob: { running: false, done: targets.length, total: targets.length, percent: 100 } });
    if (!failed && typeof wx.vibrateShort === 'function') wx.vibrateShort({ type: 'light', fail: () => {} });
    api.toast(failed ? `范文生成完成，${targets.length - failed} 篇成功，${failed} 篇失败` : '范文已生成', failed ? '' : 'success');
    await this.load();
  },

  /* ---------- AI 班级共性分析 ---------- */

  async loadAnalysis() {
    if (this.data.analysisLoading) return;
    const batch = this.data.batch || {};
    const done = (batch.essays || []).some((essay) => essay.status === 'done');
    if (!done) {
      api.toast('这批还没有批改结果');
      return;
    }
    const regenerate = !!this.data.analysis;
    if (regenerate) {
      const confirmed = await new Promise((resolve) => {
        wx.showModal({
          title: '重新生成？',
          content: '会用当前这批最新的批改结果重新做一次共性分析，覆盖上一次。',
          success: (res) => resolve(!!res.confirm)
        });
      });
      if (!confirmed) return;
    }
    this.setData({ analysisLoading: true });
    try {
      const body = await api.call('/api/batch/analysis', { batchId: this.data.id }, 'POST', { timeout: 120000 });
      this.setData({ analysis: body.analysis || null, 'batch.classAnalysis': body.analysis || null }, () => {
        if (typeof wx.vibrateShort === 'function') wx.vibrateShort({ type: 'light', fail: () => {} });
        wx.pageScrollTo({ selector: '#analysisCard', duration: 250, fail: () => {} });
      });
      api.toast('共性分析已生成', 'success');
    } catch (error) {
      api.toast(error.message || '生成失败');
    } finally {
      this.setData({ analysisLoading: false });
    }
  },

  async exportCsv() {
    try {
      wx.showLoading({ title: '生成成绩表' });
      const body = await api.call('/api/export.csv', { id: this.data.id });
      wx.hideLoading();
      wx.showActionSheet({
        itemList: ['导出学生报告（Word）', '复制成绩表', '分享成绩表文件'],
        success: (choice) => {
          if (choice.tapIndex === 0) {
            this.exportWord();
          } else if (choice.tapIndex === 1) {
            wx.setClipboardData({
              data: body.csv,
              success: () => api.toast('成绩表已复制', 'success')
            });
          } else {
            this.saveCsv(body.filename, body.csv);
          }
        }
      });
    } catch (error) {
      wx.hideLoading();
      api.toast(error.message || '生成失败');
    }
  },

  async exportWord() {
    try {
      wx.showLoading({ title: '生成学生报告' });
      const body = await api.call('/api/export.docx', { id: this.data.id });
      const filePath = `${wx.env.USER_DATA_PATH}/${safeFileName(body.filename)}`;
      wx.getFileSystemManager().writeFile({
        filePath,
        data: wx.base64ToArrayBuffer(body.base64),
        success: () => {
          wx.hideLoading();
          wx.openDocument({
            filePath,
            fileType: 'docx',
            showMenu: true,
            fail: () => api.toast('报告已生成，但当前微信无法打开')
          });
        },
        fail: () => {
          wx.hideLoading();
          api.toast('保存报告失败');
        }
      });
    } catch (error) {
      wx.hideLoading();
      api.toast(error.message || '报告生成失败');
    }
  },

  saveCsv(filename, csv) {
    const target = `${wx.env.USER_DATA_PATH}/${safeFileName(filename)}`;
    wx.getFileSystemManager().writeFile({
      filePath: target,
      data: `\ufeff${csv}`,
      encoding: 'utf8',
      success: () => {
        if (wx.shareFileMessage) {
          wx.shareFileMessage({
            filePath: target,
            fileName: safeFileName(filename),
            fail: () => this.showFileFallback(target)
          });
        } else {
          this.showFileFallback(target);
        }
      },
      fail: () => api.toast('保存文件失败')
    });
  },

  showFileFallback(path) {
    wx.showModal({
      title: '文件已保存',
      content: `当前微信版本不能直接分享，可先用“复制到剪贴板”。文件位置：${path}`,
      showCancel: false
    });
  }
});

function effectiveResult(essay) {
  if (essay.review && essay.review.confirmed) return essay.review;
  return essay.ai || null;
}

/* 这篇的范文口径：教师复核里改过的优先，其次单独生成的 modelEssayRes */
function modelEssayText(essay) {
  const result = effectiveResult(essay);
  if (essay.reviewed && result && result.modelEssay && String(result.modelEssay).trim()) {
    return String(result.modelEssay);
  }
  if (essay.modelEssayRes && essay.modelEssayRes.text && String(essay.modelEssayRes.text).trim()) {
    return String(essay.modelEssayRes.text);
  }
  return String((result && result.modelEssay) || '');
}

/* 批次统计：平均/最高/最低 + 档次分布，全部按本页作文现算。 */
function batchStats(essays) {
  const scores = [];
  let ungraded = 0;
  (essays || []).forEach((essay) => {
    const result = effectiveResult(essay);
    if (result && typeof result.score === 'number') scores.push(result.score);
    else ungraded += 1;
  });
  const tiers = [0, 0, 0, 0, 0];
  scores.forEach((score) => {
    tiers[tierIndex(score)] += 1;
  });
  const avg = scores.length
    ? Math.round((scores.reduce((sum, value) => sum + value, 0) / scores.length) * 10) / 10
    : null;
  return {
    hasStats: scores.length > 0,
    count: scores.length,
    avg: avg === null ? '—' : avg,
    max: scores.length ? Math.max(...scores) : '—',
    min: scores.length ? Math.min(...scores) : '—',
    ungraded,
    tiers: TIERS.map((label, index) => ({ label, count: tiers[index] }))
  };
}

function tierIndex(score) {
  if (score >= 21) return 0;
  if (score >= 16) return 1;
  if (score >= 11) return 2;
  if (score >= 6) return 3;
  return 4;
}

function statusText(essay) {
  if (essay.reviewed) return '已编辑';
  if (essay.status === 'grading') return 'AI 批改中';
  if (essay.status === 'error') return '批改失败';
  if (essay.status === 'done') return '待查看';
  return '待批改';
}

function safeFileName(name) {
  return String(name || '点墨成绩表.csv').replace(/[\\/:*?"<>|]/g, '_');
}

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
