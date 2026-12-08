'use strict';

(function () {
  const D = window.DianmoPlatform;
  const P = D.P;

  function fileDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('图片读取失败'));
      reader.readAsDataURL(file);
    });
  }

  function studentOptions(students, selected) {
    return '<option value="">未指定</option>' + students.map((s) =>
      '<option value="' + D.esc(s.id) + '"' + (s.id === selected ? ' selected' : '') + '>' +
      D.esc((s.seatNo ? s.seatNo + ' ' : '') + s.name) + '</option>').join('');
  }

  async function openTaskUpload(task, mode, initialFiles) {
    if (!task || !task.batchId) return alert('任务还没有关联批改批次');
    await D.loadAll();
    const students = D.studentsForClass(task.className);
    const state = { files: [], results: [], mode: mode || 'barcode', grading: true };
    const title = mode === 'barcode' ? '学号条码批量提交'
      : mode === 'manual' ? '按学生逐个上传' : 'AI 批量提交';
    D.platformModal(title,
      '<div class="platform-form">' +
        '<label>作文图片<input type="file" id="taskUploadFiles" accept="image/*" multiple></label>' +
        '<label class="chk"><input type="checkbox" id="taskGradeAfter" checked><span>上传后立即开始 AI 批改</span></label>' +
        '<div class="hint" id="taskUploadHint"></div>' +
      '</div><div class="platform-upload-list" id="taskUploadList"></div>',
      '<button class="btn" id="taskUploadGo">确认提交</button><button class="btn ghost" data-platform-close="modal">取消</button>');
    document.getElementById('taskGradeAfter').addEventListener('change', function () {
      state.grading = this.checked;
    });
    async function prepareFiles(files) {
      if (!files.length) return;
      const hint = document.getElementById('taskUploadHint');
      hint.textContent = '读取图片…';
      state.files = files;
      state.results = files.map((file) => ({
        file: file,
        fileName: file.name,
        previewUrl: '',
        value: '',
        studentId: '',
        success: mode !== 'barcode'
      }));
      for (const r of state.results) r.previewUrl = await fileDataUrl(r.file);
      if (mode === 'barcode') {
        if (!window.DianmoBarcode) return alert('条码识别组件未加载');
        const decoded = await window.DianmoBarcode.decodeFiles(files, function (done, total) {
          hint.textContent = '条码识别 ' + done + '/' + total;
        });
        state.results = decoded.map((r) => {
          const parsed = r.success && window.DianmoBarcode.parseValue(r.value);
          const stu = parsed ? students.find((s) => String(s.seatNo || '').replace(/^0+/, '') === String(parsed.studentId || '').replace(/^0+/, '')) : null;
          return Object.assign({}, r, {
            previewUrl: r.previewUrl || '',
            parsed: parsed,
            studentId: stu ? stu.id : ''
          });
        });
        hint.textContent = '已识别 ' + state.results.filter((r) => r.success && r.studentId).length + '/' + state.results.length;
      } else {
        hint.textContent = '共 ' + files.length + ' 张图片';
      }
      renderRows(task, students, state);
    }
    document.getElementById('taskUploadFiles').addEventListener('change', function () {
      prepareFiles(Array.from(this.files || [])).catch(function (err) { alert(err.message); });
    });
    document.getElementById('taskUploadGo').addEventListener('click', async function (ev) {
      const submitButton = ev.currentTarget;
      if (!state.results.length) return alert('请先选择作文图片');
      if (state.mode === 'barcode' && state.results.some((r) => r.success && !r.studentId)) {
        if (!confirm('还有图片未匹配学生，仍要提交吗？')) return;
      }
      submitButton.disabled = true;
      try {
        let done = 0, failed = 0;
        for (const r of state.results) {
          const hint = document.getElementById('taskUploadHint');
          hint.textContent = '上传 ' + (done + failed + 1) + '/' + state.results.length;
          try {
            const dataUrl = r.previewUrl || await fileDataUrl(r.file);
            const up = await D.api('/api/upload', {
              batchId: task.batchId,
              name: r.file.name,
              dataUrl: dataUrl
            });
            if (!up.ok) throw new Error(up.error || '上传失败');
            if (r.studentId) {
              const stu = students.find((s) => s.id === r.studentId);
              if (stu) await D.api('/api/identity', {
                batchId: task.batchId,
                essayId: up.essay.id,
                identity: { name: stu.name || '', className: stu.className || task.className, seatNo: stu.seatNo || '' }
              });
            }
            if (state.grading) {
              hint.textContent = '批改 ' + (done + failed + 1) + '/' + state.results.length;
              const graded = await D.api('/api/grade', { batchId: task.batchId, essayId: up.essay.id });
              if (!graded.ok) failed++;
              else done++;
            } else done++;
          } catch (_) { failed++; }
        }
        D.closePlatformModal();
        P.details.delete(task.batchId);
        await D.reload();
        D.openBatchInWorkbench(task.batchId);
        setTimeout(function () {
          if (failed) alert('已完成 ' + done + ' 张，失败 ' + failed + ' 张');
        }, 300);
      } catch (err) {
        alert(err.message);
      } finally {
        submitButton.disabled = false;
      }
    });
    renderRows(task, students, state);
    if (initialFiles && initialFiles.length) await prepareFiles(initialFiles);
  }

  function renderRows(task, students, state) {
    const box = document.getElementById('taskUploadList');
    if (!box) return;
    box.innerHTML = state.results.map((r, i) =>
      '<div class="platform-upload-row">' +
        '<img src="' + D.esc(r.previewUrl || '') + '" alt="">' +
        '<div><b>' + D.esc(r.fileName) + '</b><span>' +
          (state.mode === 'barcode'
            ? (r.success ? (r.value ? '条码 ' + D.esc(r.value) : '未检测到条码') : D.esc(r.error || '识别失败'))
            : 'AI 将识别学生信息') + '</span></div>' +
        '<select data-task-student="' + i + '">' + studentOptions(students, r.studentId) + '</select>' +
        '<span>' + (r.studentId ? D.pill('已匹配', 'ok') : D.pill('待指定', 'warn')) + '</span>' +
      '</div>').join('');
    box.querySelectorAll('[data-task-student]').forEach((sel) => sel.addEventListener('change', function () {
      state.results[Number(sel.getAttribute('data-task-student'))].studentId = this.value;
      renderRows(task, students, state);
    }));
  }

  window.openTaskUpload = openTaskUpload;

  async function openCameraCapture(task) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return alert('当前浏览器不支持摄像头采集');
    }
    D.platformModal('高拍仪 / 摄像头采集',
      '<div class="platform-form"><video id="cameraVideo" autoplay muted playsinline style="width:100%;max-height:520px;background:#111;border-radius:10px"></video>' +
      '<div class="platform-actions"><button class="btn" id="cameraShot">拍摄</button><button class="btn ghost" id="cameraDone">完成采集</button>' +
      '<span class="hint" id="cameraCount">已拍 0 张</span></div></div>',
      '<button class="btn ghost" data-platform-close="modal">关闭</button>');
    const video = document.getElementById('cameraVideo');
    const files = [];
    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } },
        audio: false
      });
      video.srcObject = stream;
      await video.play().catch(function () {});
    } catch (err) {
      alert('无法打开摄像头：' + err.message);
      D.closePlatformModal();
      return;
    }
    function stop() {
      if (!stream) return;
      stream.getTracks().forEach(function (track) { track.stop(); });
      stream = null;
    }
    const modal = document.getElementById('platformModal');
    modal.addEventListener('click', function (ev) {
      if (ev.target === modal || ev.target.closest('[data-platform-close]')) stop();
    });
    document.getElementById('cameraShot').addEventListener('click', function () {
      if (!video.videoWidth || !video.videoHeight) return;
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext('2d').drawImage(video, 0, 0);
      canvas.toBlob(function (blob) {
        if (!blob) return;
        files.push(new File([blob], 'scan-' + (files.length + 1) + '.jpg', { type: 'image/jpeg' }));
        document.getElementById('cameraCount').textContent = '已拍 ' + files.length + ' 张';
      }, 'image/jpeg', 0.9);
    });
    document.getElementById('cameraDone').addEventListener('click', async function () {
      if (!files.length) return alert('还没有拍摄作文');
      stop();
      D.closePlatformModal();
      await openTaskUpload(task, 'manual', files);
    });
  }
  window.openCameraCapture = openCameraCapture;

  async function openSingleReview() {
    await D.loadAll();
    const classes = P.workspace.classes || [];
    D.platformModal('单篇批改作文',
      '<form class="platform-form" id="singleReviewForm">' +
        '<div class="platform-form-grid"><label>作文题目<input id="srTitle" type="text" value="" placeholder="请输入作文题目"></label>' +
        '<label>班级<select id="srClass"><option value="">不指定班级</option>' +
          classes.map((c) => '<option value="' + D.esc(c.id) + '" data-name="' + D.esc(c.name) + '">' + D.esc(c.name) + '</option>').join('') +
        '</select></label></div>' +
        '<div class="platform-form-grid"><label>作文题型<select id="srType"><option>命题作文</option><option>半命题作文</option><option>材料作文</option><option>题目自拟</option></select></label>' +
        '<label>分制<select id="srScale"><option>25分制</option></select></label></div>' +
        '<label>题目材料<input id="srPrompt" placeholder="可选，填写作文题、材料或情境"></label>' +
        '<label>写作要求与评价点<textarea id="srRequirement" placeholder="每行一个要求或评价点"></textarea></label>' +
        '<label>作文图片 <span class="platform-field-note">1–4 张，按页面顺序选择</span><input id="srFile" type="file" accept="image/*" multiple></label>' +
        '<div class="platform-upload-note">同一篇作文的多张图片会合并在同一次批改中识别。</div>' +
      '</form>',
      '<button class="btn" id="srGo">上传并批改</button><button class="btn ghost" data-platform-close="modal">取消</button>');
    document.getElementById('srGo').addEventListener('click', async function () {
      const pickedFiles = Array.from(document.getElementById('srFile').files || []);
      if (pickedFiles.length > 4) return alert('单篇作文最多上传 4 张图片，请按页面顺序重新选择。');
      const files = pickedFiles;
      if (!files.length) return alert('请选择作文图片');
      this.disabled = true;
      try {
        const title = document.getElementById('srTitle').value.trim() || '单篇作文批改';
        const cls = document.getElementById('srClass');
        const className = cls.selectedOptions[0] && cls.selectedOptions[0].getAttribute('data-name') || '';
        const points = document.getElementById('srRequirement').value.split(/\n+/).map(function (line) {
          return line.trim();
        }).filter(Boolean);
        const created = await D.api('/api/batch/create', {
          title: title,
          className: className,
          points: points,
          prompt: document.getElementById('srPrompt').value.trim(),
          requirement: document.getElementById('srRequirement').value.trim(),
          scoreScale: document.getElementById('srScale').value,
          wordLimit: '',
          format: document.getElementById('srType').value
        });
        const images = [];
        for (const file of files) {
          if (typeof window.compress === 'function') {
            images.push(await window.compress(file));
          } else {
            images.push({ dataUrl: await fileDataUrl(file) });
          }
        }
        const shot = typeof window.identityShot === 'function' ? await window.identityShot(files[0]) : '';
        const uploaded = await D.api('/api/upload', {
          batchId: created.batch.id,
          name: files[0].name,
          dataUrl: images[0].dataUrl,
          extraPages: images.slice(1).map(function (image) { return image.dataUrl; }),
          shot: shot
        });
        if (!uploaded.ok) throw new Error(uploaded.error || '上传失败');
        const state = await D.api('/api/state');
        if (state.settings && state.settings.hasKey) {
          await D.api('/api/grade', { batchId: created.batch.id, essayId: uploaded.essay.id });
        }
        D.closePlatformModal();
        await D.reload();
        D.openBatchInWorkbench(created.batch.id);
      } catch (err) { alert(err.message); }
      finally { this.disabled = false; }
    });
  }
  window.openSingleReview = openSingleReview;
})();
