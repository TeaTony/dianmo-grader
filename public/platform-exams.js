'use strict';

(function () {
  const D = window.DianmoPlatform;
  const P = D.P;
  let examFormId = '';
  let examImportId = '';
  let examMatchId = '';
  const examRosterGrid = {
    filters: { seatNo: '', name: '', status: '' },
    sortKey: 'seatNo',
    sortDir: 'asc'
  };

  async function action(name, body) {
    const data = await D.api('/api/workspace/action', Object.assign({ action: name }, body || {}));
    if (data.workspace) {
      P.workspace = data.workspace;
      P.loaded = true;
    }
    return data;
  }

  const STEPS = ['新建任务', '批量导入', '条码匹配', '自动批阅', '成绩导出'];

  function examRosterValue(student, key) {
    if (key === 'status') return student.matched ? '已匹配' : '待匹配';
    return student[key];
  }

  function filteredExamStudents(exam) {
    const rows = (exam.students || []).filter(function (student) {
      return Object.keys(examRosterGrid.filters).every(function (key) {
        const query = String(examRosterGrid.filters[key] || '').trim().toLowerCase();
        return !query || String(examRosterValue(student, key) || '').toLowerCase().includes(query);
      });
    });
    const direction = examRosterGrid.sortDir === 'desc' ? -1 : 1;
    return rows.slice().sort(function (a, b) {
      const av = examRosterValue(a, examRosterGrid.sortKey);
      const bv = examRosterValue(b, examRosterGrid.sortKey);
      const an = Number(av), bn = Number(bv);
      if (av !== '' && bv !== '' && Number.isFinite(an) && Number.isFinite(bn)) return (an - bn) * direction;
      return String(av == null ? '' : av).localeCompare(String(bv == null ? '' : bv), 'zh-CN', {
        numeric: true,
        sensitivity: 'base'
      }) * direction;
    });
  }

  function examSortHead(key, label) {
    const active = examRosterGrid.sortKey === key;
    return '<th><button type="button" class="grid-sort' + (active ? ' on' : '') + '" data-exam-roster-sort="' + key +
      '"><span>' + label + '</span><i>' + (active ? (examRosterGrid.sortDir === 'asc' ? '↑' : '↓') : '↕') + '</i></button></th>';
  }

  function examFilterHead(key, placeholder) {
    return '<th><input type="text" class="grid-filter" data-exam-roster-filter="' + key + '" value="' +
      D.esc(examRosterGrid.filters[key] || '') + '" placeholder="' + D.esc(placeholder) + '"></th>';
  }

  function renderExamRoster(exam) {
    const root = document.getElementById('examRosterTable');
    if (!root) return;
    const rows = filteredExamStudents(exam);
    root.innerHTML = '<div class="tbl-wrap"><table class="platform-edit-table"><thead><tr>' +
      examSortHead('seatNo', '考号') + examSortHead('name', '姓名') + examSortHead('status', '匹配') +
      '</tr><tr class="grid-filter-row">' +
      examFilterHead('seatNo', '筛选考号') + examFilterHead('name', '筛选姓名') + examFilterHead('status', '匹配状态') +
      '</tr></thead><tbody>' + (rows.map((student) =>
        '<tr><td>' + D.esc(student.seatNo || '') + '</td><td>' + D.esc(student.name || '') + '</td><td>' +
          (student.matched ? D.pill('已匹配', 'ok') : D.pill('待匹配', 'warn')) + '</td></tr>').join('') ||
        '<tr><td colspan="3">' + D.empty(exam.students && exam.students.length ? '没有匹配学生' : '尚未导入学生') + '</td></tr>') +
      '</tbody></table></div>';
  }

  function stepPills(exam) {
    const index = exam.batchId ? 4 : exam.status === 'imported' ? 1 : exam.status === 'matched' ? 2 : 0;
    return STEPS.map((s, i) => '<span class="platform-pill' + (i <= index ? ' blue' : '') + '">' + (i + 1) + '. ' + s + '</span>').join('');
  }

  async function renderExams() {
    const root = document.getElementById('view-exams');
    await D.loadAll();
    const exams = P.workspace.exams || [];
    root.innerHTML = '<div class="platform-page">' +
      D.pageHead('考试批改', '<button class="btn" id="examCreate">＋ 新建考试任务</button>') +
      '<div class="platform-card-grid">' + (exams.length ? exams.map((exam) =>
        '<article class="platform-item-card"><h3>' + D.esc(exam.title) + '</h3>' +
          '<div class="platform-actions" style="margin-top:8px">' + stepPills(exam) + '</div>' +
          '<p>' + D.esc(exam.className || '未指定班级') + ' · ' + exam.scoreTotal + ' 分制 · ' +
            (exam.students ? exam.students.length : 0) + ' 名学生</p>' +
          '<footer><span class="platform-pill">' + D.fmtDate(exam.createdAt) + '</span><span class="sp"></span>' +
          '<button class="btn sm" data-exam-view="' + D.esc(exam.id) + '">详情</button>' +
          '<button class="btn sm ghost" data-exam-edit="' + D.esc(exam.id) + '">编辑</button>' +
          '<button class="btn sm ghost" data-exam-del="' + D.esc(exam.id) + '">删除</button></footer></article>').join('') : D.empty('暂无考试任务')) +
      '</div></div>';
    document.getElementById('examCreate').addEventListener('click', () => openExamForm());
    root.querySelectorAll('[data-exam-view]').forEach((b) => b.addEventListener('click', function () {
      openExamDetail(exams.find((e) => e.id === b.getAttribute('data-exam-view')));
    }));
    root.querySelectorAll('[data-exam-edit]').forEach((b) => b.addEventListener('click', function () {
      openExamForm(exams.find((e) => e.id === b.getAttribute('data-exam-edit')));
    }));
    root.querySelectorAll('[data-exam-del]').forEach((b) => b.addEventListener('click', async function () {
      if (!confirm('删除该考试任务？')) return;
      try { await action('exam.delete', { id: b.getAttribute('data-exam-del') }); await D.reload(); renderExams(); }
      catch (err) { alert(err.message); }
    }));
  }
  window.renderPlatformExams = renderExams;

  function openExamForm(exam) {
    examFormId = exam ? exam.id : '';
    const classes = P.workspace.classes || [];
    D.platformModal(exam ? '编辑考试任务' : '新建考试任务',
      '<form class="platform-form">' +
        '<label>考试名称<input id="examTitle" value="' + D.esc(exam ? exam.title : '') + '"></label>' +
        '<div class="platform-form-grid"><label>班级<select id="examClass"><option value="">不指定</option>' +
          classes.map((c) => '<option value="' + D.esc(c.id) + '" data-name="' + D.esc(c.name) + '"' +
            (exam && exam.classId === c.id ? ' selected' : '') + '>' + D.esc(c.name) + '</option>').join('') +
        '</select></label><label>分制<input type="number" id="examScore" value="' + D.esc(exam ? exam.scoreTotal : 25) + '"></label></div>' +
        '<div class="platform-form-grid"><label>年级<input id="examGrade" value="' + D.esc(exam ? exam.grade : '') + '" placeholder="如 九年级"></label>' +
        '<label>词数要求<input id="examWordLimit" value="' + D.esc(exam ? exam.wordLimit : '') + '" placeholder="如 100 词左右"></label></div>' +
        '<label>题目材料<textarea id="examPrompt">' + D.esc(exam ? exam.prompt : '') + '</textarea></label>' +
        '<label>写作要求<textarea id="examRequirement">' + D.esc(exam ? exam.requirement : '') + '</textarea></label>' +
        '<label>评价点<textarea id="examPoints" placeholder="每行一个">' +
          D.esc(((exam && exam.evaluationPoints) || []).join('\n')) + '</textarea></label>' +
        '<div class="platform-form-grid"><label>评分体系<select id="examRubric">' +
          ['苏州中考 25 分制','高考体系评分标准','自定义评分标准'].map(function (text) {
            return '<option' + (exam && exam.rubric === text ? ' selected' : '') + '>' + text + '</option>';
          }).join('') + '</select></label></div>' +
      '</form>',
      '<button class="btn" id="examSave">保存</button><button class="btn ghost" data-platform-close="modal">取消</button>');
    document.getElementById('examSave').addEventListener('click', async function () {
      const cls = document.getElementById('examClass');
      const payload = {
        id: examFormId || undefined,
        title: document.getElementById('examTitle').value.trim(),
        classId: cls.value,
        className: cls.selectedOptions[0] && cls.selectedOptions[0].getAttribute('data-name') || '',
        grade: document.getElementById('examGrade').value.trim(),
        scoreTotal: Number(document.getElementById('examScore').value) || 100,
        wordLimit: document.getElementById('examWordLimit').value.trim(),
        prompt: document.getElementById('examPrompt').value.trim(),
        requirement: document.getElementById('examRequirement').value.trim(),
        rubric: document.getElementById('examRubric').value,
        evaluationPoints: document.getElementById('examPoints').value.split(/\n+/).map(function (line) {
          return line.trim();
        }).filter(Boolean)
      };
      if (!payload.title) return alert('请输入考试名称');
      this.disabled = true;
      try {
        await action(examFormId ? 'exam.update' : 'exam.create', payload);
        D.closePlatformModal();
        await D.reload();
        renderExams();
      } catch (err) { alert(err.message); }
      finally { this.disabled = false; }
    });
  }

  async function openExamDetail(exam) {
    if (!exam) return;
    examImportId = exam.id;
    D.platformDrawer(exam.title,
      '<div class="platform-actions">' + stepPills(exam) + '</div>' +
      '<div class="platform-detail-list">' +
        '<div><span>班级</span><b>' + D.esc(exam.className || '—') + '</b></div>' +
        '<div><span>分制</span><b>' + exam.scoreTotal + '</b></div>' +
        '<div><span>学生</span><b>' + (exam.students || []).length + '</b></div>' +
        '<div><span>状态</span><b>' + D.esc(exam.status || '草稿') + '</b></div>' +
      '</div>' +
      '<div class="platform-section"><h4>学生名单</h4><div id="examRosterTable"></div></div>',
      '<button class="btn" data-exam-act="import">导入学生</button>' +
      '<button class="btn ghost" data-exam-act="match">条码匹配</button>' +
      '<button class="btn ghost" data-exam-act="grade">自动批阅</button>' +
      '<button class="btn ghost" data-exam-act="export">导出成绩</button>' +
      '<button class="btn ghost" data-exam-act="open-batch">打开批改</button>');
    renderExamRoster(exam);
    const roster = document.getElementById('examRosterTable');
    if (roster) {
      roster.addEventListener('click', function (ev) {
        const button = ev.target.closest('[data-exam-roster-sort]');
        if (!button) return;
        const key = button.getAttribute('data-exam-roster-sort');
        if (examRosterGrid.sortKey === key) examRosterGrid.sortDir = examRosterGrid.sortDir === 'asc' ? 'desc' : 'asc';
        else { examRosterGrid.sortKey = key; examRosterGrid.sortDir = 'asc'; }
        renderExamRoster(exam);
      });
      roster.addEventListener('input', function (ev) {
        const input = ev.target.closest('[data-exam-roster-filter]');
        if (!input) return;
        const key = input.getAttribute('data-exam-roster-filter');
        examRosterGrid.filters[key] = input.value.trim();
        renderExamRoster(exam);
        const next = roster.querySelector('[data-exam-roster-filter="' + key + '"]');
        if (next) {
          next.focus();
          next.setSelectionRange(next.value.length, next.value.length);
        }
      });
    }
    document.getElementById('platformDrawer').addEventListener('click', function (ev) {
      const b = ev.target.closest('[data-exam-act]');
      if (!b) return;
      const act = b.getAttribute('data-exam-act');
      if (act === 'import') openExamImport(exam);
      else if (act === 'match') openExamBarcode(exam);
      else if (act === 'grade') startExamGrading(exam);
      else if (act === 'export') exportExam(exam);
      else if (act === 'open-batch') {
        if (exam.batchId) D.openBatchInWorkbench(exam.batchId);
        else alert('还没有关联批改批次');
      }
    });
  }

  function openExamImport(exam) {
    D.platformModal('批量导入学生',
      '<div class="platform-form"><label>Excel / CSV 名单 <span class="platform-field-note">支持 .xlsx / .csv，最大 5 MB</span>' +
        '<input id="examImportFile" type="file" accept=".xlsx,.csv"></label>' +
        '<label>或直接粘贴名单，每行“考号 姓名”<textarea id="examImportText" style="min-height:180px"></textarea></label></div>',
      '<button class="btn" id="examImportGo">导入</button><button class="btn ghost" data-platform-close="modal">取消</button>');
    document.getElementById('examImportFile').addEventListener('change', async function () {
      const file = this.files && this.files[0];
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) return alert('导入文件不能超过 5 MB');
      const dataBase64 = await new Promise(function (resolve, reject) {
        const reader = new FileReader();
        reader.onload = function () { resolve(String(reader.result || '')); };
        reader.onerror = function () { reject(new Error('文件读取失败')); };
        reader.readAsDataURL(file);
      });
      this.disabled = true;
      try {
        await action('exam.import-file', { id: exam.id, name: file.name, dataBase64: dataBase64 });
        D.closePlatformModal();
        D.closePlatformDrawer();
        await D.reload();
        renderExams();
        openExamDetail(P.workspace.exams.find(function (item) { return item.id === exam.id; }));
      } catch (err) {
        alert(err.message);
        this.disabled = false;
      }
    });
    document.getElementById('examImportGo').addEventListener('click', async function () {
      const text = document.getElementById('examImportText').value.trim();
      if (!text) return alert('请输入学生名单');
      this.disabled = true;
      try {
        await action('exam.import', { id: exam.id, text: text });
        D.closePlatformModal();
        D.closePlatformDrawer();
        await D.reload();
        renderExams();
        openExamDetail(P.workspace.exams.find((e) => e.id === exam.id));
      } catch (err) { alert(err.message); }
      finally { this.disabled = false; }
    });
  }

  function openExamBarcode(exam) {
    examMatchId = exam.id;
    D.platformModal('答题卡条码识别',
      '<div class="platform-form"><label>选择答题卡图片<input id="examBarcodeFiles" type="file" accept="image/*" multiple></label>' +
      '<div class="hint" id="examBarcodeHint"></div></div><div class="platform-upload-list" id="examBarcodeList"></div>',
      '<button class="btn" id="examBarcodeSave">保存匹配</button><button class="btn ghost" data-platform-close="modal">关闭</button>');
    const state = { results: [] };
    document.getElementById('examBarcodeFiles').addEventListener('change', async function () {
      const files = Array.from(this.files || []);
      if (!files.length) return;
      const hint = document.getElementById('examBarcodeHint');
      hint.textContent = '识别中 0/' + files.length;
      try {
        const results = await window.DianmoBarcode.decodeFiles(files, function (done, total) {
          hint.textContent = '识别中 ' + done + '/' + total;
        });
        state.results = results.map((item) => {
          const parsed = item.success && window.DianmoBarcode.parseValue(item.value);
          const student = parsed ? (exam.students || []).find((s) => normSeat(s.seatNo) === normSeat(parsed.studentId)) : null;
          return Object.assign({}, item, { parsed: parsed, studentId: student ? student.seatNo : '' });
        });
        renderExamBarcodeState(exam, state);
      } catch (err) { alert('条码识别失败：' + err.message); }
    });
    document.getElementById('examBarcodeSave').addEventListener('click', async function () {
      const files = state.results.filter((r) => r.success);
      if (!files.length) return alert('没有已识别的图片');
      const students = (exam.students || []).map((s) => Object.assign({}, s));
      state.results.forEach((r) => {
        if (!r.studentId) return;
        const s = students.find((x) => normSeat(x.seatNo) === normSeat(r.studentId));
        if (s) s.matched = true;
      });
      await action('exam.match', { id: exam.id, students: students });
      D.closePlatformModal();
      D.closePlatformDrawer();
      await D.reload();
      renderExams();
      openExamDetail(P.workspace.exams.find((e) => e.id === exam.id));
    });
    const footer = document.querySelector('#platformModal .platform-modal__foot');
    if (footer) {
      const submit = document.createElement('button');
      submit.className = 'btn';
      submit.textContent = '上传并开始批阅';
      footer.insertBefore(submit, footer.firstChild);
      submit.addEventListener('click', async function () {
        if (!state.results.length) return alert('请先选择并识别答题卡');
        const matched = state.results.filter((r) => r.studentId && r.file);
        if (!matched.length) return alert('没有已匹配学生的答题卡');
        if (!confirm('上传 ' + matched.length + ' 张答题卡并开始 AI 批阅？')) return;
        submit.disabled = true;
        try {
          let batchId = exam.batchId;
          if (!batchId) {
            const batch = await D.api('/api/batch/create', { title: exam.title, className: exam.className || '', points: [] });
            batchId = batch.batch.id;
          }
          const students = (exam.students || []).map((s) => Object.assign({}, s));
          for (let i = 0; i < matched.length; i++) {
            const item = matched[i];
            const dataUrl = item.previewUrl || await new Promise((resolve, reject) => {
              const fr = new FileReader();
              fr.onload = () => resolve(String(fr.result || ''));
              fr.onerror = () => reject(new Error('图片读取失败'));
              fr.readAsDataURL(item.file);
            });
            const up = await D.api('/api/upload', { batchId, name: item.fileName || item.file.name, dataUrl });
            if (!up.ok) throw new Error(up.error || '上传失败');
            const stu = students.find((s) => normSeat(s.seatNo) === normSeat(item.studentId));
            if (stu) {
              stu.matched = true;
              await D.api('/api/identity', {
                batchId,
                essayId: up.essay.id,
                identity: { name: stu.name || '', className: exam.className || '', seatNo: stu.seatNo || '' }
              });
            }
            await D.api('/api/grade', { batchId, essayId: up.essay.id });
          }
          await action('exam.update', { id: exam.id, batchId, status: 'grading', students });
          D.closePlatformModal();
          D.closePlatformDrawer();
          await D.reload();
          D.openBatchInWorkbench(batchId);
        } catch (err) {
          alert(err.message);
          submit.disabled = false;
        }
      });
    }
  }

  function renderExamBarcodeState(exam, state) {
    const list = document.getElementById('examBarcodeList');
    const fields = (exam.students || []).map((s) => '<option value="' + D.esc(s.seatNo || '') + '">' +
      D.esc((s.seatNo || '') + ' ' + (s.name || '')) + '</option>').join('');
    list.innerHTML = state.results.map((r, i) =>
      '<div class="platform-upload-row">' +
        '<img src="' + D.esc(r.previewUrl || '') + '" alt="">' +
        '<div><b>' + D.esc(r.fileName) + '</b><span>' +
          (r.success ? '条码 ' + D.esc(r.value) : D.esc(r.error || '未识别')) + '</span></div>' +
        '<select data-exam-match-index="' + i + '"><option value="">人工选择学生</option>' + fields + '</select>' +
        '<span>' + (r.studentId ? D.pill('已匹配', 'ok') : D.pill('待匹配', 'warn')) + '</span>' +
      '</div>').join('');
    list.querySelectorAll('[data-exam-match-index]').forEach((sel) => {
      const i = Number(sel.getAttribute('data-exam-match-index'));
      sel.value = state.results[i].studentId || '';
      sel.addEventListener('change', function () { state.results[i].studentId = this.value; });
    });
  }

  async function ensureExamBatch(exam) {
    if (exam.batchId) return exam.batchId;
    const batchData = await D.api('/api/batch/create', {
      title: exam.title,
      className: exam.className || '',
      wordLimit: '',
      format: '',
      points: []
    });
    const batchId = batchData.batch.id;
    await action('exam.update', { id: exam.id, batchId: batchId, status: 'grading' });
    exam.batchId = batchId;
    return batchId;
  }

  async function startExamGrading(exam) {
    if (!confirm('将进入批改工作台。请先在“条码匹配”中确认学生和答题卡。')) return;
    try {
      const batchId = await ensureExamBatch(exam);
      D.closePlatformDrawer();
      await D.reload();
      D.openBatchInWorkbench(batchId);
    } catch (err) { alert(err.message); }
  }

  function normSeat(value) {
    return String(value || '').trim().replace(/^0+/, '');
  }

  function exportExam(exam) {
    const rows = [['考号', '姓名', '状态']];
    (exam.students || []).forEach((s) => rows.push([s.seatNo || '', s.name || '', s.matched ? '已匹配' : '待匹配']));
    const csvCell = function (value) {
      let text = String(value == null ? '' : value);
      if (/^\s*[=+\-@]/.test(text)) text = "'" + text;
      return '"' + text.replace(/"/g, '""').replace(/\r?\n/g, ' ') + '"';
    };
    const csv = '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = exam.title + '-学生名单.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  }
})();
