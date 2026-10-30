'use strict';

let session = null;
let users = [];
let selectedUserId = '';
let noticeTimer = 0;

const $ = (id) => document.getElementById(id);

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function fmtBytes(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
  return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

function fmtTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
    p(d.getHours()) + ':' + p(d.getMinutes());
}

function showNotice(text) {
  const el = $('adminNotice');
  el.textContent = text;
  el.classList.add('on');
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => el.classList.remove('on'), 1600);
}

async function api(path, options) {
  const opts = Object.assign({}, options || {});
  const method = String(opts.method || 'GET').toUpperCase();
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && session && session.csrf) {
    const headers = new Headers(opts.headers || {});
    headers.set('x-dianmo-csrf', session.csrf);
    opts.headers = headers;
  }
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({ ok: false, error: '返回内容解析失败' }));
  if (!res.ok || !data.ok) throw new Error(data.error || '请求失败');
  return data;
}

async function loadSession() {
  const res = await fetch('/api/auth/session', { cache: 'no-store' });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.ok || data.user.role !== 'platform_admin') {
    location.href = '/login?next=admin';
    throw new Error('需要管理员登录');
  }
  session = data;
}

async function loadOverview() {
  const data = await api('/api/admin/overview');
  const c = data.counts;
  const items = [
    ['用户', c.users], ['教师', c.teachers], ['学生', c.students],
    ['批改批次', c.batches], ['存储占用', fmtBytes(c.bytes)]
  ];
  $('metrics').innerHTML = items.map((x) =>
    '<div class="admin-metric"><span>' + x[0] + '</span><b>' + x[1] + '</b></div>').join('');
}

function filteredUsers() {
  const q = $('userSearch').value.trim().toLowerCase();
  const role = $('roleFilter').value;
  const status = $('statusFilter').value;
  return users.filter((u) => {
    if (role && u.role !== role) return false;
    if (status && u.status !== status) return false;
    if (!q) return true;
    return String(u.username + ' ' + u.displayName).toLowerCase().includes(q);
  });
}

function renderUsers() {
  const rows = filteredUsers();
  $('usersTable').querySelector('tbody').innerHTML = rows.map((u) => {
    const role = u.role === 'platform_admin' ? '平台管理员' : '教师';
    const status = u.deletedAt ? '已删除' : (u.status === 'active' ? '正常' : '禁用');
    return '<tr data-id="' + esc(u.id) + '">' +
      '<td class="admin-user-name"><b>' + esc(u.displayName) + '</b><span>' + esc(u.username) + '</span></td>' +
      '<td>' + role + '</td><td>' + status + '</td>' +
      '<td>' + u.stats.classes + '</td><td>' + u.stats.students + '</td>' +
      '<td>' + u.stats.batches + '</td><td>' + u.stats.files + '</td>' +
      '<td>' + fmtBytes(u.stats.bytes) + '</td><td>' + fmtTime(u.lastLoginAt) + '</td>' +
      '<td><div class="admin-user-actions">' +
        '<button data-act="view">查看</button>' +
        '<button data-act="edit">编辑</button>' +
        '<button data-act="reset">重置密码</button>' +
        (u.deletedAt ? '<button data-act="restore">恢复</button>' : '<button data-act="delete" class="danger">删除</button>') +
      '</div></td></tr>';
  }).join('') || '<tr><td colspan="10"><div class="empty">没有匹配用户</div></td></tr>';
}

async function loadUsers() {
  const data = await api('/api/admin/users');
  users = data.users;
  renderUsers();
}

async function viewUser(id) {
  selectedUserId = id;
  $('userDetail').innerHTML = '<div class="admin-loading">读取中…</div>';
  const data = await api('/api/admin/user?id=' + encodeURIComponent(id));
  const d = data.data;
  const user = d.user;
  const batches = d.database && Array.isArray(d.database.batches) ? d.database.batches : [];
  const workspace = d.workspace || {};
  const students = d.students && Array.isArray(d.students.students) ? d.students.students : [];
  const latest = batches.slice(0, 6);
  $('userDetail').innerHTML = `
    <h3>${esc(user.displayName)}</h3>
    <div class="meta">${esc(user.username)} · ${user.role === 'platform_admin' ? '平台管理员' : '教师'}<br>
      创建 ${fmtTime(user.createdAt)} · 最近登录 ${fmtTime(user.lastLoginAt)}</div>
    <div class="admin-detail-list">
      <div><span>班级</span><b>${workspace.classes ? workspace.classes.length : 0}</b></div>
      <div><span>学生</span><b>${students.length}</b></div>
      <div><span>批改批次</span><b>${batches.length}</b></div>
      <div><span>文件空间</span><b>${fmtBytes(d.files.bytes)}</b></div>
    </div>
    <div class="admin-section"><h4>最近批次</h4>
      <ul>${latest.map((b) => '<li>' + esc(b.title || '未命名') + ' · ' +
        (Array.isArray(b.essays) ? b.essays.length : 0) + ' 篇</li>').join('') || '<li>暂无</li>'}</ul>
    </div>
    <div class="admin-section"><h4>数据操作</h4>
      <div class="btn-row">
        <button class="btn sm ghost" data-admin-export="${esc(user.id)}">导出全部数据</button>
        <button class="btn sm" data-admin-enter="${esc(user.id)}">进入用户工作台</button>
      </div>
    </div>
  `;
}

function openModal(user) {
  const editing = !!user;
  $('editUserId').value = editing ? user.id : '';
  $('modalTitle').textContent = editing ? '编辑用户' : '新建用户';
  $('modalDot').textContent = editing ? '改' : '新';
  $('uUsername').value = editing ? user.username : '';
  $('uUsername').disabled = editing;
  $('uDisplayName').value = editing ? user.displayName : '';
  $('uRole').value = editing ? user.role : 'teacher';
  $('uPassword').value = '';
  $('passwordField').style.display = editing ? 'none' : 'block';
  $('statusField').style.display = editing ? 'block' : 'none';
  $('uStatus').value = editing && user.status === 'disabled' ? 'disabled' : 'active';
  $('userModal').classList.add('on');
  $('userModal').setAttribute('aria-hidden', 'false');
  setTimeout(() => $('uDisplayName').focus(), 0);
}

function closeModal() {
  $('userModal').classList.remove('on');
  $('userModal').setAttribute('aria-hidden', 'true');
}

async function saveUser() {
  const id = $('editUserId').value;
  const btn = $('btnSaveUser');
  btn.disabled = true;
  try {
    if (id) {
      await api('/api/admin/user/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id,
          displayName: $('uDisplayName').value.trim(),
          role: $('uRole').value,
          status: $('uStatus').value
        })
      });
    } else {
      await api('/api/admin/user/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: $('uUsername').value.trim(),
          displayName: $('uDisplayName').value.trim(),
          password: $('uPassword').value,
          role: $('uRole').value
        })
      });
    }
    closeModal();
    await loadOverview();
    await loadUsers();
    showNotice('已保存');
  } catch (err) {
    alert(err.message);
  } finally {
    btn.disabled = false;
  }
}

async function resetPassword(id) {
  const password = prompt('输入新密码（至少 8 位）');
  if (!password) return;
  try {
    await api('/api/admin/user/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, password })
    });
    showNotice('密码已重置');
  } catch (err) { alert(err.message); }
}

async function deleteUser(id) {
  if (!confirm('删除该用户？用户数据会保留，可在回收状态中恢复。')) return;
  try {
    await api('/api/admin/user/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id })
    });
    await loadOverview();
    await loadUsers();
    $('userDetail').innerHTML = '<div class="empty">选择用户</div>';
    showNotice('用户已删除');
  } catch (err) { alert(err.message); }
}

async function restoreUser(id) {
  try {
    await api('/api/admin/user/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id })
    });
    await loadUsers();
    showNotice('用户已恢复');
  } catch (err) { alert(err.message); }
}

async function exportUser(id) {
  try {
    const data = await api('/api/admin/user?id=' + encodeURIComponent(id));
    const blob = new Blob([JSON.stringify(data.data, null, 2)], { type: 'application/json;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (data.data.user.username || 'user') + '-dianmo-data.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    showNotice('数据已导出');
  } catch (err) { alert(err.message); }
}

async function loadAudit() {
  const data = await api('/api/admin/audit?limit=100');
  $('auditList').innerHTML = data.logs.map((row) =>
    '<div class="audit-row"><span>' + fmtTime(row.created_at) + '</span><b>' +
    esc(row.actor_name || row.actor_username || '系统') + '</b><span>' + esc(row.action) +
    ' <code>' + esc(JSON.stringify(row.details || {})) + '</code></span><span>' +
    esc(row.target_user_id || '') + '</span></div>').join('') || '<div class="empty">暂无日志</div>';
}

$('usersTable').addEventListener('click', async (ev) => {
  const tr = ev.target.closest('tr[data-id]');
  if (!tr) return;
  const user = users.find((u) => u.id === tr.dataset.id);
  const go = ev.target.closest('[data-act]');
  if (!user) return;
  if (!go) { await viewUser(user.id); return; }
  const act = go.dataset.act;
  if (act === 'view') await viewUser(user.id);
  else if (act === 'edit') openModal(user);
  else if (act === 'reset') resetPassword(user.id);
  else if (act === 'delete') deleteUser(user.id);
  else if (act === 'restore') restoreUser(user.id);
});

$('userDetail').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-admin-export]');
  if (btn) exportUser(btn.dataset.adminExport);
  const enter = ev.target.closest('[data-admin-enter]');
  if (enter) {
    api('/api/admin/user/enter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: enter.dataset.adminEnter })
    }).then(() => { location.href = '/'; }).catch((err) => alert(err.message));
  }
});

['userSearch', 'roleFilter', 'statusFilter'].forEach((id) => $(id).addEventListener('input', renderUsers));
$('btnCreateUser').addEventListener('click', () => openModal(null));
$('btnCloseModal').addEventListener('click', closeModal);
$('btnSaveUser').addEventListener('click', saveUser);
$('userModal').addEventListener('click', (ev) => { if (ev.target === $('userModal')) closeModal(); });
$('btnRefreshAudit').addEventListener('click', loadAudit);
$('btnLogout').addEventListener('click', async () => {
  await api('/api/auth/logout', { method: 'POST' });
  location.href = '/login';
});
$('btnBackup').addEventListener('click', async () => {
  try {
    const data = await api('/api/admin/backup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    showNotice('备份已创建');
    alert('备份位置：\n' + data.path);
  } catch (err) { alert(err.message); }
});

(async function init() {
  try {
    await loadSession();
    await Promise.all([loadOverview(), loadUsers(), loadAudit()]);
  } catch (err) {
    if (!/需要管理员登录/.test(err.message)) alert(err.message);
  }
})();
