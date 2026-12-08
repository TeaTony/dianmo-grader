'use strict';

(function () {
  const D = window.DianmoPlatform;
  const P = D.P;

  async function action(name, body) {
    const data = await D.api('/api/workspace/action', Object.assign({ action: name }, body || {}));
    if (data.workspace) {
      P.workspace = data.workspace;
      P.loaded = true;
    }
    return data;
  }

  function currentSemester() {
    const now = new Date();
    return now.getFullYear() + '学年秋季学期';
  }

  function optionList(items, selected, blank) {
    return (blank ? '<option value="">' + D.esc(blank) + '</option>' : '') +
      items.map((item) => '<option value="' + D.esc(item.value) + '"' +
        (String(item.value) === String(selected) ? ' selected' : '') + '>' + D.esc(item.label) + '</option>').join('');
  }

  async function renderGrowth() {
    const root = document.getElementById('view-growth');
    await D.loadAll();
    const classes = P.workspace.classes || [];
    const reports = P.workspace.growthReports || [];
    const reportType = P.growthType || 'class';
    const selectedClass = P.growthClassId || (classes[0] && classes[0].id) || '';
    const selectedClassRecord = classes.find((c) => c.id === selectedClass);
    const tasks = (P.workspace.tasks || []).filter((task) =>
      !selectedClassRecord || D.norm(task.className) === D.norm(selectedClassRecord.name));
    const students = ((P.archive && P.archive.students) || []).filter((student) =>
      !selectedClassRecord || D.norm(student.className) === D.norm(selectedClassRecord.name));
    const selectedTask = P.growthTaskId || (tasks[0] && tasks[0].id) || '';
    const selectedStudent = P.growthStudentId || (students[0] && students[0].id) || '';
    const selectedSemester = P.growthSemester || currentSemester();
    const visible = reports.filter((r) => (r.reportType || 'class') === reportType &&
      (!selectedClass || r.classId === selectedClass || r.className === (selectedClassRecord || {}).name) &&
      (!selectedSemester || r.semester === selectedSemester));
    root.innerHTML = '<div class="platform-page">' + D.pageHead('成长报告') +
      '<section class="platform-filter-band"><div class="platform-filter-line">' +
        '<b>层级</b><select id="growthType" style="min-width:120px">' +
          optionList([
            { value: 'class', label: '班级报告' },
            { value: 'task', label: '作业报告' },
            { value: 'student', label: '学生报告' }
          ], reportType) + '</select>' +
        '<b>班级</b><select id="growthClass" style="min-width:200px">' +
          optionList(classes.map((c) => ({ value: c.id, label: c.name })), selectedClass, '选择班级') + '</select>' +
        '<b>学期</b><select id="growthSemester" style="min-width:220px">' +
          optionList([currentSemester(), (new Date().getFullYear()) + '学年春季学期', (new Date().getFullYear() - 1) + '学年秋季学期'], selectedSemester) + '</select>' +
        '<span class="sp"></span><button class="btn" id="growthGenerate">生成报告</button>' +
      '</div>' +
      (reportType === 'task' ? '<div class="platform-filter-line"><b>作业</b><select id="growthTask" style="min-width:280px">' +
        optionList(tasks.map((task) => ({ value: task.id, label: task.title })), selectedTask, '选择作业') + '</select></div>' : '') +
      (reportType === 'student' ? '<div class="platform-filter-line"><b>学生</b><select id="growthStudent" style="min-width:280px">' +
        optionList(students.map((student) => ({
          value: student.id,
          label: (student.seatNo ? student.seatNo + ' ' : '') + student.name
        })), selectedStudent, '选择学生') + '</select></div>' : '') +
      '</section>' +
      '<div class="platform-card-grid">' + (visible.length ? visible.map((r) =>
        '<article class="platform-item-card"><h3>' + D.esc(r.title || r.className) + ' · ' + D.esc(r.semester) + '</h3>' +
          '<p>平均分 ' + D.esc(r.average === null ? '—' : r.average) + ' / 25 · ' + r.essayCount + ' 篇</p>' +
          '<footer><span class="platform-pill">' + D.fmtDate(r.createdAt) + '</span><span class="sp"></span>' +
          '<button class="btn sm" data-growth-view="' + D.esc(r.id) + '">查看报告</button>' +
          '<button class="btn sm ghost" data-growth-del="' + D.esc(r.id) + '">删除</button></footer></article>').join('') : D.empty('暂无成长报告')) +
      '</div></div>';
    document.getElementById('growthClass').addEventListener('change', function () {
      P.growthClassId = this.value;
      P.growthTaskId = '';
      P.growthStudentId = '';
      renderGrowth();
    });
    document.getElementById('growthType').addEventListener('change', function () {
      P.growthType = this.value;
      renderGrowth();
    });
    document.getElementById('growthSemester').addEventListener('change', function () {
      P.growthSemester = this.value;
      renderGrowth();
    });
    if (document.getElementById('growthTask')) {
      document.getElementById('growthTask').addEventListener('change', function () {
        P.growthTaskId = this.value;
      });
    }
    if (document.getElementById('growthStudent')) {
      document.getElementById('growthStudent').addEventListener('change', function () {
        P.growthStudentId = this.value;
      });
    }
    document.getElementById('growthGenerate').addEventListener('click', async function () {
      const cls = classes.find((c) => c.id === document.getElementById('growthClass').value);
      if (!cls) return alert('请选择班级');
      const semester = document.getElementById('growthSemester').value;
      let payload = { reportType: reportType, classId: cls.id, className: cls.name, semester: semester };
      if (reportType === 'task') {
        const task = tasks.find((item) => item.id === (document.getElementById('growthTask') || {}).value);
        if (!task || !task.batchId) return alert('请选择已有批改数据的作业');
        payload = Object.assign(payload, {
          taskId: task.id,
          batchId: task.batchId,
          title: task.title
        });
      } else if (reportType === 'student') {
        const student = students.find((item) => item.id === (document.getElementById('growthStudent') || {}).value);
        if (!student) return alert('请选择学生');
        payload = Object.assign(payload, {
          studentId: student.id,
          studentName: student.name
        });
      }
      this.disabled = true;
      try {
        const data = await action('growth.generate', payload);
        D.closePlatformModal();
        await D.reload();
        P.growthReportId = data.report && data.report.id;
        renderGrowth();
        if (P.growthReportId) openGrowthReport(P.workspace.growthReports.find((r) => r.id === P.growthReportId));
      } catch (err) { alert(err.message); }
      finally { this.disabled = false; }
    });
    root.querySelectorAll('[data-growth-view]').forEach((b) => b.addEventListener('click', function () {
      openGrowthReport(reports.find((r) => r.id === b.getAttribute('data-growth-view')));
    }));
    root.querySelectorAll('[data-growth-del]').forEach((b) => b.addEventListener('click', async function () {
      if (!confirm('删除这份报告？')) return;
      try { await action('growth.delete', { id: b.getAttribute('data-growth-del') }); await D.reload(); renderGrowth(); }
      catch (err) { alert(err.message); }
    }));
  }
  window.renderPlatformGrowth = renderGrowth;

  function openGrowthReport(report) {
    if (!report) return;
    const trend = report.trend || [];
    const dims = report.dimensions || {};
    const dimNames = { content: '内容', language: '语言', structure: '结构', handwriting: '书写' };
    const bars = trend.length ? '<div class="platform-bars">' + trend.map((t) => {
      const h = t.average === null ? 5 : Math.max(6, Math.round(t.average / 25 * 140));
      return '<div class="bar"><span class="val">' + (t.average === null ? '—' : t.average) + '</span>' +
        '<i class="fill" style="height:' + h + 'px"></i><span class="lab">' + D.esc(String(t.title || '').slice(0, 8)) + '</span></div>';
    }).join('') + '</div>' : D.empty('暂无趋势数据');
    D.platformModal((report.title || report.className) + ' · ' + report.semester,
      '<div class="platform-metric" style="margin-bottom:14px"><span>平均分</span><b>' + (report.average === null ? '—' : report.average) + ' / 25</b></div>' +
      bars +
      '<div class="dims" style="margin-top:16px">' + Object.keys(dims).map((k) =>
        '<div class="dim"><div class="t">' + dimNames[k] + '</div><div class="v">' + (dims[k] === null ? '—' : dims[k]) + '</div></div>').join('') + '</div>' +
      '<div class="blk"><h5>教学建议</h5><ul>' + (report.suggestions || []).map((s) => '<li>' + D.esc(s) + '</li>').join('') + '</ul></div>',
      '<button class="btn ghost" data-platform-close="modal">关闭</button>');
  }

  function orgMetrics() {
    const classFilter = P.orgClassFilter || '';
    const taskType = P.orgTaskType || 'all';
    const batches = (P.state.batches || []).filter(function (batch) {
      return !classFilter || D.norm(batch.displayClass || batch.className) === D.norm(classFilter);
    });
    const details = Array.from(P.details.values()).filter(function (batch) {
      return !classFilter || D.norm(batch.className) === D.norm(classFilter) ||
        (batch.essays || []).some(function (essay) { return D.norm(essay.identity && essay.identity.className) === D.norm(classFilter); });
    });
    const tasks = (P.workspace.tasks || []).filter(function (task) {
      if (classFilter && D.norm(task.className) !== D.norm(classFilter)) return false;
      if (taskType === 'composition') return task.type !== 'exercise';
      if (taskType === 'exercise') return task.type === 'exercise';
      return true;
    });
    const essays = [];
    details.forEach((b) => (b.essays || []).forEach((e) => {
      if (classFilter && D.norm(e.identity && e.identity.className) !== D.norm(classFilter)) return;
      const r = e.review && e.review.confirmed ? e.review : e.ai;
      essays.push(e);
      if (r && r.score !== undefined) essays[essays.length - 1]._score = Number(r.score);
    }));
    const scores = essays.map(function (e) { return e._score; }).filter(function (n) { return isFinite(n); });
    const classes = (P.workspace.classes || []).filter(function (cls) {
      return !classFilter || D.norm(cls.name) === D.norm(classFilter);
    });
    const students = ((P.archive && P.archive.students) || []).filter(function (student) {
      return !classFilter || D.norm(student.className) === D.norm(classFilter);
    });
    const compositionTasks = tasks.filter(function (task) { return task.type !== 'exercise'; }).length;
    const assigned = Math.max(0, students.length * compositionTasks);
    return {
      tasks: tasks.length,
      classes: classes.length,
      students: students.length,
      batches: batches.length,
      average: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length * 10) / 10 : null,
      completion: assigned ? Math.min(100, Math.round(essays.length / assigned * 100)) : null,
      passRate: scores.length ? Math.round(scores.filter(function (n) { return n >= 15; }).length / scores.length * 100) : null,
      excellentRate: scores.length ? Math.round(scores.filter(function (n) { return n >= 21; }).length / scores.length * 100) : null,
      reviewed: essays.filter(function (e) { return e.reviewed; }).length
    };
  }

  async function renderOrganizations() {
    const root = document.getElementById('view-organizations');
    await D.loadAll();
    await Promise.all((P.state.batches || []).map(function (batch) {
      return P.details.has(batch.id) ? null : D.getBatchDetail(batch.id).catch(function () { return null; });
    }));
    const orgs = P.workspace.organizations || [];
    const metrics = orgMetrics();
    const classes = P.workspace.classes || [];
    const classRows = classes.map(function (cls) {
      const oldFilter = P.orgClassFilter;
      P.orgClassFilter = cls.name;
      const item = orgMetrics();
      P.orgClassFilter = oldFilter;
      return { cls: cls, metrics: item };
    });
    root.innerHTML = '<div class="platform-page">' +
      D.pageHead('组织', '<button class="btn" id="orgCreate">＋ 创建组织</button><button class="btn ghost" id="orgJoin">邀请码加入</button>') +
      '<div class="platform-grid equal">' +
        '<section class="platform-panel"><div class="platform-panel__head"><b>我的组织</b><span class="sp"></span><span class="platform-pill">' + orgs.length + '</span></div>' +
          '<div class="platform-list">' + (orgs.length ? orgs.map((o) =>
            '<div class="platform-row"><div class="platform-row__main"><b>' + D.esc(o.name) + '</b><span>邀请码 ' +
              D.esc(o.inviteCode || '—') + ' · ' + D.esc(o.role || '成员') + '</span></div>' +
              '<button class="btn sm ghost" data-org-copy="' + D.esc(o.inviteCode || '') + '">复制邀请码</button>' +
              '<button class="btn sm ghost" data-org-del="' + D.esc(o.id) + '">退出</button></div>').join('') : D.empty('尚未加入组织')) +
          '</div></section>' +
        '<section class="platform-panel"><div class="platform-panel__head"><b>数据范围</b></div><div class="platform-panel__body">' +
          '<div class="platform-form">' +
            '<div class="platform-form-grid"><label>校区<select><option>当前校区</option></select></label>' +
            '<label>学期<select><option>2026 学年秋季学期</option><option>2026 学年春季学期</option></select></label></div>' +
            '<div class="platform-form-grid"><label>教师<input value="当前教师" disabled></label>' +
            '<label>班级<select id="orgClassFilter"><option value="">全部班级</option>' +
              classes.map(function (cls) { return '<option' + (P.orgClassFilter === cls.name ? ' selected' : '') +
                '>' + D.esc(cls.name) + '</option>'; }).join('') + '</select></label></div>' +
            '<label>任务类型<select id="orgTaskType"><option value="all">全部任务</option><option value="composition"' +
              (P.orgTaskType === 'composition' ? ' selected' : '') + '>作文</option><option value="exercise"' +
              (P.orgTaskType === 'exercise' ? ' selected' : '') + '>小练笔</option></select></label>' +
          '</div>' +
        '</div></section>' +
      '</div>' +
      '<section class="platform-panel"><div class="platform-panel__head"><b>组织数据中心</b><span class="sp"></span>' +
        '<span class="platform-pill">' + D.esc(P.orgClassFilter || '全部班级') + '</span></div>' +
        '<div class="platform-panel__body"><div class="platform-metrics platform-metrics--six">' +
          D.stat('作业数', metrics.tasks) + D.stat('平均分', metrics.average === null ? '—' : metrics.average) +
          D.stat('完成率', metrics.completion === null ? '—' : metrics.completion + '%') +
          D.stat('合格率', metrics.passRate === null ? '—' : metrics.passRate + '%') +
          D.stat('优秀率', metrics.excellentRate === null ? '—' : metrics.excellentRate + '%') +
          D.stat('人工复核', metrics.reviewed) +
        '</div></div>' +
      '</section>' +
      '<section class="platform-panel"><div class="platform-panel__head"><b>班级对比</b></div>' +
        '<div class="tbl-wrap"><table class="platform-review-table"><thead><tr>' +
          '<th>班级</th><th>学生</th><th>作业</th><th>提交</th><th>平均分</th><th>完成率</th><th>合格率</th><th>优秀率</th>' +
        '</tr></thead><tbody>' + (classRows.length ? classRows.map(function (row) {
          return '<tr><td><b>' + D.esc(row.cls.name) + '</b><span>' + D.esc(row.cls.grade || '') + '</span></td>' +
            '<td>' + Number(row.cls.studentCount || 0) + '</td><td>' + row.metrics.tasks + '</td>' +
            '<td>' + Number(row.cls.submissionCount || 0) + '</td>' +
            '<td>' + (row.metrics.average === null ? '—' : row.metrics.average) + '</td>' +
            '<td>' + (row.metrics.completion === null ? '—' : row.metrics.completion + '%') + '</td>' +
            '<td>' + (row.metrics.passRate === null ? '—' : row.metrics.passRate + '%') + '</td>' +
            '<td>' + (row.metrics.excellentRate === null ? '—' : row.metrics.excellentRate + '%') + '</td></tr>';
        }).join('') : '<tr><td colspan="8">' + D.empty('暂无班级数据') + '</td></tr>') +
        '</tbody></table></div></section>' +
      '</div>';
    document.getElementById('orgCreate').addEventListener('click', () => openOrgForm(false));
    document.getElementById('orgJoin').addEventListener('click', () => openOrgForm(true));
    document.getElementById('orgClassFilter').addEventListener('change', function () {
      P.orgClassFilter = this.value;
      renderOrganizations();
    });
    document.getElementById('orgTaskType').addEventListener('change', function () {
      P.orgTaskType = this.value;
      renderOrganizations();
    });
    root.querySelectorAll('[data-org-copy]').forEach((b) => b.addEventListener('click', async function () {
      try { await navigator.clipboard.writeText(b.getAttribute('data-org-copy')); b.textContent = '已复制'; }
      catch (_) { alert('邀请码：' + b.getAttribute('data-org-copy')); }
    }));
    root.querySelectorAll('[data-org-del]').forEach((b) => b.addEventListener('click', async function () {
      if (!confirm('退出该组织？')) return;
      try { await action('organization.delete', { id: b.getAttribute('data-org-del') }); await D.reload(); renderOrganizations(); }
      catch (err) { alert(err.message); }
    }));
  }
  window.renderPlatformOrganizations = renderOrganizations;

  function openOrgForm(join) {
    D.platformModal(join ? '通过邀请码加入组织' : '创建组织',
      '<form class="platform-form"><label>' + (join ? '邀请码' : '组织名称') +
        '<input id="orgInput" maxlength="' + (join ? '12' : '50') + '" placeholder="' +
        (join ? '5–12 位大写字母或数字' : '输入组织名称，最多 50 字') + '"></label>' +
        (join ? '' : '<label class="chk"><input id="orgTerms" type="checkbox"><span>我同意组织数据使用约定</span></label>') +
        '</form>',
      '<button class="btn" id="orgSave">' + (join ? '加入' : '创建') + '</button><button class="btn ghost" data-platform-close="modal">取消</button>');
    document.getElementById('orgSave').addEventListener('click', async function () {
      const value = document.getElementById('orgInput').value.trim();
      if (!value) return alert(join ? '请输入邀请码' : '请输入组织名称');
      if (!join && !document.getElementById('orgTerms').checked) return alert('请先同意组织数据使用约定');
      this.disabled = true;
      try {
        await action(join ? 'organization.join' : 'organization.create', join ? { inviteCode: value, name: '新组织' } : { name: value });
        D.closePlatformModal();
        await D.reload();
        renderOrganizations();
      } catch (err) { alert(err.message); }
      finally { this.disabled = false; }
    });
  }

  const HELP_TOPICS = [
    ['发布任务', ['打开“作业”', '点击“布置作文”或“布置小练笔”', '填写题目、要求、班级和评分标准', '创建后进入任务详情上传作文']],
    ['创建班级', ['打开“班级”', '点击“创建班级”', '填写班级名称、年级和班号', '保存后在班级详情中导入学生']],
    ['批量上传作文', ['进入“批改记录”', '选择 AI 识别、条码、按学生或摄像头采集', '选择对应作文任务', '上传图片后开始批改']],
    ['查看与导出报告', ['进入“批改记录”', '打开历史批改批次', '查看班级统计和登分表', '导出 Word 学生报告或成绩表']],
    ['讲评模式', ['打开一篇已完成批改的作文', '点击“教师复核 / 修改”', '切换到讲评视图', '按错误、亮点和升格内容逐项讲评']],
    ['班级整体分析报告', ['进入“批改记录”', '打开已有批改结果的批次', '生成班级共性分析', '查看要点覆盖、错误分布和教学建议']],
    ['学生学期作文报告', ['进入“成长报告”', '选择班级和学期', '点击“生成报告”', '打开报告查看趋势、维度得分和建议']]
  ];
  const HELP_TARGETS = ['tasks', 'classes', 'reviews', 'reviews', 'reviews', 'reviews', 'growth'];

  function openHelpDemo(index, stepIndex) {
    const item = HELP_TOPICS[index];
    if (!item) return;
    const steps = item[1];
    const step = Math.max(0, Math.min(steps.length - 1, Number(stepIndex) || 0));
    const last = step === steps.length - 1;
    D.platformModal(item[0],
      '<div class="help-demo">' +
        '<div class="help-demo__meta"><span>步骤 ' + (step + 1) + ' / ' + steps.length + '</span>' +
          '<div class="help-demo__progress"><i style="width:' + Math.round((step + 1) / steps.length * 100) + '%"></i></div></div>' +
        '<div class="help-demo__step"><span>' + String(step + 1).padStart(2, '0') + '</span>' +
          '<div><b>' + D.esc(steps[step]) + '</b><p>' +
            D.esc(step === 0 ? '从左侧导航进入对应功能。' : last ? '完成本步骤后即可继续实际操作。' : '按页面中的主要按钮继续下一步。') +
          '</p></div></div>' +
      '</div>',
      '<button class="btn ghost" id="helpPrev"' + (step === 0 ? ' disabled' : '') + '>上一步</button>' +
      '<span class="sp"></span>' +
      '<button class="btn ghost" data-platform-close="modal">关闭</button>' +
      '<button class="btn" id="helpNext">' + (last ? '打开功能' : '下一步') + '</button>');
    const prev = document.getElementById('helpPrev');
    if (prev) prev.addEventListener('click', function () { openHelpDemo(index, step - 1); });
    document.getElementById('helpNext').addEventListener('click', function () {
      if (!last) {
        openHelpDemo(index, step + 1);
        return;
      }
      D.closePlatformModal();
      D.nav(HELP_TARGETS[index] || 'home');
    });
  }

  async function renderHelp() {
    const root = document.getElementById('view-help');
    await D.loadAll();
    root.innerHTML = '<div class="platform-page">' + D.pageHead('使用帮助') +
      '<div class="platform-card-grid">' + HELP_TOPICS.map((item, i) =>
        '<article class="platform-item-card"><h3>' + D.esc(item[0]) + '</h3>' +
          '<p>' + D.esc(item[1][0]) + ' …</p><footer><span class="platform-pill">教程 ' + (i + 1) + '</span>' +
          '<span class="sp"></span><button class="btn sm" data-help="' + i + '">开始演示</button></footer></article>').join('') +
      '</div></div>';
    root.querySelectorAll('[data-help]').forEach((b) => b.addEventListener('click', function () {
      openHelpDemo(Number(b.getAttribute('data-help')), 0);
    }));
  }
  window.renderPlatformHelp = renderHelp;

  async function renderIdeas() {
    const root = document.getElementById('view-writingideas');
    await D.loadAll();
    const ideas = P.workspace.ideas || [];
    root.innerHTML = '<div class="platform-page">' + D.pageHead('写作思路') +
      '<div class="platform-grid equal">' +
        '<section class="platform-panel"><div class="platform-panel__head"><b>创建写作思路</b></div><div class="platform-panel__body">' +
          '<form class="platform-form" id="ideaForm"><div class="platform-form-grid"><label>年级<select id="ideaGrade">' +
            ['一年级','二年级','三年级','四年级','五年级','六年级','初一','初二','初三','高一','高二','高三']
              .map((x) => '<option>' + x + '</option>').join('') +
          '</select></label><label>作文题目<input id="ideaTitle" placeholder="可选"></label></div>' +
          '<label>写作要求<textarea id="ideaRequirement" placeholder="题目或要求至少填写一项"></textarea></label>' +
          '<button type="button" class="btn" id="ideaGenerate">生成写作思路</button></form>' +
        '</div></section>' +
        '<section class="platform-panel"><div class="platform-panel__head"><b>历史记录</b><span class="sp"></span><span class="platform-pill">' + ideas.length + '</span></div>' +
          '<div class="platform-list">' + (ideas.length ? ideas.map((idea) =>
            '<div class="platform-row"><div class="platform-row__main"><b>' + D.esc(idea.title || idea.requirement || '未命名') +
            '</b><span>' + D.esc(idea.grade) + ' · ' + D.fmtDate(idea.createdAt) + '</span></div>' +
            '<button class="btn sm ghost" data-idea-view="' + D.esc(idea.id) + '">查看</button>' +
            '<button class="btn sm ghost" data-idea-del="' + D.esc(idea.id) + '">删除</button></div>').join('') : D.empty('暂无记录')) +
          '</div></section>' +
      '</div></div>';
    document.getElementById('ideaGenerate').addEventListener('click', async function () {
      const title = document.getElementById('ideaTitle').value.trim();
      const requirement = document.getElementById('ideaRequirement').value.trim();
      if (!title && !requirement) return alert('作文题目和写作要求至少填写一项');
      this.disabled = true;
      try {
        const data = await action('idea.generate', { grade: document.getElementById('ideaGrade').value, title, requirement });
        await D.reload();
        renderIdeas();
        openIdea(data.idea);
      } catch (err) { alert(err.message); }
      finally { this.disabled = false; }
    });
    root.querySelectorAll('[data-idea-view]').forEach((b) => b.addEventListener('click', function () {
      openIdea(ideas.find((x) => x.id === b.getAttribute('data-idea-view')));
    }));
    root.querySelectorAll('[data-idea-del]').forEach((b) => b.addEventListener('click', async function () {
      if (!confirm('删除这条写作思路？')) return;
      try { await action('idea.delete', { id: b.getAttribute('data-idea-del') }); await D.reload(); renderIdeas(); }
      catch (err) { alert(err.message); }
    }));
  }
  window.renderPlatformWritingideas = renderIdeas;

  function openIdea(idea) {
    if (!idea) return;
    const section = (title, items) => '<div class="blk"><h5>' + title + '</h5><ul>' +
      (items || []).map((x) => '<li>' + D.esc(x) + '</li>').join('') + '</ul></div>';
    D.platformModal(idea.title || idea.requirement || '写作思路',
      '<div class="ta">' + D.esc(idea.understanding || '') + '</div>' +
      section('结构', idea.structure) + section('素材', idea.materials) +
      section('可迁移句型', idea.sentences) + section('段落提纲', idea.outline),
      '<button class="btn ghost" data-platform-close="modal">关闭</button>');
  }
})();
