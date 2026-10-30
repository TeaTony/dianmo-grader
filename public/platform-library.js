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

  function unique(list) {
    return Array.from(new Set(list.filter((x) => x !== undefined && x !== null && String(x).trim() !== '')
      .map((x) => String(x))));
  }

  function chipGroup(name, values, selected) {
    return '<div class="platform-filter-line"><b>' + name + '</b>' +
      '<button class="platform-chip' + (!selected ? ' on' : '') + '" data-qfilter="' + name + '" data-qvalue="">全部</button>' +
      values.map((v) => '<button class="platform-chip' + (selected === v ? ' on' : '') +
        '" data-qfilter="' + name + '" data-qvalue="' + D.esc(v) + '">' + D.esc(v) + '</button>').join('') +
      '</div>';
  }

  function currentQuestions() {
    const q = P.questionFilters;
    return (P.workspace.questions || []).filter((item) => {
      if (q.year && String(item.year) !== String(q.year)) return false;
      if (q.stage && item.stage !== q.stage) return false;
      if (q.grade && item.grade !== q.grade) return false;
      if (q.type && item.type !== q.type) return false;
      if (q.theme && item.theme !== q.theme) return false;
      if (q.q) {
        const hay = [item.title, item.prompt, item.theme, item.source].join(' ').toLowerCase();
        if (!hay.includes(q.q.toLowerCase())) return false;
      }
      return true;
    }).sort((a, b) => Number(b.year || 0) - Number(a.year || 0));
  }

  async function renderQuestions() {
    const root = document.getElementById('view-questionbank');
    await D.loadAll();
    const qs = P.workspace.questions || [];
    const years = unique(qs.map((q) => q.year)).sort((a, b) => Number(b) - Number(a));
    const stages = unique(qs.map((q) => q.stage));
    const grades = unique(qs.map((q) => q.grade));
    const types = unique(qs.map((q) => q.type));
    const themes = unique(qs.map((q) => q.theme));
    const filtered = currentQuestions();
    root.innerHTML = '<div class="platform-page">' +
      D.pageHead('题库', '<button class="btn" id="questionCreate">＋ 添加题目</button><button class="btn ghost" id="questionImport">导入题目</button>') +
      '<section class="platform-filter-band">' +
        '<div class="platform-search"><input type="text" id="questionSearch" value="' + D.esc(P.questionFilters.q) + '" placeholder="搜索题目内容或标题"></div>' +
        chipGroup('年份', years, P.questionFilters.year) +
        chipGroup('学段', stages, P.questionFilters.stage) +
        chipGroup('年级', grades, P.questionFilters.grade) +
        chipGroup('类型', types, P.questionFilters.type) +
        chipGroup('主题', themes, P.questionFilters.theme) +
      '</section>' +
      '<div class="platform-card-grid">' + (filtered.length ? filtered.map((q) =>
        '<article class="platform-item-card" data-qid="' + D.esc(q.id) + '"><h3>' + D.esc(q.title) + '</h3>' +
          '<div class="platform-actions" style="margin-top:8px">' + D.pill(String(q.year || ''), '') +
          D.pill(q.grade || '', '') + D.pill(q.type || '', 'blue') + D.pill(q.theme || '', '') + '</div>' +
          '<p>' + D.esc(q.prompt || '') + '</p><footer><span class="platform-pill">' + D.esc(q.source || '教师录入') + '</span><span class="sp"></span>' +
          '<button class="btn sm" data-q-act="assign">布置作业</button>' +
          '<button class="btn sm ghost" data-q-act="edit">编辑</button>' +
          '<button class="btn sm ghost" data-q-act="delete">删除</button></footer></article>').join('') : D.empty('没有匹配题目')) + '</div></div>';

    const search = document.getElementById('questionSearch');
    search.addEventListener('input', function () { P.questionFilters.q = this.value.trim(); renderQuestions(); });
    root.querySelectorAll('[data-qfilter]').forEach((btn) => btn.addEventListener('click', function () {
      const key = { '年份': 'year', '学段': 'stage', '年级': 'grade', '类型': 'type', '主题': 'theme' }[btn.getAttribute('data-qfilter')];
      if (!key) return;
      P.questionFilters[key] = btn.getAttribute('data-qvalue') || '';
      renderQuestions();
    }));
    root.querySelectorAll('[data-qid]').forEach((card) => card.addEventListener('click', function (ev) {
      const b = ev.target.closest('[data-q-act]');
      if (!b) return;
      const item = qs.find((q) => q.id === card.getAttribute('data-qid'));
      if (!item) return;
      const act = b.getAttribute('data-q-act');
      if (act === 'assign') assignQuestion(item);
      else if (act === 'edit') openQuestionForm(item);
      else if (act === 'delete') deleteQuestion(item);
    }));
    document.getElementById('questionCreate').addEventListener('click', () => openQuestionForm());
    document.getElementById('questionImport').addEventListener('click', openQuestionImport);
  }
  window.renderPlatformQuestionbank = renderQuestions;

  async function assignQuestion(item) {
    await D.loadAll();
    if (!(P.workspace.classes || []).length) {
      alert('请先创建班级');
      D.nav('classes');
      return;
    }
    window.openTaskFormPrefill({
      taskType: 'composition',
      title: item.title,
      prompt: item.prompt,
      points: item.points || [],
      scoreScale: '100分制'
    });
  }

  function openQuestionForm(item) {
    const editing = !!item;
    const q = item || {};
    const stages = ['小学', '初中', '高中'];
    const types = ['命题作文', '半命题作文', '话题作文', '材料作文'];
    const themes = ['写人', '叙事', '写景', '状物', '想象', '说明', '成长励志', '情感道德', '人格修养', '文化科技'];
    D.platformModal(editing ? '编辑题目' : '添加题目',
      '<form class="platform-form" id="questionForm">' +
        '<div class="platform-form-grid"><label>年份<input type="number" id="qfYear" value="' + D.esc(q.year || new Date().getFullYear()) + '"></label>' +
        '<label>学段<select id="qfStage">' + stages.map((x) => '<option' + (q.stage === x ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></label></div>' +
        '<div class="platform-form-grid"><label>年级<input id="qfGrade" value="' + D.esc(q.grade || '') + '"></label>' +
        '<label>题型<select id="qfType">' + types.map((x) => '<option' + (q.type === x ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></label></div>' +
        '<label>主题<select id="qfTheme">' + themes.map((x) => '<option' + (q.theme === x ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></label>' +
        '<label>标题<input id="qfTitle" value="' + D.esc(q.title || '') + '"></label>' +
        '<label>题目内容<textarea id="qfPrompt">' + D.esc(q.prompt || '') + '</textarea></label>' +
        '<label>核心要点<textarea id="qfPoints" placeholder="每行一个">' + D.esc((q.points || []).join('\n')) + '</textarea></label>' +
      '</form>',
      '<button class="btn" id="qfSave">保存</button><button class="btn ghost" data-platform-close="modal">取消</button>');
    document.getElementById('qfSave').addEventListener('click', async function () {
      const payload = {
        id: item ? item.id : undefined,
        year: Number(document.getElementById('qfYear').value) || new Date().getFullYear(),
        stage: document.getElementById('qfStage').value,
        grade: document.getElementById('qfGrade').value.trim(),
        type: document.getElementById('qfType').value,
        theme: document.getElementById('qfTheme').value,
        title: document.getElementById('qfTitle').value.trim(),
        prompt: document.getElementById('qfPrompt').value.trim(),
        points: document.getElementById('qfPoints').value.split(/\n+/).map((s) => s.trim()).filter(Boolean)
      };
      if (!payload.title) return alert('请输入题目标题');
      this.disabled = true;
      try {
        await action(editing ? 'question.update' : 'question.create', payload);
        D.closePlatformModal();
        await D.reload();
        renderQuestions();
      } catch (err) { alert(err.message); }
      finally { this.disabled = false; }
    });
  }

  async function deleteQuestion(item) {
    if (!confirm('删除这道题？')) return;
    try {
      await action('question.delete', { id: item.id });
      await D.reload();
      renderQuestions();
    } catch (err) { alert(err.message); }
  }

  function openQuestionImport() {
    D.platformModal('导入题目',
      '<div class="platform-form"><label>CSV / TSV 或逐行粘贴<textarea id="questionImportText" placeholder="2025|初中|九年级|命题作文|成长励志|标题|题目内容|要点1;要点2"></textarea></label></div>',
      '<button class="btn" id="questionImportGo">导入</button><button class="btn ghost" data-platform-close="modal">取消</button>');
    document.getElementById('questionImportGo').addEventListener('click', async function () {
      const raw = document.getElementById('questionImportText').value.trim();
      if (!raw) return alert('请粘贴题目内容');
      const items = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
        const p = line.split(/\t|\|/);
        if (p.length < 6) return null;
        return {
          year: Number(p[0]) || new Date().getFullYear(),
          stage: p[1] || '初中',
          grade: p[2] || '',
          type: p[3] || '命题作文',
          theme: p[4] || '',
          title: p[5] || '',
          prompt: p.slice(6).join('|') || '',
          points: (p[7] || '').split(/[;；]/).map((s) => s.trim()).filter(Boolean),
          source: '导入'
        };
      }).filter((x) => x && x.title);
      if (!items.length) return alert('没有解析出题目');
      this.disabled = true;
      try {
        await action('question.import', { items: items });
        D.closePlatformModal();
        await D.reload();
        renderQuestions();
      } catch (err) { alert(err.message); }
      finally { this.disabled = false; }
    });
  }

  function existingModels() {
    const out = [];
    P.details.forEach((batch) => {
      if (!batch || !Array.isArray(batch.essays)) return;
      batch.essays.forEach((e) => {
        const model = (e.modelEssayRes && e.modelEssayRes.text) ||
          (e.review && e.review.confirmed && e.review.modelEssay) ||
          (e.ai && e.ai.modelEssay) || '';
        if (!model) return;
        out.push({
          id: 'derived:' + e.id,
          title: (e.identifier && e.identifier.title) || batch.title || '作文范文',
          grade: (e.identity && e.identity.className) || batch.className || '',
          tags: ['学生作文'],
          author: '已生成范文',
          content: model,
          derived: true
        });
      });
    });
    return out;
  }

  async function ensureModelDetails() {
    const ids = (P.state.batches || []).map((b) => b.id);
    await Promise.all(ids.filter((id) => !P.details.has(id)).map((id) => D.getBatchDetail(id).catch(() => null)));
  }

  async function renderModels() {
    const root = document.getElementById('view-models');
    await D.loadAll();
    await ensureModelDetails();
    const search = String(P.modelQuery || '').trim().toLowerCase();
    const allModels = (P.workspace.models || []).concat(existingModels());
    const models = allModels.filter((m) => !search || [m.title, m.author, (m.tags || []).join(' '), m.grade]
      .join(' ').toLowerCase().includes(search));
    const materials = (P.workspace.materials || []).filter((m) =>
      !search || [m.title, (m.tags || []).join(' '), m.content].join(' ').toLowerCase().includes(search));
    const hot = unique(allModels.flatMap((m) => m.tags || []).concat(materials.flatMap((m) => m.tags || []))).slice(0, 12);
    root.innerHTML = '<div class="platform-page">' +
      D.pageHead('范文', '<button class="btn" id="modelCreate">＋ 添加范文</button><button class="btn ghost" id="materialCreate">＋ 添加素材</button>') +
      '<div class="platform-tabs"><button data-model-tab="models" class="' + (P.modelTab === 'models' ? 'on' : '') + '">范文</button>' +
        '<button data-model-tab="materials" class="' + (P.modelTab === 'materials' ? 'on' : '') + '">写作素材</button></div>' +
      '<section class="platform-filter-band"><div class="platform-search"><input id="modelSearch" value="' + D.esc(P.modelQuery) + '" placeholder="搜索主题、年级、关键词"></div>' +
        '<div class="platform-filter-line"><b>热门</b>' + hot.map((tag) => '<button class="platform-chip" data-model-tag="' + D.esc(tag) + '">' + D.esc(tag) + '</button>').join('') + '</div></section>' +
      '<div class="platform-card-grid">' +
      (P.modelTab === 'models' ? (models.length ? models.map((m) =>
        '<article class="platform-item-card"><h3>' + D.esc(m.title || '未命名范文') + '</h3><p>' +
        D.esc(String(m.content || '').slice(0, 140)) + '</p><footer>' + (m.tags || []).slice(0, 3).map((tag) => D.pill(tag, '')).join('') +
        '<span class="sp"></span><button class="btn sm ghost" data-model-id="' + D.esc(m.id) + '">阅读</button>' +
        (!m.derived ? '<button class="btn sm ghost" data-model-del="' + D.esc(m.id) + '">删除</button>' : '') + '</footer></article>').join('') : D.empty('暂无范文'))
        : (materials.length ? materials.map((m) => '<article class="platform-item-card"><h3>' + D.esc(m.title) + '</h3><p>' +
          D.esc(m.content) + '</p><footer>' + (m.tags || []).map((tag) => D.pill(tag, '')).join('') +
          '<span class="sp"></span><button class="btn sm ghost" data-material-del="' + D.esc(m.id) + '">删除</button></footer></article>').join('') : D.empty('暂无素材'))) +
      '</div></div>';
    document.getElementById('modelSearch').addEventListener('input', function () { P.modelQuery = this.value; renderModels(); });
    root.querySelectorAll('[data-model-tab]').forEach((b) => b.addEventListener('click', function () {
      P.modelTab = b.getAttribute('data-model-tab'); renderModels();
    }));
    root.querySelectorAll('[data-model-tag]').forEach((b) => b.addEventListener('click', function () {
      P.modelQuery = b.getAttribute('data-model-tag'); renderModels();
    }));
    root.querySelectorAll('[data-model-id]').forEach((b) => b.addEventListener('click', function () {
      const m = allModels.find((x) => x.id === b.getAttribute('data-model-id'));
      if (m) D.platformModal(m.title || '范文阅读', '<div class="ta">' + D.esc(m.content) + '</div>', '<button class="btn ghost" data-platform-close="modal">关闭</button>');
    }));
    root.querySelectorAll('[data-model-del]').forEach((b) => b.addEventListener('click', async function () {
      if (!confirm('删除这篇范文？')) return;
      try { await action('model.delete', { id: b.getAttribute('data-model-del') }); await D.reload(); renderModels(); }
      catch (err) { alert(err.message); }
    }));
    root.querySelectorAll('[data-material-del]').forEach((b) => b.addEventListener('click', async function () {
      if (!confirm('删除这条素材？')) return;
      try { await action('material.delete', { id: b.getAttribute('data-material-del') }); await D.reload(); renderModels(); }
      catch (err) { alert(err.message); }
    }));
    document.getElementById('modelCreate').addEventListener('click', openModelForm);
    document.getElementById('materialCreate').addEventListener('click', openMaterialForm);
  }
  window.renderPlatformModels = renderModels;

  function openModelForm() {
    D.platformModal('添加范文',
      '<form class="platform-form" id="modelForm"><div class="platform-form-grid"><label>标题<input id="mfTitle"></label><label>年级<input id="mfGrade" placeholder="如 九年级"></label></div>' +
        '<label>标签<input id="mfTags" placeholder="成长, 叙事"></label><label>正文<textarea id="mfContent" style="min-height:220px"></textarea></label></form>',
      '<button class="btn" id="mfSave">保存</button><button class="btn ghost" data-platform-close="modal">取消</button>');
    document.getElementById('mfSave').addEventListener('click', async function () {
      const payload = { title: document.getElementById('mfTitle').value.trim(), grade: document.getElementById('mfGrade').value.trim(),
        tags: D.safeTags(document.getElementById('mfTags').value), content: document.getElementById('mfContent').value.trim(), author: '教师录入' };
      if (!payload.title || !payload.content) return alert('标题和正文不能为空');
      this.disabled = true;
      try { await action('model.create', payload); D.closePlatformModal(); await D.reload(); renderModels(); }
      catch (err) { alert(err.message); } finally { this.disabled = false; }
    });
  }

  function openMaterialForm() {
    D.platformModal('添加写作素材',
      '<form class="platform-form" id="materialForm"><label>标题<input id="matTitle"></label><label>标签<input id="matTags" placeholder="成长, 校园"></label>' +
        '<label>内容<textarea id="matContent" style="min-height:180px"></textarea></label></form>',
      '<button class="btn" id="matSave">保存</button><button class="btn ghost" data-platform-close="modal">取消</button>');
    document.getElementById('matSave').addEventListener('click', async function () {
      const payload = { title: document.getElementById('matTitle').value.trim(), tags: D.safeTags(document.getElementById('matTags').value),
        content: document.getElementById('matContent').value.trim() };
      if (!payload.title || !payload.content) return alert('标题和内容不能为空');
      this.disabled = true;
      try { await action('material.create', payload); D.closePlatformModal(); await D.reload(); renderModels(); }
      catch (err) { alert(err.message); } finally { this.disabled = false; }
    });
  }
})();
