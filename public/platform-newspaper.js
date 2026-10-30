'use strict';

(function () {
  const D = window.DianmoPlatform;
  const P = D.P;
  let availableWorks = [];
  let dragState = null;

  async function action(name, body) {
    const data = await D.api('/api/workspace/action', Object.assign({ action: name }, body || {}));
    if (data.workspace) {
      P.workspace = data.workspace;
      P.loaded = true;
    }
    return data;
  }

  async function openNewspaperForTask(task) {
    if (!task) return;
    await D.loadAll();
    let paper = (P.workspace.newspapers || []).find((n) => n.taskId === task.id);
    if (!paper) {
      const batch = task.batchId ? await D.getBatchDetail(task.batchId).catch(() => null) : null;
      const works = batch ? batch.essays.filter((e) => e.ai || e.review).slice(0, 12).map((e) => ({
        id: e.id,
        title: (e.identifier && e.identifier.title) || batch.title,
        student: (e.identity && e.identity.name) || '',
        transcription: (e.ai && e.ai.transcription) || '',
        modelEssay: (e.review && e.review.modelEssay) || (e.ai && e.ai.modelEssay) || ''
      })) : [];
      const data = await action('newspaper.create', {
        title: (task.className || '班级') + '作文报',
        classId: task.classId,
        className: task.className,
        taskId: task.id,
        paper: 'A4竖排',
        template: '素笺白',
        background: '无',
        source: 'transcription',
        preface: '',
        pages: 1,
        works: works
      });
      paper = data.newspaper;
    }
    P.newspaperId = paper.id;
    D.showPlatformView('newspaper');
    renderNewspaper();
  }
  window.openNewspaperForTask = openNewspaperForTask;

  function currentPaper() {
    return (P.workspace.newspapers || []).find((n) => n.id === P.newspaperId) || (P.workspace.newspapers || [])[0] || null;
  }

  function paperWorks(paper) {
    return Array.isArray(paper.works) ? paper.works : [];
  }

  function renderPreview(paper) {
    const works = paperWorks(paper);
    const perPage = Math.max(1, Math.ceil(works.length / Math.max(1, Number(paper.pages) || 1)));
    const pages = [];
    for (let i = 0; i < Math.max(1, Number(paper.pages) || 1); i++) {
      const list = works.slice(i * perPage, (i + 1) * perPage);
      pages.push(list);
    }
    const sizeClass = /A3/.test(paper.paper || '') ? 'a3' : 'a4';
    const density = /舒朗/.test(paper.fontSize || '') ? 'loose' : (/紧凑/.test(paper.fontSize || '') ? 'compact' : '');
    const background = paper.background && paper.background !== '无'
      ? 'background:linear-gradient(145deg,rgba(255,240,221,.35),rgba(238,246,255,.35));' : '';
    return pages.map((list, i) =>
      '<div class="platform-preview ' + sizeClass + ' ' + density + '" data-paper-page="' + i + '" style="' + background + 'margin:0 auto 20px">' +
        (i === 0 ? '<h3>' + D.esc(paper.title || '班级作文报') + '</h3>' : '') +
        (i === 0 && paper.preface ? '<div class="ta" style="background:transparent;border:0;padding:0 24px 8px">' + D.esc(paper.preface) + '</div>' : '') +
        (list.length ? list.map((w) => '<article class="article"><h4>' + D.esc(w.title || '作文') + '</h4>' +
          '<div style="font-size:11px;color:var(--ink3);margin-bottom:8px">' + D.esc(w.student || '') + '</div>' +
          '<p>' + D.esc(contentForSource(w, paper.source)) + '</p></article>').join('') :
          '<div class="platform-empty">本版暂无作品</div>') +
        '<div style="text-align:center;font-size:10px;color:var(--ink3);margin-top:18px">第 ' + (i + 1) + ' 版</div>' +
      '</div>').join('');
  }

  function contentForSource(work, source) {
    return source === 'modelEssay' ? (work.modelEssay || work.transcription || '') : (work.transcription || work.modelEssay || '');
  }

  async function renderNewspaper() {
    const root = document.getElementById('view-newspaper');
    await D.loadAll();
    const paper = currentPaper();
    if (!paper) {
      root.innerHTML = '<div class="platform-page">' + D.pageHead('班级作文报') + D.empty('从作业详情生成一份作文报') + '</div>';
      return;
    }
    P.newspaperId = paper.id;
    const works = paperWorks(paper);
    root.innerHTML = '<div class="platform-page">' +
      D.pageHead(paper.title || '班级作文报', '<button class="btn ghost" id="paperBack">返回作业</button><button class="btn ghost" id="paperSync">同步作品</button><button class="btn ghost" id="paperPlay">自由排版</button><button class="btn" id="paperPrint">打印 / 导出 PDF</button>') +
      '<div class="platform-grid">' +
        '<section class="platform-panel"><div class="platform-panel__head"><b>全局设置</b><span class="sp"></span><button class="btn sm" id="paperSave">保存</button></div><div class="platform-panel__body">' +
          '<div class="platform-form">' +
            '<div class="platform-form-grid"><label>报头<input id="paperTitle" value="' + D.esc(paper.title || '') + '"></label>' +
            '<label>纸张<select id="paperSize"><option' + (paper.paper === 'A3横排' ? ' selected' : '') + '>A3横排</option><option' + (paper.paper !== 'A3横排' ? ' selected' : '') + '>A4竖排</option></select></label></div>' +
            '<div class="platform-form-grid"><label>模板<select id="paperTemplate"><option' + (paper.template === '素笺白' ? ' selected' : '') + '>素笺白</option><option' + (paper.template === '淡青笺' ? ' selected' : '') + '>淡青笺</option><option>暖纸纹</option></select></label>' +
            '<label>背景<select id="paperBackground"><option' + (paper.background === '无' ? ' selected' : '') + '>无</option><option' + (paper.background === '桃暖春时' ? ' selected' : '') + '>桃暖春时</option><option>远山淡青</option></select></label></div>' +
            '<div class="platform-form-grid"><label>正文来源<select id="paperSource"><option value="transcription"' + (paper.source === 'transcription' ? ' selected' : '') + '>原文</option><option value="modelEssay"' + (paper.source === 'modelEssay' ? ' selected' : '') + '>优化范文</option></select></label>' +
            '<label>字号<select id="paperDensity"><option>标准</option><option' + (paper.fontSize === '紧凑' ? ' selected' : '') + '>紧凑</option><option' + (paper.fontSize === '舒朗' ? ' selected' : '') + '>舒朗</option></select></label></div>' +
            '<label>版数<input id="paperPages" type="number" min="1" max="12" value="' + D.esc(paper.pages || 1) + '"></label>' +
            '<label>卷首语<textarea id="paperPreface" style="min-height:100px">' + D.esc(paper.preface || '') + '</textarea></label>' +
          '</div>' +
        '</div></section>' +
        '<section class="platform-panel"><div class="platform-panel__head"><b>作品管理</b><span class="sp"></span><span class="platform-pill">' + works.length + ' 篇</span></div><div class="platform-panel__body">' +
          '<div class="platform-list">' + (works.map((w, i) => '<div class="platform-row"><div class="platform-row__main"><b>' +
            D.esc(w.title || '作文') + '</b><span>' + D.esc(w.student || '') + '</span></div>' +
            '<button class="btn sm ghost" data-paper-up="' + i + '">上移</button>' +
            '<button class="btn sm ghost" data-paper-down="' + i + '">下移</button>' +
            '<button class="btn sm ghost" data-paper-remove="' + i + '">移除</button></div>').join('') || D.empty('暂无作品')) + '</div>' +
        '</div></section>' +
      '</div>' +
      '<section class="platform-panel"><div class="platform-panel__head"><b>版面预览</b></div><div class="platform-panel__body" id="paperPreview">' + renderPreview(paper) + '</div></section>' +
      '</div>';

    document.getElementById('paperBack').addEventListener('click', () => D.nav('tasks'));
    document.getElementById('paperSync').addEventListener('click', async function () {
      const task = (P.workspace.tasks || []).find((t) => t.id === paper.taskId);
      if (!task || !task.batchId) return alert('找不到关联任务');
      const batch = await D.getBatchDetail(task.batchId);
      const selected = new Set((paper.works || []).map((w) => w.id));
      batch.essays.forEach(function (e) {
        if (selected.has(e.id)) return;
        if (!e.ai && !e.review) return;
        paper.works.push({
          id: e.id,
          title: (e.identifier && e.identifier.title) || batch.title,
          student: (e.identity && e.identity.name) || '',
          transcription: (e.ai && e.ai.transcription) || '',
          modelEssay: (e.review && e.review.modelEssay) || (e.ai && e.ai.modelEssay) || ''
        });
      });
      await action('newspaper.update', { id: paper.id, works: paper.works });
      await D.reload();
      renderNewspaper();
    });
    document.getElementById('paperPlay').addEventListener('click', () => openPlayground(paper));
    document.getElementById('paperPrint').addEventListener('click', () => printPaper(paper));
    document.getElementById('paperSave').addEventListener('click', async function () {
      const payload = {
        id: paper.id,
        title: document.getElementById('paperTitle').value.trim(),
        paper: document.getElementById('paperSize').value,
        template: document.getElementById('paperTemplate').value,
        background: document.getElementById('paperBackground').value,
        source: document.getElementById('paperSource').value,
        fontSize: document.getElementById('paperDensity').value,
        pages: Number(document.getElementById('paperPages').value) || 1,
        preface: document.getElementById('paperPreface').value.trim(),
        works: (paper.works || [])
      };
      this.disabled = true;
      try {
        const data = await action('newspaper.update', payload);
        P.newspaperId = data.newspaper.id;
        await D.reload();
        renderNewspaper();
      } catch (err) { alert(err.message); }
      finally { this.disabled = false; }
    });
    root.querySelectorAll('[data-paper-remove]').forEach((b) => b.addEventListener('click', async function () {
      const idx = Number(b.getAttribute('data-paper-remove'));
      paper.works.splice(idx, 1);
      await action('newspaper.update', { id: paper.id, works: paper.works });
      await D.reload();
      renderNewspaper();
    }));
    root.querySelectorAll('[data-paper-up]').forEach((b) => b.addEventListener('click', async function () {
      const i = Number(b.getAttribute('data-paper-up'));
      if (i <= 0) return;
      [paper.works[i - 1], paper.works[i]] = [paper.works[i], paper.works[i - 1]];
      await action('newspaper.update', { id: paper.id, works: paper.works });
      await D.reload();
      renderNewspaper();
    }));
    root.querySelectorAll('[data-paper-down]').forEach((b) => b.addEventListener('click', async function () {
      const i = Number(b.getAttribute('data-paper-down'));
      if (i >= paper.works.length - 1) return;
      [paper.works[i + 1], paper.works[i]] = [paper.works[i], paper.works[i + 1]];
      await action('newspaper.update', { id: paper.id, works: paper.works });
      await D.reload();
      renderNewspaper();
    }));
  }
  window.renderPlatformNewspaper = renderNewspaper;

  function printPaper(paper) {
    const html = '<!doctype html><html><head><meta charset="utf-8"><title>' + D.esc(paper.title || '班级作文报') + '</title>' +
      '<style>body{font-family:"PingFang SC","Songti SC",serif;margin:0;color:#111}.paper{width:794px;margin:0 auto;padding:50px 58px;line-height:1.9}.paper.a3{width:1123px}.paper h1{text-align:center;font-size:30px}.preface{padding:10px 30px;font-size:14px;color:#555}.article{margin:24px 0;padding-top:20px;border-top:1px dashed #bbb}.article h2{font-size:19px}.article .who{font-size:12px;color:#666}.article p{font-size:14px;white-space:pre-wrap}.page{page-break-after:always;border-bottom:1px dashed #ccc;padding-bottom:30px}.page:last-child{border:0}@media print{body{-webkit-print-color-adjust:exact}.paper{width:auto}}</style></head><body>' +
      '<div id="printArea"></div></body></html>';
    const win = window.open('', '_blank');
    if (!win) return alert('浏览器阻止了新窗口，请允许弹窗');
    win.document.write(html);
    win.document.close();
    const works = paperWorks(paper);
    const pages = Math.max(1, Number(paper.pages) || 1);
    const perPage = Math.max(1, Math.ceil(works.length / pages));
    let content = '';
    for (let p = 0; p < pages; p++) {
      const list = works.slice(p * perPage, (p + 1) * perPage);
      content += '<section class="page paper' + (/A3/.test(paper.paper || '') ? ' a3' : '') + '">' +
        (p === 0 ? '<h1>' + D.esc(paper.title || '班级作文报') + '</h1>' + (paper.preface ? '<div class="preface">' + D.esc(paper.preface) + '</div>' : '') : '') +
        list.map((w) => '<article class="article"><h2>' + D.esc(w.title || '作文') + '</h2><div class="who">' + D.esc(w.student || '') + '</div><p>' +
          D.esc(contentForSource(w, paper.source)) + '</p></article>').join('') + '</section>';
    }
    win.document.getElementById('printArea').innerHTML = content;
    setTimeout(() => win.print(), 350);
  }

  function openPlayground(paper) {
    const works = paperWorks(paper);
    const initial = works.slice(0, 6).map((w, i) => ({
      id: 'el' + i,
      title: w.title || '作文',
      text: contentForSource(w, paper.source).slice(0, 260)
    }));
    const layout = paper.layout && Array.isArray(paper.layout) ? paper.layout : initial.map((w, i) => ({
      id: w.id, title: w.title, text: w.text, x: 50 + (i % 2) * 360, y: 70 + Math.floor(i / 2) * 250, w: 320
    }));
    D.platformModal('自由排版',
      '<div class="playground" id="playground" style="position:relative;width:900px;max-width:100%;height:700px;overflow:auto;background:#fff;border:1px solid var(--line);border-radius:10px">' +
      layout.map((el) => '<div class="pg-block" data-pg="' + D.esc(el.id) + '" style="position:absolute;left:' + el.x + 'px;top:' + el.y + 'px;width:' + el.w + 'px;padding:12px;border:1px solid #dbe4f0;border-radius:8px;background:#fff;cursor:move">' +
        '<h4 contenteditable="true" style="margin:0 0 8px;font-size:16px">' + D.esc(el.title) + '</h4><div contenteditable="true" style="font-size:13px;line-height:1.7;white-space:pre-wrap">' + D.esc(el.text) + '</div></div>').join('') + '</div>',
      '<button class="btn" id="pgSave">保存排版</button><button class="btn ghost" data-platform-close="modal">关闭</button>', 'playground-modal');
    const box = document.getElementById('playground');
    box.querySelectorAll('.pg-block').forEach((el) => {
      el.addEventListener('pointerdown', function (ev) {
        if (ev.target.isContentEditable) return;
        dragState = { el, x: ev.clientX - el.offsetLeft, y: ev.clientY - el.offsetTop };
        el.setPointerCapture(ev.pointerId);
      });
      el.addEventListener('pointermove', function (ev) {
        if (!dragState || dragState.el !== el) return;
        el.style.left = Math.max(0, ev.clientX - dragState.x) + 'px';
        el.style.top = Math.max(0, ev.clientY - dragState.y) + 'px';
      });
      el.addEventListener('pointerup', function () { dragState = null; });
    });
    document.getElementById('pgSave').addEventListener('click', async function () {
      const layoutData = Array.from(box.querySelectorAll('.pg-block')).map((el) => ({
        id: el.getAttribute('data-pg'),
        title: el.querySelector('h4').innerText,
        text: el.querySelector('div[contenteditable]').innerText,
        x: parseInt(el.style.left, 10) || 0,
        y: parseInt(el.style.top, 10) || 0,
        w: parseInt(el.style.width, 10) || 320
      }));
      await action('newspaper.update', { id: paper.id, layout: layoutData });
      await D.reload();
      D.closePlatformModal();
      alert('排版已保存');
    });
  }
})();
