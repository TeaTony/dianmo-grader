'use strict';

(function () {
  const P = {
    workspace: null,
    state: null,
    archive: null,
    details: new Map(),
    loaded: false,
    taskTab: 'composition',
    activeClassId: '',
    questionFilters: { year: '', stage: '', grade: '', type: '', theme: '', q: '' },
    modelTab: 'models',
    modelQuery: '',
    examId: '',
    taskId: '',
    newspaperId: '',
    loading: null
  };

  const PLATFORM_VIEWS = new Set([
    'home', 'tasks', 'classes', 'questionbank', 'models', 'growth', 'organizations',
    'exams', 'writingideas', 'help', 'newspaper'
  ]);

  function esc(value) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function fmtDate(value) {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function fmtDateTime(value) {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    const p = (n) => String(n).padStart(2, '0');
    return fmtDate(value) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function selectedText(name) {
    const text = String(name || '').trim();
    if (!text) return '';
    return text.split(/\s+/).join('　');
  }

  function uuid(prefix) {
    if (window.crypto && crypto.randomUUID) return (prefix || '') + crypto.randomUUID();
    return (prefix || '') + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  async function api(path, body) {
    const res = await fetch(path, body ? {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    } : undefined);
    const data = await res.json().catch(() => ({ ok: false, error: '返回内容解析失败' }));
    if (!res.ok || data.ok === false) throw new Error(data.error || '请求失败');
    return data;
  }

  async function loadAll(force) {
    if (P.loaded && !force) return P;
    if (P.loading) return P.loading;
    P.loading = Promise.all([
      api('/api/workspace'),
      api('/api/state'),
      api('/api/archive')
    ]).then((rows) => {
      P.workspace = rows[0].workspace;
      P.state = rows[1];
      P.archive = rows[2];
      P.loaded = true;
      P.loading = null;
      return P;
    }).catch((err) => {
      P.loading = null;
      throw err;
    });
    return P.loading;
  }

  async function reload() {
    P.loaded = false;
    P.details.clear();
    return loadAll(true);
  }

  async function getBatchDetail(id) {
    if (!id) return null;
    if (P.details.has(id)) return P.details.get(id);
    return api('/api/batch/get', { id }).then((data) => {
      P.details.set(id, data.batch);
      return data.batch;
    });
  }

  function nav(view) {
    const btn = document.querySelector('.topnav button[data-v="' + view + '"]');
    if (btn) {
      btn.click();
      return;
    }
    showPlatformView(view);
  }

  function showPlatformView(view) {
    document.querySelectorAll('.view').forEach((el) => el.classList.remove('on'));
    const el = document.getElementById('view-' + view);
    if (!el) return;
    el.classList.add('on');
    if (view === 'newspaper') document.getElementById('pageTitle').textContent = '班级作文报';
    renderView(view);
  }

  function platformRoot(view) {
    return document.getElementById('view-' + view);
  }

  function empty(text) {
    return '<div class="platform-empty">' + esc(text) + '</div>';
  }

  function pill(text, tone) {
    return '<span class="platform-pill' + (tone ? ' ' + tone : '') + '">' + esc(text) + '</span>';
  }

  function stat(label, value) {
    return '<div class="platform-metric"><span>' + esc(label) + '</span><b>' + esc(value) + '</b></div>';
  }

  function pageHead(title, actions) {
    return '<header class="platform-hero"><h1>' + esc(title) + '</h1>' +
      '<div class="platform-actions">' + (actions || '') + '</div></header>';
  }

  function platformModal(title, body, footer, className) {
    closePlatformModal();
    const wrap = document.createElement('div');
    wrap.className = 'platform-modal on';
    wrap.id = 'platformModal';
    wrap.innerHTML = '<div class="platform-modal__box ' + esc(className || '') + '" role="dialog" aria-modal="true">' +
      '<div class="platform-modal__head"><b>' + esc(title) + '</b><span class="sp"></span>' +
      '<button class="drawer-close" data-platform-close="modal" aria-label="关闭">×</button></div>' +
      '<div class="platform-modal__body">' + body + '</div>' +
      '<div class="platform-modal__foot">' + (footer || '') + '</div></div>';
    document.body.appendChild(wrap);
    document.body.classList.add('drawer-open');
    wrap.addEventListener('click', (ev) => {
      if (ev.target === wrap || ev.target.closest('[data-platform-close="modal"]')) closePlatformModal();
    });
    return wrap;
  }

  function closePlatformModal() {
    const el = document.getElementById('platformModal');
    if (el) el.remove();
    if (!document.getElementById('platformDrawer')) document.body.classList.remove('drawer-open');
  }

  function platformDrawer(title, body, footer) {
    closePlatformDrawer();
    const wrap = document.createElement('aside');
    wrap.className = 'platform-drawer on';
    wrap.id = 'platformDrawer';
    wrap.innerHTML = '<header class="platform-drawer__head"><b>' + esc(title) + '</b><span class="sp"></span>' +
      '<button class="drawer-close" data-platform-close="drawer" aria-label="关闭">×</button></header>' +
      '<div class="platform-drawer__body">' + body + '</div>' +
      '<footer class="platform-drawer__foot">' + (footer || '') + '</footer>';
    document.body.appendChild(wrap);
    document.body.classList.add('drawer-open');
    wrap.addEventListener('click', (ev) => {
      if (ev.target.closest('[data-platform-close="drawer"]')) closePlatformDrawer();
    });
    return wrap;
  }

  function closePlatformDrawer() {
    const el = document.getElementById('platformDrawer');
    if (el) el.remove();
    if (!document.getElementById('platformModal')) document.body.classList.remove('drawer-open');
  }

  function taskClasses() {
    return P.workspace && P.workspace.classes ? P.workspace.classes : [];
  }

  function studentsForClass(className) {
    return ((P.archive && P.archive.students) || []).filter((s) => norm(s.className) === norm(className));
  }

  function norm(value) {
    return String(value || '').replace(/[\s()（）\[\]【】.、,，]/g, '').toLowerCase();
  }

  function taskStatus(task) {
    if (task.status === 'completed') return ['已完成', 'ok'];
    if (task.submissionCount > 0 && task.reviewedCount >= task.submissionCount) return ['已完成', 'ok'];
    if (task.submissionCount > 0) return ['批改中', 'blue'];
    return ['进行中', ''];
  }

  async function renderHome() {
    const root = platformRoot('home');
    if (!root) return;
    await loadAll();
    const batches = P.state.batches || [];
    const details = await Promise.all(batches.slice(0, 6).map((b) => getBatchDetail(b.id).catch(() => null)));
    const allStudents = (P.archive && P.archive.students) || [];
    const tasks = (P.workspace && P.workspace.tasks) || [];
    const classes = (P.workspace && P.workspace.classes) || (P.archive && P.archive.classes) || [];
    const taskCount = tasks.filter((t) => t.type !== 'exercise').length;
    const exerciseCount = tasks.filter((t) => t.type === 'exercise').length;
    const submissions = batches.reduce((n, b) => n + Number(b.count || 0), 0);
    const reviewed = details.reduce((n, b) => n + (b ? b.essays.filter((e) => e.reviewed).length : 0), 0);
    const quick = [
      ['单篇批改作文', 'single'],
      ['批量批改作文', 'tasks'],
      ['批改记录', 'workbench'],
      ['写作思路', 'writingideas'],
      ['作文题库', 'questionbank'],
      ['作文范文', 'models']
    ];
    const trend = details.filter(Boolean).reverse();
    root.innerHTML = '<div class="platform-page">' +
      pageHead('首页', '<button class="btn" data-platform-act="new-task">＋ 新建作文任务</button>') +
      '<section class="platform-metrics">' +
        stat('班级', classes.length) + stat('学生', allStudents.length) +
        stat('作文任务', taskCount) + stat('小练笔', exerciseCount) +
        stat('提交', submissions) + stat('已复核', reviewed) +
      '</section>' +
      '<section class="platform-quick">' + quick.map((q, i) =>
        '<button data-platform-nav="' + q[1] + '"><i>' + String(i + 1).padStart(2, '0') + '</i>' + q[0] + '</button>'
      ).join('') + '</section>' +
      '<div class="platform-grid">' +
        '<section class="platform-panel"><div class="platform-panel__head"><b>班级作文趋势</b><span class="sp"></span>' +
          '<span class="platform-pill">最近 ' + trend.length + ' 次</span></div><div class="platform-panel__body">' +
          renderTrend(trend) + '</div></section>' +
        '<section class="platform-panel"><div class="platform-panel__head"><b>最近批改</b></div>' +
          '<div class="platform-list">' + (batches.slice(0, 6).map((b) =>
            '<button class="platform-row" style="border:0;background:transparent;text-align:left;cursor:pointer" data-platform-open-batch="' + esc(b.id) + '">' +
              '<div class="platform-row__main"><b>' + esc(b.title) + '</b><span>' + fmtDate(b.createdAt) +
              (b.displayClass ? ' · ' + esc(b.displayClass) : '') + '</span></div>' +
              pill('已批 ' + b.done + '/' + b.count, b.done === b.count && b.count ? 'ok' : 'blue') +
            '</button>').join('') || empty('暂无批改记录')) + '</div></section>' +
      '</div></div>';
  }

  function renderTrend(details) {
    if (!details.length) return empty('暂无趋势数据');
    return '<div class="platform-bars">' + details.map((b) => {
      const rows = b.essays.map((e) => (e.review && e.review.confirmed ? e.review : e.ai))
        .filter((r) => r && r.score !== undefined);
      const avg = rows.length ? Math.round(rows.reduce((n, r) => n + Number(r.score || 0), 0) / rows.length * 10) / 10 : 0;
      const h = Math.max(6, Math.round(avg / 25 * 145));
      return '<div class="bar"><span class="val">' + (rows.length ? avg : '—') + '</span>' +
        '<i class="fill" style="height:' + h + 'px"></i><span class="lab">' + fmtDate(b.createdAt).slice(5) + '</span></div>';
    }).join('') + '</div>';
  }

  async function openBatchInWorkbench(batchId) {
    nav('workbench');
    const select = document.getElementById('batchSelect');
    if (!select) return;
    select.value = batchId;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function safeTags(text) {
    return String(text || '').split(/[,，、\s]+/).map((s) => s.trim()).filter(Boolean);
  }

  function genericError(err) {
    alert(String(err && err.message ? err.message : err));
  }

  window.DianmoPlatform = {
    P, api, esc, fmtDate, fmtDateTime, nav, reload, loadAll, getBatchDetail,
    selectedText, uuid, safeTags, norm, empty, stat, pill, pageHead,
    openBatchInWorkbench, showPlatformView, closePlatformModal, closePlatformDrawer,
    platformModal, platformDrawer, genericError, studentsForClass, taskClasses
  };

  function renderView(view) {
    if (!PLATFORM_VIEWS.has(view)) return;
    const fn = window['renderPlatform' + view.charAt(0).toUpperCase() + view.slice(1)];
    if (typeof fn === 'function') {
      Promise.resolve().then(fn).catch(genericError);
    }
  }

  window.renderPlatformHome = renderHome;

  document.querySelectorAll('.topnav button[data-v]').forEach(function (btn) {
    if (!PLATFORM_VIEWS.has(btn.dataset.v)) return;
    btn.addEventListener('click', function () {
      renderView(btn.dataset.v);
    });
  });

  document.addEventListener('click', function (ev) {
    const navEl = ev.target.closest('[data-platform-nav]');
    if (navEl) {
      const target = navEl.getAttribute('data-platform-nav');
      if (target === 'single') goSingleReview();
      else nav(target);
      return;
    }
    const openBatch = ev.target.closest('[data-platform-open-batch]');
    if (openBatch) {
      openBatchInWorkbench(openBatch.getAttribute('data-platform-open-batch'));
      return;
    }
    if (ev.target.closest('[data-platform-act="new-task"]')) {
      if (typeof window.openTaskForm === 'function') window.openTaskForm();
    }
  });

  function installPrintRoot(html) {
    let root = document.getElementById('platformPrintRoot');
    if (!root) {
      root = document.createElement('div');
      root.id = 'platformPrintRoot';
      root.className = 'platform-print-root';
      document.body.appendChild(root);
    }
    root.innerHTML = html;
    window.print();
  }

  window.PlatformPrint = installPrintRoot;

  function goSingleReview() {
    if (typeof window.openSingleReview === 'function') window.openSingleReview();
    else nav('workbench');
  }

  setTimeout(function () {
    renderHome().catch(function (err) { genericError(err); });
  }, 0);
})();
