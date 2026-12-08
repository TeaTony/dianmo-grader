'use strict';

/* ==================================================================
   状态
   ================================================================== */
const S = {
  presets: [],
  settings: {},
  prompt: '',
  batches: [],
  current: null,
  queue: [],
  grading: false,
  open: new Set(),
  editing: null,
  recordBatch: null,
  recordData: null,
  archive: null,
  archClass: '',
  qThumb: '',
  batchEditId: null,
  stuRecords: [],
  stuDetailId: null,
  undoStack: [],
  redoStack: [],
  dupFull: new Set(),   // 雷同浮层里点开了「对照原文」的那几对
  dupWhole: new Set(),  // 其中又点了「看全文」的那几对（其余只显示片段前后一小段）
  dupYellow: false,     // 黄线（同模板疑似）默认收起，展开过才置 true
  dupDead: false,       // 已标记误报的那一叠默认也收起
  dupScroll: null,      // 浮层上次的滚动位置，点「看全文」重渲染后不跳回顶部
  essayFilter: 'all'    // 作文列表筛选：all / todo / dup / bad
};

/* ==================================================================
   工具
   ================================================================== */
async function api(path, body) {
  const opt = body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : {};
  const res = await fetch(path, opt);
  let j;
  try { j = await res.json(); } catch (e) { j = { ok: false, error: '返回内容解析失败' }; }
  if (!res.ok && !j.error) j.error = 'HTTP ' + res.status;
  return j;
}

/* 文件导出（CSV / Word）：先 fetch 检查，出错时弹提示，而不是让浏览器
   跳到一页裸 JSON；正常时用 Blob 触发下载，文件名沿用服务端给的中文文件名 */
async function downloadApi(path) {
  let res;
  try {
    res = await fetch(path);
  } catch (e) {
    alert('导出失败：无法连接本地服务。');
    return;
  }
  const ct = res.headers.get('Content-Type') || '';
  if (ct.indexOf('application/json') !== -1) {
    let j = null;
    try { j = await res.json(); } catch (e) { /* 内容不是 JSON 时按状态码报 */ }
    alert('导出失败：' + ((j && j.error) || 'HTTP ' + res.status));
    return;
  }
  if (!res.ok) {
    alert('导出失败：HTTP ' + res.status);
    return;
  }
  const blob = await res.blob();
  let name = '导出文件';
  const m = /filename\*=UTF-8''([^;\s]+)/.exec(res.headers.get('Content-Disposition') || '');
  if (m) {
    try { name = decodeURIComponent(m[1]); } catch (e) { /* 文件名解析不了就用默认 */ }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}

const esc = (s) => String(s === undefined || s === null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/* 卡片头/空态用的小图标。用内联 SVG 而不是 emoji：
   emoji 在不同系统上长得不一样，字号行高也不好控，混排进 15px 的圆角块里会歪 */
const ICONS = {
  list: '<path d="M4 6h12M4 10h12M4 14h8"/>',
  chart: '<path d="M4.5 16V9M10 16V4.5M15.5 16v-5"/>',
  table: '<rect x="3.5" y="4" width="13" height="12" rx="2"/><path d="M3.5 8h13M8.5 8v8"/>',
  rows: '<rect x="3.5" y="4" width="13" height="12" rx="2"/><path d="M3.5 8h13M3.5 12h13"/>',
  grid: '<rect x="3.5" y="3.5" width="5.5" height="5.5" rx="1.5"/><rect x="11" y="3.5" width="5.5" height="5.5" rx="1.5"/><rect x="3.5" y="11" width="5.5" height="5.5" rx="1.5"/><rect x="11" y="11" width="5.5" height="5.5" rx="1.5"/>',
  user: '<circle cx="10" cy="7.5" r="3"/><path d="M4.5 16.5c.9-3 3-4.6 5.5-4.6s4.6 1.6 5.5 4.6"/>',
  doc: '<path d="M6 3.5h5l3.5 3.5v9.5h-8.5z"/><path d="M11 3.5V7h3.5"/>',
  box: '<path d="M3.5 6.5l6.5-3 6.5 3v7l-6.5 3-6.5-3z"/><path d="M3.5 6.5l6.5 3 6.5-3M10 9.5v7"/>',
  folder: '<path d="M3.5 6.5a2 2 0 012-2h2.6l1.4 2h5a2 2 0 012 2v5a2 2 0 01-2 2h-9a2 2 0 01-2-2z"/>',
  chev: '<path d="M6.5 8.5l3.5 3.5 3.5-3.5"/>',
  warn: '<path d="M10 3.9l6.3 11.1H3.7z"/><path d="M10 8.3v3.1M10 13.5v.01"/>'
};
/* 图标一律 20×20 视框、1.6 线宽、跟随文字颜色，保证全站视觉一致 */
function icon(name, size) {
  const p = ICONS[name] || '';
  const s = size || 20;
  return '<svg viewBox="0 0 20 20" width="' + s + '" height="' + s +
    '" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + p + '</svg>';
}

function tierClass(score) {
  if (score >= 21) return 'b1';
  if (score >= 16) return 'b2';
  if (score >= 11) return 'b3';
  if (score >= 6) return 'b4';
  return 'b5';
}
function tierOf(score) {
  if (score >= 21) return '一档（优秀）';
  if (score >= 16) return '二档（良好）';
  if (score >= 11) return '三档（合格）';
  if (score >= 6) return '四档（较差）';
  return '五档（极差）';
}
function eff(e) {
  if (e.review && e.review.confirmed) return e.review;
  return e.ai || null;
}
function statusBadge(e) {
  if (e.status === 'pending') return '<span class="badge bg-pend">未批改</span>';
  if (e.status === 'grading') return '<span class="badge bg-run">批改中…</span>';
  if (e.status === 'error') return '<span class="badge bg-err">批改失败</span>';
  if (e.reviewed) return '<span class="badge bg-rev">教师已复核</span>';
  if (isEmptyResult(e.ai)) return '<span class="badge bg-err">疑似空结果</span>';
  return '<span class="badge bg-done">AI 初评</span>';
}

/* 模型偶尔会返回空模板（全 0 分、无任何文本），这不是真实成绩，要当成失败处理 */
function isEmptyResult(r) {
  if (!r) return false;
  const text = String(r.transcription || '') + String(r.comment || '');
  const hasList = (r.problems && r.problems.length) || (r.suggestions && r.suggestions.length) ||
    (r.deductions && r.deductions.length) || (r.pointsDetail && r.pointsDetail.length);
  return !text.trim() && !hasList;
}

/* 需要重新批改：失败、或结果为空且教师尚未复核 */
function needsRegrade(e) {
  if (e.reviewed) return false;
  if (e.status === 'error') return true;
  return e.status === 'done' && isEmptyResult(e.ai);
}

/* 是否有可用的批改结果（既要有结果，又不能是空模板；未批改的 ai 为 null 也要排除） */
function hasResult(e) {
  const r = eff(e);
  return !!(r && !isEmptyResult(r));
}

/* 有效范文：教师复核里改过的优先（老师拍板的为准），其次「生成范文」单独生成的，
   最后批改时一并生成的那份。详情展示、复核表单预填、导出报告都用这一个口径。 */
function modelEssayOf(e) {
  const r = eff(e);
  if (e.reviewed && r && r.modelEssay) return r.modelEssay;
  if (e.modelEssayRes && e.modelEssayRes.text) return e.modelEssayRes.text;
  return (r && r.modelEssay) || '';
}

/* 得分口径：四维之和应当等于总分。模型偶尔先算四维、再把硬性扣分从总分里单独减一次，
   于是报告上出现「内容6＋语言5＋结构1＋书写1＝13，总分却写 12」这种学生一眼能看出的矛盾。
   平台不擅自改分（成绩以教师复核为准），只把差额标出来。 */
const DIM_KEYS = ['content', 'language', 'structure', 'handwriting'];
function dimTotal(r) {
  if (!r || !r.dimensions) return null;
  let sum = 0, has = false;
  DIM_KEYS.forEach(function (k) {
    const v = Number(r.dimensions[k]);
    if (isFinite(v)) { sum += v; has = true; }
  });
  return has ? Math.round(sum * 10) / 10 : null;
}
/* 总分 − 四维合计；等于 0 表示口径自洽 */
function scoreGap(r) {
  const t = dimTotal(r);
  if (t === null || !r || r.score === undefined || r.score === null) return 0;
  return Math.round((Number(r.score) - t) * 10) / 10;
}

function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

/* 表格筛选与排序：每个表独立保存状态，列头点击排序，第二行输入筛选值 */
const GRID = {
  wb: { filters: {}, sortKey: 'no', sortDir: 'asc' },
  roster: { filters: {}, sortKey: 'no', sortDir: 'asc' },
  students: { filters: {}, sortKey: 'name', sortDir: 'asc' },
  unnamed: { filters: {}, sortKey: 'no', sortDir: 'asc' },
  history: { filters: {}, sortKey: 'date', sortDir: 'asc' }
};

function gridState(name) {
  return GRID[name] || (GRID[name] = { filters: {}, sortKey: '', sortDir: 'asc' });
}

function gridCompare(a, b) {
  const an = Number(a), bn = Number(b);
  if (a !== '' && b !== '' && Number.isFinite(an) && Number.isFinite(bn)) return an - bn;
  return String(a === undefined || a === null ? '' : a)
    .localeCompare(String(b === undefined || b === null ? '' : b), 'zh-CN', { numeric: true, sensitivity: 'base' });
}

function gridFilterMatch(value, query) {
  const q = String(query || '').trim().toLowerCase();
  return !q || String(value === undefined || value === null ? '' : value).toLowerCase().includes(q);
}

function applyGrid(items, name, valueOf) {
  const state = gridState(name);
  const filters = Object.keys(state.filters).filter(function (key) {
    return String(state.filters[key] || '').trim();
  });
  let rows = items.filter(function (item) {
    return filters.every(function (key) {
      return gridFilterMatch(valueOf(item, key), state.filters[key]);
    });
  });
  if (state.sortKey) {
    const dir = state.sortDir === 'desc' ? -1 : 1;
    rows = rows.slice().sort(function (a, b) {
      const cmp = gridCompare(valueOf(a, state.sortKey), valueOf(b, state.sortKey));
      return cmp ? cmp * dir : 0;
    });
  }
  return rows;
}

function gridSortHead(name, key, label, width) {
  const state = gridState(name);
  const active = state.sortKey === key;
  const mark = active ? (state.sortDir === 'asc' ? '↑' : '↓') : '↕';
  return '<th' + (width ? ' style="width:' + width + '"' : '') + '>' +
    '<button type="button" class="grid-sort' + (active ? ' on' : '') + '" data-grid-sort="' + name +
    '" data-grid-key="' + key + '"><span>' + label + '</span><i>' + mark + '</i></button></th>';
}

function gridFilterHead(name, key, placeholder, width) {
  const state = gridState(name);
  return '<th' + (width ? ' style="width:' + width + '"' : '') + ' class="grid-filter-cell">' +
    '<input type="text" class="grid-filter" data-grid-filter="' + name + '" data-grid-key="' + key +
    '" value="' + esc(state.filters[key] || '') + '" placeholder="' + esc(placeholder || '') + '"></th>';
}

function essayGridValue(e, b, key) {
  const r = hasResult(e) ? eff(e) : null;
  const idt = e.identity || {};
  if (key === 'no') return e.no;
  if (key === 'name') return idt.name || '';
  if (key === 'className') return idt.className || '';
  if (key === 'seatNo') return idt.seatNo || '';
  if (key === 'score') return r && r.score !== undefined ? r.score : '';
  if (key === 'tier') return r && r.tier ? r.tier : '';
  if (key === 'status') {
    if (e.reviewed) return '已复核';
    if (e.status === 'error') return '批改失败';
    if (e.status === 'grading') return '批改中';
    if (e.status === 'pending') return '未批改';
    return r ? 'AI 初评' : '未批改';
  }
  return '';
}

function applyEssayGrid(items, name, b) {
  return applyGrid(items, name, function (e, key) {
    return essayGridValue(e, b, key);
  });
}

function rerenderGrid(name) {
  if (name === 'wb') renderEssays();
  else if (name === 'roster') renderRoster(S.recordData || S.current);
  else if (name === 'students' || name === 'unnamed') renderStudentList();
  else if (name === 'history' && S.stuDetailId) renderStudentDetail(S.stuDetailId);
}

document.addEventListener('click', function (ev) {
  const btn = ev.target.closest('[data-grid-sort]');
  if (!btn) return;
  const name = btn.getAttribute('data-grid-sort');
  const key = btn.getAttribute('data-grid-key');
  const state = gridState(name);
  if (state.sortKey === key) state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
  else { state.sortKey = key; state.sortDir = 'asc'; }
  rerenderGrid(name);
});

document.addEventListener('change', function (ev) {
  const el = ev.target.closest('[data-grid-filter]');
  if (!el) return;
  const name = el.getAttribute('data-grid-filter');
  const key = el.getAttribute('data-grid-key');
  gridState(name).filters[key] = el.value.trim();
  rerenderGrid(name);
  const next = document.querySelector('[data-grid-filter="' + name + '"][data-grid-key="' + key + '"]');
  if (next) { next.focus(); next.setSelectionRange(next.value.length, next.value.length); }
});

document.addEventListener('keydown', function (ev) {
  const el = ev.target.closest('[data-grid-filter]');
  if (!el || ev.key !== 'Enter') return;
  ev.preventDefault();
  el.blur();
});

let noticeTimer = 0;
function showAppNotice(text) {
  const el = document.getElementById('appNotice');
  if (!el) return;
  el.textContent = text;
  el.classList.add('on');
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(function () { el.classList.remove('on'); }, 1400);
}

function recordHistory(entry) {
  const now = Date.now();
  const top = S.undoStack[S.undoStack.length - 1];
  if (top && entry.key && top.key === entry.key && now - top.at < 3000) {
    top.redo = entry.redo;
    top.at = now;
  } else {
    S.undoStack.push(Object.assign({ at: now }, entry));
    if (S.undoStack.length > 100) S.undoStack.shift();
  }
  S.redoStack = [];
  showAppNotice('已自动保存');
}

function isEditableTarget(el) {
  return !!(el && el.closest && el.closest('input, textarea, select, [contenteditable="true"]'));
}

async function replayHistory(direction) {
  const from = direction === 'undo' ? S.undoStack : S.redoStack;
  const to = direction === 'undo' ? S.redoStack : S.undoStack;
  const entry = from.pop();
  if (!entry) {
    showAppNotice(direction === 'undo' ? '没有可撤回的修改' : '没有可恢复的修改');
    return;
  }
  try {
    await (direction === 'undo' ? entry.undo : entry.redo)();
    to.push(entry);
    showAppNotice(direction === 'undo' ? '已撤回' : '已恢复');
  } catch (err) {
    from.push(entry);
    alert((direction === 'undo' ? '撤回失败：' : '恢复失败：') + (err && err.message ? err.message : err));
  }
}

window.DianmoHistory = {
  record: recordHistory,
  replay: replayHistory,
  markSaved: function (el) {
    if (el && el.dataset) el.dataset.platformUndoReady = '1';
  },
  markEditing: function (el) {
    if (el && el.dataset) delete el.dataset.platformUndoReady;
  }
};

document.addEventListener('keydown', function (ev) {
  if (!(ev.metaKey || ev.ctrlKey) || ev.altKey) return;
  const key = String(ev.key || '').toLowerCase();
  const redo = ev.shiftKey || key === 'y';
  if (key !== 'z' && key !== 'y') return;
  if (isEditableTarget(ev.target) && ev.target.dataset.platformUndoReady !== '1') return;
  ev.preventDefault();
  replayHistory(redo ? 'redo' : 'undo');
});

/* 图片压缩：降低传输体积，同时保留足够手写辨识度 */
function compress(file, maxSide, quality) {
  maxSide = maxSide || 1800;
  quality = quality || 0.85;
  return new Promise((resolve, reject) => {
    if (!/^image\//.test(file.type)) { reject(new Error('不是图片文件')); return; }
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = function () {
      let w = img.naturalWidth, h = img.naturalHeight;
      const scale = Math.min(1, maxSide / Math.max(w, h));
      w = Math.round(w * scale); h = Math.round(h * scale);
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      resolve({ dataUrl: c.toDataURL('image/jpeg', quality), w: w, h: h });
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      // HEIC 是 iPhone 默认拍照格式，Chrome 等浏览器解不开，单独说明白怎么办
      reject(new Error(/^image\/hei[cf]/i.test(file.type)
        ? '这是 HEIC 格式（iPhone 默认拍照格式），当前浏览器读不了。请在手机上把照片「转为 JPG」或截图后再上传'
        : '图片读取失败'));
    };
    img.src = url;
  });
}

/* 卷首放大图：把「卷首横条 + 左右两条竖边」裁出来放大拼成一张图，随照片一起上传。

   为什么要多这一张：手写的「九(2) 同学A 24」常常只有小指甲盖大小，
   整页照片（三四千像素）送进模型会被压到一千多，那行小字就糊成一团认不出了。
   模型自己没法「局部放大」，只能我们先把卷首裁出来再送进去 —— 同一趟请求，
   字大了一倍多，手写姓名和考号就认得出来了。
   课堂实拍里姓名几乎都写在卷首（左上角或右上角），左右装订线竖排的放第二、三条。
   拼图失败不影响批改：拿不到就不传，平台的其它识别通道照旧。 */
function identityShot(file) {
  return new Promise(function (resolve) {
    const img = new Image();
    const url = URL.createObjectURL(file);
    const done = function (v) { URL.revokeObjectURL(url); resolve(v || ''); };
    img.onerror = function () { done(''); };
    img.onload = function () {
      try {
        const W = img.naturalWidth, H = img.naturalHeight;
        if (!W || !H) return done('');
        const topH = Math.max(1, Math.round(H * 0.26));    // 卷首条带：标题以上那一段
        const sideW = Math.max(1, Math.round(W * 0.20));   // 左右竖边：装订线常在这里
        const sideH = Math.max(1, Math.round(H * 0.6));    // 竖边只看上半部分，信息都在卷首附近
        const tlW = Math.max(1, Math.round(W * 0.5));      // 左上四分之一：整张答题卡扫描件时，学生信息栏常在左上角
        const tlH = Math.max(1, Math.round(H * 0.5));
        const TARGET_W = 1500;                             // 太宽了模型也会缩，1500 够用又不费钱
        const sTop = Math.min(3, TARGET_W / W);
        const sSide = Math.min(3, TARGET_W / sideH);       // 竖边旋转后是横的，按旋转后的宽度算
        const sTL = Math.min(3, TARGET_W / tlW);           // 左上块放大到 TARGET_W
        const w0 = Math.max(1, Math.round(tlW * sTL)), h0 = Math.max(1, Math.round(tlH * sTL));
        const w1 = Math.max(1, Math.round(W * sTop)), h1 = Math.max(1, Math.round(topH * sTop));
        const w2 = Math.max(1, Math.round(sideH * sSide)), h2 = Math.max(1, Math.round(sideW * sSide));
        const c = document.createElement('canvas');
        c.width = Math.max(w0, w1, w2);
        c.height = h0 + h1 + h2 * 2 + 15;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        // 第 1 条：左上四分之一（整张答题卡扫描件时，学生信息栏常在左上角）
        ctx.drawImage(img, 0, 0, tlW, tlH, 0, 0, w0, h0);
        // 第 2 条：卷首横条
        ctx.drawImage(img, 0, 0, W, topH, 0, h0 + 5, w1, h1);
        // 第 3、4 条：左右竖边，顺时针转 90° 再放，竖排字变成横排更好读
        const drawSide = function (sx, dy) {
          ctx.save();
          ctx.translate(0, dy + h2);
          ctx.rotate(-Math.PI / 2);
          ctx.drawImage(img, sx, 0, sideW, sideH, 0, 0, h2, w2);
          ctx.restore();
        };
        drawSide(0, h0 + h1 + 10);
        drawSide(W - sideW, h0 + h1 + h2 + 15);
        done(c.toDataURL('image/jpeg', 0.85));
      } catch (e) {
        done('');
      }
    };
    img.src = url;
  });
}

/* ==================================================================
   视图切换
   ================================================================== */
function syncPageContext(button) {
  const title = button.getAttribute('data-title') || button.textContent.trim();
  const titleEl = document.getElementById('pageTitle');
  if (titleEl) titleEl.textContent = title;
}

function closeMobileNav() {
  document.body.classList.remove('nav-open');
}

document.querySelectorAll('.topnav button').forEach(function (b) {
  b.addEventListener('click', function () {
    document.querySelectorAll('.topnav button').forEach(function (x) {
      x.classList.remove('on');
      x.removeAttribute('aria-current');
    });
    document.querySelectorAll('.view').forEach((x) => x.classList.remove('on'));
    b.classList.add('on');
    b.setAttribute('aria-current', 'page');
    document.getElementById('view-' + b.dataset.v).classList.add('on');
    syncPageContext(b);
    closeMobileNav();
    if (b.dataset.v === 'records') renderRecords();
    if (b.dataset.v === 'archive') renderArchive();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
});

const appMenuBtn = document.getElementById('appMenuBtn');
const sidebarBackdrop = document.getElementById('sidebarBackdrop');
if (appMenuBtn) appMenuBtn.addEventListener('click', function () {
  document.body.classList.toggle('nav-open');
});
if (sidebarBackdrop) sidebarBackdrop.addEventListener('click', closeMobileNav);

/* 数据文件损坏后从快照自动恢复过 —— 这件事必须让老师知道，不能悄悄发生 */
function notifyRecovery(list) {
  if (!list || !list.length) return;
  try {
    if (sessionStorage.getItem('recoveryNotified') === '1') return;
    sessionStorage.setItem('recoveryNotified', '1');
  } catch (e) { /* 隐私模式下 sessionStorage 不可用，照常提示 */ }
  alert('检测到数据文件损坏，已自动从最近备份恢复：\n\n' +
    list.map(function (x) { return '· ' + x.file + '  ←  ' + x.from; }).join('\n') +
    '\n\n损坏的原文件已留档为 ' +
    list.map(function (x) { return x.corrupt; }).join('、') +
    '（在 data 目录下），可以自行检查。\n请核对最近的批改记录是否完整。');
}

/* ==================================================================
   初始化
   ================================================================== */
async function loadState() {
  const st = await api('/api/state');
  if (!st.ok) { alert('读取数据失败：' + (st.error || '')); return; }
  notifyRecovery(st.recovery);
  S.presets = st.presets || [];
  S.settings = st.settings || {};
  S.prompt = st.prompt || '';
  S.batches = st.batches || [];
  renderStatus();
  renderBatchSelect();
  renderPresets();
  fillSettings();
  document.getElementById('promptBox').value = S.prompt;
  renderBatchList();
  if (S.batches.length) {
    if (!S.current || !S.batches.some((b) => b.id === S.current.id)) {
      await openBatch(S.batches[0].id);
    }
  } else {
    renderWorkbench();
  }
  renderRecords();
}

function renderStatus() {
  const el = document.getElementById('apiStatus');
  if (S.settings.hasKey) {
    el.className = 'dotst ok';
    el.querySelector('span').textContent = '接口已配置 ' + (S.settings.model || '');
  } else {
    el.className = 'dotst no';
    el.querySelector('span').textContent = '未配置接口';
  }
}

/* 批次的展示班级：服务端 /api/state 已算好 displayClass（批次没填班级时
   取这批作文里最多的班级写法）；拿不到 displayClass 的旧对象（如 /api/batch/get
   返回的完整批次）就在本地从 essays 里现算一遍 */
function batchDisplayClass(b) {
  if (b.displayClass) return b.displayClass;
  if (String(b.className || '').trim()) return b.className;
  const vote = {};
  let best = '', bestN = 0;
  (b.essays || []).forEach(function (e) {
    const cls = String(((e.identity || {}).className) || '').trim();
    if (!cls) return;
    vote[cls] = (vote[cls] || 0) + 1;
    if (vote[cls] > bestN) { bestN = vote[cls]; best = cls; }
  });
  return best;
}

function renderBatchSelect() {
  const sel = document.getElementById('batchSelect');
  if (!S.batches.length) {
    sel.innerHTML = '<option value="">（还没有批次，先新建一个）</option>';
    return;
  }
  sel.innerHTML = S.batches.map(function (b) {
    const cls = batchDisplayClass(b);
    return '<option value="' + b.id + '">' + esc(b.title) + (cls ? ' · ' + esc(cls) : '') +
      '（' + b.done + '/' + b.count + '）</option>';
  }).join('');
  if (S.current) sel.value = S.current.id;
}

/* ==================================================================
   批次
   ================================================================== */
async function openBatch(id) {
  const r = await api('/api/batch/get', { id: id });
  if (!r.ok) { alert('打开批次失败：' + (r.error || '未知错误')); return; }
  S.current = r.batch;
  // 换批次时清掉只在本批次内有意义的界面状态：展开行、勾选、未归名勾选
  S.rowOpen = new Set();
  S.ck = new Set();
  S.editing = null;
  // 换批次时把雷同浮层的状态清掉：上一个批次的 key 在新批次里没有意义，
  // 而且浮层不该在切批次时自己弹回来（教师是主动点「雷同检测」才看的）
  S.dupFull = new Set();
  S.dupWhole = new Set();
  S.dupYellow = false;
  S.dupDead = false;
  S.dupScroll = null;
  S.essayFilter = 'all';
  closeDupOverlay(false);
  document.getElementById('batchSelect').value = id;
  renderWorkbench();
}

async function refreshCurrent() {
  if (!S.current) return;
  const r = await api('/api/batch/get', { id: S.current.id });
  if (r.ok) S.current = r.batch;
}

async function refreshSummaries() {
  const st = await api('/api/state');
  if (st.ok) { S.batches = st.batches; renderBatchSelect(); renderBatchList(); }
}

document.getElementById('batchSelect').addEventListener('change', function () {
  if (this.value) openBatch(this.value);
});

/* 新建 / 修改批次共用一个表单：mode = 'new' 或 'edit' */
function openBatchForm(mode) {
  const c = document.getElementById('newBatchCard');
  if (mode === 'edit') {
    if (!S.current) { alert('请先选择一个批次'); return; }
    S.batchEditId = S.current.id;
    document.getElementById('nbCardTitle').textContent = '修改批次信息';
    document.getElementById('nbDot').textContent = '改';
    document.getElementById('nbTitle').value = S.current.title || '';
    document.getElementById('nbClass').value = S.current.className || '';
    document.getElementById('nbWord').value = S.current.wordLimit || '';
    document.getElementById('nbFormat').value = S.current.format || '';
    renderPoints(S.current.points && S.current.points.length ? S.current.points : ['']);
    document.getElementById('btnCreateBatch').textContent = '保存修改';
  } else {
    S.batchEditId = null;
    document.getElementById('nbCardTitle').textContent = '新建批改批次';
    document.getElementById('nbDot').textContent = '新';
    document.getElementById('nbTitle').value = '';
    document.getElementById('nbClass').value = '';
    document.getElementById('nbWord').value = '';
    document.getElementById('nbFormat').value = '';
    renderPoints(['']);
    document.getElementById('btnCreateBatch').textContent = '创建批次';
  }
  c.style.display = 'block';
  document.getElementById('nbTitle').focus();
}
function closeBatchForm() {
  document.getElementById('newBatchCard').style.display = 'none';
  S.batchEditId = null;
}

document.getElementById('btnNewBatch').addEventListener('click', function () {
  const c = document.getElementById('newBatchCard');
  // 再点一次同一个按钮就收起（原来是切换显示，保持这个手感）
  if (c.style.display !== 'none' && S.batchEditId === null) { closeBatchForm(); return; }
  openBatchForm('new');
});
document.getElementById('btnEditBatch').addEventListener('click', function () {
  openBatchForm('edit');
});
document.getElementById('btnCancelBatch').addEventListener('click', closeBatchForm);

/* ---- 核心要点：动态增删，数量不固定 ---- */
function pointRow(value) {
  return '<div class="prow"><input type="text" class="pt-in" value="' + esc(value || '') + '">' +
    '<button class="btn sm ghost del" type="button" data-act="rmpoint">删除</button></div>';
}
function renumberPoints() {
  document.querySelectorAll('#nbPoints .pt-in').forEach(function (el, i) {
    el.placeholder = '要点 ' + (i + 1);
  });
}
function renderPoints(values) {
  const vals = (values && values.length) ? values : [''];
  document.getElementById('nbPoints').innerHTML = vals.map(pointRow).join('');
  renumberPoints();
}
function collectPoints() {
  return Array.prototype.slice.call(document.querySelectorAll('#nbPoints .pt-in'))
    .map(function (el) { return el.value.trim(); })
    .filter(Boolean);
}

document.getElementById('btnAddPoint').addEventListener('click', function () {
  const box = document.getElementById('nbPoints');
  box.insertAdjacentHTML('beforeend', pointRow(''));
  renumberPoints();
  const ins = box.querySelectorAll('.pt-in');
  if (ins.length) ins[ins.length - 1].focus();
});
document.getElementById('nbPoints').addEventListener('click', function (ev) {
  const b = ev.target.closest('[data-act="rmpoint"]');
  if (!b) return;
  const rows = document.querySelectorAll('#nbPoints .prow');
  if (rows.length <= 1) { renderPoints(['']); return; }
  b.closest('.prow').remove();
  renumberPoints();
});
renderPoints([]);

document.getElementById('btnCreateBatch').addEventListener('click', async function () {
  const title = document.getElementById('nbTitle').value.trim();
  if (!title) { alert('请先填写作文题目'); return; }
  const points = collectPoints();
  const className = document.getElementById('nbClass').value.trim();
  const wordLimit = document.getElementById('nbWord').value.trim();
  const format = document.getElementById('nbFormat').value.trim();

  // 修改已有批次
  if (S.batchEditId) {
    const r0 = await api('/api/batch/update', {
      id: S.batchEditId, title: title, className: className, points: points, wordLimit: wordLimit, format: format
    });
    if (!r0.ok) { alert('保存失败：' + r0.error); return; }
    closeBatchForm();
    await refreshSummaries();
    await openBatch(r0.batch.id);
    return;
  }

  const r = await api('/api/batch/create', { title: title, className: className, points: points, wordLimit: wordLimit, format: format });
  if (!r.ok) { alert('创建失败：' + r.error); return; }
  document.getElementById('nbTitle').value = '';
  document.getElementById('nbClass').value = '';
  renderPoints(['']);
  resetQuestionPhoto();
  closeBatchForm();
  await refreshSummaries();
  await openBatch(r.batch.id);
});

document.getElementById('btnDelBatch').addEventListener('click', async function () {
  if (!S.current) { alert('当前没有选中批次'); return; }
  if (!confirm('确定删除批次「' + S.current.title + '」及其全部作文照片和记录？此操作不可恢复。')) return;
  const r = await api('/api/batch/delete', { id: S.current.id });
  warnCleanup(r);
  S.current = null;
  await refreshSummaries();
  if (S.batches.length) await openBatch(S.batches[0].id);
  else renderWorkbench();
});

/* 照片文件没删干净时明确提醒，避免学生信息留在磁盘上 */
function warnCleanup(r) {
  if (r && r.cleanupFailed) {
    alert('记录已删除，但有 ' + r.cleanupFailed + ' 张照片文件未能删除。\n\n请手动打开文件夹清理：\n' + (r.uploadDir || 'data/uploads'));
  }
}

/* ==================================================================
   题目拍照识别
   ================================================================== */
const qDrop = document.getElementById('qDrop');
const qFile = document.getElementById('qFile');

qDrop.addEventListener('click', () => qFile.click());
qDrop.addEventListener('dragover', function (e) { e.preventDefault(); qDrop.classList.add('over'); });
qDrop.addEventListener('dragleave', () => qDrop.classList.remove('over'));
qDrop.addEventListener('drop', function (e) {
  e.preventDefault();
  qDrop.classList.remove('over');
  const f = e.dataTransfer.files && e.dataTransfer.files[0];
  if (f) handleQuestionPhoto(f);
});
qFile.addEventListener('change', function () {
  if (this.files[0]) handleQuestionPhoto(this.files[0]);
  this.value = '';
});

// 支持直接粘贴截图（从 PDF 里截作文题是最快的方式）
document.getElementById('newBatchCard').addEventListener('paste', function (e) {
  const items = (e.clipboardData && e.clipboardData.items) || [];
  for (let i = 0; i < items.length; i++) {
    if (items[i].type && items[i].type.indexOf('image/') === 0) {
      const f = items[i].getAsFile();
      if (f) { handleQuestionPhoto(f); e.preventDefault(); return; }
    }
  }
});

document.getElementById('qClear').addEventListener('click', resetQuestionPhoto);

function resetQuestionPhoto() {
  document.getElementById('qResult').style.display = 'none';
  document.getElementById('qThumb').src = '';
  document.getElementById('qInfo').innerHTML = '';
  S.qThumb = '';
}

document.getElementById('qThumb').addEventListener('click', function () {
  if (!this.src) return;
  document.getElementById('modalImg').src = this.src;
  document.getElementById('modalCap').textContent = '试卷题目照片';
  document.getElementById('modal').classList.add('on');
});

async function handleQuestionPhoto(file) {
  const box = document.getElementById('qResult');
  const info = document.getElementById('qInfo');
  box.style.display = 'flex';
  info.innerHTML = '<span class="spin">正在识别题目…</span>';

  let dataUrl;
  try {
    const c = await compress(file);
    dataUrl = c.dataUrl;
    S.qThumb = dataUrl;
    document.getElementById('qThumb').src = dataUrl;
  } catch (e) {
    info.innerHTML = '<span class="bad">图片读取失败：</span>' + esc(e.message);
    return;
  }

  if (!S.settings.hasKey) {
    info.innerHTML = '<span class="bad">还没有配置 API Key</span>，无法自动识别。' +
      '到「设置」填好 Key 后重试，或直接手动输入题目和要点（不影响后续批改）。';
    return;
  }

  const r = await api('/api/parse-question', { dataUrl: dataUrl });
  if (!r.ok) {
    info.innerHTML = '<span class="bad">识别失败：</span>' + esc(r.error || '未知错误') +
      (r.raw ? '<div class="ta mono" style="margin-top:8px;max-height:110px">' + esc(r.raw) + '</div>' : '') +
      '<div style="margin-top:6px;color:var(--ink3)">可以手动输入题目和要点，不影响后续批改。</div>';
    return;
  }

  const q = r.question || {};
  if (q.title) document.getElementById('nbTitle').value = q.title;
  if (q.wordLimit) document.getElementById('nbWord').value = q.wordLimit;
  if (q.format) document.getElementById('nbFormat').value = q.format;
  const pts = q.points || [];
  renderPoints(pts.length ? pts : ['']);

  let html = '';
  if (q.title) html += '<div><b>题目：</b>' + esc(q.title) + '</div>';
  if (q.titleCn) html += '<div><b>中文题干：</b>' + esc(q.titleCn) + '</div>';
  const meta = [];
  if (q.wordLimit) meta.push('词数 ' + q.wordLimit);
  if (q.format) meta.push('文体 ' + q.format);
  if (meta.length) html += '<div><b>要求：</b>' + esc(meta.join('　·　')) + '</div>';
  if (pts.length) {
    html += '<div><b>识别到 ' + pts.length + ' 个要点：</b><ul>' +
      pts.map((p) => '<li>' + esc(p) + '</li>').join('') + '</ul></div>';
  } else {
    html += '<div class="bad">没有识别出明确的写作要点，请手动填写。</div>';
  }
    if (q.raw) html += '<div style="margin-top:6px;color:var(--ink3)">识别原文：' + esc(String(q.raw).slice(0, 200)) + '</div>';
  html += '<div class="ok" style="margin-top:8px">✓ 已填入下方表单，请核对无误后再创建批次</div>';
  info.innerHTML = html;
}

/* ==================================================================
   工作台渲染
   ================================================================== */
function renderWorkbench() {
  const b = S.current;
  const info = document.getElementById('batchInfo');
  const up = document.getElementById('uploadCard');
  const sub = document.getElementById('curSub');

  if (!b) {
    sub.textContent = '';
    info.innerHTML = '<div class="empty"><div class="ic">' + icon('list', 34) +
      '</div>还没有批改批次</div>';
    up.style.display = 'none';
    document.getElementById('essayList').innerHTML = '';
    document.getElementById('resSub').textContent = '';
    return;
  }

  up.style.display = 'block';
  const done = b.essays.filter((e) => e.status === 'done').length;
  const rev = b.essays.filter((e) => e.reviewed).length;
  const pts = (b.points || []).length
    ? b.points.map((p, i) => (i + 1) + '. ' + esc(p)).join('　')
    : '未填写';
  sub.textContent = '创建于 ' + fmtDate(b.createdAt);
  info.innerHTML = '<div class="batch-summary">' +
    '<b>题目：</b>' + esc(b.title) +
    (b.className ? '　　<b>批次默认班级：</b>' + esc(b.className) : '') +
    '<br><b>核心要点：</b>' + pts +
    '<br><b>进度：</b>已上传 ' + b.essays.length + ' 篇　·　已批改 ' + done + ' 篇　·　教师已复核 ' + rev + ' 篇' +
    (function () {
      // 班级以每篇卷面识别为准，认不出的到登分表一键补
      const blankCls = b.essays.filter((e) => !String((e.identity || {}).className || '').trim()).length;
      return blankCls ? '<br><b>未填班级：</b>' + blankCls + ' 篇' : '';
    })() +
    '</div>';

  renderQueue();
  renderEssays();
}

/* 下一篇作文的编号：当前最大编号 + 1。删过中间篇目后长度会缩回去，
   直接用「篇数 + 1」会和现存作文撞号 */
function nextEssayNo(b) {
  let m = 0;
  (b && b.essays || []).forEach(function (e) { if ((e.no || 0) > m) m = e.no; });
  return m + 1;
}

function renderQueue() {
  const g = document.getElementById('qgrid');
  g.innerHTML = S.queue.map(function (it, i) {
    return '<div class="qitem"><img src="' + it.dataUrl + '" alt="">' +
      '<button class="x" data-qi="' + i + '" aria-label="移除">×</button>' +
      '<div class="cap"><span>' + esc(String(it.name || '').slice(0, 12)) + '</span><span>' + (it.w || '') + 'px</span></div></div>';
  }).join('');
  const n = S.queue.length;
  document.getElementById('btnGrade').disabled = n === 0 || S.grading;
  document.getElementById('btnClearQueue').disabled = n === 0 || S.grading;
  document.getElementById('gradeHint').textContent = n
    ? n + ' 张待批改'
    : '';
}

document.getElementById('qgrid').addEventListener('click', function (ev) {
  const b = ev.target.closest('[data-qi]');
  if (!b) return;
  S.queue.splice(Number(b.dataset.qi), 1);
  renderQueue();
});

/* ---------- 上传 ---------- */
const drop = document.getElementById('drop');
const fileInput = document.getElementById('fileInput');

drop.addEventListener('click', () => fileInput.click());
drop.addEventListener('dragover', function (e) { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', function (e) {
  e.preventDefault();
  drop.classList.remove('over');
  handleFiles(e.dataTransfer.files);
});
fileInput.addEventListener('change', function () {
  handleFiles(this.files);
  this.value = '';
});

async function handleFiles(files) {
  if (!files || !files.length) return;
  if (!S.current) { alert('请先新建或选择一个批次'); return; }
  const arr = Array.from(files);
  const hint = document.getElementById('gradeHint');
  for (let i = 0; i < arr.length; i++) {
    hint.textContent = '正在处理第 ' + (i + 1) + '/' + arr.length + ' 张…';
    try {
      const c = await compress(arr[i]);
      // 顺手把卷首放大图裁好（用原图裁，比压缩后的清楚），批改时一起上传
      const shot = await identityShot(arr[i]);
      S.queue.push({ dataUrl: c.dataUrl, name: arr[i].name, shot: shot, w: c.w, h: c.h });
      renderQueue();
    } catch (e) {
      alert(arr[i].name + '：' + e.message);
    }
  }
  renderQueue();
}

document.getElementById('btnClearQueue').addEventListener('click', function () {
  S.queue = [];
  renderQueue();
});

/* 新建批次表单已打开、但还没点「创建批次」确认，此时不能开始批改 */
function isNewBatchPending() {
  return S.batchEditId === null &&
    document.getElementById('newBatchCard').style.display !== 'none';
}

/* ---------- 批改 ---------- */
document.getElementById('btnGrade').addEventListener('click', async function () {
  if (S.grading || !S.current) return;
  if (isNewBatchPending()) {
    alert('请先点「创建批次」确认作文题目和要点，再上传作文并开始批改。');
    return;
  }
  if (!S.settings.hasKey) {
    if (!confirm('还没有配置 AI 接口，暂时无法自动批改。\n\n是否现在去「设置」填写 API Key？')) return;
    document.querySelector('.topnav button[data-v=settings]').click();
    return;
  }
  const total = S.queue.length;
  if (!total) return;

  S.grading = true;
  const pw = document.getElementById('progWrap'), pt = document.getElementById('progTxt');
  pw.style.display = 'block'; pt.style.display = 'flex';
  renderQueue();

  const items = S.queue.slice();
  S.queue = [];
  renderQueue();

  // 整个循环都发往点击时选定的批次；中途切换/删除批次不会把照片传错地方
  const batchId = S.current.id;
  let aborted = false;
  let okCount = 0, failCount = 0;

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const pct = Math.round((i / total) * 100);
    document.getElementById('progBar').style.width = pct + '%';
    pt.innerHTML = '<span>正在处理第 ' + (i + 1) + ' / ' + total + ' 篇</span><span>' + pct + '%</span>';

    let up;
    try {
      up = await api('/api/upload', { batchId: batchId, name: it.name, dataUrl: it.dataUrl, shot: it.shot });
    } catch (e) {
      failCount++; continue;
    }
    if (!up.ok) {
      if (/批次不存在|已被删除/.test(up.error || '')) { aborted = true; break; }
      failCount++; continue;
    }

    // 教师可能中途切换了批次：只更新还停留在这个批次上的界面
    // 卡片保持收起：批量批改时一屏能看到的篇目更多，要看哪篇点哪篇
    if (S.current && S.current.id === batchId) {
      S.current.essays.push(up.essay);
      renderEssays();
    }

    const g = await api('/api/grade', { batchId: batchId, essayId: up.essay.id });
    if (g.essay && S.current && S.current.id === batchId) {
      const idx = S.current.essays.findIndex((x) => x.id === g.essay.id);
      if (idx > -1) S.current.essays[idx] = g.essay;
    }
    if (g.ok && g.essay && g.essay.status === 'done') okCount++; else failCount++;
    if (!g.ok && /批次不存在|已被删除/.test(g.error || '')) { aborted = true; break; }
    if (S.current && S.current.id === batchId) renderEssays();

    document.getElementById('progBar').style.width = Math.round(((i + 1) / total) * 100) + '%';
  }

  if (aborted) alert('当前批次已被删除，剩余照片没有继续批改。');

  document.getElementById('progBar').style.width = '100%';
  renderWorkbench();
  await refreshSummaries();

  // 设置里开了「批改完成后自动生成范文」：接着把刚批好的这些篇的范文补上。
  // 范文是单独一次请求，失败只影响范文，不会连累已经落库的批改结果。
  // S.grading 一直保持到这一步结束，避免这段时间里再点一次「开始批改」把两段循环叠在一起。
  let essayNote = '';
  if (!aborted && okCount > 0 && S.settings.modelEssay && S.current && S.current.id === batchId) {
    const need = S.current.essays.filter(hasResult).filter(noEssay);
    if (need.length) {
      const er = await makeEssaysFor(need);
      essayNote = '；范文成功 ' + er.okN + ' 篇' + (er.badN ? '，失败 ' + er.badN + ' 篇（可点「生成范文」重试）' : '');
      await refreshCurrent();
      renderEssays();
      renderWorkbench();
    }
  }

  pt.innerHTML = '<span>完成：成功 ' + okCount + ' 篇' + (failCount ? '，失败 ' + failCount + ' 篇' : '') + essayNote + '</span><span>100%</span>';

  S.grading = false;
  renderQueue();
  renderWorkbench();
  setTimeout(function () { pw.style.display = 'none'; pt.style.display = 'none'; }, 4000);
});

/* ---------- 结果卡片 ---------- */
/* 筛选口径：只影响「显示哪些篇目」。批量按钮（重批 / 生成范文 / 导出）
   永远对整批生效，所以按钮旁要写清作用范围，免得教师以为只处理筛出来的那几篇。 */
function essayMatch(e, f, red) {
  if (f === 'todo') return hasResult(e) && !e.reviewed;
  if (f === 'dup') return red.has(e.id);
  if (f === 'bad') return needsRegrade(e);
  return true;
}

function renderEssayTools(b) {
  const box = document.getElementById('essayTools');
  if (!box) return;
  const red = dupRedEssayIds();
  const counts = {
    all: b.essays.length,
    todo: b.essays.filter((e) => hasResult(e) && !e.reviewed).length,
    dup: b.essays.filter((e) => red.has(e.id)).length,
    bad: b.essays.filter(needsRegrade).length
  };
  const h = ['<div class="esstools"><div class="seg">'];
  [['all', '全部'], ['todo', '待复核'], ['dup', '有雷同'], ['bad', '批改失败']].forEach(function (it) {
    h.push('<button data-filter="' + it[0] + '"' + (S.essayFilter === it[0] ? ' class="on"' : '') + '>' +
      it[1] + '<i>' + counts[it[0]] + '</i></button>');
  });
  h.push('</div>');
  box.innerHTML = h.join('');
}

/* 工作台的「一键填写班级」工具行（登分表那份在 index.html 里，是静态的） */
function clsBarHtml(p) {
  return '<div class="clsbar">' +
    '<b>一键填写班级</b>' +
    '<input type="text" id="' + p + 'clsFillInput" list="clsOptions" placeholder="如 九二班">' +
    '<button class="btn sm" id="' + p + 'btnFillClassSelected" disabled>填到勾选的 <span id="' + p + 'clsFillCount">0</span> 篇</button>' +
    '<a href="javascript:void(0)" id="' + p + 'ckBlank" style="font-size:12px">选空白</a>' +
    '<a href="javascript:void(0)" id="' + p + 'ckAll" style="font-size:12px">全选</a>' +
    '<a href="javascript:void(0)" id="' + p + 'ckNone" style="font-size:12px">全不选</a>' +
    '<span class="hint" id="' + p + 'clsFillHint"></span></div>';
}

/* 工作台展开行：成绩明细（rosterDetailInner）+ 范文 + 操作按钮；编辑态换成复核表单 */
function wbDetailRow(e) {
  const r = eff(e);
  const isEdit = S.editing === e.id;
  let inner = '';
  if (isEdit) {
    inner = reviewForm(e, r || {});
  } else if (e.status === 'error') {
    inner = '<div class="err"><b>批改失败：</b>' + esc(e.aiError || '未知错误') + '</div>' +
      (e.aiRaw ? '<div class="blk"><h5>模型返回原文</h5><div class="ta mono">' + esc(e.aiRaw) + '</div></div>' : '');
  } else if (e.status === 'pending') {
    inner = '<div class="note">未批改</div>';
  } else if (e.status === 'grading') {
    inner = '<div class="note">批改中…</div>';
  } else if (isEmptyResult(e.ai)) {
    inner = '<div class="err"><b>批改结果为空，请重新批改。</b></div>';
  } else {
    inner = rosterDetailInner(e, r);
    const meText = modelEssayOf(e);
    if (meText) {
      const me = {
        text: meText,
        notes: (e.modelEssayRes && e.modelEssayRes.notes) || [],
        keyPhrases: (e.modelEssayRes && e.modelEssayRes.keyPhrases) || []
      };
      inner += '<div class="blk"><h5>适配水平优化范文</h5><div class="ta" style="max-height:230px;overflow:auto">' + esc(me.text) + '</div>';
      if (me.notes.length) {
        inner += '<div style="margin-top:9px;font-size:12.5px;color:var(--ink2)"><b>为什么这样改：</b><ul style="margin:4px 0 0;padding-left:17px">' +
          me.notes.map((n) => '<li>' + esc(n) + '</li>').join('') + '</ul></div>';
      }
      if (me.keyPhrases.length) {
        inner += '<div style="margin-top:9px;font-size:12.5px;color:var(--blue)"><b>背下来能加分的好词好句：</b><ul style="margin:4px 0 0;padding-left:17px">' +
          me.keyPhrases.map((k) => '<li>' + esc(k) + '</li>').join('') + '</ul></div>';
      }
      inner += '</div>';
    }
  }
  // 操作按钮（data-act 与原卡片一致，走同一个分发）
  let btns = '<div class="btn-row" style="margin-top:14px">';
  if (isEdit) {
    btns += '<button class="btn ghost" data-act="cancel" data-id="' + e.id + '">关闭</button>' +
      '<button class="btn ghost" data-act="restore" data-id="' + e.id + '">撤回为 AI 原评</button>';
  } else {
    if (e.status === 'done') btns += '<button class="btn" data-act="review" data-id="' + e.id + '">教师复核 / 修改</button>';
    if (e.status === 'done') btns += '<button class="btn ghost" data-platform-lecture="' + e.id + '">讲评模式</button>';
    btns += '<button class="btn ' + (e.status === 'done' ? 'ghost' : 'orange') + '" data-act="one" data-id="' + e.id + '">' +
      (e.status === 'done' ? '重新批改' : '立即批改') + '</button>';
    btns += '<button class="btn ghost" data-act="scanid" data-id="' + e.id + '">识别姓名</button>';
    btns += '<button class="btn ghost" data-act="del" data-id="' + e.id + '">删除</button>';
  }
  btns += '</div>';
  return '<tr class="rdet"><td></td><td colspan="9" ' +
    'style="background:rgba(37,99,235,.05);padding:10px 14px;max-height:520px;overflow:auto">' +
    inner + btns + '</td></tr>';
}

function renderEssays() {
  const box = document.getElementById('essayList');
  const b = S.current;
  const btn = document.getElementById('btnRegrade');
  const tools = document.getElementById('essayTools');
  if (!b || !b.essays.length) {
    if (tools) tools.innerHTML = '';
    box.innerHTML = '<div class="empty"><div class="ic">' + icon('box', 34) +
      '</div>这个批次还没有作文<br>选好照片后点「开始批改」，结果会按编号出现在这里</div>';
    document.getElementById('resSub').textContent = '';
    document.getElementById('btnMakeEssays').style.display = 'none';
    btn.style.display = 'none';
    return;
  }
  const done = b.essays.filter((e) => e.status === 'done' && !isEmptyResult(e.ai)).length;
  const rev = b.essays.filter((e) => e.reviewed).length;
  const bad = b.essays.filter(needsRegrade).length;
  document.getElementById('resSub').textContent = '共 ' + b.essays.length + ' 篇 · 已批改 ' + done + ' · 已复核 ' + rev;
  const db = document.getElementById('btnDup');
  if (db && !db.disabled) db.textContent = dupButtonText(b);
  if (bad) {
    btn.style.display = 'inline-block';
    btn.textContent = '重批未成功的 ' + bad + ' 篇';
  } else {
    btn.style.display = 'none';
  }
  // 范文按钮显示还差多少篇
  const mk = document.getElementById('btnMakeEssays');
  const valid = b.essays.filter(hasResult);
  const miss = valid.filter(noEssay).length;
  if (valid.length && miss) {
    mk.style.display = 'inline-block';
    mk.textContent = '生成范文（还差 ' + miss + ' 篇）';
  } else if (valid.length) {
    mk.style.display = 'inline-block';
    mk.textContent = '范文已齐 ' + valid.length + ' 篇';
  } else {
    mk.style.display = 'none';
  }

  renderEssayTools(b);
  const red = dupRedEssayIds();
  const shown = applyEssayGrid(b.essays.filter((e) => essayMatch(e, S.essayFilter, red)), 'wb', b);
  if (!shown.length) {
    box.innerHTML = '<div class="empty"><div class="ic">' + icon('box', 34) +
      '</div>没有匹配的篇目</div>';
    return;
  }
  // 与登分表同款的表格：勾选 + 一键填写班级 + 点行展开
  const ck = S.ck || (S.ck = new Set());
  const open = S.rowOpen || (S.rowOpen = new Set());
  let html = clsBarHtml('wb') + '<div class="tbl-wrap"><table id="wbTable">' +
    '<thead><tr><th style="width:26px"><input type="checkbox" id="wbckHead"></th>' +
    gridSortHead('wb', 'no', '编号') +
    gridSortHead('wb', 'name', '姓名') +
    gridSortHead('wb', 'className', '班级') +
    gridSortHead('wb', 'seatNo', '考号') +
    gridSortHead('wb', 'score', '得分') +
    gridSortHead('wb', 'tier', '档次') +
    gridSortHead('wb', 'status', '状态') +
    '<th>原卷</th><th style="width:30px"></th></tr>' +
    '<tr class="grid-filter-row"><th></th>' +
    gridFilterHead('wb', 'no', '编号') +
    gridFilterHead('wb', 'name', '姓名') +
    gridFilterHead('wb', 'className', '班级') +
    gridFilterHead('wb', 'seatNo', '考号') +
    gridFilterHead('wb', 'score', '得分') +
    gridFilterHead('wb', 'tier', '档次') +
    gridFilterHead('wb', 'status', '状态') +
    '<th></th><th></th></tr></thead><tbody>';
  shown.forEach(function (e) {
    // 雷同 / 抄袭小角标挂在状态列（原卡片头部 essayMarks 的信息挪到这里）
    let marks = '';
    if (red.has(e.id)) marks += dupBadgeFor(e);
    const pl = plagiarismBadge(e.ai && e.ai.plagiarism);
    if (pl) marks += pl;
    html += essayRowHtml(e, b, marks);
    if (open.has(String(e.id))) html += wbDetailRow(e);
  });
  html += '</tbody></table></div>';
  box.innerHTML = html;
  fillClassBar('wb', b);
  const hc = document.getElementById('wbckHead');
  if (hc) hc.checked = shown.length > 0 && shown.every((e) => ck.has(String(e.id)));
}

/* ==================================================================
   雷同文检测
   算法全在服务端跑（纯本地比对，不调用模型），这里只负责把结果画出来。
   面板里的重合片段用的是「原文里的字符区间」，所以能直接在转录原文上高亮，
   教师看到的还是学生原本的拼写和标点，不是被切碎的关键词。
   ================================================================== */
function dupLabel(x) {
  const nm = String((x && x.name) || '').trim();
  return (x.no) + ' 号' + (nm ? '（' + esc(nm) + '）' : '');
}

/* 把重叠片段画成高亮；不展开全文时，只截片段前后各一段，省得教师翻长文 */
function dupTextHtml(text, spans, full) {
  const t = String(text || '');
  const list = (spans || [])
    .filter((x) => x && x.s >= 0 && x.e > x.s && x.e <= t.length)
    .sort((a, c) => a.s - c.s);
  let from = 0, to = t.length;
  if (!full && list.length) {
    from = Math.max(0, list[0].s - 80);
    to = Math.min(t.length, list[list.length - 1].e + 80);
  }
  const cut = t.slice(from, to);
  const shifted = list.filter((x) => x.s >= from && x.e <= to)
    .map((x) => ({ s: x.s - from, e: x.e - from }));
  let out = '', pos = 0;
  shifted.forEach(function (sp) {
    if (sp.s < pos) return;
    out += esc(cut.slice(pos, sp.s)) + '<mark class="dupmark">' + esc(cut.slice(sp.s, sp.e)) + '</mark>';
    pos = sp.e;
  });
  out += esc(cut.slice(pos));
  return (from > 0 ? '<span class="ellip">…</span>' : '') + out +
    (to < t.length ? '<span class="ellip">…</span>' : '');
}

/* 有红线牵扯的篇目：只算「没被标成误报」的红线对。
   黄线一律不参与，否则一次扫描下来二十多篇里有十几篇都带标记，
   满屏红黄块等于没有信息 —— 教师反而看不出该先看哪一篇。 */
function dupCopyPairs() {
  const ds = S.current && S.current.dupScan;
  return ((ds && ds.pairs) || []).filter((p) => p.level === 'copy' && p.verdict !== 'dismissed');
}
function dupRedEssayIds() {
  const set = new Set();
  dupCopyPairs().forEach(function (p) { set.add(p.a.id); set.add(p.b.id); });
  return set;
}

/* 作文卡片上的小标记：只有红线牵扯的篇目才出现，点它开浮层并定位到这一篇。
   形态和其它小标记一致（浅底 + 描边 + 图形 + 文字），不靠整块红底喊人。 */
function dupBadgeFor(e) {
  const mine = dupCopyPairs().filter((p) => p.a.id === e.id || p.b.id === e.id);
  if (!mine.length) return '';
  const others = [];
  mine.forEach(function (p) {
    const no = p.a.id === e.id ? p.b.no : p.a.no;
    if (others.indexOf(no) === -1) others.push(no);
  });
  return '<span class="badge mini mini-dup" data-dupact="open" data-no="' + e.no + '">' +
    icon('warn', 11) + '雷 ' + mine.length + ' 对</span>';
}

/* 全班复现率：四舍五入到 0% 时「全班 0% 的篇目也这么写」读起来自相矛盾，
   这类数字换成一句话更准 */
function dupPrevalence(v) {
  const n = Math.round((v || 0) * 100);
  return n <= 0 ? '全班只有这一对这么写' : '全班 ' + n + '% 的篇目也这么写';
}
function dupPrevShort(v) {
  const n = Math.round((v || 0) * 100);
  return n <= 0 ? '全班几乎没有别的人写' : '全班 ' + n + '% 的篇目也有';
}

/* 一对子默认只占一行：谁跟谁、几词重合、占短文多少、两张原图缩略图。
   双列高亮原文点「对照原文」才渲染 —— 这是把整块面板从几千像素压到一屏的关键。 */
function dupPairHtml(p) {
  const b = S.current;
  const shown = S.dupFull.has(p.key);
  const whole = S.dupWhole.has(p.key);
  const ea = b.essays.find((x) => x.id === p.a.id);
  const eb = b.essays.find((x) => x.id === p.b.id);
  if (!ea || !eb) return '';
  const frags = p.fragments || [];
  const red = p.level === 'copy';
  const h = [];
  h.push('<div class="duprow ' + (red ? 'lv-copy' : 'lv-tpl') + (shown ? ' open' : '') +
    '" data-a="' + p.a.no + '" data-b="' + p.b.no + '">');
  h.push('<div class="duphead">');
  h.push('<span class="duplv ' + (red ? 'copy' : 'tpl') + '">' + (red ? '红线' : '黄线') + '</span>');
  h.push('<b><a data-dupact="goto" data-no="' + p.a.no + '">' + dupLabel(p.a) + '</a> ↔ ' +
    '<a data-dupact="goto" data-no="' + p.b.no + '">' + dupLabel(p.b) + '</a></b>');
  h.push('<span class="dupmeta">连续重合 ' + p.overlap + ' 词 · 占短文 ' + Math.round(p.cover * 100) +
    '% · ' + dupPrevalence(p.prevalence) + '</span>');
  h.push('<span class="sp"></span>');
  if (p.verdict === 'confirmed') h.push('<span class="badge mini mini-dup">已确认</span>');
  h.push('<img class="dupthumb" src="/uploads/' + esc(ea.file) + '" data-dupact="img" data-file="' + esc(ea.file) + '" alt="' + p.a.no + ' 号原图">');
  h.push('<img class="dupthumb" src="/uploads/' + esc(eb.file) + '" data-dupact="img" data-file="' + esc(eb.file) + '" alt="' + p.b.no + ' 号原图">');
  h.push('<button class="btn sm ghost" data-dupact="full" data-key="' + esc(p.key) + '">' +
    (!shown ? '对照原文' : (whole ? '收起' : '看全文')) + '</button>');
  if (p.verdict === 'confirmed') {
    h.push('<button class="btn sm ghost" data-dupact="clear" data-key="' + esc(p.key) + '">撤销确认</button>');
  } else if (p.verdict !== 'dismissed') {
    h.push('<button class="btn sm ghost" data-dupact="confirm" data-key="' + esc(p.key) + '">确认雷同</button>');
    h.push('<button class="btn sm ghost" data-dupact="dismiss" data-key="' + esc(p.key) + '">标记误报</button>');
  } else {
    h.push('<button class="btn sm ghost" data-dupact="clear" data-key="' + esc(p.key) + '">撤销误报</button>');
  }
  h.push('</div>');

  if (shown) {
    const ta = String(((eff(ea) || {}).transcription) || '');
    const tb = String(((eff(eb) || {}).transcription) || '');
    h.push('<div class="dupbody">');
    h.push('<div class="dupcol"><div class="dupno">' + p.a.no + ' 号</div><div class="duptext' +
      (whole ? ' full' : '') + '">' +
      dupTextHtml(ta, frags.map((f) => ({ s: f.aStart, e: f.aEnd })), whole) + '</div></div>');
    h.push('<div class="dupcol"><div class="dupno">' + p.b.no + ' 号</div><div class="duptext' +
      (whole ? ' full' : '') + '">' +
      dupTextHtml(tb, frags.map((f) => ({ s: f.bStart, e: f.bEnd })), whole) + '</div></div>');
    h.push('</div>');
  }
  h.push('</div>');
  return h.join('');
}
/* 雷同结果整块搬进浮层：主流程的作文列表不再被顶开。
   面板顺序＝教师看的顺序：概览 → 小团体 → 红线 → 黄线（折起）→ 误报（折起） */
function renderDupOverlay() {
  const box = document.getElementById('dupBody');
  const b = S.current;
  if (!box) return;
  const ds = b && b.dupScan;
  if (!ds) { box.innerHTML = ''; return; }

  const all = ds.pairs || [];
  const dead = all.filter((p) => p.verdict === 'dismissed');
  const live = all.filter((p) => p.verdict !== 'dismissed');
  const red = live.filter((p) => p.level === 'copy');
  const yellow = live.filter((p) => p.level !== 'copy');
  const touched = Object.keys(ds.byEssay || {}).length;
  const h = [];

  const cap = document.getElementById('dupCap');
  if (cap) cap.textContent = b.title + ' · 共 ' + b.essays.length + ' 篇作文';

  // 概览用整句播报（「扫描 24 篇，红线 3 对」），屏幕阅读器不会听到一串裸数字
  h.push('<div class="duphd"><span class="dupdot">雷</span>' +
    '<b id="dupTitle" tabindex="-1">雷同检测</b><span class="sp"></span>' +
    '<span class="dupmeta num" role="status" aria-live="polite">扫描 ' + ds.scanned + ' 篇有效原文，红线 ' +
    red.length + ' 对，黄线 ' + yellow.length + ' 对，涉及 ' + touched + ' 篇，用时 ' + (ds.ms || 0) + ' 毫秒' +
    (ds.at ? '，扫描于 ' + fmtDate(ds.at) : '') + '</span></div>');
  // 扫完之后又传了新照片 / 新批了作文，这份结果就不全了，提醒重扫一次
  if (ds.essays && b.essays.length !== ds.essays) {
    h.push('<div class="note">作文数量已变化：' + ds.essays + ' → ' + b.essays.length + ' 篇</div>');
  }

  if (ds.scanned < 2) {
    h.push('<div class="tip">可比对原文不足 2 篇</div>');
    box.innerHTML = h.join('');
    return;
  }

  // 小团体压成一行摘要：一个源头带一圈人，这类事单看对子清单最容易漏
  (ds.groups || []).filter((g) => g.copyN > 0).forEach(function (g) {
    h.push('<div class="dupgroup"><div class="dupghead">疑似小团体 · ' + g.size + ' 篇　' +
      g.essays.map((e) => '<a data-dupact="goto" data-no="' + e.no + '">' + e.no + ' 号</a>').join('、') +
      '<span class="dupmeta">红线 ' + g.copyN + ' 对 · 牵连最多的是 ' + g.hubNo + ' 号</span></div>');
    (g.topFrags || []).slice(0, 1).forEach(function (f) {
      h.push('<div class="dupsent"><mark class="dupmark">' + esc(f.text) + '</mark>' +
        '<span class="dupmeta">' + f.len + ' 词 · ' + dupPrevShort(f.prevalence) + '</span></div>');
    });
    h.push('</div>');
  });

  h.push('<div class="duplist">' + (red.length
    ? red.map(dupPairHtml).join('')
    : '<div class="tip">没有红线对子</div>') + '</div>');

  if (yellow.length) {
    h.push('<button class="dupmore" data-dupact="yellow">' + icon('chev', 14) +
      ' 黄线 ' + yellow.length + ' 对 · ' +
      (S.dupYellow ? '收起' : '展开') + '</button>');
    h.push('<div class="duplist"' + (S.dupYellow ? '' : ' hidden') + '>' +
      yellow.map(dupPairHtml).join('') + '</div>');
  }

  if (dead.length) {
    h.push('<div class="dupdismissed"><button class="dupmore" data-dupact="dead">' + icon('chev', 14) +
      ' 已标记误报 ' + dead.length + ' 对 · ' + (S.dupDead ? '收起' : '展开') + '</button>' +
      '<div class="dupdead"' + (S.dupDead ? '' : ' hidden') + '>' +
      dead.map(dupPairHtml).join('') + '</div></div>');
  }

  box.innerHTML = h.join('');
  // 点「看全文」会重渲染整个浮层，这里把滚动位置放回去，不然会跳回顶部
  if (S.dupScroll != null) box.scrollTop = S.dupScroll;
}

/* 浮层开 / 关。focusNo 有值时（从卡片小标记进来）滚动到这一篇的第一对 */
function openDupOverlay(focusNo) {
  const m = document.getElementById('dupModal');
  if (!m) return;
  S.dupScroll = null;
  renderDupOverlay();
  m.classList.add('on');
  const box = document.getElementById('dupBody');
  if (box) box.scrollTop = 0;
  if (focusNo) {
    const row = box && box.querySelector('.duprow[data-a="' + focusNo + '"],.duprow[data-b="' + focusNo + '"]');
    if (row) {
      row.scrollIntoView({ block: 'start' });
      row.classList.add('mark');
      setTimeout(function () { row.classList.remove('mark'); }, 1600);
    }
  }
  const t = document.getElementById('dupTitle');
  if (t) t.focus();
}

/* 关掉之后不自己弹回来：只有再点「雷同检测」或卡片上的「雷」标记才会开 */
function closeDupOverlay(refocus) {
  const m = document.getElementById('dupModal');
  if (!m) return;
  const wasOpen = m.classList.contains('on');
  m.classList.remove('on');
  S.dupScroll = null;
  if (wasOpen && refocus !== false) {
    const btn = document.getElementById('btnDup');
    if (btn) btn.focus();
  }
}

/* 按钮上的计数：「雷同检测 · 红线 3 对」。没有红线时不挂后缀，
   免得按钮自己变成一块提示牌。 */
function dupButtonText(b) {
  const n = dupCopyPairs().length;
  return n ? '雷同检测 · 红线 ' + n + ' 对' : '雷同检测';
}

/* 跑一次扫描（服务端本地算完落库）。扫完只更新按钮上的计数和卡片标记，
   浮层不自动打开 —— 什么时候看由教师决定，打开批次时首屏必须是第 1 篇作文。 */
async function dupScan() {
  const b = S.current;
  if (!b) { alert('请先选择一个批次'); return null; }
  const btn = document.getElementById('btnDup');
  if (btn) { btn.disabled = true; btn.textContent = '扫描中…'; }
  const r = await api('/api/dup/scan', { batchId: b.id });
  if (btn) btn.disabled = false;
  if (!r.ok || !r.dupScan) {
    if (btn) btn.textContent = dupButtonText(b);
    alert('雷同检测失败：' + ((r && r.error) || '未知错误'));
    return null;
  }
  b.dupScan = r.dupScan;
  if (btn) btn.textContent = dupButtonText(b);
  renderEssays();
  const m = document.getElementById('dupModal');
  if (m && m.classList.contains('on')) renderDupOverlay();
  return r.dupScan;
}

/* 浮层里的所有动作走这一个入口：卡片上的「雷」标记和浮层内部共用 */
async function dupAct(el) {
  const act = el.getAttribute('data-dupact');
  const b = S.current;
  if (!b) return;

  if (act === 'close') {
    S.dupScroll = (document.getElementById('dupBody') || {}).scrollTop || 0;
    closeDupOverlay();
    return;
  }
  if (act === 'rescan') { await dupScan(); return; }
  if (act === 'open') { openDupOverlay(Number(el.getAttribute('data-no'))); return; }
  if (act === 'yellow') { S.dupYellow = !S.dupYellow; renderDupOverlay(); return; }
  if (act === 'dead') { S.dupDead = !S.dupDead; renderDupOverlay(); return; }
  if (act === 'img') {
    document.getElementById('modalImg').src = '/uploads/' + el.getAttribute('data-file');
    document.getElementById('modalCap').textContent = '作文原图';
    document.getElementById('modal').classList.add('on');
    return;
  }
  if (act === 'full') {
    // 三档：收起 → 只给片段前后一小段 → 给整篇原文
    const k = el.getAttribute('data-key');
    S.dupScroll = (document.getElementById('dupBody') || {}).scrollTop || 0;
    if (!S.dupFull.has(k)) { S.dupFull.add(k); S.dupWhole.delete(k); }
    else if (!S.dupWhole.has(k)) { S.dupWhole.add(k); }
    else { S.dupFull.delete(k); S.dupWhole.delete(k); }
    renderDupOverlay();
    return;
  }
  if (act === 'goto') {
    // 跳到该篇 ＝ 关浮层 + 筛选切回「全部」+ 滚到那张卡片并闪一下
    const no = Number(el.getAttribute('data-no'));
    const e = b.essays.find((x) => x.no === no);
    if (!e) return;
    closeDupOverlay(false);
    S.essayFilter = 'all';
    (S.rowOpen || (S.rowOpen = new Set())).add(String(e.id));
    renderEssays();
    flashEssay(e.id);
    return;
  }
  if (act === 'confirm' || act === 'dismiss' || act === 'clear') {
    const key = el.getAttribute('data-key');
    const verdict = act === 'clear' ? '' : (act === 'confirm' ? 'confirmed' : 'dismissed');
    const r = await api('/api/dup/review', { batchId: b.id, key: key, verdict: verdict });
    if (!r.ok) { alert('标记失败：' + ((r && r.error) || '未知错误')); return; }
    // 重扫一次：小团体、角标、概览数字要跟着变，纯本地算所以毫秒级
    await dupScan();
    return;
  }
}

/* 滚到某篇并高亮一下，让教师一眼找到是哪一张卡 */
function flashEssay(id) {
  const tr = document.querySelector('#wbTable tr[data-row="' + id + '"]');
  if (!tr) return;
  tr.scrollIntoView({ behavior: 'smooth', block: 'center' });
  tr.style.outline = '2px solid var(--warn)';
  setTimeout(function () { tr.style.outline = ''; }, 1400);
}

document.getElementById('btnDup').addEventListener('click', async function () {
  const b = S.current;
  if (!b) { alert('请先选择一个批次'); return; }
  // 没扫过就先扫一遍；扫过就直接开浮层，不重复算
  if (!b.dupScan) { await dupScan(); return; }
  openDupOverlay(null);
});

document.getElementById('dupClose').addEventListener('click', function () { closeDupOverlay(); });
document.getElementById('dupRescan').addEventListener('click', function () { dupScan(); });
document.getElementById('dupModal').addEventListener('click', function (ev) {
  if (ev.target === this) { closeDupOverlay(); return; }
  const el = ev.target.closest('[data-dupact]');
  if (el) dupAct(el);
});

/* ==================================================================
   学生范文生成 & 学生报告导出
   ================================================================== */
function noEssay(e) {
  /* 教师在复核里手写过的范文也算「已有」，不再被「生成范文」覆盖重生成 */
  return !String(modelEssayOf(e) || '').trim();
}
function essayCounts(b) {
  const valid = b.essays.filter(hasResult);
  return { valid: valid.length, missing: valid.filter(noEssay).length, need: valid.filter(noEssay) };
}

/* 逐篇生成范文。批次页「生成范文」按钮和「批改完成后自动生成范文」共用这一段。
   返回 { okN, badN, aborted }；aborted 表示批次已被删除，不再继续往后跑。 */
async function makeEssaysFor(list) {
  const pw = document.getElementById('progWrap'), pt = document.getElementById('progTxt');
  pw.style.display = 'block'; pt.style.display = 'flex';
  let okN = 0, badN = 0, aborted = false;
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const pct = Math.round((i / list.length) * 100);
    document.getElementById('progBar').style.width = pct + '%';
    pt.innerHTML = '<span>正在为第 ' + item.no + ' 号写范文（' + (i + 1) + ' / ' + list.length + '）</span><span>' + pct + '%</span>';
    const res = await api('/api/essay/model', { batchId: S.current.id, essayId: item.id });
    if (res.ok && res.essay) {
      const idx = S.current.essays.findIndex((x) => x.id === item.id);
      if (idx > -1) S.current.essays[idx] = res.essay;
      okN++;
    } else {
      if (/批次不存在|已被删除/.test(res.error || '')) {
        aborted = true;
        break;
      }
      badN++;
    }
    renderEssays();
  }
  document.getElementById('progBar').style.width = '100%';
  return { okN: okN, badN: badN, aborted: aborted };
}

document.getElementById('btnMakeEssays').addEventListener('click', async function () {
  const b = S.current;
  if (!b) { alert('请先选择批次'); return; }
  if (!S.settings.hasKey) { alert('请先到「设置」配置 AI 接口'); return; }
  const c = essayCounts(b);
  if (!c.valid) { alert('这个批次还没有批改结果，先把作文批改完再生成范文。'); return; }
  if (!c.missing) { alert('已批改的 ' + c.valid + ' 篇都已经有范文了。'); return; }
  if (!confirm('将为 ' + c.missing + ' 篇作文生成「适配学生水平」的范文。\n\n' +
    '每篇约需十几秒，按输出字数计费。生成后可在每篇详情里查看和修改，也可直接导出学生报告。\n\n是否继续？')) return;

  this.disabled = true;
  const r = await makeEssaysFor(c.need.slice());
  if (r.aborted) alert('当前批次已被删除，剩余范文没有继续生成。');
  document.getElementById('progTxt').innerHTML =
    '<span>范文生成完成：成功 ' + r.okN + ' 篇' + (r.badN ? '，失败 ' + r.badN + ' 篇' : '') + '</span><span>100%</span>';
  this.disabled = false;
  await refreshCurrent();
  renderWorkbench();
  if (r.badN) alert(r.badN + ' 篇范文生成失败，可再点一次重试。');
  const pw = document.getElementById('progWrap'), pt = document.getElementById('progTxt');
  setTimeout(function () { pw.style.display = 'none'; pt.style.display = 'none'; }, 5000);
});

async function exportStudentReport(batchId) {
  const id = batchId || (S.current && S.current.id) || S.recordBatch;
  if (!id) { alert('请先选择一个批次'); return; }
  const r = await api('/api/batch/get', { id: id });
  if (!r.ok) { alert('读取批次失败：' + r.error); return; }
  const c = essayCounts(r.batch);
  if (!c.valid) { alert('这个批次还没有批改结果，无法导出学生报告。'); return; }
  const named = r.batch.essays.filter((e) => (e.identity || {}).name).length;
  const noname = r.batch.essays.length - named;
  let msg = '将导出 ' + c.valid + ' 名学生的报告，每人一页，可直接打印。\n\n';
  msg += '姓名：' + named + ' 篇有姓名（会自动印上），' + noname + ' 篇没有（留空供手写）。\n';
  if (c.missing) {
    msg += '\n注意：其中 ' + c.missing + ' 篇还没有范文，这些页会缺少范文部分，建议先点「生成范文」。\n';
  }
  msg += '\n报告含学生姓名（如有），请勿转发到外部平台。继续导出？';
  if (!confirm(msg)) return;
  await downloadApi('/api/report.docx?id=' + encodeURIComponent(id));
}

document.getElementById('btnReport').addEventListener('click', function () {
  exportStudentReport(S.current && S.current.id);
});
document.getElementById('btnReport2').addEventListener('click', function () {
  exportStudentReport(S.recordBatch || (S.current && S.current.id));
});

/* 批量重批所有未成功的作文 */
document.getElementById('btnRegrade').addEventListener('click', async function () {
  const b = S.current;
  if (!b) return;
  const list = b.essays.filter(needsRegrade);
  if (!list.length) { alert('没有需要重批的作文。'); return; }
  if (!S.settings.hasKey) { alert('请先到「设置」配置 AI 接口'); return; }
  if (!confirm('将重新批改 ' + list.length + ' 篇未成功的作文。\n过程中请勿关闭页面。是否继续？')) return;

  const pw = document.getElementById('progWrap'), pt = document.getElementById('progTxt');
  pw.style.display = 'block'; pt.style.display = 'flex';
  this.disabled = true;

  let okN = 0, badN = 0;
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    document.getElementById('progBar').style.width = Math.round((i / list.length) * 100) + '%';
    pt.innerHTML = '<span>正在重批第 ' + (i + 1) + ' / ' + list.length + ' 篇</span><span>' +
      Math.round((i / list.length) * 100) + '%</span>';

    await api('/api/essay/reset', { batchId: b.id, essayId: item.id });
    const idx = S.current.essays.findIndex((x) => x.id === item.id);
    if (idx > -1) S.current.essays[idx].status = 'grading';
    renderEssays();

    const res = await api('/api/grade', { batchId: b.id, essayId: item.id });
    if (res.essay) {
      const i2 = S.current.essays.findIndex((x) => x.id === item.id);
      if (i2 > -1) S.current.essays[i2] = res.essay;
    }
    if (res.ok) okN++;
    else {
      if (/批次不存在|已被删除/.test(res.error || '')) {
        alert('当前批次已被删除，剩余作文没有继续重批。');
        break;
      }
      badN++;
    }
    renderEssays();
  }

  document.getElementById('progBar').style.width = '100%';
  this.disabled = false;
  await refreshCurrent();
  renderWorkbench();
  await refreshSummaries();

  // 与「开始批改」一致：开了自动生成范文时，把刚重批成功、还没有范文的补上
  let essayNote = '';
  if (okN > 0 && S.settings.modelEssay && S.current && S.current.id === b.id) {
    const need = S.current.essays.filter(hasResult).filter(noEssay);
    if (need.length) {
      const er = await makeEssaysFor(need);
      essayNote = '；范文成功 ' + er.okN + ' 篇' + (er.badN ? '，失败 ' + er.badN + ' 篇' : '');
      await refreshCurrent();
      renderEssays();
    }
  }

  pt.innerHTML = '<span>重批完成：成功 ' + okN + ' 篇' + (badN ? '，仍未成功 ' + badN + ' 篇' : '') + essayNote + '</span><span>100%</span>';
  setTimeout(function () { pw.style.display = 'none'; pt.style.display = 'none'; }, 5000);
});

/* 卡片上的「标记」——只放真正需要教师回头处理的：雷同红线牵扯、AI 判抄袭、
   得分口径对不上。单张卡片最多两个，按重要性取前面的；
   档次、状态属于常规信息，不占这 2 个额度。 */
function essayMarks(e, r, sc) {
  const marks = [];
  const dup = dupBadgeFor(e);
  if (dup) marks.push(dup);
  const pl = plagiarismBadge(e.ai && e.ai.plagiarism);
  if (pl) marks.push(pl);
  if (sc !== null && scoreGap(r) !== 0 && marks.length < 2) {
    marks.push('<span class="badge mini mini-gap">' +
      icon('warn', 11) + '得分待核</span>');
  }
  return marks.join('');
}

function essayCard(e) {
  const r = eff(e);
  const isOpen = S.open.has(e.id);
  const isEdit = S.editing === e.id;
  const sc = (r && r.score !== undefined && !isEmptyResult(r)) ? r.score : null;

  let head = '<div class="head" data-act="toggle" data-id="' + e.id + '">' +
    '<div class="no">' + e.no + '</div>' +
    '<img class="thumb" src="/uploads/' + esc(e.file) + '" data-act="img" data-id="' + e.id + '" alt="">' +
    '<div class="meta"><div class="t1">' + e.no + ' 号作文　' + statusBadge(e) +
    (sc !== null && r && r.tier ? '<span class="badge ' + tierClass(sc) + '">' + esc(r.tier) + '</span>' : '') +
    essayMarks(e, r, sc) +
    '</div><div class="t2">' + fmtDate(e.createdAt) +
    (r && r.wordCount ? '　·　识别词数 ' + r.wordCount : '') +
    (r && r.deductions && r.deductions.length ? '　·　扣分 ' + r.deductions.length + ' 项' : '') +
    '</div></div>' +
    '<div class="sc">' + (sc !== null ? '<b>' + sc + '<i>/25</i></b>' : '<b class="dim">—</b>') + '</div>' +
    '</div>';

  if (!isOpen) return '<div class="essay">' + head + '</div>';

  let body = '<div class="body">';

  if (e.status === 'error') {
    body += '<div class="err"><b>批改失败：</b>' + esc(e.aiError || '未知错误') + '</div>';
    if (e.aiRaw) body += '<div class="blk"><h5>模型返回原文</h5><div class="ta mono">' + esc(e.aiRaw) + '</div></div>';
  } else if (e.status === 'pending') {
    body += '<div class="note">未批改</div>';
  } else if (e.status === 'grading') {
    body += '<div class="note">批改中…</div>';
  } else if (isEmptyResult(e.ai)) {
    body += '<div class="err"><b>批改结果为空，请重新批改。</b></div>';
  }

  // 卷面学生信息与作文标识（仅教师内部核对用）
  body += identityBlock(e);

  if (r) {
    if (isEdit) {
      body += reviewForm(e, r);
    } else {
      const d = r.dimensions || {};
      body += '<div class="dims">' +
        dimBox('内容', d.content, 10) + dimBox('语言', d.language, 10) +
        dimBox('结构', d.structure, 3) + dimBox('书写', d.handwriting, 2) +
        '</div>';
      const gt = dimTotal(r);
      const gp = scoreGap(r);
      if (gt !== null && gp !== 0) {
        body += '<div class="blk warn"><h5>得分口径待核对</h5>' +
          '四维合计 <b>' + gt + '</b> 分，最终得分 <b>' + r.score + '</b> 分，差 <b>' + Math.abs(gp) + '</b> 分。' +
          '常见原因是 AI 先算出四维之和，又把硬性扣分从总分上单独减了一次。' +
          '报告与成绩表会按「四维合计 ' + gt + (gp < 0 ? ' − 扣分 ' + Math.abs(gp) : ' ＋ 调整 ' + gp) +
          ' ＝ ' + r.score + '」的口径展示；要改分数，点下面「教师复核 / 修改」。' +
          '<div style="margin-top:6px">这属于口径问题，不影响你对这篇的实际判断。</div></div>';
      }
      if (r.pointsDetail && r.pointsDetail.length) {
        const miss = r.pointsDetail.filter((p) => !p.covered).length;
        body += '<div class="blk points ' + (miss ? 'warn' : '') + '"><h5>要点核对　' +
          (r.pointsDetail.length - miss) + ' / ' + r.pointsDetail.length + ' 已覆盖' +
          (miss ? '　缺 ' + miss + ' 个 → 已降档' : '　全部覆盖') + '</h5><ul>' +
          r.pointsDetail.map(function (p) {
            return '<li><span class="mk ' + (p.covered ? 'y' : 'n') + '">' + (p.covered ? '✓' : '✗') + '</span>' +
              '<span>' + esc(p.point) + (p.note ? '　<span class="nt">' + esc(p.note) + '</span>' : '') + '</span></li>';
          }).join('') + '</ul></div>';
      }
      // 紧凑排版：逐句纠错限高滚动；短列表两列排布，长文本（范文/原文）限高滚动
      const eb = errorsBlock(e.ai && e.ai.errors);
      if (eb) body += '<div style="max-height:250px;overflow:auto">' + eb + '</div>';
      body += plagiarismBlock(e.ai && e.ai.plagiarism);
      const duoA = [];
      if (r.deductions && r.deductions.length) {
        duoA.push('<div class="blk warn" style="flex:1;min-width:250px"><h5>硬性扣分</h5><ul>' +
          r.deductions.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul></div>');
      }
      const tn = teacherNoteBlock(r.teacherNote);
      if (tn) duoA.push('<div style="flex:1;min-width:250px">' + tn + '</div>');
      if (duoA.length === 2) {
        body += '<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-start">' + duoA.join('') + '</div>';
      } else if (duoA.length) body += duoA[0];
      const duoB = [];
      if (r.problems && r.problems.length) {
        duoB.push('<div class="blk warn" style="flex:1;min-width:250px"><h5>核心问题</h5><ul>' +
          r.problems.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul></div>');
      }
      if (r.suggestions && r.suggestions.length) {
        duoB.push('<div class="blk" style="flex:1;min-width:250px"><h5>改进建议</h5><ul>' +
          r.suggestions.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul></div>');
      }
      if (duoB.length === 2) {
        body += '<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-start">' + duoB.join('') + '</div>';
      } else if (duoB.length) body += duoB[0];
      if (r.comment) body += '<div class="blk"><h5>综合评语</h5><div class="ta">' + esc(r.comment) + '</div></div>';

      const meText = modelEssayOf(e);
      const me = meText ? {
        text: meText,
        notes: (e.modelEssayRes && e.modelEssayRes.notes) || [],
        keyPhrases: (e.modelEssayRes && e.modelEssayRes.keyPhrases) || []
      } : null;
      if (me && me.text) {
        body += '<div class="blk"><h5>适配水平优化范文</h5><div class="ta" style="max-height:230px;overflow:auto">' + esc(me.text) + '</div>';
        if (me.notes && me.notes.length) {
          body += '<div style="margin-top:9px;font-size:12.5px;color:var(--ink2)"><b>为什么这样改：</b><ul style="margin:4px 0 0;padding-left:17px">' +
            me.notes.map((n) => '<li>' + esc(n) + '</li>').join('') + '</ul></div>';
        }
        if (me.keyPhrases && me.keyPhrases.length) {
          body += '<div style="margin-top:9px;font-size:12.5px;color:var(--blue)"><b>背下来能加分的好词好句：</b><ul style="margin:4px 0 0;padding-left:17px">' +
            me.keyPhrases.map((k) => '<li>' + esc(k) + '</li>').join('') + '</ul></div>';
        }
        body += '</div>';
      }

      if (r.transcription) body += '<div class="blk"><h5>识别原文</h5><div class="ta mono" style="max-height:210px;overflow:auto">' + esc(r.transcription) + '</div></div>';
    }
  }

  body += '<div class="btn-row" style="margin-top:16px">';
  if (isEdit) {
    body += '<button class="btn ghost" data-act="cancel" data-id="' + e.id + '">关闭</button>';
    body += '<button class="btn ghost" data-act="restore" data-id="' + e.id + '">撤回为 AI 原评</button>';
  } else {
    if (e.status === 'done') body += '<button class="btn" data-act="review" data-id="' + e.id + '">教师复核 / 修改</button>';
    body += '<button class="btn ' + (e.status === 'done' ? 'ghost' : 'orange') + '" data-act="one" data-id="' + e.id + '">' +
      (e.status === 'done' ? '重新批改' : '立即批改') + '</button>';
    body += '<button class="btn ghost" data-act="del" data-id="' + e.id + '">删除</button>';
  }
  body += '</div></div>';

  return '<div class="essay open">' + head + body + '</div>';
}

function dimBox(name, v, max) {
  return '<div class="dim"><div class="t">' + name + '</div><div class="v">' +
    (v === undefined || v === null ? '—' : v) + '<i> / ' + max + '</i></div></div>';
}

/* 逐句纠错块：三档及以上作文里 AI 标注出的每一个语言错误 */
function errorsBlock(errors) {
  if (!errors || !errors.length) return '';
  return '<div class="blk"><h5>逐句纠错　' + errors.length + ' 处</h5><ul>' +
    errors.map(function (er) {
      let s = '<li><b class="wrong">' + esc(er.text || '') + '</b>';
      if (er.fix) s += ' <span class="arw">→</span> <b class="right">' + esc(er.fix) + '</b>';
      if (er.type) s += ' <span class="et">' + esc(er.type) + '</span>';
      if (er.note) s += '<div class="en">' + esc(er.note) + '</div>';
      return s + '</li>';
    }).join('') + '</ul></div>';
}

/* 抄袭判定：判定抄袭 / 疑似抄袭两种情况，只给老师看，不进学生报告。
   和雷同标记共用一套小标记形态 —— 整块红底太抢眼，反而看不出哪篇该先看 */
function plagiarismBadge(pl) {
  if (!pl || !pl.verdict || pl.verdict === 'clean') return '';
  if (pl.verdict === 'copied') {
    return '<span class="badge mini mini-copy">' +
      icon('warn', 11) + '判定抄袭</span>';
  }
  return '<span class="badge mini mini-copy">' +
    icon('warn', 11) + '疑似抄袭</span>';
}
function plagiarismBlock(pl) {
  if (!pl || !pl.verdict || pl.verdict === 'clean') return '';
  const copied = pl.verdict === 'copied';
  let h = '<div class="blk warn"><h5>' +
    (copied ? '判定抄袭：该部分不得分' : '疑似抄袭 · 待人工判断') + '</h5><div>';
  const parts = [];
  if (pl.kind) parts.push('<b>' + esc(pl.kind) + '</b>');
  if (pl.note) parts.push(esc(pl.note));
  h += parts.join('　·　');
  h += '</div>';
  return h + '</div>';
}

/* 教师备注：仅供教师内部看（如"辨认不清请复核""疑似抄袭待人工判断"），不进学生报告 */
function teacherNoteBlock(tn) {
  const t = String(tn || '').trim();
  if (!t) return '';
  return '<div class="blk warn"><h5>教师备注（仅内部，不进学生报告）</h5><div class="ta">' + esc(t) + '</div></div>';
}

/* 来源标签：让老师一眼看出这个姓名是从哪儿来的 */
function identitySourceText(idt) {
  const s = (idt && idt.source) || 'none';
  if (s === 'manual') return '<b>教师填写</b>';
  if (s === 'roster') return '<b>名单核定</b>（按卷面考号 / 学号对到名单）';
  if (s === 'filename') return '<b>文件名</b>';
  if (s === 'ai') return '卷面识别';
  return '卷面未写姓名';
}

/* 候选姓名：模型认出好几个可能写法、或跟名单对不上的时候，点一下就能采用 */
function nameCandidatesBlock(e) {
  const cands = e.nameCandidates || [];
  if (!cands.length) return '';
  return '<div class="candidate-line">候选姓名：' +
    cands.map(function (c) {
      const tag = c.from === 'roster' ? (c.seatNo ? esc(c.seatNo) + ' 号 · ' : '') + '名单' : '卷面认出';
      return '<button class="btn sm ghost" style="margin:4px 6px 0 0" data-act="pickname" data-id="' + e.id +
        '" data-name="' + esc(c.name) + '">' + esc(c.name) +
        '<span style="color:var(--ink3);font-weight:400;margin-left:6px">' + tag + '</span></button>';
    }).join('') + '</div>';
}

/* 卷面学生信息 + 作文标识。识别不到就留空交给老师补，不猜。 */
function identityBlock(e) {
  const idt = e.identity || {};
  const idf = e.identifier || {};
  const src = identitySourceText(idt);
  let h = '<div class="blk"><h5>学生信息与作文标识</h5>';
  h += '<div class="row">' +
    '<div><label class="lb">姓名</label><input type="text" id="idn-' + e.id + '" value="' + esc(idt.name || '') + '" placeholder="卷面未写，可手填"></div>' +
    '<div><label class="lb">班级</label><input type="text" id="idc-' + e.id + '" value="' + esc(idt.className || '') + '" placeholder="—"></div>' +
    '<div><label class="lb">考号 / 学号</label><input type="text" id="ids-' + e.id + '" value="' + esc(idt.seatNo || '') + '" placeholder="—"></div>' +
    '<div style="flex:0 0 auto;min-width:0;display:flex;align-items:flex-end;gap:6px">' +
      '<button class="btn sm ghost" data-act="scanid" data-id="' + e.id + '">识别姓名</button>' +
    '</div>' +
    '</div>';
  h += '<div class="identity-source">来源：' + src + '</div>';
  h += nameCandidatesBlock(e);
  if (idf.title || idf.firstSentence) {
    h += '<div style="margin-top:10px;padding:10px 12px;background:var(--sunken);border:1px solid var(--line);border-radius:10px;font-size:13px">' +
      (idf.title ? '<div><b>自写标题：</b>' + esc(idf.title) + '</div>' : '<div><b>自写标题：</b>未写标题</div>') +
      (idf.firstSentence ? '<div style="margin-top:3px"><b>正文首句：</b>' + esc(idf.firstSentence) + '</div>' : '') +
      '</div>';
  }
  h += '</div>';
  return h;
}

/* 复核表单里的合计提示：老师改分时立刻能看出四维与总分对不对得上 */
function reviewSumHint(r) {
  const d = (r && r.dimensions) || {};
  const sum = (Number(d.content) || 0) + (Number(d.language) || 0) +
    (Number(d.structure) || 0) + (Number(d.handwriting) || 0);
  const sc = Number(r && r.score) || 0;
  if (sum === sc) return '四维合计 ' + sum + ' 分 ＝ 最终得分 ' + sc + ' 分 ✓';
  return '⚠ 四维合计 ' + sum + ' 分，最终得分 ' + sc + ' 分，差 ' +
    Math.abs(sc - sum) + ' 分';
}

function reviewForm(e, r) {
  const d = r.dimensions || {};
  const tiers = ['一档（优秀）', '二档（良好）', '三档（合格）', '四档（较差）', '五档（极差）'];
  return '<div class="row">' +
    '<div><label class="lb">最终得分 / 25</label><input type="number" id="rv-score-' + e.id + '" min="0" max="25" step="1" value="' + (r.score || 0) + '"></div>' +
    '<div><label class="lb">档次</label><select id="rv-tier-' + e.id + '">' +
    tiers.map((t) => '<option' + (t === r.tier ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></div>' +
    '</div>' +
    '<div class="row" style="margin-top:12px">' +
    '<div><label class="lb">内容 /10</label><input type="number" id="rv-c-' + e.id + '" min="0" max="10" step="0.5" value="' + (d.content || 0) + '"></div>' +
    '<div><label class="lb">语言 /10</label><input type="number" id="rv-l-' + e.id + '" min="0" max="10" step="0.5" value="' + (d.language || 0) + '"></div>' +
    '<div><label class="lb">结构 /3</label><input type="number" id="rv-s-' + e.id + '" min="0" max="3" step="1" value="' + (d.structure || 0) + '"></div>' +
    '<div><label class="lb">书写 /2</label><input type="number" id="rv-h-' + e.id + '" min="0" max="2" step="0.5" value="' + (d.handwriting || 0) + '"></div>' +
    '</div>' +
    '<div class="hint" id="rvsum-' + e.id + '">' + reviewSumHint(r) + '</div>' +
    '<div class="field" style="margin-top:12px"><label class="lb">硬性扣分</label>' +
    '<textarea id="rv-ded-' + e.id + '">' + esc((r.deductions || []).join('\n')) + '</textarea></div>' +
    '<div class="field"><label class="lb">核心问题</label>' +
    '<textarea id="rv-p-' + e.id + '">' + esc((r.problems || []).join('\n')) + '</textarea></div>' +
    '<div class="field"><label class="lb">改进建议</label>' +
    '<textarea id="rv-sg-' + e.id + '">' + esc((r.suggestions || []).join('\n')) + '</textarea></div>' +
    '<div class="field"><label class="lb">综合评语</label>' +
    '<textarea id="rv-cm-' + e.id + '">' + esc(r.comment || '') + '</textarea></div>' +
    '<div class="field"><label class="lb">教师备注</label>' +
    '<textarea id="rv-tn-' + e.id + '">' + esc(r.teacherNote || '') + '</textarea></div>' +
    '<div class="field"><label class="lb">适配水平优化范文</label>' +
    '<textarea id="rv-me-' + e.id + '">' + esc(modelEssayOf(e) || '') + '</textarea></div>';
}

const splitLines = (s) => String(s || '').split('\n').map((x) => x.trim()).filter(Boolean);

function openReviewDrawer(id) {
  const b = S.current;
  const e = b && b.essays.find(function (x) { return x.id === id; });
  if (!e) return;
  const r = eff(e) || {};
  S.editing = id;
  const title = document.getElementById('reviewDrawerTitle');
  const body = document.getElementById('reviewDrawerBody');
  const foot = document.getElementById('reviewDrawerFoot');
  const drawer = document.getElementById('reviewDrawer');
  const backdrop = document.getElementById('drawerBackdrop');
  const who = (e.identity && e.identity.name) ? ' · ' + e.identity.name : '';
  if (title) title.textContent = e.no + ' 号作文复核' + who;
  if (body) {
    body.innerHTML = identityBlock(e) + reviewForm(e, r);
  }
  if (foot) {
    foot.innerHTML = '<span class="autosave-state" id="reviewAutosaveState">已自动保存</span>' +
      '<button class="btn ghost" data-act="cancel" data-id="' + e.id + '">关闭</button>' +
      '<button class="btn ghost" data-act="restore" data-id="' + e.id + '">撤回为 AI 原评</button>';
  }
  if (drawer) {
    drawer.classList.add('on');
    drawer.setAttribute('aria-hidden', 'false');
  }
  if (backdrop) backdrop.classList.add('on');
  document.body.classList.add('drawer-open');
  if (body) body.scrollTop = 0;
}

function closeReviewDrawer() {
  const drawer = document.getElementById('reviewDrawer');
  const backdrop = document.getElementById('drawerBackdrop');
  const stuBox = document.getElementById('stuDetail');
  S.editing = null;
  if (drawer) {
    drawer.classList.remove('on');
    drawer.setAttribute('aria-hidden', 'true');
  }
  if (!stuBox || stuBox.style.display !== 'block') {
    if (backdrop) backdrop.classList.remove('on');
    document.body.classList.remove('drawer-open');
  }
}

/* ---------- 结果区交互 ---------- */
/* 结果列表上方的分段筛选：只切显示，不碰批量按钮的作用范围 */
document.getElementById('essayTools').addEventListener('click', function (ev) {
  const btn = ev.target.closest('[data-filter]');
  if (!btn) return;
  S.essayFilter = btn.getAttribute('data-filter');
  renderEssays();
});

function cloneReview(review) {
  return review ? JSON.parse(JSON.stringify(review)) : null;
}

function collectReviewFromForm(essay) {
  const id = essay.id;
  const g = function (prefix) { return document.getElementById(prefix + '-' + id); };
  if (!g('rv-score')) return null;
  return {
    score: Number(g('rv-score').value) || 0,
    tier: g('rv-tier').value,
    dimensions: {
      content: Number(g('rv-c').value) || 0,
      language: Number(g('rv-l').value) || 0,
      structure: Number(g('rv-s').value) || 0,
      handwriting: Number(g('rv-h').value) || 0
    },
    wordCount: (essay.ai && essay.ai.wordCount) || 0,
    deductions: splitLines(g('rv-ded').value),
    problems: splitLines(g('rv-p').value),
    suggestions: splitLines(g('rv-sg').value),
    comment: g('rv-cm').value.trim(),
    teacherNote: g('rv-tn').value.trim(),
    modelEssay: g('rv-me') ? g('rv-me').value.trim() : modelEssayOf(essay),
    pointsDetail: (essay.ai && essay.ai.pointsDetail) || [],
    transcription: (essay.ai && essay.ai.transcription) || '',
    confirmed: true,
    reviewedAt: new Date().toISOString()
  };
}

async function applyReviewValues(batchId, essayId, review, rerenderDrawer) {
  const res = await api('/api/review', { batchId: batchId, essayId: essayId, review: review });
  if (!res.ok) throw new Error(res.error || '保存失败');
  const apply = function (batch) {
    if (!batch) return;
    const i = batch.essays.findIndex(function (x) { return x.id === essayId; });
    if (i > -1) batch.essays[i] = res.essay;
  };
  apply(S.current);
  apply(S.recordData);
  if (S.current && S.current.id === batchId) renderEssays();
  if (S.recordData && S.recordData.id === batchId) renderRoster(S.recordData);
  await refreshSummaries();
  if (rerenderDrawer && document.getElementById('reviewDrawer').classList.contains('on')) {
    openReviewDrawer(essayId);
  }
  return res;
}

async function saveReviewAutosave(essayId) {
  const b = S.current;
  const e = b && b.essays.find(function (x) { return x.id === essayId; });
  if (!b || !e) return;
  const after = collectReviewFromForm(e);
  if (!after) return;
  const before = cloneReview(e.review);
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  const status = document.getElementById('reviewAutosaveState');
  if (status) status.textContent = '保存中…';
  try {
    await applyReviewValues(b.id, essayId, after, false);
    recordHistory({
      key: 'review:' + b.id + ':' + essayId,
      undo: function () { return applyReviewValues(b.id, essayId, before, true); },
      redo: function () { return applyReviewValues(b.id, essayId, after, true); }
    });
    const nextStatus = document.getElementById('reviewAutosaveState');
    if (nextStatus) nextStatus.textContent = '已自动保存';
  } catch (err) {
    if (status) status.textContent = '保存失败';
    alert('保存失败：' + err.message);
  }
}

function scheduleReviewAutosave(essayId) {
  clearTimeout(S.reviewSaveTimer);
  const status = document.getElementById('reviewAutosaveState');
  if (status) status.textContent = '等待保存…';
  S.reviewSaveTimer = setTimeout(function () { saveReviewAutosave(essayId); }, 550);
}

async function handleEssayAction(ev) {
  // 卡片上的「雷」标记走雷同浮层那一套动作，别被下面的卡片展开逻辑吃掉
  const dupEl = ev.target.closest('[data-dupact]');
  if (dupEl) { dupAct(dupEl); return; }
  const t = ev.target.closest('[data-act]');
  if (!t) return;
  const act = t.dataset.act;
  const id = t.dataset.id;
  const b = S.current;
  if (!b || !id) return;
  const e = b.essays.find((x) => x.id === id);
  if (!e) return;

  if (act === 'img') { openImg(e); return; }
  if (act === 'toggle') {
    if (S.rowOpen.has(String(id))) S.rowOpen.delete(String(id)); else S.rowOpen.add(String(id));
    renderEssays();
    return;
  }
  if (act === 'review') { S.rowOpen.delete(String(id)); renderEssays(); openReviewDrawer(id); return; }
  if (act === 'cancel') { closeReviewDrawer(); renderEssays(); return; }

  if (act === 'restore') {
    if (!confirm('撤回后这篇恢复为 AI 初评结果，你刚才的修改会丢失。确定吗？')) return;
    await api('/api/review', { batchId: b.id, essayId: id, review: null });
    closeReviewDrawer();
    await refreshCurrent();
    renderEssays();
    return;
  }

  if (act === 'save') {
    const g = (p) => document.getElementById(p + '-' + id);
    if (!g('rv-score')) return;
    const review = {
      score: Number(g('rv-score').value) || 0,
      tier: g('rv-tier').value,
      dimensions: {
        content: Number(g('rv-c').value) || 0,
        language: Number(g('rv-l').value) || 0,
        structure: Number(g('rv-s').value) || 0,
        handwriting: Number(g('rv-h').value) || 0
      },
      wordCount: (e.ai && e.ai.wordCount) || 0,
      deductions: splitLines(g('rv-ded').value),
      problems: splitLines(g('rv-p').value),
      suggestions: splitLines(g('rv-sg').value),
      comment: g('rv-cm').value.trim(),
      teacherNote: g('rv-tn').value.trim(),
      modelEssay: g('rv-me') ? g('rv-me').value.trim() : modelEssayOf(e),
      pointsDetail: (e.ai && e.ai.pointsDetail) || [],
      transcription: (e.ai && e.ai.transcription) || '',
      confirmed: true,
      reviewedAt: new Date().toISOString()
    };
    const res = await api('/api/review', { batchId: b.id, essayId: id, review: review });
    if (!res.ok) { alert('保存失败：' + res.error); return; }
    closeReviewDrawer();
    await refreshCurrent();
    renderWorkbench();
    await refreshSummaries();
    return;
  }

  if (act === 'one') {
    if (!S.settings.hasKey) { alert('请先到「设置」配置 AI 接口'); return; }
    if (e.status === 'error') await api('/api/essay/reset', { batchId: b.id, essayId: id });
    const idx = b.essays.findIndex((x) => x.id === id);
    b.essays[idx].status = 'grading';
    renderEssays();
    const res = await api('/api/grade', { batchId: b.id, essayId: id });
    if (res.essay) {
      const i2 = S.current.essays.findIndex((x) => x.id === id);
      if (i2 > -1) S.current.essays[i2] = res.essay;
    }
    if (!res.ok) alert('批改失败：' + (res.error || ''));
    renderEssays();
    await refreshSummaries();
    return;
  }

  if (act === 'saveid') {
    await saveIdentityFromCard(id);
    return;
  }

  /* 候选姓名点一下就用：填进姓名框，再走同一条「手工保存」通道 */
  if (act === 'pickname') {
    const nm = ev.target.closest('[data-name]').getAttribute('data-name');
    const el = document.getElementById('idn-' + id);
    if (el) el.value = nm;
    await saveIdentityFromCard(id);
    return;
  }

  /* 单独再认一次卷面姓名（把卷首放大图再送一次 + 用班级名单核对） */
  if (act === 'scanid') {
    if (!S.settings.hasKey) { alert('请先到「设置」配置 AI 接口'); return; }
    const btn = ev.target.closest('[data-act]');
    if (btn) { btn.disabled = true; btn.textContent = '识别中…'; }
    const res = await api('/api/identity/scan', { batchId: b.id, essayId: id, force: true });
    if (btn) { btn.disabled = false; btn.textContent = '识别姓名'; }
    if (!res.ok) { alert('识别失败：' + (res.error || '未知错误')); return; }
    const i4 = S.current.essays.findIndex((x) => x.id === id);
    if (i4 > -1) S.current.essays[i4] = res.essay;
    renderEssays();
    await refreshSummaries();
    closeReviewDrawer();
    const idt2 = res.essay.identity || {};
    if (!idt2.name) {
      const sc = res.scan || {};
      alert('这一趟还是没认出姓名。\n\n' +
        (sc.evidence ? '模型说明：' + sc.evidence + '\n\n' : '') +
        (sc.note ? sc.note + '\n\n' : '') +
        '可以在「记录与统计 → 班级名单」里贴一次本班名单（有考号/学号就能定人），或在姓名框里直接手填。');
    }
    return;
  }

  if (act === 'del') {
    if (!confirm('删除 ' + e.no + ' 号作文及其照片？此操作不可恢复。')) return;
    const r = await api('/api/essay/delete', { batchId: b.id, essayId: id });
    warnCleanup(r);
    S.current.essays = S.current.essays.filter((x) => x.id !== id);
    closeReviewDrawer();
    renderWorkbench();
    await refreshSummaries();
    return;
  }
}

document.getElementById('essayList').addEventListener('click', handleEssayAction);
document.getElementById('reviewDrawer').addEventListener('click', handleEssayAction);

/* ---------- 工作台表格的交互（与登分表同一套：行展开 / 勾选 / 工具行 / 行内编辑） ---------- */

/* 点行（按钮 / 勾选框 / 输入框 / 候选 / 缩略图以外的地方）→ 展开或收起这一篇 */
document.getElementById('essayList').addEventListener('click', function (ev) {
  if (ev.target.closest('input, a, button, img, .rin, [data-act]')) return;
  const tr = ev.target.closest('#wbTable tr[data-row]');
  if (!tr) return;
  const id = String(tr.getAttribute('data-row'));
  const open = S.rowOpen || (S.rowOpen = new Set());
  if (open.has(id)) open.delete(id); else open.add(id);
  renderEssays();
});

/* 工具行「一键填写班级」（wb 前缀那套，data 由 id 区分） */
document.getElementById('essayList').addEventListener('click', function (ev) {
  const el = ev.target.closest('#wbckBlank, #wbckAll, #wbckNone, #wbbtnFillClassSelected');
  if (!el) return;
  if (el.id === 'wbckBlank') selectRows('wb', true);
  else if (el.id === 'wbckAll') selectRows('wb', false);
  else if (el.id === 'wbckNone') {
    (S.ck || (S.ck = new Set())).clear();
    renderEssays();
    updateClsFillCount();
  } else fillClass('wb');
});

/* 勾选框（行内 + 表头全选） */
document.getElementById('essayList').addEventListener('change', function (ev) {
  const el = ev.target;
  const ck = S.ck || (S.ck = new Set());
  if (el.id === 'wbckHead') {
    if (el.checked) selectRows('wb', false);
    else { ck.clear(); renderEssays(); }
    return;
  }
  if (!el.classList || !el.classList.contains('rowck')) return;
  const id = el.getAttribute('data-ck');
  if (el.checked) ck.add(String(id)); else ck.delete(String(id));
  updateClsFillCount();
  const hc = document.getElementById('wbckHead');
  if (hc && S.current) {
    hc.checked = S.current.essays.length > 0 && S.current.essays.every((e) => ck.has(String(e.id)));
  }
});

/* 姓名栏回车 → 跳到下一行的姓名栏；Esc → 失焦保存 */
document.getElementById('essayList').addEventListener('keydown', function (ev) {
  const el = ev.target;
  if (!el.classList || !el.classList.contains('rin')) return;
  if (ev.key === 'Enter') {
    ev.preventDefault();
    el.blur();
    const rows = Array.prototype.slice.call(document.querySelectorAll('#wbTable tbody tr[data-row]'));
    const idx = rows.indexOf(el.closest('tr'));
    const next = rows[idx + 1];
    if (next) {
      const n = next.querySelector('[data-rf="name"]');
      if (n) n.focus();
    }
  } else if (ev.key === 'Escape') {
    el.blur();
  }
});

/* 候选姓名点一下 → 填进姓名栏并保存（工作台表格实例） */
document.getElementById('essayList').addEventListener('click', function (ev) {
  const a = ev.target.closest('[data-cand]');
  if (!a) return;
  ev.preventDefault();
  const id = a.getAttribute('data-re');
  const row = document.querySelector('#wbTable tr[data-row="' + id + '"]');
  const input = row && row.querySelector('[data-rf="name"]');
  if (!input) return;
  input.value = a.getAttribute('data-cand');
  input.classList.add('filled');
  saveRosterRow(id, '#wbTable');
});

/* 原卷缩略图点一下 → 放大弹层 */
document.getElementById('essayList').addEventListener('click', function (ev) {
  const img = ev.target.closest('.paper-thumb');
  if (!img) return;
  ev.preventDefault();
  document.getElementById('modalImg').src = img.getAttribute('data-zoom');
  document.getElementById('modalCap').textContent = img.getAttribute('data-cap') || '作文原图';
  document.getElementById('modal').classList.add('on');
});

/* 行内身份编辑失焦保存（工作台表格实例） */
document.getElementById('essayList').addEventListener('focusout', function (ev) {
  const el = ev.target;
  if (!el.classList || !el.classList.contains('rin')) return;
  const row = el.closest('tr');
  const id = row && row.getAttribute('data-row');
  if (!id) return;
  const src = (S.current ? (S.current.essays.find((e) => e.id === id) || {}).identity : null) || {};
  const same = Array.prototype.every.call(row.querySelectorAll('.rin'), function (x) {
    return x.value.trim() === String(src[x.getAttribute('data-rf')] || '').trim();
  });
  if (same) return;
  saveRosterRow(id, '#wbTable');
});

/* ---------- 图片预览 ---------- */
function openImg(e) {
  document.getElementById('modalImg').src = '/uploads/' + e.file;
  document.getElementById('modalCap').textContent = e.no + ' 号作文原图';
  document.getElementById('modal').classList.add('on');
}

function normalizedIdentity(identity) {
  const src = identity || {};
  return {
    name: String(src.name || '').trim(),
    className: String(src.className || '').trim(),
    seatNo: String(src.seatNo || '').trim()
  };
}

async function applyIdentityValues(batchId, essayId, identity) {
  const res = await api('/api/identity', { batchId: batchId, essayId: essayId, identity: normalizedIdentity(identity) });
  if (!res.ok) throw new Error(res.error || '保存失败');
  const apply = function (batch) {
    if (!batch) return;
    const i = batch.essays.findIndex(function (x) { return x.id === essayId; });
    if (i > -1) batch.essays[i] = res.essay;
  };
  apply(S.current);
  apply(S.recordData);
  if (S.current && S.current.id === batchId) renderEssays();
  if (S.recordData && S.recordData.id === batchId) renderRoster(S.recordData);
  await refreshSummaries();
  if (document.getElementById('view-archive').classList.contains('on')) await renderArchive();
  return res;
}

function recordIdentityHistory(batchId, essayId, before, after) {
  const oldValue = normalizedIdentity(before);
  const newValue = normalizedIdentity(after);
  recordHistory({
    key: 'identity:' + batchId + ':' + essayId,
    undo: function () { return applyIdentityValues(batchId, essayId, oldValue); },
    redo: function () { return applyIdentityValues(batchId, essayId, newValue); }
  });
}

/* 保存结果卡里的学生信息（姓名 / 班级 / 考号）：手工填和「点候选姓名」都走这里 */
async function saveIdentityFromCard(essayId) {
  const gv = (p) => { const el = document.getElementById(p + '-' + essayId); return el ? el.value.trim() : ''; };
  const batchId = (S.current && S.current.id) || S.recordBatch;
  if (!batchId) return;
  const batch = (S.current && S.current.id === batchId) ? S.current : S.recordData;
  const essay = batch && batch.essays.find(function (x) { return x.id === essayId; });
  const before = essay && essay.identity || {};
  const after = { name: gv('idn'), className: gv('idc'), seatNo: gv('ids') };
  try {
    await applyIdentityValues(batchId, essayId, after);
    if (normalizedIdentity(before).name !== normalizedIdentity(after).name ||
        normalizedIdentity(before).className !== normalizedIdentity(after).className ||
        normalizedIdentity(before).seatNo !== normalizedIdentity(after).seatNo) {
      recordIdentityHistory(batchId, essayId, before, after);
    }
  } catch (err) {
    alert('保存失败：' + err.message);
  }
}

document.getElementById('modalClose').addEventListener('click', function () {
  document.getElementById('modal').classList.remove('on');
});

/* 复核表单里改分时实时合计：避免四维加起来对不上总分 */
document.getElementById('essayList').addEventListener('input', function (ev) {
  const t = ev.target;
  const id = S.editing;
  if (!t || !t.id || !id || t.id.indexOf('rv-') !== 0) return;
  const box = document.getElementById('rvsum-' + id);
  if (!box) return;
  const val = (p) => Number((document.getElementById(p + '-' + id) || {}).value) || 0;
  const sum = val('rv-c') + val('rv-l') + val('rv-s') + val('rv-h');
  const sc = val('rv-score');
  box.style.color = sum === sc ? '' : 'var(--warn)';
  box.textContent = sum === sc
    ? '四维合计 ' + sum + ' 分 ＝ 最终得分 ' + sc + ' 分 ✓'
    : '⚠ 四维合计 ' + sum + ' 分，最终得分 ' + sc + ' 分，差 ' + Math.abs(sc - sum) + ' 分';
});

document.getElementById('reviewDrawer').addEventListener('input', function (ev) {
  const t = ev.target;
  const id = S.editing;
  if (!t || !t.id || !id || t.id.indexOf('rv-') !== 0) return;
  const box = document.getElementById('rvsum-' + id);
  if (!box) return;
  const val = (p) => Number((document.getElementById(p + '-' + id) || {}).value) || 0;
  const sum = val('rv-c') + val('rv-l') + val('rv-s') + val('rv-h');
  const sc = val('rv-score');
  box.style.color = sum === sc ? '' : 'var(--warn)';
  box.textContent = sum === sc
    ? '四维合计 ' + sum + ' 分 ＝ 最终得分 ' + sc + ' 分 ✓'
    : '⚠ 四维合计 ' + sum + ' 分，最终得分 ' + sc + ' 分，差 ' + Math.abs(sc - sum) + ' 分';
  scheduleReviewAutosave(id);
});

document.getElementById('reviewDrawer').addEventListener('change', function (ev) {
  const id = ev.target && ev.target.id;
  const m = /^id[ncs]-/.exec(id || '');
  if (!m || !S.editing) return;
  saveIdentityFromCard(S.editing);
});

document.getElementById('reviewDrawerClose').addEventListener('click', closeReviewDrawer);
document.getElementById('drawerBackdrop').addEventListener('click', function () {
  closeReviewDrawer();
  closeStudentDrawer();
});
document.getElementById('modal').addEventListener('click', function (ev) {
  if (ev.target === this) this.classList.remove('on');
});
/* Esc 一层一层关：先关放大图，再关雷同浮层，最后关「某一篇详情」 */
document.addEventListener('keydown', function (ev) {
  if (ev.key !== 'Escape') return;
  const m = document.getElementById('modal');
  if (m && m.classList.contains('on')) { m.classList.remove('on'); return; }
  const d = document.getElementById('dupModal');
  if (d && d.classList.contains('on')) { closeDupOverlay(); return; }
  const r = document.getElementById('recModal');
  if (r && r.classList.contains('on')) { r.classList.remove('on'); return; }
  const review = document.getElementById('reviewDrawer');
  if (review && review.classList.contains('on')) { closeReviewDrawer(); return; }
  const stu = document.getElementById('stuDetail');
  if (stu && stu.style.display === 'block') closeStudentDrawer();
});

/* ==================================================================
   记录与统计
   ================================================================== */
function renderBatchList() {
  const box = document.getElementById('batchList');
  if (!S.batches.length) {
    box.innerHTML = '<div class="empty"><div class="ic">' + icon('folder', 34) + '</div>还没有历史批次</div>';
    return;
  }
  box.innerHTML = S.batches.map(function (b) {
    return '<div class="batchrow' + (S.recordBatch === b.id ? ' on' : '') + '" data-bid="' + b.id + '">' +
      '<div class="info"><b>' + esc(b.title) + '</b>' +
      '<span>' + fmtDate(b.createdAt) + (batchDisplayClass(b) ? '　·　' + esc(batchDisplayClass(b)) : '') + '</span></div>' +
      '<span class="pill">已批改 ' + b.done + ' / ' + b.count + '</span>' +
      '</div>';
  }).join('');
}

document.getElementById('batchList').addEventListener('click', function (ev) {
  const row = ev.target.closest('[data-bid]');
  if (!row) return;
  S.recordBatch = row.dataset.bid;
  renderBatchList();
  renderRecords();
});

async function renderRecords() {
  const id = S.recordBatch || (S.current ? S.current.id : (S.batches[0] && S.batches[0].id));
  if (!id) {
    document.getElementById('statCard').style.display = 'none';
    document.getElementById('rosterCard').style.display = 'none';
    return;
  }
  const r = await api('/api/batch/get', { id: id });
  if (!r.ok) { alert('读取批次失败：' + (r.error || '未知错误')); return; }
  const b = r.batch;
  S.recordBatch = id;
  S.recordData = b;

  const scored = b.essays.map((e) => ({ e: e, r: eff(e) }))
    .filter((x) => x.r && x.r.score !== undefined && !isEmptyResult(x.r));
  const nums = scored.map((x) => Number(x.r.score));
  const avg = nums.length ? (nums.reduce((a, c) => a + c, 0) / nums.length) : 0;
  const max = nums.length ? Math.max.apply(null, nums) : 0;
  const min = nums.length ? Math.min.apply(null, nums) : 0;
  const rev = b.essays.filter((e) => e.reviewed).length;

  document.getElementById('statCard').style.display = 'block';
  document.getElementById('statSub').textContent = b.title + (batchDisplayClass(b) ? ' · ' + batchDisplayClass(b) : '');
  document.getElementById('stats').innerHTML =
    statBox('已批改', scored.length, '/ ' + b.essays.length + ' 篇') +
    statBox('班级平均', nums.length ? avg.toFixed(1) : '—', '/ 25') +
    statBox('最高分', nums.length ? max : '—', '/ 25') +
    statBox('教师已复核', rev, '/ ' + b.essays.length + ' 篇');

  const buckets = [0, 0, 0, 0, 0];
  nums.forEach(function (n) {
    if (n >= 21) buckets[0]++; else if (n >= 16) buckets[1]++;
    else if (n >= 11) buckets[2]++; else if (n >= 6) buckets[3]++; else buckets[4]++;
  });
  const names = ['一档 优秀', '二档 良好', '三档 合格', '四档 较差', '五档 极差'];
  // 与档次角标同源：颜色只在 styles.css 的 token 层定义，这里引用变量
  const colors = ['var(--t1)', 'var(--t2)', 'var(--t3)', 'var(--t4)', 'var(--t5)'];
  const totalN = nums.length || 1;
  document.getElementById('dist').innerHTML = '<div style="font-size:13px;font-weight:700;margin:6px 0 10px">档次分布</div>' +
    names.map(function (n, i) {
      const pct = Math.round((buckets[i] / totalN) * 100);
      return '<div class="r"><span class="nm">' + n + '</span><span class="bar"><i style="width:' + pct + '%;background:' + colors[i] + '"></i></span>' +
        '<span class="ct">' + buckets[i] + ' 人</span></div>';
    }).join('');

  renderAnalysis(b);
  renderClassAnalysis(b);

  // 成绩明细已并进登分表（renderRoster 里点行展开），这里不再单独渲染一张表
  backfillIdentifiers(id).then(function (n) {
    if (n) {
      api('/api/batch/get', { id: id }).then(function (r2) {
        if (r2.ok) { S.recordData = r2.batch; renderRoster(r2.batch); }
      });
    }
  });
  renderRoster(b);
}

/* 旧数据没有作文标识时，本地从识别原文补出标题与首句（不调 AI，零成本），每批次只跑一次 */
const backfilled = new Set();
async function backfillIdentifiers(batchId) {
  if (backfilled.has(batchId)) return 0;
  backfilled.add(batchId);
  try {
    const r = await api('/api/backfill', { batchId: batchId });
    // filled = 补出的作文标识，named = 从文件名补出的姓名，两者任一有变化都要重画表格
    return r.ok ? ((r.filled || 0) + (r.named || 0)) : 0;
  } catch (e) { return 0; }
}

/* 登分表：编号 + 姓名/考号 + 标题 + 首句 + 得分。姓名等可直接在表里输入。 */
/* 班级整体情况分析：纯本地统计，不额外花模型的钱。
   四维平均分看弱项、要点漏写率看教学盲点、错误类型看共性、词数看硬性扣分风险。 */
function renderAnalysis(b) {
  const box = document.getElementById('analysis');
  const scored = b.essays.map(function (e) { return { e: e, r: eff(e) }; })
    .filter(function (x) { return x.r && x.r.score !== undefined && !isEmptyResult(x.r); });
  const n = scored.length;
  if (!n) { box.innerHTML = ''; return; }

  // 四维平均
  const dim = { content: 0, language: 0, structure: 0, handwriting: 0 };
  scored.forEach(function (x) {
    const d = x.r.dimensions || {};
    ['content', 'language', 'structure', 'handwriting'].forEach(function (k) {
      dim[k] += Number(d[k]) || 0;
    });
  });
  ['content', 'language', 'structure', 'handwriting'].forEach(function (k) {
    dim[k] = Math.round(dim[k] / n * 10) / 10;
  });

  // 要点漏写率（按批次核心要点的顺序，找不到同名的就跳过）
  const pts = [];
  (b.points || []).forEach(function (pt, i) {
    let miss = 0, seen = 0;
    scored.forEach(function (x) {
      const pd = x.r.pointsDetail || [];
      let p = pd[i];
      if (!p) p = pd.find(function (q) { return q.point && q.point === pt; });
      if (!p) return;
      seen++;
      if (!p.covered) miss++;
    });
    if (seen) pts.push({ point: pt, miss: miss, seen: seen, rate: Math.round(miss / seen * 100) });
  });

  // 错误类型聚合（来自逐句纠错的 type）
  const tc = {};
  scored.forEach(function (x) {
    ((x.e.ai && x.e.ai.errors) || []).forEach(function (er) {
      const t = String((er && er.type) || '').trim() || '未分类';
      tc[t] = (tc[t] || 0) + 1;
    });
  });
  const top = Object.keys(tc).map(function (t) { return { t: t, n: tc[t] }; })
    .sort(function (a, b2) { return b2.n - a.n; }).slice(0, 6);

  // 词数
  let under = 0, over = 0;
  scored.forEach(function (x) {
    const w = x.r.wordCount;
    if (w && w < 80) under++;
    else if (w && w > 120) over++;
  });

  let h = '<div class="ana-h"><span class="dot">✦</span>班级整体情况分析<span class="sub">基于 ' + n + ' 篇已批改作文</span></div>';

  h += '<div class="dims ana-dims">' +
    dimBox('内容', dim.content, 10) + dimBox('语言', dim.language, 10) +
    dimBox('结构', dim.structure, 3) + dimBox('书写', dim.handwriting, 2) + '</div>';

  if (pts.length) {
    const worst = pts.slice().sort(function (a, b2) { return b2.rate - a.rate; });
    h += '<div class="blk ana-blk"><h5>要点覆盖（漏写率从高到低）</h5><ul>' +
      worst.map(function (p) {
        return '<li>' + esc(p.point) + '　漏写 ' + p.miss + '/' + p.seen + ' 篇（' + p.rate + '%）</li>';
      }).join('') + '</ul></div>';
  }

  if (top.length) {
    h += '<div class="blk ana-blk"><h5>常见错误类型</h5><div class="tags">' +
      top.map(function (t) { return '<span class="tag"><b>' + esc(t.t) + '</b><span>' + t.n + ' 处</span></span>'; }).join('') +
      '</div></div>';
  }

  if (under || over) {
    h += '<div class="blk ana-blk"><h5>词数提醒</h5><ul>' +
      (under ? '<li>低于 80 词：' + under + ' 篇（中考标准要扣 2 分）</li>' : '') +
      (over ? '<li>超出 120 词：' + over + ' 篇（酌情扣分）</li>' : '') +
      '</ul></div>';
  }

  box.innerHTML = h;
}

/* AI 班级共性分析 + 教学建议：按需生成，生成结果存到批次上 */
function renderClassAnalysis(b) {
  const box = document.getElementById('classAi');
  const ca = b.classAnalysis;
  if (!ca) {
    box.innerHTML = '<div class="ana-h"><span class="dot">✦</span>AI 共性分析与教学建议</div>' +
      '<button class="btn sm" id="btnGenClass">生成班级共性分析</button>';
    return;
  }
  let h = '<div class="ana-h"><span class="dot">✦</span>AI 共性分析与教学建议' +
    '<span class="sub">生成于 ' + fmtDate(ca.createdAt) + '</span></div>';
  if (ca.commonStrengths && ca.commonStrengths.length) {
    h += '<div class="blk ana-blk"><h5>全班做得好的地方</h5><ul>' +
      ca.commonStrengths.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul></div>';
  }
  if (ca.commonProblems && ca.commonProblems.length) {
    h += '<div class="blk warn ana-blk"><h5>共性存在的问题</h5><ul>' +
      ca.commonProblems.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul></div>';
  }
  if (ca.guidance && ca.guidance.length) {
    h += '<div class="blk ana-blk"><h5>下一阶段教学建议</h5><ul>' +
      ca.guidance.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul></div>';
  }
  h += '<button class="btn sm ghost" id="btnGenClass">重新生成</button>';
  box.innerHTML = h;
}

/* 展开区的成绩明细内容（与工作台展开行同一套紧凑形式）。
   独立成「内容函数」是给两个壳共用：登分表的 rdet 行、工作台展开行（后者还要加操作按钮）。 */
function rosterDetailInner(e, r) {
  const has = r && !isEmptyResult(r);
  const idf = e.identifier || {};
  if (!has) {
    return '<div class="note" style="margin:2px 0">尚未批改。</div>' +
      '<div style="font-size:12.5px;line-height:1.9">标题：' + esc(idf.title || '未写标题') +
      '　·　首句：' + esc(idf.firstSentence || '—') + '</div>';
  }
  const d = r.dimensions || {};
  let h = '<div class="dims" style="margin:2px 0">' +
    dimBox('内容', d.content, 10) + dimBox('语言', d.language, 10) +
    dimBox('结构', d.structure, 3) + dimBox('书写', d.handwriting, 2) + '</div>';
  if (r.wordCount) h += '<div style="font-size:12px;color:var(--ink2);margin:2px 0 6px">识别词数 ' + r.wordCount + ' 词</div>';
  const gt = dimTotal(r);
  const gp = scoreGap(r);
  if (gt !== null && gp !== 0) {
    h += '<div class="blk warn"><h5>得分口径待核对</h5>' +
      '四维合计 <b>' + gt + '</b> 分，最终得分 <b>' + r.score + '</b> 分，差 <b>' + Math.abs(gp) + '</b> 分。' +
      '要改分数，去批改工作台点「教师复核 / 修改」。</div>';
  }
  if (r.pointsDetail && r.pointsDetail.length) {
    const miss = r.pointsDetail.filter((p) => !p.covered).length;
    h += '<div class="blk points ' + (miss ? 'warn' : '') + '"><h5>要点核对　' +
      (r.pointsDetail.length - miss) + ' / ' + r.pointsDetail.length + ' 已覆盖' +
      (miss ? '　缺 ' + miss + ' 个 → 已降档' : '　全部覆盖') + '</h5><ul>' +
      r.pointsDetail.map(function (p) {
        return '<li><span class="mk ' + (p.covered ? 'y' : 'n') + '">' + (p.covered ? '✓' : '✗') + '</span>' +
          '<span>' + esc(p.point) + (p.note ? '　<span class="nt">' + esc(p.note) + '</span>' : '') + '</span></li>';
      }).join('') + '</ul></div>';
  }
  const eb = errorsBlock(e.ai && e.ai.errors);
  if (eb) h += '<div style="max-height:230px;overflow:auto">' + eb + '</div>';
  h += plagiarismBlock(e.ai && e.ai.plagiarism);
  const duoA = [];
  if (r.deductions && r.deductions.length) {
    duoA.push('<div class="blk warn" style="flex:1;min-width:250px"><h5>硬性扣分</h5><ul>' +
      r.deductions.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul></div>');
  }
  const tn = teacherNoteBlock(r.teacherNote);
  if (tn) duoA.push('<div style="flex:1;min-width:250px">' + tn + '</div>');
  if (duoA.length === 2) {
    h += '<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-start">' + duoA.join('') + '</div>';
  } else if (duoA.length) h += duoA[0];
  const duoB = [];
  if (r.problems && r.problems.length) {
    duoB.push('<div class="blk warn" style="flex:1;min-width:250px"><h5>核心问题</h5><ul>' +
      r.problems.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul></div>');
  }
  if (r.suggestions && r.suggestions.length) {
    duoB.push('<div class="blk" style="flex:1;min-width:250px"><h5>改进建议</h5><ul>' +
      r.suggestions.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul></div>');
  }
  if (duoB.length === 2) {
    h += '<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-start">' + duoB.join('') + '</div>';
  } else if (duoB.length) h += duoB[0];
  if (r.comment) h += '<div class="blk"><h5>综合评语</h5><div class="ta">' + esc(r.comment) + '</div></div>';
  if (r.transcription) h += '<div class="blk"><h5>识别原文</h5><div class="ta mono" style="max-height:190px;overflow:auto">' + esc(r.transcription) + '</div></div>';
  return h;
}

/* 登分表展开行壳 */
function rosterDetailRow(e, r) {
  return '<tr class="rdet"><td></td><td colspan="9" ' +
    'style="background:rgba(37,99,235,.05);padding:10px 14px;max-height:480px;overflow:auto">' +
    rosterDetailInner(e, r) + '</td></tr>';
}

/* 登分表 / 工作台共用的「作文行」：勾选、编号、行内身份编辑、得分/档次/状态、原卷、展开箭头。
   marksHtml 追加在状态列（工作台用它放雷同/抄袭小角标）。 */
function essayRowHtml(e, b, marksHtml) {
  const r = hasResult(e) ? eff(e) : null;
  const idt = e.identity || {};
  const src = (idt.source === 'manual' ? '教师填写'
    : (idt.source === 'roster' ? '名单核定'
      : (idt.source === 'filename' ? '文件名' : (idt.source === 'ai' ? '卷面识别' : ''))));
  const box = (f, val, ph, w) => '<input type="text" class="rin' + (val ? ' filled' : '') +
    '" data-rf="' + f + '" data-re="' + e.id + '" value="' + esc(val || '') +
    '" placeholder="' + esc(ph) + '"' + (w ? ' style="min-width:' + w + '"' : '') + '>';
  const ck = S.ck || (S.ck = new Set());
  const open = S.rowOpen || (S.rowOpen = new Set());
  return '<tr data-row="' + e.id + '" style="cursor:pointer">' +
    '<td><input type="checkbox" class="rowck" data-ck="' + e.id + '"' + (ck.has(String(e.id)) ? ' checked' : '') + '></td>' +
    '<td><b>' + e.no + ' 号</b></td>' +
    '<td>' + box('name', idt.name, '点这里填') +
      '<span class="saved" data-sv="' + e.id + '">已存</span>' +
      (src ? '<div style="font-size:11px;color:var(--ink3);padding-left:7px">' + src + '</div>' : '') +
      ((e.nameCandidates || []).length
        ? '<div style="font-size:11px;padding-left:7px;line-height:1.7">候选：' +
          e.nameCandidates.map(function (c) {
            const nm = typeof c === 'string' ? c : c.name;
            const from = (c && c.from) === 'roster' ? '名单' : ((c && c.from) === 'archive' ? '档案' : '卷面认出');
            return '<a href="#" data-cand="' + esc(nm) + '" data-re="' + e.id + '" style="margin-right:7px">' +
              esc(nm) + '<i style="font-style:normal;color:var(--ink3);font-size:10px">(' + from + ')</i></a>';
          }).join('') + '</div>'
        : '') + '</td>' +
    '<td>' + box('className', idt.className, b.className || '—', '90px') + '</td>' +
    '<td>' + box('seatNo', idt.seatNo, '—', '80px') + '</td>' +
    '<td><b>' + (r && r.score !== undefined ? r.score : '—') + '</b>' +
      (r && r.score !== undefined && scoreGap(r) !== 0
        ? '<span class="badge bg-warn" style="margin-left:6px">待核</span>' : '') +
    '</td>' +
    '<td>' + (r && r.tier ? '<span class="badge ' + tierClass(r.score) + '">' + esc(r.tier) + '</span>' : '—') + '</td>' +
    '<td>' + (e.reviewed ? '<span class="badge bg-rev">已复核</span>'
      : (r ? '<span class="badge bg-done">AI 初评</span>' : '<span class="badge bg-pend">未批改</span>')) +
      (marksHtml || '') + '</td>' +
    '<td>' + (e.file
      ? '<img class="paper-thumb" src="/uploads/' + esc(e.file) + '" data-zoom="/uploads/' + esc(e.file) +
        '" data-cap="' + e.no + ' 号作文原卷" alt="' + e.no + ' 号作文原卷">'
      : '<span style="color:var(--ink3)">—</span>') + '</td>' +
    '<td style="color:var(--ink3);text-align:center">' + (open.has(String(e.id)) ? '▾' : '▸') + '</td></tr>';
}

function renderRoster(b) {
  const card = document.getElementById('rosterCard');
  if (!b.essays.length) { card.style.display = 'none'; return; }
  card.style.display = 'block';
  fillClassBar('', b);

  const ck = S.ck || (S.ck = new Set());
  const open = S.rowOpen || (S.rowOpen = new Set());
  const shown = applyEssayGrid(b.essays, 'roster', b);
  let html = '<thead><tr><th style="width:26px"><input type="checkbox" id="ckHead"></th>' +
    gridSortHead('roster', 'no', '编号') +
    gridSortHead('roster', 'name', '姓名') +
    gridSortHead('roster', 'className', '班级') +
    gridSortHead('roster', 'seatNo', '考号') +
    gridSortHead('roster', 'score', '得分') +
    gridSortHead('roster', 'tier', '档次') +
    gridSortHead('roster', 'status', '状态') +
    '<th>原卷</th><th style="width:30px"></th></tr>' +
    '<tr class="grid-filter-row"><th></th>' +
    gridFilterHead('roster', 'no', '编号') +
    gridFilterHead('roster', 'name', '姓名') +
    gridFilterHead('roster', 'className', '班级') +
    gridFilterHead('roster', 'seatNo', '考号') +
    gridFilterHead('roster', 'score', '得分') +
    gridFilterHead('roster', 'tier', '档次') +
    gridFilterHead('roster', 'status', '状态') +
    '<th></th><th></th></tr></thead><tbody>';
  shown.forEach(function (e) {
    const r = hasResult(e) ? eff(e) : null;
    html += essayRowHtml(e, b);
    if (open.has(String(e.id))) html += rosterDetailRow(e, r);
  });
  html += '</tbody>';
  document.getElementById('rosterTable').innerHTML = html;
  const hc = document.getElementById('ckHead');
  if (hc) hc.checked = shown.length > 0 && shown.every((e) => ck.has(String(e.id)));
}

/* ---- 一键填写班级：一个批次里混了几个班的卷子时批量补 ---- */
function knownClasses() {
  const list = [];
  const add = function (v) {
    const s = String(v || '').trim();
    if (s && list.indexOf(s) === -1) list.push(s);
  };
  S.batches.forEach(function (b) { add(b.className); });
  [S.current, S.recordData].forEach(function (b) {
    if (b && b.essays) b.essays.forEach(function (e) { add((e.identity || {}).className); });
  });
  if (S.archive && S.archive.classes) S.archive.classes.forEach(function (c) { add(c.className); });
  return list;
}
function refreshClassOptions() {
  document.getElementById('clsOptions').innerHTML =
    knownClasses().map(function (c) { return '<option value="' + esc(c) + '"></option>'; }).join('');
}
/* p = 工具行前缀：登分表是 ''（index.html 里的静态元素），工作台表格是 'wb'（随表格注入） */
function fillClassBar(p, b) {
  refreshClassOptions();
  const input = document.getElementById(p + 'clsFillInput');
  if (input && !input.value) input.value = (b && b.className) || '';
  // 勾选只在当前批次内生效，切批次时清掉别的批次残留下的勾
  const ck = S.ck || (S.ck = new Set());
  const ids = new Set(((b && b.essays) || []).map((e) => String(e.id)));
  Array.from(ck).forEach(function (id) { if (!ids.has(id)) ck.delete(id); });
  const blank = ((b && b.essays) || []).filter(function (e) {
    return !String((e.identity || {}).className || '').trim();
  }).length;
  const hint = document.getElementById(p + 'clsFillHint');
  if (hint) hint.textContent = blank
    ? '这一批还有 ' + blank + ' 篇没填班级'
    : '这一批每篇都已有班级';
  updateClsFillCount(p);
}
/* 「填到勾选的 N 篇」按钮上的计数（登分表与工作台两份都刷新） */
function updateClsFillCount(p) {
  const prefixes = p ? [p] : ['', 'wb'];
  prefixes.forEach(function (q) {
    const b = q === 'wb' ? S.current : (S.recordData || S.current);
    const ck = S.ck || (S.ck = new Set());
    const n = ((b && b.essays) || []).filter(function (e) { return ck.has(String(e.id)); }).length;
    const btn = document.getElementById(q + 'btnFillClassSelected');
    if (btn) btn.disabled = !n;
    const cnt = document.getElementById(q + 'clsFillCount');
    if (cnt) cnt.textContent = n;
  });
}
/* 勾选辅助：blankOnly = 只勾班级空白的；false = 全勾 */
function selectRows(p, blankOnly) {
  const b = p === 'wb' ? S.current : (S.recordData || S.current);
  if (!b || !b.essays) return;
  const ck = S.ck || (S.ck = new Set());
  let rows = b.essays;
  if (p === 'wb') rows = rows.filter(function (e) { return essayMatch(e, S.essayFilter, dupRedEssayIds()); });
  rows = applyEssayGrid(rows, p === 'wb' ? 'wb' : 'roster', b);
  rows.forEach(function (e) {
    const blank = !String((e.identity || {}).className || '').trim();
    if (!blankOnly || blank) ck.add(String(e.id));
  });
  if (p === 'wb') renderEssays(); else renderRoster(b);
}
async function fillClass(p) {
  const id = p === 'wb' ? (S.current && S.current.id) : (S.recordBatch || (S.current && S.current.id));
  if (!id) { alert('请先选择一个批次'); return; }
  const cls = document.getElementById((p || '') + 'clsFillInput').value.trim();
  if (!cls) { alert('请先填写班级名称'); return; }
  const ck = S.ck || (S.ck = new Set());
  const ids = Array.from(ck);
  if (!ids.length) { alert('还没有勾选任何一篇：在表的第一列勾上要填的作文，或点「选空白 / 全选」。'); return; }
  const r = await api('/api/class/fill', { batchId: id, className: cls, mode: 'selected', essayIds: ids });
  if (!r.ok) { alert('填写失败：' + r.error); return; }
  alert(r.filled
    ? '已把「' + cls + '」填到勾选的 ' + r.filled + ' 篇。'
    : '勾选的篇目班级本来就已经是「' + cls + '」，没有需要改动的。');
  S.ck.clear();
  if (S.recordData && S.recordData.id === id) await renderRecords();
  if (S.current && S.current.id === id) { await refreshCurrent(); renderWorkbench(); }
}
document.getElementById('btnFillClassSelected').addEventListener('click', function () { fillClass(''); });
document.getElementById('ckBlank').addEventListener('click', function () { selectRows('', true); });
document.getElementById('ckAll').addEventListener('click', function () { selectRows('', false); });
document.getElementById('ckNone').addEventListener('click', function () {
  (S.ck || (S.ck = new Set())).clear();
  const b = S.recordData || S.current;
  if (S.current) renderEssays();
  if (b && b.essays) renderRoster(b);
});

/* 登分表行内勾选框：维护 S.ck 并刷新计数（不整表重画，不打断输入） */
document.getElementById('rosterTable').addEventListener('change', function (ev) {
  const el = ev.target;
  const ck = S.ck || (S.ck = new Set());
  if (el.id === 'ckHead') {
    if (el.checked) selectRows(false);
    else {
      ck.clear();
      const b = S.recordData || S.current;
      if (b && b.essays) renderRoster(b); else updateClsFillCount();
    }
    return;
  }
  if (!el.classList || !el.classList.contains('rowck')) return;
  const id = el.getAttribute('data-ck');
  if (el.checked) ck.add(String(id)); else ck.delete(String(id));
  updateClsFillCount();
  const hc = document.getElementById('ckHead');
  if (hc) {
    const b = S.recordData || S.current;
    hc.checked = !!b && b.essays.length > 0 && b.essays.every((e) => ck.has(String(e.id)));
  }
});

/* 点行（输入框 / 候选 / 缩略图 / 勾选框以外的地方）→ 展开或收起这一篇的成绩明细 */
document.getElementById('rosterTable').addEventListener('click', function (ev) {
  if (ev.target.closest('input, a, button, img, .rin')) return;
  const tr = ev.target.closest('tr[data-row]');
  if (!tr) return;
  const id = String(tr.getAttribute('data-row'));
  const open = S.rowOpen || (S.rowOpen = new Set());
  if (open.has(id)) open.delete(id); else open.add(id);
  renderRoster(S.recordData || S.current);
});

/* 生成 / 重新生成班级共性分析 */
document.getElementById('classAi').addEventListener('click', async function (ev) {
  const b = ev.target.closest('#btnGenClass');
  if (!b) return;
  const id = S.recordBatch || (S.current && S.current.id);
  if (!id) { alert('请先选择一个批次'); return; }
  b.disabled = true;
  const old = b.textContent;
  b.textContent = '生成中…（约十几秒）';
  const r = await api('/api/class/analysis', { batchId: id });
  if (!r.ok) {
    b.disabled = false;
    b.textContent = old;
    alert('生成失败：' + (r.error || '未知错误'));
    return;
  }
  await renderRecords();
});

/* 保存表格某一行（三个字段一起提交，因为接口是整体覆盖）。
   tableSel：'#rosterTable'（登分表）或 '#wbTable'（工作台表格），同一篇可能在两张表里。 */
async function saveRosterRow(essayId, tableSel) {
  const row = document.querySelector((tableSel || '#rosterTable') + ' tr[data-row="' + essayId + '"]');
  if (!row) return;
  const val = (f) => { const el = row.querySelector('[data-rf="' + f + '"]'); return el ? el.value.trim() : ''; };
  const identity = { name: val('name'), className: val('className'), seatNo: val('seatNo') };
  const batchId = (tableSel === '#wbTable')
    ? (S.current && S.current.id)
    : (S.recordBatch || (S.current && S.current.id));
  if (!batchId) return;
  const batch = tableSel === '#wbTable' ? S.current : (S.recordData || S.current);
  const essay = batch && batch.essays.find(function (x) { return x.id === essayId; });
  const before = essay && essay.identity || {};
  if (normalizedIdentity(before).name === normalizedIdentity(identity).name &&
      normalizedIdentity(before).className === normalizedIdentity(identity).className &&
      normalizedIdentity(before).seatNo === normalizedIdentity(identity).seatNo) return;
  try {
    await applyIdentityValues(batchId, essayId, identity);
    recordIdentityHistory(batchId, essayId, before, identity);
  } catch (err) {
    alert('保存失败：' + err.message);
  }
}

/* 姓名栏回车 → 跳到下一行的姓名栏，方便连续录入 */
document.getElementById('rosterTable').addEventListener('keydown', function (ev) {
  const el = ev.target;
  if (!el.classList || !el.classList.contains('rin')) return;
  if (ev.key === 'Enter') {
    ev.preventDefault();
    el.blur();
    // 只跳主行（tr[data-row]）：展开出来的成绩明细行不是登分行，跳过
    const rows = Array.prototype.slice.call(document.querySelectorAll('#rosterTable tbody tr[data-row]'));
    const idx = rows.indexOf(el.closest('tr'));
    const next = rows[idx + 1];
    if (next) {
      const n = next.querySelector('[data-rf="name"]');
      if (n) n.focus();
    }
  } else if (ev.key === 'Escape') {
    el.blur();
  }
});

/* 登分表里的「候选」姓名点一下 → 填进姓名栏并保存 */
document.getElementById('rosterTable').addEventListener('click', function (ev) {
  const a = ev.target.closest('[data-cand]');
  if (!a) return;
  ev.preventDefault();
  const id = a.getAttribute('data-re');
  const row = document.querySelector('#rosterTable tr[data-row="' + id + '"]');
  const input = row && row.querySelector('[data-rf="name"]');
  if (!input) return;
  input.value = a.getAttribute('data-cand');
  input.classList.add('filled');
  saveRosterRow(id);
});

/* 登分表里的「原卷」缩略图点一下 → 用已有放大弹层看整张原卷 */
document.getElementById('rosterTable').addEventListener('click', function (ev) {
  const img = ev.target.closest('.paper-thumb');
  if (!img) return;
  ev.preventDefault();
  document.getElementById('modalImg').src = img.getAttribute('data-zoom');
  document.getElementById('modalCap').textContent = img.getAttribute('data-cap') || '作文原图';
  document.getElementById('modal').classList.add('on');
});

/* ---- 班级名单：贴一次名单，之后所有批次的考号都能对上人 ----
   手写的「同学A」可能连笔成谁都认不出，但旁边那个「24」是阿拉伯数字，好认得多。
   有班级名单，就能「认到 24 号 → 名单里 24 号是同学A」把姓名定下来。 */
async function openRosterEditor() {
  const cls = (S.current && S.current.className) || (S.recordData && S.recordData.className) || '';
  const r = await api('/api/class/list' + (cls ? '?className=' + encodeURIComponent(cls) : ''));
  if (!r.ok) { alert('读取名单失败：' + (r.error || '')); return; }
  const cur = r.students || [];
  const body = document.getElementById('recBody');
  body.innerHTML =
    '<h5 style="margin:0 0 4px">班级名单</h5>' +
    '<div class="row" style="margin:10px 0 6px">' +
      '<div style="flex:1"><label class="lb">班级名称</label>' +
        '<input type="text" id="rostCls" value="' + esc(cls) + '" placeholder="如 九二班"></div>' +
    '</div>' +
    '<label class="lb">名单</label>' +
    '<textarea id="rostText" style="min-height:260px;font-size:13px;line-height:1.8" placeholder="24 同学A&#10;3 同学B&#10;35 同学C"></textarea>' +
    '<div class="btn-row" style="margin-top:12px">' +
      '<button class="btn orange" id="rostSave">保存名单</button>' +
      '<button class="btn ghost" id="rostClose">关闭</button>' +
      '<span class="hint" id="rostHint">' + (cur.length ? '当前已存 ' + cur.length + ' 人' : '这个班还没有名单') + '</span>' +
    '</div>' +
    '';
  document.getElementById('recCap').textContent = '班级名单';
  document.getElementById('recModal').classList.add('on');
  const ta = document.getElementById('rostText');
  if (cur.length) {
    ta.value = cur.map(function (s) { return (s.seatNo ? s.seatNo + ' ' : '') + s.name; }).join('\n');
  }
  ta.focus();

  document.getElementById('rostClose').addEventListener('click', function () {
    document.getElementById('recModal').classList.remove('on');
  });
  document.getElementById('rostSave').addEventListener('click', async function () {
    const className = document.getElementById('rostCls').value.trim();
    const text = ta.value;
    if (!className) { alert('请先填写班级名称'); return; }
    const res = await api('/api/class/list', { className: className, text: text });
    if (!res.ok) { alert('保存失败：' + (res.error || '')); return; }
    document.getElementById('rostHint').textContent = '已保存 ' + res.saved + ' 人';
    document.getElementById('recModal').classList.remove('on');
    alert('已保存「' + res.className + '」名单 ' + res.saved + ' 人。\n\n' +
      '名单已更新。');
  });
}
document.getElementById('btnRosterList').addEventListener('click', openRosterEditor);
document.getElementById('btnRosterList2').addEventListener('click', openRosterEditor);

/* 批量再认一遍姓名：整批照片都没认到名字时用，一篇几秒 */
document.getElementById('btnScanNames').addEventListener('click', async function (ev) {
  const btn = ev.target;
  if (!S.settings.hasKey) { alert('请先到「设置」配置 AI 接口'); return; }
  const id = S.recordBatch || (S.current && S.current.id);
  if (!id) { alert('请先选择一个批次'); return; }
  const b = S.recordData && S.recordData.id === id ? S.recordData : S.current;
  if (!b) return;
  const targets = b.essays.filter(function (e) { return !((e.identity || {}).name); });
  if (!targets.length) { alert('这一批每篇都已经有姓名了。\n\n想对已经认出来的姓名再用名单核一遍，就点开某一篇、用里面的「识别姓名」。'); return; }
  if (!confirm('将为这 ' + targets.length + ' 篇还没有姓名的作文各跑一次「卷首识别 + 名单核对」。\n\n' +
    '每篇约几秒，按图片计费。识别不到时不会乱填，只会把候选列出来让你点。是否继续？')) return;
  const hint = document.getElementById('nameScanHint');
  btn.disabled = true;
  let ok = 0, got = 0;
  for (let i = 0; i < targets.length; i++) {
    if (hint) hint.textContent = '识别姓名 ' + (i + 1) + '/' + targets.length + '…';
    try {
      const res = await api('/api/identity/scan', { batchId: id, essayId: targets[i].id });
      if (res.ok) {
        ok++;
        if ((res.essay.identity || {}).name) got++;
        const j = b.essays.findIndex((x) => x.id === targets[i].id);
        if (j > -1) b.essays[j] = res.essay;
      }
    } catch (e) { /* 单篇失败不影响后面的 */ }
  }
  btn.disabled = false;
  if (hint) hint.textContent = '';
  await renderRecords();
  if (S.current && S.current.id === id) { await refreshCurrent(); renderWorkbench(); }
  alert('识别完成：' + ok + ' / ' + targets.length + ' 篇成功，其中 ' + got + ' 篇认到了姓名。\n\n' +
    '还没认到的那几篇：把班级名单贴一次（点「班级名单」），再点这里重跑一遍；或者直接在姓名栏手填。');
});

document.getElementById('rosterTable').addEventListener('focusout', function (ev) {
  const el = ev.target;
  if (!el.classList || !el.classList.contains('rin')) return;
  const row = el.closest('tr');
  const id = row && row.getAttribute('data-row');
  if (!id) return;
  // 与已存值比较，没变就不发请求
  const same = Array.prototype.every.call(row.querySelectorAll('.rin'), function (x) {
    const cur = (S.recordData ? (S.recordData.essays.find((e) => e.id === id) || {}).identity || {} : {})[x.getAttribute('data-rf')] || '';
    return x.value.trim() === String(cur).trim();
  });
  if (same) return;
  saveRosterRow(id);
});

/* 复制登分表用的单元格清洗：制表符 / 换行会破坏 TSV 结构；
   = + - @ 开头会被表格软件当公式执行，前补一个半角单引号固定成文本 */
function tsvCell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return s.replace(/[\t\r\n]+/g, ' ');
}

function rosterTsv(b) {
  const rows = [tsvCell(['编号', '姓名', '班级', '考号', '作文标题', '正文首句', '得分', '档次'].join('\t'))];
  b.essays.forEach(function (e) {
    const r = hasResult(e) ? eff(e) : null;
    const idt = e.identity || {};
    const idf = e.identifier || {};
    rows.push([
      e.no + ' 号', idt.name || '', idt.className || b.className || '', idt.seatNo || '',
      idf.title || '', idf.firstSentence || '',
      r && r.score !== undefined ? r.score : '', r && r.tier ? r.tier : ''
    ].map(tsvCell).join('\t'));
  });
  return rows.join('\n');
}

document.getElementById('btnRoster').addEventListener('click', function () {
  const id = S.recordBatch || (S.current && S.current.id);
  if (!id) { alert('请先选择一个批次'); return; }
  if (!confirm('这份表包含学生姓名，仅供你内部登分使用。\n文件已标注「仅内部使用」，请勿转发或上传。\n\n继续导出？')) return;
  downloadApi('/api/roster.csv?id=' + encodeURIComponent(id));
});

document.getElementById('btnCopyRoster').addEventListener('click', async function () {
  const id = S.recordBatch || (S.current && S.current.id);
  if (!id) { alert('请先选择一个批次'); return; }
  const r = await api('/api/batch/get', { id: id });
  if (!r.ok) { alert('读取失败：' + r.error); return; }
  const txt = rosterTsv(r.batch);
  const btn = this, old = btn.textContent;
  const done = function () { btn.textContent = '已复制 ✓'; setTimeout(function () { btn.textContent = old; }, 1600); };
  const fallback = function () {
    const ta = document.createElement('textarea');
    ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { btn.textContent = '请手动复制'; }
    document.body.removeChild(ta);
  };
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(txt).then(done, fallback);
  } else { fallback(); }
});

function statBox(t, v, suf) {
  return '<div class="stat"><div class="t">' + t + '</div><div class="v">' + v + '<i> ' + suf + '</i></div></div>';
}

document.getElementById('btnExport').addEventListener('click', function () {
  const id = S.recordBatch || (S.current && S.current.id);
  if (!id) { alert('先选一个批次'); return; }
  downloadApi('/api/export?id=' + encodeURIComponent(id));
});

/* ==================================================================
   学生档案：跨批次查看各班各生的多次作文成绩
   ================================================================== */
async function renderArchive() {
  const r = await api('/api/archive');
  if (!r.ok) { alert('读取档案失败：' + (r.error || '')); return; }
  S.archive = r;
  if (S.archClass === undefined) S.archClass = '';
  renderClassList();
  renderStudentList();

  const note = document.getElementById('unnamedNote');
  if (r.unlinked) {
    note.style.display = 'block';
    note.textContent = r.unlinked + ' 篇作文未归档';
  } else {
    note.style.display = 'none';
  }
}

function renderClassList() {
  const r = S.archive;
  if (!r) return;
  const all = document.getElementById('classList');
  let html = '<div class="chips">';
  html += '<div class="chip' + (S.archClass === '' ? ' on' : '') + '" data-cls="">' +
    '<b>全部班级</b><span>' + r.students.length + ' 名学生 · ' +
    r.classes.reduce(function (a, c) { return a + c.essays; }, 0) + ' 篇作文</span></div>';
  r.classes.forEach(function (c) {
    html += '<div class="chip' + (S.archClass === c.className ? ' on' : '') + '" data-cls="' + esc(c.className) + '">' +
      '<b>' + esc(c.className) + '</b>' +
      '<span>' + c.students + ' 名学生 · ' + c.essays + ' 篇</span>' +
      '<span>平均 ' + (c.avg === null ? '—' : c.avg + ' 分') +
      (c.unnamed ? '　·　' + c.unnamed + ' 篇未归名' : '') + '</span>' +
      // 「（未填班级）」是未归名作文的汇总桶，不是真实班级，不给删除按钮
      (c.className === '（未填班级）' ? '' :
        '<i class="clx" data-cldel="' + esc(c.className) + '">✕</i>') + '</div>';
  });
  html += '<div class="chip add" data-cladd="1">' +
    '<b>＋ 添加班级</b></div>';
  html += '</div>';
  all.innerHTML = html;
}

function filteredStudents() {
  const r = S.archive;
  if (!r) return [];
  const rows = r.students.filter(function (s) {
    return !S.archClass || s.className === S.archClass;
  });
  return applyGrid(rows, 'students', studentGridValue);
}

function studentGridValue(s, key) {
  if (key === 'name') return s.name || '';
  if (key === 'className') return s.className || '';
  if (key === 'seatNo') return s.seatNo || '';
  if (key === 'records') return s.records.length;
  if (key === 'avg') return s.avg === null ? '' : s.avg;
  if (key === 'best') return s.best === null ? '' : s.best;
  if (key === 'worst') return s.worst === null ? '' : s.worst;
  if (key === 'last') return s.last ? (s.last.batchTitle || '') + ' ' + (s.last.score === null ? '未批改' : s.last.score) : '';
  if (key === 'delta') return s.delta === null || s.delta === undefined ? '' : s.delta;
  return '';
}

function unnamedGridValue(u, key) {
  if (key === 'no') return u.no;
  if (key === 'batchTitle') return u.batchTitle || '';
  if (key === 'title') return u.title || '';
  if (key === 'firstSentence') return u.firstSentence || '';
  if (key === 'name') return u.name || '';
  if (key === 'className') return u.className || '';
  if (key === 'seatNo') return u.seatNo || '';
  if (key === 'score') return u.score === null || u.score === undefined ? '' : u.score;
  if (key === 'status') return u.reviewed ? '已复核' : (u.status === 'error' ? '失败' : (u.status === 'done' ? 'AI 初评' : '未批改'));
  return '';
}

function historyGridValue(rec, key) {
  if (key === 'seq') return rec.seq;
  if (key === 'date') return rec.date || '';
  if (key === 'batchTitle') return rec.batchTitle || '';
  if (key === 'no') return rec.no;
  if (key === 'score') return rec.score === null || rec.score === undefined ? '' : rec.score;
  if (key === 'tier') return rec.tier || '';
  if (key === 'status') return rec.reviewed ? '已复核' : 'AI 初评';
  return '';
}

/* 当前选中班级下的「未归名作文」（没有姓名、游离在档案之外的篇目） */
function currentUnnamedEssays() {
  const r = S.archive;
  if (!r || !r.classes) return [];
  if (S.archClass) {
    const c = r.classes.find(function (x) { return x.className === S.archClass; });
    return (c && c.unnamedEssays) ? c.unnamedEssays : [];
  }
  const all = [];
  r.classes.forEach(function (c) { if (c.unnamedEssays) all.push.apply(all, c.unnamedEssays); });
  return applyGrid(all, 'unnamed', unnamedGridValue);
}

/* 未归名作文区块：可勾选、补姓名归入档案、删除——与正常学生一样管理 */
function unnamedEssaysBlock(list) {
  const ck = S.unCk || (S.unCk = new Set());
  let h = '<div class="blk" style="margin-top:14px"><h5>未归名作文 · ' + list.length + ' 篇</h5>' +
    '<div class="row" style="margin:8px 0">' +
      '<a href="javascript:void(0)" data-uall style="font-size:12px;margin-right:10px">全选</a>' +
      '<a href="javascript:void(0)" data-unone style="font-size:12px;margin-right:14px">全不选</a>' +
      '<button class="btn sm danger" data-udelbatch' + (ck.size ? '' : ' disabled') + '>删除勾选的 <span data-ucnt>' + ck.size + '</span> 篇</button>' +
    '</div>' +
    '<div class="tbl-wrap"><table><thead><tr>' +
    '<th style="width:26px"></th>' +
    gridSortHead('unnamed', 'no', '编号') +
    gridSortHead('unnamed', 'batchTitle', '批次') +
    gridSortHead('unnamed', 'title', '作文标题') +
    gridSortHead('unnamed', 'firstSentence', '正文首句') +
    gridSortHead('unnamed', 'name', '姓名') +
    gridSortHead('unnamed', 'className', '班级') +
    gridSortHead('unnamed', 'seatNo', '考号') +
    gridSortHead('unnamed', 'score', '得分') +
    gridSortHead('unnamed', 'status', '状态') +
    '<th>原卷</th><th></th></tr>' +
    '<tr class="grid-filter-row"><th></th>' +
    gridFilterHead('unnamed', 'no', '编号') +
    gridFilterHead('unnamed', 'batchTitle', '批次') +
    gridFilterHead('unnamed', 'title', '标题') +
    gridFilterHead('unnamed', 'firstSentence', '首句') +
    gridFilterHead('unnamed', 'name', '姓名') +
    gridFilterHead('unnamed', 'className', '班级') +
    gridFilterHead('unnamed', 'seatNo', '考号') +
    gridFilterHead('unnamed', 'score', '得分') +
    gridFilterHead('unnamed', 'status', '状态') +
    '<th></th><th></th></tr></thead><tbody>';
  list.forEach(function (u) {
    const hasSc = u.score !== null && u.score !== undefined;
    const sc = hasSc ? u.score : '—';
    const st = u.reviewed ? '<span class="badge bg-rev">已复核</span>'
      : (u.status === 'done' ? '<span class="badge bg-done">AI 初评</span>'
        : (u.status === 'error' ? '<span class="badge bg-err">失败</span>' : '<span class="badge bg-pend">未批改</span>'));
    h += '<tr data-una="' + u.essayId + '" data-ubid="' + u.batchId + '">' +
      '<td><input type="checkbox" class="unck" data-unck="' + u.essayId + '"' + (ck.has(u.essayId) ? ' checked' : '') + '></td>' +
      '<td><b>' + u.no + ' 号</b></td>' +
      '<td class="wrapcell">' + esc(u.batchTitle || '—') + '</td>' +
      '<td class="wrapcell">' + esc(u.title || '未写标题') + '</td>' +
      '<td class="wrapcell" style="color:var(--ink2)">' + esc((u.firstSentence || '—').slice(0, 40)) + '</td>' +
      '<td><input type="text" class="uname" data-uf="name" placeholder="补姓名" style="min-width:72px"></td>' +
      '<td><input type="text" class="uname" data-uf="className" value="' + esc(u.className || '') + '" placeholder="班级" style="min-width:72px"></td>' +
      '<td><input type="text" class="uname" data-uf="seatNo" value="' + esc(u.seatNo || '') + '" placeholder="考号" style="min-width:56px"></td>' +
      '<td><b>' + sc + '</b>' + (hasSc && u.tier ? ' <span class="badge ' + tierClass(u.score) + '">' + esc(u.tier) + '</span>' : '') + '</td>' +
      '<td>' + st + '</td>' +
      '<td>' + (u.file
        ? '<img class="paper-thumb" src="/uploads/' + esc(u.file) + '" data-zoom="/uploads/' + esc(u.file) +
          '" data-cap="' + u.no + ' 号作文原卷" alt="原卷">'
        : '<span style="color:var(--ink3)">—</span>') + '</td>' +
      '<td><button class="btn sm ghost" data-udel="' + u.essayId + '" data-un="' + u.no + '">删除</button></td>' +
      '</tr>';
  });
  h += '</tbody></table></div></div>';
  return h;
}

/* 补姓名把未归名作文归入档案（填了姓名才归；班级/考号随行提交） */
async function saveUnnamedRow(essayId) {
  const row = document.querySelector('#stuList tr[data-una="' + essayId + '"]');
  if (!row) return;
  const bid = row.getAttribute('data-ubid');
  const val = function (f) { const el = row.querySelector('[data-uf="' + f + '"]'); return el ? el.value.trim() : ''; };
  const name = val('name');
  if (!name) return;
  const r = await api('/api/identity', {
    batchId: bid, essayId: essayId,
    identity: { name: name, className: val('className'), seatNo: val('seatNo') }
  });
  if (!r.ok) { alert('归入档案失败：' + r.error); return; }
  (S.unCk || (S.unCk = new Set())).delete(essayId);
  await renderArchive();
}

function updateUnCk() {
  const ck = S.unCk || (S.unCk = new Set());
  const cnt = document.querySelector('#stuList [data-ucnt]');
  if (cnt) cnt.textContent = ck.size;
  const btn = document.querySelector('#stuList [data-udelbatch]');
  if (btn) btn.disabled = !ck.size;
}

async function deleteUnnamedOne(essayId, no) {
  if (!confirm('删除 ' + no + ' 号作文（含照片与批改结果）？此操作不可恢复。')) return;
  const u = currentUnnamedEssays().find(function (x) { return x.essayId === essayId; });
  if (!u) return;
  const r = await api('/api/essay/delete', { batchId: u.batchId, essayId: essayId });
  if (!r.ok) { alert('删除失败：' + r.error); return; }
  (S.unCk || (S.unCk = new Set())).delete(essayId);
  await renderArchive();
}

async function deleteUnnamedBatch() {
  const ck = S.unCk || (S.unCk = new Set());
  const picked = currentUnnamedEssays().filter(function (u) { return ck.has(u.essayId); });
  if (!picked.length) { alert('还没有勾选任何作文。'); return; }
  if (!confirm('删除勾选的 ' + picked.length + ' 篇作文（含照片与批改结果）？此操作不可恢复。')) return;
  let ok = 0, fail = 0;
  for (const u of picked) {
    const r = await api('/api/essay/delete', { batchId: u.batchId, essayId: u.essayId });
    if (r.ok) ok++; else fail++;
  }
  ck.clear();
  await renderArchive();
  alert('已删除 ' + ok + ' 篇' + (fail ? '，失败 ' + fail + ' 篇' : '') + '。');
}

/* 未归名作文：全选 / 全不选 / 单删 / 批量删 */
document.getElementById('stuList').addEventListener('click', async function (ev) {
  const t = ev.target;
  const batch = t.closest('[data-udelbatch]');
  if (batch) { deleteUnnamedBatch(); return; }
  const all = t.closest('[data-uall]');
  if (all) {
    const ck = S.unCk || (S.unCk = new Set());
    currentUnnamedEssays().forEach(function (u) { ck.add(u.essayId); });
    renderStudentList();
    return;
  }
  const none = t.closest('[data-unone]');
  if (none) {
    (S.unCk || (S.unCk = new Set())).clear();
    renderStudentList();
    return;
  }
  const del = t.closest('[data-udel]');
  if (del) { deleteUnnamedOne(del.getAttribute('data-udel'), del.getAttribute('data-un')); return; }
});

/* 未归名作文勾选 */
document.getElementById('stuList').addEventListener('change', function (ev) {
  const el = ev.target;
  if (!el.classList || !el.classList.contains('unck')) return;
  const ck = S.unCk || (S.unCk = new Set());
  const id = el.getAttribute('data-unck');
  if (el.checked) ck.add(id); else ck.delete(id);
  updateUnCk();
});

/* 未归名作文补姓名：失焦即保存归入档案 */
document.getElementById('stuList').addEventListener('focusout', function (ev) {
  const el = ev.target;
  if (el.classList && el.classList.contains('srin')) {
    saveStudentInline(el.getAttribute('data-sid'));
    return;
  }
  if (el.classList && el.classList.contains('uname')) {
    const row = el.closest('tr[data-una]');
    if (!row) return;
    const nameEl = row.querySelector('[data-uf="name"]');
    if (!nameEl || !nameEl.value.trim()) return;
    saveUnnamedRow(row.getAttribute('data-una'));
  }
});

document.getElementById('stuList').addEventListener('keydown', function (ev) {
  const el = ev.target;
  if (!el.classList || !el.classList.contains('srin')) return;
  if (ev.key === 'Enter') {
    ev.preventDefault();
    el.blur();
  } else if (ev.key === 'Escape') {
    el.blur();
  }
});

function renderStudentList() {
  const box = document.getElementById('stuList');
  const list = filteredStudents();
  document.getElementById('stuSub').textContent = list.length + ' 名学生' +
    (S.archClass ? ' · ' + S.archClass : '');
  updateStuCkBar();

  const unnamed = currentUnnamedEssays();
  if (!list.length && !unnamed.length) {
    box.innerHTML = '<div class="empty"><div class="ic">' + icon('user', 34) +
      '</div>没有匹配的学生</div>';
    return;
  }

  let html = '';
  if (list.length) {
    html += '<div class="tbl-wrap"><table id="studentTable">' +
      '<thead><tr><th style="width:26px"></th>' +
      gridSortHead('students', 'name', '姓名') +
      gridSortHead('students', 'className', '班级') +
      gridSortHead('students', 'seatNo', '学号') +
      gridSortHead('students', 'records', '作文次数') +
      gridSortHead('students', 'avg', '平均分') +
      gridSortHead('students', 'best', '最高') +
      gridSortHead('students', 'worst', '最低') +
      gridSortHead('students', 'last', '最近一次') +
      gridSortHead('students', 'delta', '较上次') +
      '<th>操作</th></tr>' +
      '<tr class="grid-filter-row"><th></th>' +
      gridFilterHead('students', 'name', '姓名') +
      gridFilterHead('students', 'className', '班级') +
      gridFilterHead('students', 'seatNo', '学号') +
      gridFilterHead('students', 'records', '次数') +
      gridFilterHead('students', 'avg', '平均分') +
      gridFilterHead('students', 'best', '最高') +
      gridFilterHead('students', 'worst', '最低') +
      gridFilterHead('students', 'last', '最近一次') +
      gridFilterHead('students', 'delta', '升降') +
      '<th></th></tr></thead><tbody>';
    const ck = S.stuCk || (S.stuCk = new Set());
    list.forEach(function (s) {
      let d = '<span class="delta flat">—</span>';
      if (s.delta !== null && s.delta !== undefined) {
        if (s.delta > 0) d = '<span class="delta up">↑ ' + s.delta + '</span>';
        else if (s.delta < 0) d = '<span class="delta down">↓ ' + Math.abs(s.delta) + '</span>';
        else d = '<span class="delta flat">持平</span>';
      }
      const last = s.last;
      html += '<tr data-stu="' + s.id + '" style="cursor:pointer">' +
        '<td><input type="checkbox" class="stuck" data-stuck="' + s.id + '"' + (ck.has(s.id) ? ' checked' : '') + '></td>' +
        '<td><input class="srin" data-sf="name" data-sid="' + s.id + '" value="' + esc(s.name) + '"><span class="saved" data-ssv="' + s.id + '">已存</span></td>' +
        '<td><input class="srin" data-sf="className" data-sid="' + s.id + '" value="' + esc(s.className || '') + '" placeholder="—"></td>' +
        '<td><input class="srin" data-sf="seatNo" data-sid="' + s.id + '" value="' + esc(s.seatNo || '') + '" placeholder="—"></td>' +
        '<td>' + s.records.length + ' 次</td>' +
        '<td><b>' + (s.avg === null ? '—' : s.avg) + '</b></td>' +
        '<td>' + (s.best === null ? '—' : s.best) + '</td>' +
        '<td>' + (s.worst === null ? '—' : s.worst) + '</td>' +
        '<td class="wrapcell">' + (last
          ? esc((last.batchTitle || '').slice(0, 14)) + '　' + (last.score === null ? '未批改' : last.score + ' 分')
          : '—') + '</td>' +
        '<td>' + d + '</td>' +
        '<td style="white-space:nowrap">' +
          '<button class="btn sm ghost" data-stuedit="' + s.id + '">详情</button> ' +
          '<button class="btn sm ghost" data-studel="' + s.id + '" data-stun="' + esc(s.name) + '" data-sturc="' + s.records.length + '">删除</button>' +
        '</td></tr>';
    });
    html += '</tbody></table></div>';
  } else if (unnamed.length) {
    html += '<div class="empty"><div class="ic">' + icon('user', 34) + '</div>没有匹配的学生</div>';
  }
  if (unnamed.length) html += unnamedEssaysBlock(unnamed);
  box.innerHTML = html;
}

async function applyStudentValues(studentId, student) {
  const r = await api('/api/student/update', { id: studentId, student: student });
  if (!r.ok) throw new Error(r.error || '保存失败');
  await renderArchive();
  if (document.getElementById('stuDetail').style.display === 'block') {
    await renderStudentDetail(r.id || studentId);
  }
  return r;
}

function recordStudentHistory(studentId, before, after) {
  const oldValue = {
    name: String(before.name || ''),
    className: String(before.className || ''),
    seatNo: String(before.seatNo || '')
  };
  const newValue = {
    name: String(after.name || ''),
    className: String(after.className || ''),
    seatNo: String(after.seatNo || '')
  };
  recordHistory({
    key: 'student:' + studentId,
    undo: function () { return applyStudentValues(studentId, oldValue); },
    redo: function () { return applyStudentValues(studentId, newValue); }
  });
}

async function saveStudentInline(studentId) {
  const row = document.querySelector('#studentTable tr[data-stu="' + studentId + '"]');
  if (!row) return;
  const current = (S.archive && S.archive.students || []).find(function (s) { return s.id === studentId; });
  if (!current) return;
  const val = function (key) {
    const el = row.querySelector('[data-sf="' + key + '"]');
    return el ? el.value.trim() : '';
  };
  const next = { name: val('name'), className: val('className'), seatNo: val('seatNo') };
  if (!next.name) {
    alert('姓名不能为空');
    renderStudentList();
    return;
  }
  if (next.name === current.name &&
      next.className === String(current.className || '') &&
      next.seatNo === String(current.seatNo || '')) return;
  try {
    await applyStudentValues(studentId, next);
    recordStudentHistory(studentId, current, next);
  } catch (err) {
    alert('保存失败：' + err.message);
  }
}

async function saveStudentDrawer(studentId) {
  const current = (S.archive && S.archive.students || []).find(function (s) { return s.id === studentId; });
  if (!current) return;
  const next = {
    name: document.getElementById('stName').value.trim(),
    className: document.getElementById('stClass').value.trim(),
    seatNo: document.getElementById('stNo').value.trim()
  };
  if (!next.name) {
    alert('姓名不能为空');
    await renderStudentDetail(studentId);
    return;
  }
  if (next.name === current.name &&
      next.className === String(current.className || '') &&
      next.seatNo === String(current.seatNo || '')) return;
  try {
    await applyStudentValues(studentId, next);
    recordStudentHistory(studentId, current, next);
  } catch (err) {
    alert('保存失败：' + err.message);
  }
}

function openStudentDrawer() {
  const box = document.getElementById('stuDetail');
  const backdrop = document.getElementById('drawerBackdrop');
  if (!box) return;
  box.style.display = 'block';
  if (backdrop) backdrop.classList.add('on');
  document.body.classList.add('drawer-open');
}

function closeStudentDrawer() {
  const box = document.getElementById('stuDetail');
  const review = document.getElementById('reviewDrawer');
  const backdrop = document.getElementById('drawerBackdrop');
  if (box) box.style.display = 'none';
  if (!review || !review.classList.contains('on')) {
    if (backdrop) backdrop.classList.remove('on');
    document.body.classList.remove('drawer-open');
  }
}

async function renderStudentDetail(id) {
  const box = document.getElementById('stuDetail');
  const r = await api('/api/student', { id: id });
  if (!r.ok) { alert('读取失败：' + r.error); return; }
  const s = r.student;
  const recs = r.records || [];
  if (S.stuDetailId !== id) {
    S.stuDetailId = id;
    GRID.history = { filters: {}, sortKey: 'date', sortDir: 'asc' };
  }
  recs.forEach(function (x, i) { x.seq = i + 1; });
  const shownRecs = applyGrid(recs, 'history', historyGridValue);

  let h = '<button class="stu-drawer-close" id="btnStuDrawerClose" aria-label="关闭学生档案">×</button>' +
    '<div class="card-h"><span class="dot">◍</span>' + esc(s.name) +
    '<span class="sub">' + esc(s.className || '未填班级') + (s.seatNo ? ' · 学号 ' + esc(s.seatNo) : '') +
    ' · 共 ' + recs.length + ' 次作文</span></div>';

  // 修改档案
  h += '<div class="row" style="align-items:flex-end">' +
    '<div><label class="lb">姓名</label><input type="text" class="student-edit" id="stName" data-sid="' + s.id + '" value="' + esc(s.name) + '"></div>' +
    '<div><label class="lb">班级</label><input type="text" class="student-edit" id="stClass" data-sid="' + s.id + '" value="' + esc(s.className || '') + '"></div>' +
    '<div><label class="lb">学号</label><input type="text" class="student-edit" id="stNo" data-sid="' + s.id + '" value="' + esc(s.seatNo || '') + '"></div>' +
    '<div style="flex:0 0 auto;min-width:0"><button class="btn sm" id="btnStuGrowth" data-sid="' + s.id + '" data-stun="' + esc(s.name) + '" data-stucls="' + esc(s.className || '') + '">成长报告</button></div>' +
    '<div style="flex:0 0 auto;min-width:0"><button class="btn sm ghost" id="btnDelStu" data-sid="' + s.id + '" data-stun="' + esc(s.name) + '" data-sturc="' + recs.length + '">删除该学生</button></div>' +
    '</div>';
  // 成绩走势
  const scored = recs.filter(function (x) { return x.score !== null; });
  if (scored.length) {
    h += '<div class="blk" style="margin-top:16px"><h5>成绩走势</h5><div class="bars">';
    scored.forEach(function (x, i) {
      const pct = Math.max(6, Math.round((x.score / 25) * 68));
      const d = new Date(x.date);
      h += '<div class="b">' +
        '<span class="val">' + x.score + '</span>' +
        '<div class="bar" style="height:' + pct + '%"></div>' +
        '<span class="lbl">第 ' + (i + 1) + ' 次</span></div>';
    });
    h += '</div>';
    if (r.classAvg !== null) {
      h += '<div class="avgline">该生平均 <b>' +
        (Math.round((scored.reduce(function (a, c) { return a + c.score; }, 0) / scored.length) * 10) / 10) +
        '</b> 分　·　同班其他同学平均 <b>' + r.classAvg + '</b> 分（' + r.classSample + ' 份样本）</div>';
    }
    h += '</div>';
  }

  // 历次明细
  h += '<div class="blk"><h5>历次作文明细</h5><div class="tbl-wrap"><table>' +
    '<thead><tr>' +
    gridSortHead('history', 'seq', '次序') +
    gridSortHead('history', 'date', '日期') +
    gridSortHead('history', 'batchTitle', '作文题目') +
    gridSortHead('history', 'no', '本批编号') +
    gridSortHead('history', 'score', '得分') +
    gridSortHead('history', 'tier', '档次') +
    gridSortHead('history', 'status', '状态') +
    '<th></th></tr>' +
    '<tr class="grid-filter-row">' +
    gridFilterHead('history', 'seq', '次序') +
    gridFilterHead('history', 'date', '日期') +
    gridFilterHead('history', 'batchTitle', '题目') +
    gridFilterHead('history', 'no', '编号') +
    gridFilterHead('history', 'score', '得分') +
    gridFilterHead('history', 'tier', '档次') +
    gridFilterHead('history', 'status', '状态') +
    '<th></th></tr></thead><tbody>';
  shownRecs.forEach(function (x) {
    const i = recs.indexOf(x);
    const d = new Date(x.date);
    const p = (n) => String(n).padStart(2, '0');
    h += '<tr data-rec="' + i + '" style="cursor:pointer">' +
      '<td>第 ' + (i + 1) + ' 次</td>' +
      '<td>' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '</td>' +
      '<td class="wrapcell">' + esc(x.batchTitle || '') + '</td>' +
      '<td>' + x.no + ' 号</td>' +
      '<td><b>' + (x.score === null ? '—' : x.score) + '</b></td>' +
      '<td>' + (x.tier ? '<span class="badge ' + tierClass(x.score) + '">' + esc(x.tier) + '</span>' : '—') + '</td>' +
      '<td>' + (x.reviewed ? '<span class="badge bg-rev">已复核</span>' : '<span class="badge bg-done">AI 初评</span>') + '</td>' +
      '<td style="color:var(--blue);font-weight:600;white-space:nowrap">查看 ›</td></tr>';
  });
  h += '</tbody></table></div></div>';

  S.stuRecords = recs;
  box.innerHTML = h;
  box.scrollTop = 0;
  openStudentDrawer();
}

/* 档案里点开某一篇：完整批改信息（原图 + 判定过程） */
function openRecDetail(rec) {
  if (!rec) return;
  const d = rec.dimensions || {};
  const sc = (rec.score === undefined) ? null : rec.score;
  const gap = sc === null ? 0 : scoreGap(rec);
  let h = '<div class="rec-h"><div class="t">' + esc(rec.batchTitle || '（未填题目）') + '</div>' +
    '<div class="s">第 ' + rec.seq + ' 次作文　·　' + fmtDate(rec.date) + '　·　本批 ' + rec.no + ' 号' +
    (rec.className ? '　·　班级 ' + esc(rec.className) : '') + '</div></div>';

  h += '<div class="rec-score"><b>' + (sc === null ? '—' : sc) + '</b><i> / 25</i>' +
    (rec.tier && sc !== null ? '<span class="badge ' + tierClass(sc) + '">' + esc(rec.tier) + '</span>' : '') +
    '<span class="badge ' + (rec.reviewed ? 'bg-rev' : 'bg-done') + '">' +
    (rec.reviewed ? '教师已复核' : (sc === null ? '未批改' : 'AI 初评')) + '</span>' +
    (rec.wordCount ? '<span class="rec-meta">识别词数 ' + rec.wordCount + '</span>' : '') + '</div>';

  h += '<div class="dims">' +
    dimBox('内容', d.content, 10) + dimBox('语言', d.language, 10) +
    dimBox('结构', d.structure, 3) + dimBox('书写', d.handwriting, 2) + '</div>';
  if (gap !== 0) {
    h += '<div class="blk warn"><h5>得分口径</h5>四维合计 <b>' + dimTotal(rec) +
      '</b> 分，最终得分 <b>' + sc + '</b> 分，差 <b>' + Math.abs(gap) + '</b> 分。' +
      '报告与成绩表按「四维合计 ' + dimTotal(rec) + (gap < 0 ? ' − 扣分 ' + Math.abs(gap) : ' ＋ 调整 ' + gap) +
      ' ＝ ' + sc + '」展示。</div>';
  }
  if (rec.pointsDetail && rec.pointsDetail.length) {
    const miss = rec.pointsDetail.filter(function (p) { return !p.covered; }).length;
    h += '<div class="blk points ' + (miss ? 'warn' : '') + '"><h5>要点核对　' +
      (rec.pointsDetail.length - miss) + ' / ' + rec.pointsDetail.length + ' 已覆盖' +
      (miss ? '　缺 ' + miss + ' 个 → 已降档' : '　全部覆盖') + '</h5><ul>' +
      rec.pointsDetail.map(function (p) {
        return '<li><span class="mk ' + (p.covered ? 'y' : 'n') + '">' + (p.covered ? '✓' : '✗') + '</span>' +
          '<span>' + esc(p.point) + (p.note ? '　<span class="nt">' + esc(p.note) + '</span>' : '') + '</span></li>';
      }).join('') + '</ul></div>';
  }
  h += errorsBlock(rec.errors);
  h += plagiarismBlock(rec.plagiarism);
  h += teacherNoteBlock(rec.teacherNote);
  if (rec.deductions && rec.deductions.length) {
    h += '<div class="blk warn"><h5>硬性扣分</h5><ul>' +
      rec.deductions.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>';
  }
  if (rec.problems && rec.problems.length) {
    h += '<div class="blk warn"><h5>核心问题</h5><ul>' +
      rec.problems.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>';
  }
  if (rec.suggestions && rec.suggestions.length) {
    h += '<div class="blk"><h5>改进建议</h5><ul>' +
      rec.suggestions.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>';
  }
  if (rec.comment) h += '<div class="blk"><h5>综合评语</h5><div class="ta">' + esc(rec.comment) + '</div></div>';
  if (rec.modelEssay) h += '<div class="blk"><h5>适配水平优化范文</h5><div class="ta">' + esc(rec.modelEssay) + '</div></div>';
  if (rec.transcription) h += '<div class="blk"><h5>识别原文</h5><div class="ta mono">' + esc(rec.transcription) + '</div></div>';
  if (rec.file) {
    h += '<div class="blk"><h5>原始照片</h5><img class="rec-img" src="/uploads/' + esc(rec.file) +
      '" alt="作文原图"></div>';
  }
  if (sc === null && !rec.transcription && !rec.comment) {
    h += '<div class="note">未批改</div>';
  }

  document.getElementById('recBody').innerHTML = h;
  document.getElementById('recCap').textContent = (rec.batchTitle || '') + ' · 本批 ' + rec.no + ' 号 · 第 ' + rec.seq + ' 次';
  document.getElementById('recBody').scrollTop = 0;
  document.getElementById('recModal').classList.add('on');
}

document.getElementById('classList').addEventListener('click', async function (ev) {
  // 添加班级
  const add = ev.target.closest('[data-cladd]');
  if (add) {
    ev.stopPropagation();
    const name = prompt('新班级名称（如 九(9)）：');
    if (!name || !name.trim()) return;
    const r = await api('/api/class/add', { className: name.trim() });
    if (!r.ok) { alert('添加失败：' + r.error); return; }
    if (r.existed) alert('这个班已经存在。');
    await renderArchive();
    return;
  }
  // 删除班级：连学生档案与名下作文一起删
  const del = ev.target.closest('[data-cldel]');
  if (del) {
    ev.stopPropagation();
    const className = del.getAttribute('data-cldel');
    const c = ((S.archive && S.archive.classes) || []).find(function (x) { return x.className === className; }) || {};
    if (!confirm('删除班级「' + className + '」？\n\n' +
      '该班的名单、' + (c.students || 0) + ' 名学生档案、名下 ' + (c.essays || 0) + ' 篇作文（含照片与批改结果）会一并删除，' +
      '按批次默认班级归入该班、还没识别出班级的作文也会删掉，批次上的默认班级同时清空，这个班之后不会再出现。\n' +
      '此操作不可撤销（删除前会自动留一份数据快照兜底）。')) return;
    const r = await api('/api/class/delete', { className: className, expectedStudents: c.students || 0 });
    if (!r.ok) { alert('删除失败：' + r.error); return; }
    alert('已删除：' + r.deletedStudents + ' 名学生、' + r.removedEssays + ' 篇作文' +
      (r.clearedBatches ? '，' + r.clearedBatches + ' 个批次的默认班级已清空' : '') + '。');
    if (S.archClass === className) S.archClass = '';
    closeStudentDrawer();
    await renderArchive();
    return;
  }
  const c = ev.target.closest('[data-cls]');
  if (!c) return;
  S.archClass = c.dataset.cls;
  // 未归名作文的勾选只在「当前班级」内有意义，切班级清掉，避免计数/按钮残留
  S.unCk = new Set();
  closeStudentDrawer();
  renderClassList();
  renderStudentList();
});

document.getElementById('stuList').addEventListener('click', function (ev) {
  const img = ev.target.closest('.paper-thumb');
  if (img) {
    ev.preventDefault();
    document.getElementById('modalImg').src = img.getAttribute('data-zoom');
    document.getElementById('modalCap').textContent = img.getAttribute('data-cap') || '作文原图';
    document.getElementById('modal').classList.add('on');
    return;
  }
  const del = ev.target.closest('[data-studel]');
  if (del) { deleteStudent(del.dataset.studel, del.dataset.stun, Number(del.dataset.sturc || 0)); return; }
  const edit = ev.target.closest('[data-stuedit]');
  if (edit) {
    renderStudentDetail(edit.dataset.stuedit).then(function () {
      const el = document.getElementById('stName');
      if (el) { el.focus(); el.select(); }
    });
    return;
  }
  if (ev.target.closest('input, a')) return;   // 勾选框不触发行点击
  const tr = ev.target.closest('[data-stu]');
  if (!tr) return;
  renderStudentDetail(tr.dataset.stu);
});

/* 行内勾选框 → 维护勾选集合并刷新「删除勾选的 N 名」计数 */
document.getElementById('stuList').addEventListener('change', function (ev) {
  const el = ev.target;
  if (!el.classList || !el.classList.contains('stuck')) return;
  const ck = S.stuCk || (S.stuCk = new Set());
  if (el.checked) ck.add(el.getAttribute('data-stuck'));
  else ck.delete(el.getAttribute('data-stuck'));
  updateStuCkBar();
});

function updateStuCkBar() {
  const ck = S.stuCk || (S.stuCk = new Set());
  const n = filteredStudents().filter(function (s) { return ck.has(s.id); }).length;
  const c = document.getElementById('stuCkCount');
  if (c) c.textContent = n;
  const b = document.getElementById('btnStuDelBatch');
  if (b) b.disabled = !n;
}

/* 批量添加学生（还没有作文的学生先建档） */
/* ---------- 花名册 Excel 导入：文件 → AI 识别（格式不固定）→ 预览确认 → 建班+建档 ---------- */
document.getElementById('btnRosterImport').addEventListener('click', function () {
  document.getElementById('rosterFile').value = '';
  document.getElementById('rosterFile').click();
});
document.getElementById('rosterFile').addEventListener('change', async function () {
  const f = this.files && this.files[0];
  if (!f) return;
  if (!S.settings.hasKey) {
    alert('花名册识别要用一次 AI（只读文字、不花什么钱）：请先到「设置」配好接口再导入。');
    return;
  }
  const dataBase64 = await new Promise(function (resolve) {
    const fr = new FileReader();
    fr.onload = function () { resolve(String(fr.result).split(',')[1] || ''); };
    fr.readAsDataURL(f);
  });
  const body = document.getElementById('recBody');
  body.innerHTML = '<h5 style="margin:0 0 6px">正在识别「' + esc(f.name) + '」…</h5>';
  document.getElementById('recCap').textContent = '导入花名册';
  document.getElementById('recModal').classList.add('on');
  const r = await api('/api/roster/import-preview', { name: f.name, dataBase64: dataBase64 });
  if (!r.ok) {
    body.innerHTML = '<h5 style="margin:0 0 6px">识别失败</h5><div class="err">' + esc(r.error || '未知错误') + '</div>' +
      '<div class="btn-row" style="margin-top:12px"><button class="btn ghost" id="riClose">关闭</button></div>';
    document.getElementById('riClose').addEventListener('click', function () {
      document.getElementById('recModal').classList.remove('on');
    });
    return;
  }
  let html = '<h5 style="margin:0 0 6px">识别结果　<span style="font-weight:400;color:var(--ink3);font-size:13px">' +
    r.groups.length + ' 个班 · 共 ' + r.groups.reduce(function (a, g) { return a + g.students.length; }, 0) +
    ' 名学生</span></h5>';
  r.groups.forEach(function (g, i) {
    html += '<div class="blk" style="margin-top:10px"><label style="display:flex;gap:8px;align-items:center">' +
      '<input type="checkbox" class="riG" data-ri="' + i + '" checked><b>' + esc(g.className) + '</b>' +
      '<span style="color:var(--ink3)">' + g.students.length + ' 人</span></label>' +
      '<div style="font-size:12.5px;color:var(--ink2);margin-top:4px;line-height:1.8">' +
      g.students.slice(0, 6).map(function (s) { return esc((s.seatNo ? s.seatNo + ' ' : '') + s.name); }).join('　·　') +
      (g.students.length > 6 ? '　…' : '') + '</div></div>';
  });
  html += '<div class="btn-row" style="margin-top:12px">' +
    '<button class="btn orange" id="riGo">导入勾选的班级</button>' +
    '<button class="btn ghost" id="riClose">取消</button>' +
    '<span class="hint" id="riHint"></span></div>';
  body.innerHTML = html;
  document.getElementById('riClose').addEventListener('click', function () {
    document.getElementById('recModal').classList.remove('on');
  });
  document.getElementById('riGo').addEventListener('click', async function () {
    const picked = Array.prototype.map.call(document.querySelectorAll('.riG'), function (el) {
      return el.checked ? Number(el.getAttribute('data-ri')) : -1;
    }).filter(function (i) { return i >= 0; });
    if (!picked.length) { alert('至少勾选一个班。'); return; }
    this.disabled = true;
    const res = await api('/api/roster/import-apply', { groups: picked.map(function (i) { return r.groups[i]; }) });
    this.disabled = false;
    if (!res.ok) { alert('导入失败：' + res.error); return; }
    document.getElementById('recModal').classList.remove('on');
    alert('导入完成：' + res.classes.join('、') + '。\n新建档案 ' + res.added + ' 名' +
      (res.merged ? '，已存在的 ' + res.merged + ' 名只补了空着的学号' : '') + '。');
    await renderArchive();
  });
});

document.getElementById('btnStuAdd').addEventListener('click', function () {
  const box = document.getElementById('stuAddBox');
  const show = box.style.display === 'none';
  box.style.display = show ? 'block' : 'none';
  if (show) {
    const cls = document.getElementById('stuAddClass');
    if (!cls.value && S.archClass && S.archClass !== '__all') cls.value = S.archClass;
    document.getElementById('stuAddText').focus();
  }
});
document.getElementById('btnStuAddCancel').addEventListener('click', function () {
  document.getElementById('stuAddBox').style.display = 'none';
});
document.getElementById('btnStuAddGo').addEventListener('click', async function () {
  const className = document.getElementById('stuAddClass').value.trim();
  const text = document.getElementById('stuAddText').value.trim();
  if (!text) { alert('请先把学生名单粘进文本框（每行一个）。'); return; }
  const btn = this;
  btn.disabled = true;
  const r = await api('/api/student/batch-create', { className: className, text: text });
  btn.disabled = false;
  if (!r.ok) { alert('添加失败：' + r.error); return; }
  document.getElementById('stuAddHint').textContent = '已新增 ' + r.added + ' 名' +
    (r.merged ? '，' + r.merged + ' 名已存在（只补了空着的学号）' : '') + ' ✓';
  setTimeout(function () { document.getElementById('stuAddHint').textContent = ''; }, 3500);
  document.getElementById('stuAddText').value = '';
  await renderArchive();
});

/* 批量删除勾选的学生 */
document.getElementById('btnStuDelBatch').addEventListener('click', async function () {
  const ck = S.stuCk || (S.stuCk = new Set());
  const picked = filteredStudents().filter(function (s) { return ck.has(s.id); });
  if (!picked.length) { alert('还没有勾选任何学生。'); return; }
  const essays = picked.reduce(function (a, s) { return a + s.records.length; }, 0);
  const shown = picked.slice(0, 5).map(function (s) { return s.name; }).join('、') +
    (picked.length > 5 ? ' 等' + picked.length + ' 名' : '');
  if (!confirm('删除 ' + shown + ' ？\n\n' +
    (essays ? '他们名下共 ' + essays + ' 篇作文（含照片与批改结果）会一并删除。' : '') +
    '此操作不可撤销。')) return;
  const r = await api('/api/student/delete', { ids: picked.map(function (s) { return s.id; }) });
  if (!r.ok) { alert('删除失败：' + r.error); return; }
  S.stuCk.clear();
  closeStudentDrawer();
  await renderArchive();
});
document.getElementById('stuCkAll').addEventListener('click', function () {
  const ck = S.stuCk || (S.stuCk = new Set());
  filteredStudents().forEach(function (s) { ck.add(s.id); });
  renderStudentList();
});
document.getElementById('stuCkNone').addEventListener('click', function () {
  (S.stuCk || (S.stuCk = new Set())).clear();
  renderStudentList();
});

/* 删除学生档案：连同他名下的作文（含照片与批改结果）一起删除，不可恢复 */
async function deleteStudent(id, name, recCount) {
  if (!confirm('删除学生「' + name + '」？\n\n' +
    (recCount ? '他名下的 ' + recCount + ' 篇作文（含照片与批改结果）会一并删除。' : '') +
    '此操作不可撤销。')) return;
  const r = await api('/api/student/delete', { id: id });
  if (!r.ok) { alert('删除失败：' + r.error); return; }
  (S.stuCk || (S.stuCk = new Set())).delete(id);
  await renderArchive();
  closeStudentDrawer();
}

/* 作文明细表：点行看详情 */
document.getElementById('stuDetail').addEventListener('click', function (ev) {
  if (ev.target.closest('#btnStuDrawerClose')) {
    closeStudentDrawer();
    return;
  }
  const tr = ev.target.closest('[data-rec]');
  if (!tr) return;
  openRecDetail(S.stuRecords[Number(tr.dataset.rec)]);
});
document.getElementById('recClose').addEventListener('click', function () {
  document.getElementById('recModal').classList.remove('on');
});
document.getElementById('recModal').addEventListener('click', function (ev) {
  if (ev.target === this) this.classList.remove('on');
});
/* 详情里的照片点一下 → 用已有的放大弹层看原图 */
document.getElementById('recBody').addEventListener('click', function (ev) {
  const img = ev.target.closest('.rec-img');
  if (!img) return;
  document.getElementById('modalImg').src = img.getAttribute('src');
  document.getElementById('modalCap').textContent = '作文原图';
  document.getElementById('modal').classList.add('on');
});

document.getElementById('stuDetail').addEventListener('click', function (ev) {
  const growth = ev.target.closest('#btnStuGrowth');
  if (growth) {
    const id = growth.getAttribute('data-sid');
    const name = growth.getAttribute('data-stun');
    const className = growth.getAttribute('data-stucls');
    const semester = new Date().getFullYear() + '学年秋季学期';
    api('/api/workspace/action', {
      action: 'growth.generate',
      reportType: 'student',
      studentId: id,
      studentName: name,
      className: className,
      semester: semester
    }).then(async function (result) {
      if (!result.ok) throw new Error(result.error || '生成失败');
      const platform = window.DianmoPlatform;
      platform.P.growthType = 'student';
      await platform.reload();
      const cls = (platform.P.workspace.classes || []).find(function (item) {
        return platform.norm(item.name) === platform.norm(className);
      });
      platform.P.growthClassId = cls ? cls.id : '';
      platform.P.growthStudentId = id;
      platform.P.growthSemester = semester;
      closeStudentDrawer();
      platform.nav('growth');
    }).catch(function (err) { alert('生成失败：' + err.message); });
    return;
  }
  const del = ev.target.closest('#btnDelStu');
  if (del) { deleteStudent(del.dataset.sid, del.dataset.stun, Number(del.dataset.sturc || 0)); return; }
});

document.getElementById('stuDetail').addEventListener('change', function (ev) {
  const input = ev.target.closest('.student-edit');
  if (!input) return;
  saveStudentDrawer(input.getAttribute('data-sid'));
});

document.getElementById('stuDetail').addEventListener('keydown', function (ev) {
  const input = ev.target.closest('.student-edit');
  if (!input) return;
  if (ev.key === 'Enter') {
    ev.preventDefault();
    input.blur();
  } else if (ev.key === 'Escape') {
    input.blur();
  }
});

document.getElementById('btnArchiveCsv').addEventListener('click', function () {
  if (!confirm('将导出所有班级学生的跨批次成绩归档表（含姓名，仅内部使用）。\n\n继续导出？')) return;
  downloadApi('/api/archive.csv');
});

/* ==================================================================
   设置
   ================================================================== */
function renderPresets() {
  const sel = document.getElementById('presetSel');
  sel.innerHTML = '<option value="">— 选择服务商预设（可选）—</option>' +
    S.presets.map((p, i) => '<option value="' + i + '">' + esc(p.name) + '</option>').join('');
}

function presetNote(i) {
  const p = S.presets[i];
  if (p && p.baseUrl) {
    document.getElementById('sBaseUrl').value = p.baseUrl;
    document.getElementById('sModel').value = p.model;
    // 思考模式只对 DeepSeek 生效
    document.getElementById('thinkingField').style.display = /deepseek\.com/i.test(p.baseUrl) ? 'block' : 'none';
    checkModel();
  }
}

document.getElementById('presetSel').addEventListener('change', function () {
  if (this.value !== '') presetNote(Number(this.value));
});

function fillSettings() {
  document.getElementById('sBaseUrl').value = S.settings.baseUrl || '';
  document.getElementById('sModel').value = S.settings.model || '';
  document.getElementById('sTemp').value = S.settings.temperature !== undefined ? S.settings.temperature : 0.2;
  document.getElementById('sMaxTokens').value = S.settings.maxTokens || 8192;
  document.getElementById('sTimeout').value = S.settings.timeout || 300;
  document.getElementById('sThinking').value = S.settings.thinking === 'on' ? 'on' : 'off';
  document.getElementById('thinkingField').style.display = S.settings.isDeepSeek ? 'block' : 'none';
  document.getElementById('sModelEssay').checked = !!S.settings.modelEssay;
  document.getElementById('sForceJson').checked = !!S.settings.forceJson;
  document.getElementById('keyHint').textContent = S.settings.hasKey
    ? '已保存 ' + S.settings.keyTail
    : '未保存 Key';
  document.getElementById('sKey').value = '';
  checkModel();
}

/* 模型名检查：纯文本模型传图会被接口拒绝，提前拦住 */
const DS_VISION_OK = ['deepseek-flash', 'deepseek-v4-flash', 'deepseek-v4-flash-vision-exp'];
function checkModel() {
  const el = document.getElementById('sModel');
  const w = document.getElementById('modelWarn');
  const m = (el.value || '').trim().toLowerCase();
  if (!m) { w.textContent = ''; return; }
  const isDS = m.indexOf('deepseek') === 0;
  const looksVision = /(vl|vision|4v|omni|gpt-4o|gemini|claude|glm-4v)/.test(m);
  if (isDS && DS_VISION_OK.indexOf(m) === -1) {
    w.style.color = 'var(--danger)';
    w.textContent = '⚠ 模型不支持图片输入';
  } else if (!isDS && !looksVision) {
    w.style.color = 'var(--warn)';
    w.textContent = '⚠ 请确认模型支持图片输入';
  } else {
    w.style.color = 'var(--ok)';
    w.textContent = '✓ 支持图片输入';
  }
}
document.getElementById('sModel').addEventListener('input', checkModel);

async function saveSettings() {
  const body = {
    baseUrl: document.getElementById('sBaseUrl').value.trim(),
    model: document.getElementById('sModel').value.trim(),
    temperature: Number(document.getElementById('sTemp').value),
    maxTokens: Number(document.getElementById('sMaxTokens').value),
    thinking: document.getElementById('sThinking').value,
    modelEssay: document.getElementById('sModelEssay').checked,
    timeout: Number(document.getElementById('sTimeout').value),
    forceJson: document.getElementById('sForceJson').checked
  };
  const k = document.getElementById('sKey').value.trim();
  if (k) body.apiKey = k;
  const r = await api('/api/settings', body);
  if (r.ok) {
    document.getElementById('saveHint').textContent = '已保存 ✓';
    document.getElementById('sKey').value = '';
    await loadState();
  } else {
    document.getElementById('saveHint').textContent = '保存失败：' + r.error;
  }
  setTimeout(function () { document.getElementById('saveHint').textContent = ''; }, 2500);
}

document.getElementById('btnSaveSettings').addEventListener('click', saveSettings);

document.getElementById('btnClearKey').addEventListener('click', async function () {
  if (!confirm('清除本机保存的 API Key？清除后需要重新粘贴才能批改。')) return;
  const r = await api('/api/settings', { apiKey: '__CLEAR__' });
  if (r.ok) { await loadState(); alert('已清除。'); }
});

document.getElementById('btnTestApi').addEventListener('click', async function () {
  await saveSettings();
  const btn = this, old = btn.textContent;
  btn.disabled = true; btn.textContent = '测试中…';
  const r = await api('/api/test', {});
  btn.disabled = false; btn.textContent = old;
  alert(r.ok ? '连接正常 ✓\n\n模型回复：' + (r.reply || '（空）') : '连接失败：\n\n' + (r.error || '未知错误'));
});

document.getElementById('btnSavePrompt').addEventListener('click', async function () {
  const r = await api('/api/settings', { prompt: document.getElementById('promptBox').value });
  document.getElementById('promptHint').textContent = r.ok ? '已保存 ✓' : '保存失败：' + r.error;
  setTimeout(function () { document.getElementById('promptHint').textContent = ''; }, 2500);
});

document.getElementById('btnResetPrompt').addEventListener('click', async function () {
  if (!confirm('恢复为内置的苏州中考 25 分制标准提示词？你的修改会丢失。')) return;
  const r = await api('/api/settings', { prompt: '__DEFAULT__' });
  if (r.ok) { await loadState(); document.getElementById('promptHint').textContent = '已恢复内置默认 ✓'; }
  setTimeout(function () { document.getElementById('promptHint').textContent = ''; }, 2500);
});

/* ==================================================================
   启动
   ================================================================== */
loadState().catch(function (e) {
  document.getElementById('essayList').innerHTML = '<div class="err">初始化失败：' + esc(e.message) + '</div>';
});
