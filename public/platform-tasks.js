'use strict';

(function () {
  const D = window.DianmoPlatform;
  const P = D.P;
  let activeTaskId = '';
  const classGrid = {
    filters: { name: '', grade: '', classNo: '' },
    sortKey: 'name',
    sortDir: 'asc'
  };
  const studentGrid = {
    filters: { seatNo: '', name: '', className: '' },
    sortKey: 'name',
    sortDir: 'asc'
  };
  const selectedStudents = new Set();

  function pill(text, tone) {
    return '<span class="platform-pill' + (tone ? ' ' + tone : '') + '">' + D.esc(text) + '</span>';
  }

  async function action(name, body) {
    const data = await D.api('/api/workspace/action', Object.assign({ action: name }, body || {}));
    if (data.workspace) {
      P.workspace = data.workspace;
      P.loaded = true;
    }
    return data;
  }

  function taskClassPicker(selected) {
    const classes = P.workspace.classes || [];
    let picked = Array.isArray(selected) ? selected.slice() : (selected ? [selected] : []);
    if (!picked.length && classes[0]) picked = [classes[0].id];
    return classes.map((c) =>
      '<option value="' + D.esc(c.id) + '" data-name="' + D.esc(c.name) + '"' +
      (picked.includes(c.id) ? ' selected' : '') + '>' + D.esc(c.name) +
      ' · ' + Number(c.studentCount || 0) + ' 人</option>').join('');
  }

  function taskFormBody(task, prefill) {
    const t = task || prefill || {};
    const type = t.type === 'exercise' ? 'exercise' : 'composition';
    const polish = (t.polishTypes || [])[0] || '标准润色';
    return '<form class="platform-form" id="taskForm">' +
      '<div class="platform-form-section"><div class="platform-form-section__title">基本设置</div>' +
      '<div class="platform-form-grid">' +
        '<label>任务类型<select id="tfType">' +
          '<option value="composition"' + (type === 'composition' ? ' selected' : '') + '>作文</option>' +
          '<option value="exercise"' + (type === 'exercise' ? ' selected' : '') + '>小练笔</option>' +
        '</select></label>' +
        '<label>发布班级<select id="tfClass" multiple size="4">' + taskClassPicker(t.classId || t.classIds) + '</select></label>' +
      '</div>' +
      '<label>任务标题<input type="text" id="tfTitle" value="' + D.esc(t.title || '') + '" placeholder="请输入作文题目或任务名称"></label>' +
      '</div>' +
      '<div class="platform-form-section" data-task-section="composition"><div class="platform-form-section__title">作文要求</div>' +
      '<div class="platform-form-grid">' +
        '<label>作文题型<select id="tfEssayType">' +
          ['单元作文','命题作文','半命题作文','题目自拟'].map((x) =>
            '<option' + (String(t.taskType || '命题作文') === x ? ' selected' : '') + '>' + x + '</option>').join('') +
        '</select></label>' +
        '<label>分制<select id="tfScale">' +
          ['25分制'].map((x) => '<option' + (String(t.scoreScale || '25分制') === x ? ' selected' : '') + '>' + x + '</option>').join('') +
        '</select></label>' +
        '<label>年级<input id="tfGrade" value="' + D.esc(t.grade || '') + '" placeholder="如 九年级"></label>' +
        '<label>学期<input id="tfTerm" value="' + D.esc(t.term || '') + '" placeholder="如 2026 秋季学期"></label>' +
        '<label>单元<input id="tfUnit" value="' + D.esc(t.unit || '') + '" placeholder="如 Unit 3"></label>' +
        '<label>词数要求<input id="tfWord" value="' + D.esc(t.wordLimit || '') + '" placeholder="如 100 词左右"></label>' +
      '</div>' +
      '<label>题目与材料<textarea id="tfPrompt" placeholder="输入作文题、材料或写作任务">' + D.esc(t.prompt || t.material || '') + '</textarea></label>' +
      '<label>文体与写作要求<textarea id="tfRequirement" placeholder="输入文体、情境、对象等要求">' + D.esc(t.requirement || '') + '</textarea></label>' +
      '<label>评价点与写作要点<textarea id="tfPoints" placeholder="每行一个评价点，漏一项可设置降档">' +
        D.esc((Array.isArray(t.evaluationPoints) ? t.evaluationPoints : (Array.isArray(t.points) ? t.points : [])).join('\n')) +
      '</textarea></label>' +
      '<div class="platform-form-grid">' +
        '<label>来源<select id="tfSource">' +
          ['教师自拟','原题','自选角度','题库'].map((x) =>
            '<option' + (String(t.source || '教师自拟') === x ? ' selected' : '') + '>' + x + '</option>').join('') +
        '</select></label>' +
        '<label>评分标准<select id="tfRubric">' +
          ['苏州中考 25 分制','高考体系评分标准','自定义评分标准'].map((x) =>
            '<option' + (String(t.rubric || '苏州中考 25 分制') === x ? ' selected' : '') + '>' + x + '</option>').join('') +
        '</select></label>' +
        '<label>原文润色<select id="tfPolish">' +
          ['标准润色','质朴简约','文风华丽','不润色'].map((x) =>
            '<option' + (polish === x ? ' selected' : '') + '>' + x + '</option>').join('') +
        '</select></label>' +
        '<label>截止时间<input type="datetime-local" id="tfDue" value="' + D.esc(t.dueAt || '') + '"></label>' +
        '<label>最低分<input id="tfScoreMin" type="number" value="' + D.esc(t.scoreMin === null || t.scoreMin === undefined ? '' : t.scoreMin) + '" placeholder="可选"></label>' +
        '<label>最高分<input id="tfScoreMax" type="number" value="' + D.esc(t.scoreMax === null || t.scoreMax === undefined ? '' : t.scoreMax) + '" placeholder="可选"></label>' +
      '</div>' +
      '<div class="platform-check-row">' +
        '<label class="chk"><input id="tfOptimize" type="checkbox"' + (t.allowOptimizeTitle !== false ? ' checked' : '') + '><span>允许修改题目</span></label>' +
        '<label class="chk"><input id="tfVisible" type="checkbox"' + (t.visibleAfterReview !== false ? ' checked' : '') + '><span>审核后学生可见</span></label>' +
      '</div>' +
      '</div>' +
      '<div class="platform-form-section" data-task-section="exercise"><div class="platform-form-section__title">小练笔内容</div>' +
        '<label>年级与学期<input id="tfExerciseMeta" value="' + D.esc([t.grade, t.term, t.unit].filter(Boolean).join(' · ')) + '" placeholder="如 九年级 · 秋季 · Unit 3"></label>' +
        '<label>练笔说明<textarea id="tfExercisePrompt" placeholder="输入小练笔内容与要求">' + D.esc(t.requirement || t.prompt || '') + '</textarea></label>' +
      '</div>' +
      '</form>';
  }

  function collectTaskForm() {
    const cls = document.getElementById('tfClass');
    const selectedClasses = Array.from(cls.selectedOptions).map(function (option) {
      return { id: option.value, name: option.getAttribute('data-name') || '' };
    });
    const type = document.getElementById('tfType').value;
    const points = document.getElementById('tfPoints').value.split(/\n+/).map((s) => s.trim()).filter(Boolean);
    return {
      type: type,
      taskType: type === 'exercise' ? 'exercise' : document.getElementById('tfEssayType').value,
      classIds: selectedClasses.map(function (item) { return item.id; }),
      classes: selectedClasses,
      title: document.getElementById('tfTitle').value.trim(),
      dueAt: document.getElementById('tfDue').value,
      scoreScale: document.getElementById('tfScale').value,
      scoreMin: document.getElementById('tfScoreMin').value === '' ? null : Number(document.getElementById('tfScoreMin').value),
      scoreMax: document.getElementById('tfScoreMax').value === '' ? null : Number(document.getElementById('tfScoreMax').value),
      grade: document.getElementById('tfGrade').value.trim(),
      term: document.getElementById('tfTerm').value.trim(),
      unit: document.getElementById('tfUnit').value.trim(),
      wordLimit: document.getElementById('tfWord').value.trim(),
      prompt: document.getElementById('tfPrompt').value.trim(),
      requirement: document.getElementById('tfRequirement').value.trim(),
      evaluationPoints: points,
      points: points,
      rubric: document.getElementById('tfRubric').value,
      source: document.getElementById('tfSource').value,
      polishTypes: document.getElementById('tfPolish').value === '不润色' ? [] : [document.getElementById('tfPolish').value],
      allowOptimizeTitle: document.getElementById('tfOptimize').checked,
      visibleAfterReview: document.getElementById('tfVisible').checked,
      exerciseMeta: document.getElementById('tfExerciseMeta').value.trim(),
      exercisePrompt: document.getElementById('tfExercisePrompt').value.trim()
    };
  }

  async function openTaskForm(task, prefill) {
    await D.loadAll();
    if (!(P.workspace.classes || []).length) {
      alert('请先创建班级');
      D.nav('classes');
      return;
    }
    const editing = !!task;
    D.platformModal(editing ? '编辑任务' : '新建任务', taskFormBody(task, prefill),
      '<button class="btn" id="tfSave">' + (editing ? '保存修改' : '创建任务') + '</button>' +
      '<button class="btn ghost" data-platform-close="modal">取消</button>', 'wide');
    const toggleTaskSections = function () {
      const type = document.getElementById('tfType').value;
      document.querySelectorAll('[data-task-section]').forEach(function (section) {
        section.hidden = section.getAttribute('data-task-section') !== type;
      });
    };
    document.getElementById('tfType').addEventListener('change', toggleTaskSections);
    toggleTaskSections();
    if (editing) {
      const classSelect = document.getElementById('tfClass');
      classSelect.multiple = false;
      classSelect.size = 1;
      Array.from(classSelect.options).forEach(function (option) {
        option.selected = option.value === task.classId;
      });
    }
    document.getElementById('tfSave').addEventListener('click', async function () {
      const payload = collectTaskForm();
      if (!payload.title) { alert('请输入任务标题'); return; }
      if (!editing && !payload.classIds.length) { alert('请至少选择一个发布班级'); return; }
      this.disabled = true;
      try {
        if (editing) {
          const item = payload.classes[0] || {};
          await action('task.update', Object.assign({}, payload, {
            id: task.id,
            classId: item.id || task.classId,
            className: item.name || task.className
          }));
        } else if (payload.type === 'exercise') {
          for (const cls of payload.classes) {
            await action('task.create', {
              type: 'exercise',
              taskType: 'exercise',
              classId: cls.id,
              className: cls.name,
              title: payload.title,
              dueAt: payload.dueAt,
              scoreScale: '练习',
              rubric: '小练笔评价',
              grade: payload.exerciseMeta,
              prompt: payload.exercisePrompt,
              requirement: payload.exercisePrompt,
              points: []
            });
          }
        } else {
          for (const cls of payload.classes) {
            await action('task.create', Object.assign({}, payload, {
              classId: cls.id,
              className: cls.name
            }));
          }
        }
        D.closePlatformModal();
        await D.reload();
        renderTasks();
      } catch (err) { alert(err.message); }
      finally { this.disabled = false; }
    });
  }
  window.openTaskForm = openTaskForm;
  window.openTaskFormPrefill = function (prefill) {
    return openTaskForm(null, prefill);
  };

  function renderTaskRow(task) {
    const status = task.reviewState === 'revision' ? ['待修改', 'warn']
      : task.status === 'completed' ? ['已完成', 'ok']
      : task.submissionCount ? ['批改中', 'blue'] : ['进行中', ''];
    return '<div class="platform-row" data-task-id="' + D.esc(task.id) + '">' +
      '<div class="platform-row__main"><b>' + D.esc(task.title) + '</b>' +
        '<span>' + D.esc(task.className || '未指定班级') + ' · ' +
        D.esc(task.type === 'exercise' ? '小练笔' : (task.taskType || '作文')) + ' · ' +
        D.esc(task.scoreScale || (task.type === 'exercise' ? '练习' : '25分制')) + ' · ' +
        (task.dueAt ? '截止 ' + D.fmtDateTime(task.dueAt) : D.fmtDate(task.createdAt)) + '</span></div>' +
      pill(status[0], status[1]) +
      pill('提交 ' + (task.submissionCount || 0), '') +
      pill('复核 ' + (task.reviewedCount || 0), 'ok') +
      '<button class="btn sm ghost" data-task-act="detail">详情</button>' +
      '<button class="btn sm" data-task-act="batch">进入批改</button>' +
      '</div>';
  }

  async function renderTasks() {
    const root = document.getElementById('view-tasks');
    await D.loadAll();
    const allTasks = P.workspace.tasks || [];
    const tasks = allTasks.filter((t) =>
      (P.taskTab === 'exercise' ? t.type === 'exercise' : t.type !== 'exercise') &&
      (!P.taskClassFilter || t.className === P.taskClassFilter));
    const compositionCount = allTasks.filter(function (t) { return t.type !== 'exercise'; }).length;
    const exerciseCount = allTasks.filter(function (t) { return t.type === 'exercise'; }).length;
    const submissionCount = allTasks.reduce(function (n, t) { return n + Number(t.submissionCount || 0); }, 0);
    const reviewedCount = allTasks.reduce(function (n, t) { return n + Number(t.reviewedCount || 0); }, 0);
    root.innerHTML = '<div class="platform-page">' +
      D.pageHead('作业', '<button class="btn" id="taskCreate">＋ ' + (P.taskTab === 'exercise' ? '布置小练笔' : '布置作文') + '</button>') +
      '<section class="platform-metrics platform-metrics--four">' +
        D.stat('作文任务', compositionCount) + D.stat('小练笔', exerciseCount) +
        D.stat('累计提交', submissionCount) + D.stat('已复核', reviewedCount) +
      '</section>' +
      '<div class="platform-tabs"><button data-task-tab="composition" class="' + (P.taskTab === 'composition' ? 'on' : '') + '">作文 <i>' + compositionCount + '</i></button>' +
        '<button data-task-tab="exercise" class="' + (P.taskTab === 'exercise' ? 'on' : '') + '">小练笔 <i>' + exerciseCount + '</i></button>' +
        (P.taskClassFilter ? '<button data-clear-task-class="1">班级：' + D.esc(P.taskClassFilter) + ' ×</button>' : '') + '</div>' +
      '<section class="platform-panel"><div class="platform-list">' +
        (tasks.length ? tasks.map(renderTaskRow).join('') : D.empty('暂无任务，点击右上角开始布置')) +
      '</section></div>';
    document.getElementById('taskCreate').addEventListener('click', function () {
      openTaskForm(null, { type: P.taskTab === 'exercise' ? 'exercise' : 'composition' });
    });
    root.querySelectorAll('[data-task-tab]').forEach((btn) => btn.addEventListener('click', function () {
      P.taskTab = btn.getAttribute('data-task-tab');
      renderTasks();
    }));
    const clearClass = root.querySelector('[data-clear-task-class]');
    if (clearClass) clearClass.addEventListener('click', function () {
      P.taskClassFilter = '';
      renderTasks();
    });
    root.querySelectorAll('[data-task-id]').forEach((row) => row.addEventListener('click', function (ev) {
      const task = tasks.find((t) => t.id === row.getAttribute('data-task-id'));
      if (!task) return;
      const act = ev.target.closest('[data-task-act]');
      if (!act) return;
      if (act.getAttribute('data-task-act') === 'batch' && task.batchId) D.openBatchInWorkbench(task.batchId);
      else openTaskDetail(task);
    }));
  }
  window.renderPlatformTasks = renderTasks;

  async function openTaskDetail(task) {
    activeTaskId = task.id;
    const batch = task.batchId ? await D.getBatchDetail(task.batchId).catch(() => null) : null;
    const workCount = batch ? batch.essays.length : 0;
    const reviewed = batch ? batch.essays.filter((e) => e.reviewed).length : 0;
    const body = '<div class="platform-detail-list">' +
      '<div><span>班级</span><b>' + D.esc(task.className || '—') + '</b></div>' +
      '<div><span>类型 / 分制</span><b>' + D.esc(
        (task.type === 'exercise' ? '小练笔' : (task.taskType || '作文')) + ' · ' +
        (task.scoreScale || (task.type === 'exercise' ? '练习' : '25分制'))
      ) + '</b></div>' +
      '<div><span>提交</span><b>' + workCount + '</b></div>' +
      '<div><span>复核</span><b>' + reviewed + '</b></div>' +
      '<div><span>截止时间</span><b>' + D.esc(task.dueAt ? D.fmtDateTime(task.dueAt) : '未设置') + '</b></div>' +
      '<div><span>题目可见</span><b>' + D.esc(task.visibleAfterReview === false ? '审核后可见' : '发布后可见') + '</b></div>' +
      '<div><span>分数区间</span><b>' + D.esc(
        task.scoreMin === null || task.scoreMin === undefined || task.scoreMax === null || task.scoreMax === undefined
          ? '按评分体系'
          : task.scoreMin + '–' + task.scoreMax
      ) + '</b></div>' +
      '</div>' +
      '<div class="platform-section"><h4>题目与材料</h4><div class="ta">' + D.esc(task.prompt || '暂无') + '</div></div>' +
      '<div class="platform-section"><h4>写作要求</h4><div class="ta">' + D.esc(task.requirement || '暂无') + '</div></div>' +
      '<div class="platform-section"><h4>评价点与写作要点</h4><div class="ta">' +
        D.esc(((task.evaluationPoints || []).length ? task.evaluationPoints : (task.points || [])).join('\n') || '暂无') + '</div></div>' +
      '<div class="platform-detail-list">' +
        '<div><span>评分体系</span><b>' + D.esc(task.rubric || '苏州中考 25 分制') + '</b></div>' +
        '<div><span>原文润色</span><b>' + D.esc((task.polishTypes || []).join(' / ') || '不润色') + '</b></div>' +
        '<div><span>题目来源</span><b>' + D.esc(task.source || '教师自拟') + '</b></div>' +
        '<div><span>题目修改</span><b>' + D.esc(task.allowOptimizeTitle === false ? '不允许' : '允许') + '</b></div>' +
      '</div>';
    D.platformDrawer(task.title, body,
      '<button class="btn" data-task-drawer="ai-upload">AI 批量提交</button>' +
      '<button class="btn ghost" data-task-drawer="barcode-upload">学号条码上传</button>' +
      '<button class="btn ghost" data-task-drawer="manual-upload">按学生上传</button>' +
      '<button class="btn ghost" data-task-drawer="camera-upload">高拍仪采集</button>' +
      '<button class="btn ghost" data-task-drawer="second">二稿提交</button>' +
      '<button class="btn ghost" data-task-drawer="classroom">课堂提交码</button>' +
      '<button class="btn ghost" data-task-drawer="approve">一键通过</button>' +
      '<button class="btn ghost" data-task-drawer="reject">标记待修改</button>' +
      '<button class="btn ghost" data-task-drawer="batch">进入批改</button>' +
      '<button class="btn ghost" data-task-drawer="report">生成报告</button>' +
      '<button class="btn ghost" data-task-drawer="newspaper">生成班级版报</button>' +
      '<button class="btn ghost" data-task-drawer="edit">编辑任务</button>' +
      '<button class="btn ghost" data-task-drawer="export">导出成绩</button>' +
      '<button class="btn ghost" data-task-drawer="delete">删除任务</button>');
    document.querySelector('#platformDrawer').addEventListener('click', async function (ev) {
      const btn = ev.target.closest('[data-task-drawer]');
      if (!btn) return;
      const act = btn.getAttribute('data-task-drawer');
      if (act === 'edit') { D.closePlatformDrawer(); openTaskForm(task); return; }
      if (act === 'batch' && task.batchId) { D.closePlatformDrawer(); D.openBatchInWorkbench(task.batchId); return; }
      if (act === 'barcode-upload') {
        D.closePlatformDrawer();
        if (typeof window.openTaskUpload === 'function') window.openTaskUpload(task, 'barcode');
        return;
      }
      if (act === 'ai-upload') {
        D.closePlatformDrawer();
        if (typeof window.openTaskUpload === 'function') window.openTaskUpload(task, 'ai');
        return;
      }
      if (act === 'manual-upload') {
        D.closePlatformDrawer();
        if (typeof window.openTaskUpload === 'function') window.openTaskUpload(task, 'manual');
        return;
      }
      if (act === 'camera-upload') {
        D.closePlatformDrawer();
        if (typeof window.openCameraCapture === 'function') window.openCameraCapture(task);
        else alert('摄像头采集模块尚未加载');
        return;
      }
      if (act === 'second') {
        D.closePlatformDrawer();
        if (typeof window.openTaskUpload === 'function') window.openTaskUpload(task, 'ai');
        return;
      }
      if (act === 'classroom') {
        const code = String(task.id || '').replace(/[^a-z0-9]/gi, '').slice(-6).toUpperCase();
        D.platformModal('课堂提交码',
          '<div style="text-align:center;padding:20px 0"><div style="font:800 42px var(--num-font);letter-spacing:.18em">' +
          D.esc(code) + '</div><div class="hint">课堂内打开批改记录页，提交码：' + D.esc(code) + '</div></div>',
          '<button class="btn" id="copyClassCode">复制提交码</button><button class="btn ghost" data-platform-close="modal">关闭</button>');
        document.getElementById('copyClassCode').addEventListener('click', async function () {
          try { await navigator.clipboard.writeText(code); this.textContent = '已复制'; } catch (_) { alert(code); }
        });
        return;
      }
      if (act === 'approve') {
        if (!confirm('将本任务全部已有 AI 结果标记为教师已复核？')) return;
        btn.disabled = true;
        try {
          const batch = await D.getBatchDetail(task.batchId);
          for (const essay of batch.essays) {
            const source = essay.review && essay.review.confirmed ? essay.review : essay.ai;
            if (!source) continue;
            await D.api('/api/review', {
              batchId: task.batchId,
              essayId: essay.id,
              review: Object.assign({}, source, { confirmed: true, reviewedAt: new Date().toISOString() })
            });
          }
          P.details.delete(task.batchId);
          await D.reload();
          D.closePlatformDrawer();
          openTaskDetail(P.workspace.tasks.find((t) => t.id === task.id));
        } catch (err) { alert(err.message); }
        finally { btn.disabled = false; }
        return;
      }
      if (act === 'reject') {
        await action('task.update', { id: task.id, reviewState: 'revision' });
        await D.reload();
        D.closePlatformDrawer();
        openTaskDetail(P.workspace.tasks.find((t) => t.id === task.id));
        return;
      }
      if (act === 'export' && task.batchId) {
        window.open('/api/export?id=' + encodeURIComponent(task.batchId), '_blank');
        return;
      }
      if (act === 'delete') {
        if (!confirm('删除任务？')) return;
        await action('task.delete', { id: task.id });
        D.closePlatformDrawer();
        await D.reload();
        renderTasks();
        return;
      }
      if (act === 'report') {
        const data = await action('growth.generate', {
          reportType: 'task',
          taskId: task.id,
          batchId: task.batchId,
          title: task.title,
          classId: task.classId,
          className: task.className,
          semester: new Date().getFullYear() + '学年秋季学期'
        });
        D.closePlatformDrawer();
        await D.reload();
        P.growthReportId = data.report && data.report.id;
        D.nav('growth');
        return;
      }
      if (act === 'newspaper') {
        D.closePlatformDrawer();
        if (typeof window.openNewspaperForTask === 'function') window.openNewspaperForTask(task);
        else alert('作文报模块尚未加载');
      }
    });
  }

  async function taskReport(task) {
    return action('growth.generate', {
      reportType: 'task',
      taskId: task.id,
      batchId: task.batchId,
      title: task.title,
      classId: task.classId,
      className: task.className,
      semester: new Date().getFullYear() + '学年秋季学期'
    });
  }
  window.taskReport = taskReport;

  function compareGridValues(a, b) {
    const an = Number(a), bn = Number(b);
    if (a !== '' && b !== '' && Number.isFinite(an) && Number.isFinite(bn)) return an - bn;
    return String(a == null ? '' : a).localeCompare(String(b == null ? '' : b), 'zh-CN', {
      numeric: true,
      sensitivity: 'base'
    });
  }

  function filterAndSort(rows, grid, valueOf) {
    const filtered = rows.filter(function (row) {
      return Object.keys(grid.filters).every(function (key) {
        const query = String(grid.filters[key] || '').trim().toLowerCase();
        return !query || String(valueOf(row, key) || '').toLowerCase().includes(query);
      });
    });
    if (!grid.sortKey) return filtered;
    const direction = grid.sortDir === 'desc' ? -1 : 1;
    return filtered.slice().sort(function (a, b) {
      return compareGridValues(valueOf(a, grid.sortKey), valueOf(b, grid.sortKey)) * direction;
    });
  }

  function sortHeader(grid, kind, key, label) {
    const active = grid.sortKey === key;
    return '<th><button type="button" class="grid-sort' + (active ? ' on' : '') + '" data-' + kind +
      '-sort="' + key + '"><span>' + label + '</span><i>' +
      (active ? (grid.sortDir === 'asc' ? '↑' : '↓') : '↕') + '</i></button></th>';
  }

  function filterInput(kind, key, value, placeholder) {
    return '<th><input type="text" class="grid-filter" data-' + kind + '-filter="' + key +
      '" value="' + D.esc(value || '') + '" placeholder="' + D.esc(placeholder || '') + '"></th>';
  }

  function restoreFilterFocus(kind, key) {
    const el = document.querySelector('[data-' + kind + '-filter="' + key + '"]');
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }

  function rememberChange(key, undo, redo) {
    if (window.DianmoHistory && typeof window.DianmoHistory.record === 'function') {
      window.DianmoHistory.record({ key: key, undo: undo, redo: redo });
    }
  }

  function classValue(cls, key) {
    if (key === 'studentCount') return Number(cls.studentCount) || 0;
    return cls[key];
  }

  function studentValue(student, key) {
    return student[key];
  }

  async function applyClassFields(ref, values) {
    const data = await action('class.update', {
      id: ref.id,
      originalName: ref.originalName,
      name: values.name,
      grade: values.grade,
      classNo: values.classNo
    });
    const saved = data.class || {};
    ref.id = saved.id || ref.id;
    ref.originalName = values.name;
    P.activeClassId = ref.id;
    await D.reload();
    await renderClasses();
    return data;
  }

  async function saveClassField(input) {
    const id = input.getAttribute('data-class-id');
    const cls = (P.workspace.classes || []).find(function (item) { return item.id === id; });
    if (!cls) return;
    const row = input.closest('tr[data-class-id]');
    const fieldValue = function (field) {
      const el = row && row.querySelector('[data-class-field="' + field + '"]');
      return el ? el.value.trim() : '';
    };
    const before = {
      name: String(cls.name || '').trim(),
      grade: String(cls.grade || '').trim(),
      classNo: String(cls.classNo || '').trim()
    };
    const next = {
      name: fieldValue('name'),
      grade: fieldValue('grade'),
      classNo: fieldValue('classNo')
    };
    if (!next.name) {
      alert('班级名称不能为空');
      await renderClasses();
      return;
    }
    if (next.name === before.name && next.grade === before.grade && next.classNo === before.classNo) {
      if (window.DianmoHistory) window.DianmoHistory.markSaved(input);
      return;
    }
    const ref = { id: cls.id, originalName: before.name };
    try {
      await applyClassFields(ref, next);
      rememberChange('class:' + ref.id,
        function () { return applyClassFields(ref, before); },
        function () { return applyClassFields(ref, next); });
    } catch (err) {
      alert(err.message);
      await renderClasses();
    }
  }

  async function renderClasses() {
    const root = document.getElementById('view-classes');
    await D.loadAll();
    const classes = P.workspace.classes || [];
    if (!P.activeClassId || !classes.some((c) => c.id === P.activeClassId)) {
      P.activeClassId = classes[0] ? classes[0].id : '';
    }
    const cls = classes.find((c) => c.id === P.activeClassId);
    const visibleClasses = filterAndSort(classes, classGrid, classValue);
    const students = filterAndSort(cls ? D.studentsForClass(cls.name) : [], studentGrid, studentValue);
    root.innerHTML = '<div class="platform-page">' +
      D.pageHead('班级', '<button class="btn" id="classCreate">＋ 创建班级</button>') +
      '<div class="platform-grid">' +
        '<section class="platform-panel"><div class="platform-panel__head"><b>班级列表</b><span class="sp"></span>' +
          '<span class="platform-pill">' + visibleClasses.length + ' / ' + classes.length + '</span></div>' +
          '<div class="tbl-wrap"><table class="platform-edit-table"><thead><tr>' +
            sortHeader(classGrid, 'class', 'name', '班级名称') +
            sortHeader(classGrid, 'class', 'grade', '年级') +
            sortHeader(classGrid, 'class', 'classNo', '班号') +
            sortHeader(classGrid, 'class', 'studentCount', '学生') +
            '<th>作业</th>' +
            '<th>操作</th></tr><tr class="grid-filter-row">' +
            filterInput('class', 'name', classGrid.filters.name, '筛选班级') +
            filterInput('class', 'grade', classGrid.filters.grade, '筛选年级') +
            filterInput('class', 'classNo', classGrid.filters.classNo, '筛选班号') +
            '<th></th><th></th><th></th></tr></thead><tbody>' +
            (visibleClasses.map((item) => '<tr data-class-id="' + D.esc(item.id) + '"' +
              (item.id === P.activeClassId ? ' class="is-active"' : '') + '>' +
              '<td><input class="rin" data-class-field="name" data-class-id="' + D.esc(item.id) +
                '" value="' + D.esc(item.name || '') + '" aria-label="班级名称"></td>' +
              '<td><input class="rin" data-class-field="grade" data-class-id="' + D.esc(item.id) +
                '" value="' + D.esc(item.grade || '') + '" placeholder="年级"></td>' +
              '<td><input class="rin" data-class-field="classNo" data-class-id="' + D.esc(item.id) +
                '" value="' + D.esc(item.classNo || '') + '" placeholder="班号"></td>' +
              '<td><b class="platform-count">' + (item.studentCount || 0) + '</b>' +
                (item.derived ? '<span class="platform-derived">档案</span>' : '') + '</td>' +
              '<td><span class="platform-pill">作文 ' + Number(item.taskCount || 0) +
                ' · 小练笔 ' + Number(item.exerciseCount || 0) + '</span></td>' +
              '<td><div class="platform-inline-actions">' +
                '<button class="btn sm ghost" data-class-action="tasks" data-class-id="' + D.esc(item.id) + '">作业</button>' +
                '<button class="btn sm ghost" data-class-action="models" data-class-id="' + D.esc(item.id) + '">范文</button>' +
                '<button class="btn sm ghost danger" data-class-action="delete" data-class-id="' + D.esc(item.id) + '">删除</button>' +
              '</div></td></tr>').join('') ||
              '<tr><td colspan="6">' + D.empty('没有匹配班级') + '</td></tr>') +
            '</tbody></table></div></section>' +
        '<section class="platform-panel"><div class="platform-panel__head"><b>' + D.esc(cls ? cls.name : '班级详情') + '</b><span class="sp"></span>' +
          (cls ? '<button class="btn sm" data-class-act="add-students">＋ 学生</button>' +
            '<button class="btn sm ghost" data-class-act="import-file">导入 Excel</button>' +
            '<button class="btn sm ghost" data-class-act="template">下载模板</button>' +
            '<button class="btn sm ghost" data-class-act="barcode">生成条码</button>' +
            '<button class="btn sm danger" id="studentsDeleteSelected" disabled>删除选中 <span>0</span></button>' : '') +
          '</div><div class="platform-panel__body">' +
          (cls ? '<div class="tbl-wrap"><table id="platformStudentTable" class="platform-edit-table"><thead><tr>' +
              '<th style="width:30px"><input type="checkbox" id="studentCheckAll" aria-label="全选学生"></th>' +
              sortHeader(studentGrid, 'student', 'seatNo', '学号') +
              sortHeader(studentGrid, 'student', 'name', '姓名') +
              sortHeader(studentGrid, 'student', 'className', '班级') +
              '<th>操作</th></tr><tr class="grid-filter-row">' +
              '<th></th>' +
              filterInput('student', 'seatNo', studentGrid.filters.seatNo, '筛选学号') +
              filterInput('student', 'name', studentGrid.filters.name, '筛选姓名') +
              filterInput('student', 'className', studentGrid.filters.className, '筛选班级') +
              '<th></th></tr></thead><tbody>' +
              (students.map((s) => '<tr data-student-id="' + D.esc(s.id) + '">' +
                '<td><input type="checkbox" class="student-check" data-student-check="' + D.esc(s.id) + '"' +
                  (selectedStudents.has(s.id) ? ' checked' : '') + '></td>' +
                '<td><input class="rin" data-student-field="seatNo" data-student-id="' + D.esc(s.id) + '" value="' + D.esc(s.seatNo || '') + '" placeholder="学号"></td>' +
                '<td><input class="rin" data-student-field="name" data-student-id="' + D.esc(s.id) + '" value="' + D.esc(s.name || '') + '"></td>' +
                '<td><input class="rin" data-student-field="className" data-student-id="' + D.esc(s.id) + '" value="' + D.esc(s.className || '') + '"></td>' +
                '<td><button class="btn sm ghost" data-student-delete="' + D.esc(s.id) + '">删除</button></td></tr>').join('') ||
                '<tr><td colspan="5">' + D.empty('没有匹配学生') + '</td></tr>') +
            '</tbody></table></div>' : D.empty('请选择班级')) +
          '</div></section>' +
      '</div></div>';
    root.querySelectorAll('tr[data-class-id]').forEach((row) => row.addEventListener('click', function (ev) {
      if (ev.target.closest('input,button')) return;
      P.activeClassId = row.getAttribute('data-class-id');
      renderClasses();
    }));
    root.querySelectorAll('[data-class-field]').forEach((input) => {
      input.addEventListener('focus', function () {
        P.activeClassId = input.getAttribute('data-class-id');
        root.querySelectorAll('tr[data-class-id]').forEach((row) => {
          row.classList.toggle('is-active', row.getAttribute('data-class-id') === P.activeClassId);
        });
      });
      input.addEventListener('input', function () {
        if (window.DianmoHistory) window.DianmoHistory.markEditing(input);
      });
      input.addEventListener('change', function () { saveClassField(input); });
    });
    root.querySelectorAll('[data-student-field]').forEach((input) => {
      input.addEventListener('change', () => saveStudentRow(input.getAttribute('data-student-id')));
    });
    root.querySelectorAll('[data-class-sort]').forEach((button) => button.addEventListener('click', function () {
      const key = button.getAttribute('data-class-sort');
      if (classGrid.sortKey === key) classGrid.sortDir = classGrid.sortDir === 'asc' ? 'desc' : 'asc';
      else { classGrid.sortKey = key; classGrid.sortDir = 'asc'; }
      renderClasses();
    }));
    root.querySelectorAll('[data-class-filter]').forEach((input) => input.addEventListener('input', function () {
      const key = input.getAttribute('data-class-filter');
      classGrid.filters[key] = input.value.trim();
      renderClasses().then(function () { restoreFilterFocus('class', key); });
    }));
    root.querySelectorAll('[data-student-sort]').forEach((button) => button.addEventListener('click', function () {
      const key = button.getAttribute('data-student-sort');
      if (studentGrid.sortKey === key) studentGrid.sortDir = studentGrid.sortDir === 'asc' ? 'desc' : 'asc';
      else { studentGrid.sortKey = key; studentGrid.sortDir = 'asc'; }
      renderClasses();
    }));
    root.querySelectorAll('[data-student-filter]').forEach((input) => input.addEventListener('input', function () {
      const key = input.getAttribute('data-student-filter');
      studentGrid.filters[key] = input.value.trim();
      renderClasses().then(function () { restoreFilterFocus('student', key); });
    }));
    root.querySelectorAll('[data-student-delete]').forEach((b) => b.addEventListener('click', async function () {
      if (!confirm('删除该学生档案及其名下作文？此操作不可恢复。')) return;
      try {
        await D.api('/api/student/delete', { id: b.getAttribute('data-student-delete') });
        await D.reload();
        renderClasses();
      } catch (err) { alert(err.message); }
    }));
    root.querySelectorAll('[data-student-check]').forEach(function (checkbox) {
      checkbox.addEventListener('change', function () {
        if (checkbox.checked) selectedStudents.add(checkbox.getAttribute('data-student-check'));
        else selectedStudents.delete(checkbox.getAttribute('data-student-check'));
        updateStudentSelection(students);
      });
    });
    const checkAll = document.getElementById('studentCheckAll');
    if (checkAll) {
      checkAll.checked = students.length > 0 && students.every(function (student) {
        return selectedStudents.has(student.id);
      });
      checkAll.addEventListener('change', function () {
        students.forEach(function (student) {
          if (checkAll.checked) selectedStudents.add(student.id);
          else selectedStudents.delete(student.id);
        });
        renderClasses();
      });
    }
    const deleteSelected = document.getElementById('studentsDeleteSelected');
    if (deleteSelected) {
      deleteSelected.addEventListener('click', async function () {
        const ids = students.map(function (student) { return student.id; }).filter(function (id) {
          return selectedStudents.has(id);
        });
        if (!ids.length) return;
        if (!confirm('删除选中的 ' + ids.length + ' 名学生及其名下作文？此操作不可恢复。')) return;
        this.disabled = true;
        try {
          await D.api('/api/student/delete', { ids: ids });
          ids.forEach(function (id) { selectedStudents.delete(id); });
          await D.reload();
          renderClasses();
        } catch (err) { alert(err.message); }
        finally { this.disabled = false; }
      });
    }
    updateStudentSelection(students);
    root.querySelectorAll('[data-class-action]').forEach((b) => b.addEventListener('click', function () {
      const target = classes.find((item) => item.id === b.getAttribute('data-class-id'));
      if (!target) return;
      const actionName = b.getAttribute('data-class-action');
      P.activeClassId = target.id;
      if (actionName === 'tasks') { P.taskClassFilter = target.name; D.nav('tasks'); }
      else if (actionName === 'models') { D.nav('models'); }
      else if (actionName === 'delete') deleteClassRecord(target, Number(target.studentCount) || 0);
    }));
    root.querySelectorAll('[data-class-act]').forEach((b) => b.addEventListener('click', function () {
      const act = b.getAttribute('data-class-act');
      if (act === 'add-students' && cls) openStudentImport(cls);
      else if (act === 'import-file' && cls) chooseStudentFile(cls);
      else if (act === 'barcode' && cls) openBarcodeModal(cls, D.studentsForClass(cls.name));
      else if (act === 'template' && cls) {
        window.location.href = '/api/student/template.xlsx?className=' + encodeURIComponent(cls.name);
      }
    }));
    document.getElementById('classCreate').addEventListener('click', () => openClassForm());
  }
  window.renderPlatformClasses = renderClasses;

  function updateStudentSelection(students) {
    const ids = new Set((students || []).map(function (student) { return student.id; }));
    Array.from(selectedStudents).forEach(function (id) {
      if (!ids.has(id)) selectedStudents.delete(id);
    });
    const button = document.getElementById('studentsDeleteSelected');
    if (button) {
      const count = Array.from(ids).filter(function (id) { return selectedStudents.has(id); }).length;
      button.disabled = count === 0;
      const label = button.querySelector('span');
      if (label) label.textContent = String(count);
    }
    const checkAll = document.getElementById('studentCheckAll');
    if (checkAll) {
      checkAll.checked = ids.size > 0 && Array.from(ids).every(function (id) {
        return selectedStudents.has(id);
      });
    }
  }

  async function saveStudentRow(id) {
    const current = ((P.archive && P.archive.students) || []).find(function (student) { return student.id === id; });
    if (!current) return;
    const inputs = Array.from(document.querySelectorAll('[data-student-id="' + id + '"][data-student-field]'));
    const next = {};
    inputs.forEach((el) => { next[el.getAttribute('data-student-field')] = el.value.trim(); });
    if (!next.name) {
      alert('姓名不能为空');
      await renderClasses();
      return;
    }
    const before = {
      name: String(current.name || ''),
      className: String(current.className || ''),
      seatNo: String(current.seatNo || '')
    };
    if (before.name === next.name && before.className === next.className && before.seatNo === next.seatNo) {
      inputs.forEach(function (el) { if (window.DianmoHistory) window.DianmoHistory.markSaved(el); });
      return;
    }
    let studentId = id;
    async function applyStudent(values) {
      const result = await D.api('/api/student/update', { id: studentId, student: values });
      studentId = result.id || studentId;
      await D.reload();
      await renderClasses();
      return result;
    }
    try {
      await applyStudent(next);
      rememberChange('student:' + studentId,
        function () { return applyStudent(before); },
        function () { return applyStudent(next); });
    } catch (err) {
      alert(err.message);
      await renderClasses();
    }
  }

  function openClassForm(cls) {
    const editing = !!cls && !cls.derived;
    D.platformModal(editing ? '编辑班级' : '创建班级',
      '<form class="platform-form" id="classForm">' +
        '<div class="platform-form-grid"><label>年级<input id="cfGrade" type="text" value="' + D.esc(cls ? cls.grade : '') + '" placeholder="如 九年级"></label>' +
        '<label>班号<input id="cfNo" type="text" value="' + D.esc(cls ? cls.classNo : '') + '" placeholder="如 2"></label></div>' +
        '<label>班级名称<input id="cfName" type="text" value="' + D.esc(cls ? cls.name : '') + '" placeholder="填写年级和班号后自动生成，也可修改"></label>' +
      '</form>',
      '<button class="btn" id="cfSave">' + (editing ? '保存' : '创建') + '</button><button class="btn ghost" data-platform-close="modal">取消</button>');
    const autoClassName = function () {
      const name = document.getElementById('cfName');
      if (editing || name.dataset.touched === '1') return;
      const grade = document.getElementById('cfGrade').value.trim();
      const classNo = document.getElementById('cfNo').value.trim();
      if (!grade || !classNo) return;
      name.value = grade.replace(/年级$/, '') + '(' + classNo + ')班';
    };
    document.getElementById('cfName').addEventListener('input', function () {
      this.dataset.touched = '1';
    });
    document.getElementById('cfGrade').addEventListener('input', autoClassName);
    document.getElementById('cfNo').addEventListener('input', autoClassName);
    document.getElementById('cfSave').addEventListener('click', async function () {
      const payload = {
        id: cls ? cls.id : undefined,
        name: document.getElementById('cfName').value.trim(),
        grade: document.getElementById('cfGrade').value.trim(),
        classNo: document.getElementById('cfNo').value.trim()
      };
      if (!payload.name) return alert('请输入班级名称');
      this.disabled = true;
      try {
        await action(editing ? 'class.update' : 'class.create', payload);
        D.closePlatformModal();
        await D.reload();
        renderClasses();
      } catch (err) { alert(err.message); }
      finally { this.disabled = false; }
    });
  }
  window.openClassForm = openClassForm;

  async function deleteClassRecord(cls, studentCount) {
    const message = cls.derived
      ? '删除班级“' + cls.name + '”？该班 ' + studentCount + ' 名学生及其名下作文会一并删除，此操作不可恢复。'
      : '删除班级“' + cls.name + '”？';
    if (!confirm(message)) return;
    try {
      if (cls.derived) {
        await D.api('/api/class/delete', { className: cls.name, expectedStudents: studentCount });
      } else {
        await action('class.delete', { id: cls.id });
      }
      P.activeClassId = '';
      await D.reload();
      renderClasses();
    } catch (err) { alert(err.message); }
  }

  function openStudentImport(cls) {
    D.platformModal('批量添加学生',
      '<div class="platform-form"><label>学生名单<textarea id="importStudentsText" placeholder="每行一个：1张三 2李四"></textarea></label></div>',
      '<button class="btn" id="importStudentsGo">添加到班级</button><button class="btn ghost" data-platform-close="modal">取消</button>');
    document.getElementById('importStudentsGo').addEventListener('click', async function () {
      const text = document.getElementById('importStudentsText').value.trim();
      if (!text) return alert('请粘贴学生名单');
      this.disabled = true;
      try {
        await D.api('/api/student/batch-create', { className: cls.name, text: text });
        D.closePlatformModal();
        await D.reload();
        renderClasses();
      } catch (err) { alert(err.message); }
      finally { this.disabled = false; }
    });
  }

  function chooseStudentFile(cls) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.csv,.txt,.tsv,.xlsx';
    input.onchange = async function () {
      const file = input.files && input.files[0];
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) {
        alert('导入文件不能超过 5 MB。');
        return;
      }
      if (/\.xls$/i.test(file.name)) {
        alert('旧版 .xls 请先用 Excel 或 WPS 另存为 .xlsx，再重新导入。');
        return;
      }
      if (/\.xlsx$/i.test(file.name)) {
        const dataBase64 = await new Promise(function (resolve, reject) {
          const reader = new FileReader();
          reader.onload = function () { resolve(String(reader.result || '')); };
          reader.onerror = function () { reject(new Error('文件读取失败')); };
          reader.readAsDataURL(file);
        });
        try {
          const result = await D.api('/api/student/import-file', {
            className: cls.name,
            name: file.name,
            dataBase64: dataBase64
          });
          await D.reload();
          await renderClasses();
          alert('已导入：新增 ' + result.added + ' 人，合并 ' + result.merged + ' 人');
        } catch (err) {
          alert(err.message);
        }
        return;
      }
      const text = await file.text();
      const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      if (lines.length > 1 && /姓名/.test(lines[0]) && /学号|序号/.test(lines[0])) lines.shift();
      openStudentImportPrepared(cls, lines.join('\n'));
    };
    input.click();
  }

  function openStudentImportPrepared(cls, text) {
    D.platformModal('导入学生到 ' + cls.name,
      '<div class="platform-form"><label>名单预览<textarea id="importStudentsText">' + D.esc(text) + '</textarea></label></div>',
      '<button class="btn" id="importStudentsGo">确认导入</button><button class="btn ghost" data-platform-close="modal">取消</button>');
    document.getElementById('importStudentsGo').addEventListener('click', async function () {
      this.disabled = true;
      try {
        await D.api('/api/student/batch-create', { className: cls.name, text: document.getElementById('importStudentsText').value.trim() });
        D.closePlatformModal();
        await D.reload();
        renderClasses();
      } catch (err) { alert(err.message); }
      finally { this.disabled = false; }
    });
  }

  async function openBarcodeModal(cls, students) {
    const pages = 1;
    const invalid = students.filter((s) => !s.stu_id && !s.seatNo);
    const valid = students.filter((s) => s.stu_id || s.seatNo);
    const seatCounts = {};
    valid.forEach(function (student) {
      const seat = String(student.seatNo || student.stu_id || '').trim();
      if (seat) seatCounts[seat] = (seatCounts[seat] || 0) + 1;
    });
    const duplicateSeats = Object.keys(seatCounts).filter(function (seat) { return seatCounts[seat] > 1; });
    let preview = '';
    if (window.DianmoBarcode && window.DianmoBarcode.available) {
      const rows = [];
      for (const s of valid) {
        const value = s.seatNo || s.stu_id;
        if (!window.DianmoBarcode.validBarcodeValue(value)) continue;
        try {
          const url = window.DianmoBarcode.encodeCode128(value, 520, 90);
          rows.push('<div class="platform-barcode-card"><img src="' + url + '" alt="条码"><b>' +
            D.esc(s.name || '') + '</b><span>' + D.esc(value) + '</span></div>');
        } catch (_) { /* skip invalid */ }
      }
      preview = rows.slice(0, 12).join('');
    }
    D.platformModal('下载学生条码',
      '<div class="platform-form"><label>每人页数<select id="barcodePages"><option>1 页</option><option>2 页</option><option>3 页</option><option>4 页</option><option>5 页</option></select></label></div>' +
      (invalid.length ? '<div class="note">' + invalid.length + ' 名学生未填写学号，无法生成条码。</div>' : '') +
      (duplicateSeats.length ? '<div class="err">学号重复：' + D.esc(duplicateSeats.join('、')) +
        '。重复条码会把不同学生的作文归到同一人，请先修正学号。</div>' : '') +
      '<div class="platform-barcode-grid">' + (preview || D.empty('没有可生成条码的学生')) + '</div>',
      '<button class="btn" id="barcodePrint" ' + (!valid.length || duplicateSeats.length ? 'disabled' : '') + '>打印 / 保存 PDF</button>' +
      '<button class="btn ghost" data-platform-close="modal">取消</button>');
    const printBtn = document.getElementById('barcodePrint');
    if (printBtn && valid.length) {
      printBtn.addEventListener('click', async function () {
        const pageCount = Number(document.getElementById('barcodePages').value) || 1;
        const cards = [];
        for (const s of valid) {
          const id = s.seatNo || s.stu_id;
          if (!window.DianmoBarcode || !DianmoBarcode.validBarcodeValue(id)) continue;
          for (let page = 1; page <= pageCount; page++) {
            const value = DianmoBarcode.valueForPage(id, page, pageCount);
            try {
              const url = DianmoBarcode.encodeCode128(value, 520, 90);
              cards.push('<div class="platform-barcode-card"><img src="' + url + '"><b>' +
                D.esc(s.name || '') + '</b><span>' + D.esc(value) + '</span></div>');
            } catch (_) { /* skip */ }
          }
        }
        window.PlatformPrint('<div style="padding:0"><div class="platform-barcode-grid">' + cards.join('') + '</div></div>');
      });
    }
  }
  window.openBarcodeModal = openBarcodeModal;
})();
