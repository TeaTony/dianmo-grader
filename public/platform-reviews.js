'use strict';

(function () {
  const D = window.DianmoPlatform;
  const P = D.P;

  const MODES = [
    {
      id: 'single',
      title: '单篇批改',
      kicker: '快速入口',
      desc: '上传 1–4 张作文图片，适合临时批改、抽测和个别辅导。',
      action: '开始单篇上传'
    },
    {
      id: 'ai',
      title: 'AI 自动识别',
      kicker: '批量方式',
      desc: '整班照片一起上传，由模型识别学生信息并按篇归档。',
      action: '进入 AI 批量'
    },
    {
      id: 'barcode',
      title: '学号条码',
      kicker: '批量方式',
      desc: '先打印班级条码，再按学号自动匹配学生与多页作文。',
      action: '进入条码上传'
    },
    {
      id: 'camera',
      title: '高拍仪 / 摄像头',
      kicker: '采集方式',
      desc: '连续拍摄纸面作文，拍完统一确认学生匹配和批改。',
      action: '打开采集'
    }
  ];

  function statusPill(batch) {
    if (!batch.count) return D.pill('待提交', '');
    if (batch.failed) return D.pill('有失败', 'warn');
    if (batch.reviewed >= batch.count) return D.pill('已复核', 'ok');
    if (batch.done > 0) return D.pill('待复核', 'blue');
    return D.pill('待批改', '');
  }

  function latestBatchForTask(task) {
    return (P.state.batches || []).find(function (batch) { return batch.id === task.batchId; }) || null;
  }

  async function startMode(mode) {
    await D.loadAll();
    const tasks = (P.workspace.tasks || []).filter(function (task) {
      return task.type !== 'exercise' && task.batchId;
    });
    if (mode === 'single') {
      if (typeof window.openSingleReview === 'function') window.openSingleReview();
      return;
    }
    if (!tasks.length) {
      alert('请先创建一项作文任务，再提交作文。');
      D.nav('tasks');
      return;
    }
    const options = tasks.map(function (task) {
      return '<option value="' + D.esc(task.id) + '">' +
        D.esc(task.title) + (task.className ? ' · ' + D.esc(task.className) : '') + '</option>';
    }).join('');
    D.platformModal('选择批改任务', '<form class="platform-form"><label>作文任务<select id="reviewTaskPick">' +
      options + '</select></label><div class="platform-review-hint">上传方式：' +
      D.esc(MODES.find(function (m) { return m.id === mode; }).title) + '</div></form>',
      '<button class="btn" id="reviewTaskPickGo">继续</button>' +
      '<button class="btn ghost" data-platform-close="modal">取消</button>');
    document.getElementById('reviewTaskPickGo').addEventListener('click', function () {
      const task = tasks.find(function (item) {
        return item.id === document.getElementById('reviewTaskPick').value;
      });
      D.closePlatformModal();
      if (!task) return;
      if (mode === 'camera' && typeof window.openCameraCapture === 'function') {
        window.openCameraCapture(task);
      } else if (typeof window.openTaskUpload === 'function') {
        window.openTaskUpload(task, mode);
      }
    });
  }

  async function renderReviews() {
    const root = document.getElementById('view-reviews');
    await D.loadAll();
    const batches = (P.state.batches || []).slice().sort(function (a, b) {
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });
    const tasks = P.workspace.tasks || [];
    const submissions = batches.reduce(function (sum, batch) { return sum + Number(batch.count || 0); }, 0);
    const reviewed = batches.reduce(function (sum, batch) { return sum + Number(batch.reviewed || 0); }, 0);
    const pending = batches.reduce(function (sum, batch) {
      return sum + Math.max(0, Number(batch.count || 0) - Number(batch.done || 0));
    }, 0);

    root.innerHTML = '<div class="platform-page">' +
      D.pageHead('批改记录', '<button class="btn" id="reviewSingleTop">＋ 单篇批改</button>' +
        '<button class="btn ghost" id="reviewBatchTop">批量批改</button>') +
      '<section class="platform-review-summary">' +
        D.stat('作文任务', tasks.filter(function (t) { return t.type !== 'exercise'; }).length) +
        D.stat('累计提交', submissions) +
        D.stat('待批 / 失败', pending) +
        D.stat('教师已复核', reviewed) +
      '</section>' +
      '<section class="platform-review-modes">' + MODES.map(function (mode, index) {
        return '<button class="platform-review-mode" data-review-mode="' + mode.id + '">' +
          '<span class="platform-review-mode__index">' + String(index + 1).padStart(2, '0') + '</span>' +
          '<span class="platform-review-mode__kicker">' + D.esc(mode.kicker) + '</span>' +
          '<b>' + D.esc(mode.title) + '</b><p>' + D.esc(mode.desc) + '</p>' +
          '<span class="platform-review-mode__action">' + D.esc(mode.action) + ' →</span></button>';
      }).join('') + '</section>' +
      '<section class="platform-panel"><div class="platform-panel__head"><b>历史批改</b>' +
        '<span class="sp"></span><span class="platform-pill">' + batches.length + ' 个批次</span></div>' +
        '<div class="tbl-wrap"><table class="platform-review-table"><thead><tr>' +
          '<th>作文任务</th><th>班级</th><th>提交</th><th>AI 初评</th><th>已复核</th><th>状态</th><th></th>' +
        '</tr></thead><tbody>' + (batches.length ? batches.map(function (batch) {
          return '<tr data-review-batch="' + D.esc(batch.id) + '">' +
            '<td><b>' + D.esc(batch.title) + '</b><span>' + D.fmtDate(batch.createdAt) + '</span></td>' +
            '<td>' + D.esc(batch.displayClass || batch.className || '—') + '</td>' +
            '<td>' + Number(batch.count || 0) + '</td>' +
            '<td>' + Number(batch.done || 0) + '</td>' +
            '<td>' + Number(batch.reviewed || 0) + '</td>' +
            '<td>' + statusPill(batch) + '</td>' +
            '<td><button class="btn sm" data-review-open="' + D.esc(batch.id) + '">打开批改</button></td>' +
          '</tr>';
        }).join('') : '<tr><td colspan="7">' + D.empty('还没有批改记录') + '</td></tr>') +
        '</tbody></table></div></section></div>';

    root.querySelectorAll('[data-review-mode]').forEach(function (button) {
      button.addEventListener('click', function () {
        startMode(button.getAttribute('data-review-mode'));
      });
    });
    root.querySelectorAll('[data-review-open]').forEach(function (button) {
      button.addEventListener('click', function (event) {
        event.stopPropagation();
        D.openBatchInWorkbench(button.getAttribute('data-review-open'));
      });
    });
    root.querySelectorAll('[data-review-batch]').forEach(function (row) {
      row.addEventListener('click', function (event) {
        if (event.target.closest('button')) return;
        D.openBatchInWorkbench(row.getAttribute('data-review-batch'));
      });
    });
    document.getElementById('reviewSingleTop').addEventListener('click', function () { startMode('single'); });
    document.getElementById('reviewBatchTop').addEventListener('click', function () {
      const task = tasks.find(function (item) { return item.type !== 'exercise' && item.batchId; });
      if (!task) {
        alert('请先创建作文任务。');
        D.nav('tasks');
        return;
      }
      if (typeof window.openTaskUpload === 'function') window.openTaskUpload(task, 'ai');
    });
  }

  function openLectureMode(essayId) {
    const batch = S.current;
    const essay = batch && batch.essays.find(function (item) { return item.id === essayId; });
    if (!batch || !essay) return;
    const result = essay.review && essay.review.confirmed ? essay.review : essay.ai;
    if (!result) return alert('这篇作文还没有可讲评的批改结果');
    const sections = [
      {
        id: 'overview',
        title: '审题与要点',
        body: '<div class="platform-detail-list">' +
          '<div><span>得分</span><b>' + result.score + ' / 25</b></div>' +
          '<div><span>档次</span><b>' + D.esc(result.tier || '—') + '</b></div>' +
          '<div><span>词数</span><b>' + D.esc(result.wordCount || '—') + '</b></div>' +
          '<div><span>复核状态</span><b>' + (essay.reviewed ? '教师已复核' : 'AI 初评') + '</b></div>' +
          '</div><div class="platform-section"><h4>写作要点</h4><ul>' +
          ((result.pointsDetail || []).map(function (point) {
            return '<li>' + (point.covered ? '✓ ' : '✗ ') + D.esc(point.point) +
              (point.note ? ' — ' + D.esc(point.note) : '') + '</li>';
          }).join('') || '<li>暂无要点核对</li>') + '</ul></div>'
      },
      {
        id: 'language',
        title: '语言纠错',
        body: '<div class="platform-section"><h4>逐句纠错</h4><ul>' +
          ((result.errors || []).map(function (error) {
            return '<li><b>' + D.esc(error.text || '') + '</b>' +
              (error.fix ? ' → <b>' + D.esc(error.fix) + '</b>' : '') +
              (error.type ? '　[' + D.esc(error.type) + ']' : '') + '</li>';
          }).join('') || '<li>暂无逐句错误</li>') + '</ul></div>' +
          '<div class="platform-section"><h4>核心问题</h4><ul>' +
          ((result.problems || []).map(function (text) { return '<li>' + D.esc(text) + '</li>'; }).join('') || '<li>暂无</li>') +
          '</ul></div>'
      },
      {
        id: 'upgrade',
        title: '升格与范文',
        body: '<div class="platform-section"><h4>改进建议</h4><ul>' +
          ((result.suggestions || []).map(function (text) { return '<li>' + D.esc(text) + '</li>'; }).join('') || '<li>暂无</li>') +
          '</ul></div><div class="platform-section"><h4>适配范文</h4><div class="ta">' +
          D.esc(essay.modelEssayRes && essay.modelEssayRes.text || result.modelEssay || '尚未生成范文') +
          '</div></div>'
      },
      {
        id: 'original',
        title: '学生原文',
        body: '<div class="platform-section"><h4>识别原文</h4><div class="ta mono">' +
          D.esc(result.transcription || '暂无识别原文') + '</div></div>'
      }
    ];
    let current = 0;
    const render = function () {
      const picker = sections.map(function (section, index) {
        return '<button class="platform-chip' + (index === current ? ' on' : '') +
          '" data-lecture-section="' + index + '">' + D.esc(section.title) + '</button>';
      }).join('');
      const mount = document.getElementById('lectureBody');
      if (mount) mount.innerHTML = '<div class="platform-filter-line">' + picker + '</div>' +
        '<div class="platform-section">' + sections[current].body + '</div>';
      document.querySelectorAll('[data-lecture-section]').forEach(function (button) {
        button.addEventListener('click', function () {
          current = Number(button.getAttribute('data-lecture-section')) || 0;
          render();
        });
      });
    };
    D.platformModal('讲评模式 · ' + (essay.no || '') + ' 号作文',
      '<div class="ta" style="max-height:150px">' + D.esc(result.comment || '暂无评语') + '</div>' +
      '<div id="lectureBody"></div>',
      '<button class="btn ghost" data-platform-close="modal">关闭</button>', 'wide');
    render();
  }

  window.openLectureMode = openLectureMode;

  document.addEventListener('click', function (event) {
    const button = event.target.closest('[data-platform-lecture]');
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    openLectureMode(button.getAttribute('data-platform-lecture'));
  }, true);

  window.renderPlatformReviews = renderReviews;
})();
