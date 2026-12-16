const api = require('../../utils/api');

const TIERS = ['一档', '二档', '三档', '四档', '五档'];
const IMPORT_TYPES = ['xlsx', 'csv', 'txt'];

Page({
  data: {
    id: '',
    loading: true,
    error: '',
    klass: null,
    students: [],
    studentCount: 0,
    // 学生编辑弹层：mode 'add' | 'edit'
    sheet: {
      visible: false,
      mode: 'add',
      studentId: '',
      name: '',
      seatNo: '',
      saving: false
    },
    importing: false,
    // 归档表导出中
    exporting: false,
    // 粘贴名单导入弹层
    paste: {
      visible: false,
      text: '',
      importing: false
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
      const body = await api.get('/api/stats/classes');
      const klass = (body.overview.classes || []).find((item) => item.id === this.data.id);
      if (!klass) throw new Error('班级不存在，可能已被删除');
      const tiers = (klass.tierDist || []).map((count, index) => ({
        label: TIERS[index],
        count
      }));
      this.setData({
        loading: false,
        klass: Object.assign({}, klass, { tiers, hasStats: klass.essayCount > 0 }),
        students: klass.students || [],
        studentCount: klass.studentCount
      });
    } catch (error) {
      this.setData({ loading: false, error: error.message || String(error) });
    }
  },

  /* ---------- 添加 / 编辑学生 ---------- */

  openAdd() {
    this.setData({
      sheet: {
        visible: true,
        mode: 'add',
        studentId: '',
        name: '',
        seatNo: '',
        saving: false
      }
    });
  },

  openEdit(event) {
    const id = event.currentTarget.dataset.id;
    const student = this.data.students.find((item) => item.id === id);
    if (!student) return;
    this.setData({
      sheet: {
        visible: true,
        mode: 'edit',
        studentId: id,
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
    const seatNo = String(sheet.seatNo || '').trim();
    if (!name) {
      api.toast('请填写姓名');
      return;
    }
    this.setData({ 'sheet.saving': true });
    try {
      if (sheet.mode === 'add') {
        await api.call('/api/student/create', {
          classId: this.data.id,
          name,
          seatNo
        });
        api.toast('已添加', 'success');
      } else {
        await api.call('/api/student/update', {
          id: sheet.studentId,
          name,
          seatNo
        });
        api.toast('已保存', 'success');
      }
      this.setData({ 'sheet.visible': false, 'sheet.saving': false });
      await this.load();
    } catch (error) {
      this.setData({ 'sheet.saving': false });
      api.toast(error.message || '保存失败');
    }
  },

  openProfile(event) {
    const id = event.currentTarget.dataset.id;
    if (!id) return;
    wx.navigateTo({
      url: `/pages/student-profile/student-profile?id=${encodeURIComponent(id)}`
    });
  },

  deleteStudent(event) {
    const id = event.currentTarget.dataset.id;
    const student = this.data.students.find((item) => item.id === id);
    if (!student) return;
    wx.showModal({
      title: `删除 ${student.name}`,
      content: '删除后档案和统计里不再有这位学生；已绑定的作文保留，只解除对应关系。',
      confirmText: '删除',
      confirmColor: '#dc2626',
      success: async (result) => {
        if (!result.confirm) return;
        try {
          const body = await api.call('/api/student/delete', { id });
          const unbound = Number(body.unbound) || 0;
          api.toast(unbound ? `已删除，解除了 ${unbound} 篇作文的绑定` : '已删除', 'success');
          await this.load();
        } catch (error) {
          api.toast(error.message || '删除失败');
        }
      }
    });
  },

  /* ---------- 名单导入：粘贴为主，聊天文件兜底 ---------- */

  importRoster() {
    if (this.data.importing || this.data.paste.importing) return;
    wx.showActionSheet({
      itemList: ['粘贴名单文字', '从聊天记录选表格文件'],
      success: (result) => {
        if (result.tapIndex === 0) this.openPaste();
        else if (result.tapIndex === 1) this.pickRosterFile();
      }
    });
  },

  openPaste() {
    this.setData({
      paste: { visible: true, text: '', importing: false }
    });
  },

  closePaste() {
    this.setData({ 'paste.visible': false });
  },

  onPasteInput(event) {
    this.setData({ 'paste.text': event.detail.value });
  },

  async submitPaste() {
    const paste = this.data.paste;
    if (paste.importing) return;
    const text = String(paste.text || '').trim();
    if (!text) {
      api.toast('先粘贴名单文字');
      return;
    }
    this.setData({ 'paste.importing': true });
    try {
      const body = await api.call('/api/student/import', {
        classId: this.data.id,
        filename: 'paste.txt',
        text
      });
      this.setData({ 'paste.visible': false });
      this.showImportResult(body);
      await this.load();
    } catch (error) {
      api.toast(error.message || '导入失败');
    } finally {
      this.setData({ 'paste.importing': false });
    }
  },

  showImportResult(body) {
    const result = body.result || {};
    if (!result.added && !result.merged) {
      wx.showModal({
        title: '没识别出姓名',
        content: '每行要有一个 2—4 字的姓名，学号写在旁边也可以；表头会自动跳过。',
        showCancel: false
      });
      return;
    }
    const lines = [`新增 ${result.added} 人`, `合并已有 ${result.merged} 人`];
    if (result.skipped) lines.push(`跳过 ${result.skipped} 行`);
    if (result.duplicateSeatNo) lines.push(`有 ${result.duplicateSeatNo} 个学号重复，请核对`);
    wx.showModal({
      title: '导入完成',
      content: lines.join('，'),
      showCancel: false
    });
  },

  pickRosterFile() {
    if (!wx.chooseMessageFile) {
      api.toast('当前微信版本过低，请手动逐个添加');
      return;
    }
    wx.showModal({
      title: '从聊天记录选文件',
      content: '先把名单表格发给任意聊天（推荐【文件传输助手】），再回来选中它。',
      confirmText: '去选文件',
      success: (result) => {
        if (result.confirm) this.chooseRosterFile();
      }
    });
  },

  async chooseRosterFile() {
    if (this.data.importing) return;
    try {
      const picked = await new Promise((resolve, reject) => {
        wx.chooseMessageFile({
          count: 1,
          type: 'file',
          success: resolve,
          fail: reject
        });
      });
      const file = (picked.tempFiles || [])[0];
      if (!file) return;
      const ext = String(file.name || '').split('.').pop().toLowerCase();
      if (!IMPORT_TYPES.includes(ext)) {
        api.toast('只支持 .xlsx / .csv / .txt 名单文件');
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        api.toast('文件超过 5MB，请删减后再导入');
        return;
      }
      this.setData({ importing: true });
      const dataBase64 = await new Promise((resolve, reject) => {
        wx.getFileSystemManager().readFile({
          filePath: file.path,
          encoding: 'base64',
          success: (result) => resolve(result.data),
          fail: reject
        });
      });
      const body = await api.call('/api/student/import', {
        classId: this.data.id,
        filename: file.name,
        dataBase64
      });
      this.showImportResult(body);
      await this.load();
    } catch (error) {
      if (error && /cancel/i.test(error.errMsg || '')) return;
      api.toast(error.message || (error && error.errMsg) || '导入失败');
    } finally {
      this.setData({ importing: false });
    }
  },

  /* ---------- 班级改名 / 删除 ---------- */

  renameClass() {
    const klass = this.data.klass;
    if (!klass) return;
    wx.showModal({
      title: '修改班级名称',
      editable: true,
      placeholderText: klass.name,
      success: async (result) => {
        if (!result.confirm) return;
        const name = String(result.content || '').trim();
        if (!name) return;
        try {
          await api.call('/api/class/update', { id: this.data.id, name });
          api.toast('已改名', 'success');
          await this.load();
        } catch (error) {
          api.toast(error.message || '改名失败');
        }
      }
    });
  },

  deleteClass() {
    const klass = this.data.klass;
    if (!klass) return;
    wx.showModal({
      title: `删除 ${klass.name}`,
      content: this.data.studentCount
        ? `班里还有 ${this.data.studentCount} 名学生，需要先删除学生才能删班级。`
        : '确定删除这个空班级？',
      confirmText: '删除',
      confirmColor: '#dc2626',
      success: async (result) => {
        if (!result.confirm) return;
        try {
          await api.call('/api/class/delete', { id: this.data.id });
          api.toast('班级已删除', 'success');
          wx.navigateBack();
        } catch (error) {
          api.toast(error.message || '删除失败');
        }
      }
    });
  },

  retry() {
    this.load();
  },

  /* ---------- 成绩归档表：学生 × 各次作文 的成绩矩阵 ---------- */

  async exportArchive() {
    if (this.data.exporting) return;
    this.setData({ exporting: true });
    try {
      const body = await api.call('/api/archive.csv', { classId: this.data.id });
      wx.showActionSheet({
        itemList: ['复制归档表', '分享归档表文件'],
        success: (choice) => {
          if (choice.tapIndex === 0) {
            wx.setClipboardData({
              data: body.csv,
              success: () => api.toast('归档表已复制', 'success')
            });
          } else {
            this.saveCsv(body.filename, body.csv);
          }
        }
      });
    } catch (error) {
      api.toast(error.message || '生成失败');
    } finally {
      this.setData({ exporting: false });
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
      content: `当前微信版本不能直接分享，可先用「复制归档表」。文件位置：${path}`,
      showCancel: false
    });
  }
});

function safeFileName(name) {
  return String(name || '成绩归档表.csv').replace(/[\\/:*?"<>|]/g, '_');
}
