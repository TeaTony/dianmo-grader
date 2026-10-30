'use strict';

(function () {
  const D = window.DianmoPlatform;
  const P = D.P;
  let timer = 0;

  const GROUPS = {
    highlight: ['全部', '好评', '差评', '错别字/语法'],
    dimensions: ['中心', '内容', '审题', '思想', '情感', '文体', '结构', '表达'],
    polish: ['标准润色', '质朴简约', '文风华丽'],
    analysis: ['总评', '加油鼓励风格', '专有评价点分析', '维度评价', '深度思考提问', '段评'],
    upgrade: ['升格文章', '升格前后对比', '审题建议', '中心立意建议', '结构建议', '内容建议'],
    exportPolish: ['标准润色', '质朴简约', '文风华丽']
  };

  function checkboxGroup(name, items, selected) {
    return '<div class="platform-filter-line"><b>' + name + '</b>' + items.map((item) =>
      '<label class="chk"><input type="checkbox" data-setting-group="' + name + '" value="' + D.esc(item) + '"' +
      ((selected || []).includes(item) ? ' checked' : '') + '><span>' + D.esc(item) + '</span></label>').join('') + '</div>';
  }

  function settingsPayload() {
    const groups = {};
    document.querySelectorAll('[data-setting-group]').forEach((el) => {
      const key = el.getAttribute('data-setting-group');
      if (!groups[key]) groups[key] = [];
      if (el.checked) groups[key].push(el.value);
    });
    return {
      highlightFocus: groups.highlight || [],
      dimensions: groups.dimensions || [],
      polishTypes: groups.polish || [],
      scoreScale: document.getElementById('prefScoreScale').value,
      smartCrop: document.getElementById('prefSmartCrop').checked,
      smartScan: document.getElementById('prefSmartScan').checked,
      export: {
        font: document.getElementById('prefFont').value,
        showScore: document.getElementById('prefShowScore').checked,
        showTier: document.getElementById('prefShowTier').checked,
        commentStyle: document.getElementById('prefCommentStyle').value,
        analysis: groups.analysis || [],
        upgrade: groups.upgrade || [],
        polish: groups.exportPolish || []
      },
      secondDraft: {
        showComparison: document.getElementById('prefSecondComparison').checked,
        showImage: document.getElementById('prefSecondImage').checked,
        showGrid: document.getElementById('prefGrid').checked
      }
    };
  }

  function scheduleSave() {
    clearTimeout(timer);
    const status = document.getElementById('prefSaveState');
    if (status) status.textContent = '保存中…';
    timer = setTimeout(async function () {
      try {
        const data = await D.api('/api/workspace/action', { action: 'settings.update', settings: settingsPayload() });
        if (data.workspace) {
          P.workspace = data.workspace;
          P.loaded = true;
        }
        if (status) status.textContent = '已自动保存';
      } catch (err) {
        if (status) status.textContent = '保存失败';
        alert(err.message);
      }
    }, 450);
  }

  async function renderWorkflowSettings() {
    const root = document.getElementById('settings-workflow');
    if (!root || root.dataset.ready === '1') return;
    await D.loadAll();
    const s = P.workspace.settings || {};
    const e = s.export || {};
    const sd = s.secondDraft || {};
    root.innerHTML = '<div class="card-h"><span class="dot">批</span>批改偏好<span class="sp"></span>' +
      '<span class="autosave-state" id="prefSaveState">已自动保存</span></div>' +
      '<div class="settings-sections">' +
        '<section class="settings-section"><h3>旁批重点</h3>' + checkboxGroup('highlight', GROUPS.highlight, s.highlightFocus) + '</section>' +
        '<section class="settings-section"><h3>评价维度</h3>' + checkboxGroup('dimensions', GROUPS.dimensions, s.dimensions) + '</section>' +
        '<section class="settings-section"><h3>默认润色</h3>' + checkboxGroup('polish', GROUPS.polish, s.polishTypes) + '</section>' +
        '<section class="settings-section"><h3>分数与扫描</h3><div class="platform-form-grid">' +
          '<label>分制<select id="prefScoreScale">' +
            ['100分制','95分制','90分制','85分制','80分制','75分制','70分制','65分制','60分制','25分制']
              .map((x) => '<option' + (s.scoreScale === x ? ' selected' : '') + '>' + x + '</option>').join('') +
          '</select></label><div class="platform-filter-line"><b>扫描</b>' +
            '<label class="chk"><input id="prefSmartCrop" type="checkbox"' + (s.smartCrop ? ' checked' : '') + '><span>智能裁剪</span></label>' +
            '<label class="chk"><input id="prefSmartScan" type="checkbox"' + (s.smartScan ? ' checked' : '') + '><span>智能扫描</span></label></div>' +
        '</div></section>' +
        '<section class="settings-section"><h3>导出</h3><div class="platform-form-grid">' +
          '<label>旁批字体<select id="prefFont"><option value="SimHei"' + (e.font === 'SimHei' ? ' selected' : '') + '>黑体</option>' +
            '<option value="ShouXie"' + (e.font === 'ShouXie' ? ' selected' : '') + '>手写体</option></select></label>' +
          '<label>总评风格<select id="prefCommentStyle">' +
            ['加油鼓励风格','积极肯定风格','严格严厉风格','循循善诱风格'].map((x) =>
              '<option' + (e.commentStyle === x ? ' selected' : '') + '>' + x + '</option>').join('') +
          '</select></label></div>' +
          '<div class="platform-filter-line"><label class="chk"><input id="prefShowScore" type="checkbox"' + (e.showScore ? ' checked' : '') + '><span>显示分数</span></label>' +
          '<label class="chk"><input id="prefShowTier" type="checkbox"' + (e.showTier ? ' checked' : '') + '><span>显示等级</span></label></div>' +
          checkboxGroup('analysis', GROUPS.analysis, e.analysis) +
          checkboxGroup('upgrade', GROUPS.upgrade, e.upgrade) +
          checkboxGroup('exportPolish', GROUPS.exportPolish, e.polish) +
        '</section>' +
        '<section class="settings-section"><h3>二稿批改</h3><div class="platform-filter-line">' +
          '<label class="chk"><input id="prefSecondComparison" type="checkbox"' + (sd.showComparison ? ' checked' : '') + '><span>显示二稿对比</span></label>' +
          '<label class="chk"><input id="prefSecondImage" type="checkbox"' + (sd.showImage ? ' checked' : '') + '><span>显示二稿图片</span></label>' +
          '<label class="chk"><input id="prefGrid" type="checkbox"' + (sd.showGrid ? ' checked' : '') + '><span>显示作文格</span></label>' +
        '</div></section>' +
      '</div>';
    root.dataset.ready = '1';
    root.querySelectorAll('input,select').forEach((el) => el.addEventListener('change', scheduleSave));
  }

  document.querySelectorAll('.topnav button[data-v="settings"]').forEach((btn) => {
    btn.addEventListener('click', function () {
      renderWorkflowSettings().catch(function (err) { alert(err.message); });
    });
  });
})();
