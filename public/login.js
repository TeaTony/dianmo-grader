'use strict';

const authBody = document.getElementById('authBody');
const next = new URLSearchParams(location.search).get('next');

function field(label, name, type) {
  return '<div class="auth-field"><label for="' + name + '">' + label +
    '</label><input id="' + name + '" name="' + name + '" type="' + type +
    '" autocomplete="' + (type === 'password' ? 'current-password' : 'username') + '">' +
    (type === 'password' ? '<span class="auth-hint">至少 8 位</span>' : '') + '</div>';
}

async function post(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({ ok: false, error: '返回内容解析失败' }));
  if (!res.ok || !data.ok) throw new Error(data.error || '请求失败');
  return data;
}

function finish(user) {
  location.href = user.role === 'platform_admin' ? '/admin' : (next === 'admin' ? '/' : '/');
}

function renderLogin() {
  authBody.innerHTML = `
    <h1 class="auth-title">登录点墨</h1>
    <form class="auth-grid" id="loginForm">
      ${field('用户名', 'username', 'text')}
      ${field('密码', 'password', 'password')}
      <div class="auth-message" id="message"></div>
      <button class="auth-button" type="submit">登录</button>
    </form>
  `;
  document.getElementById('loginForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = ev.currentTarget.querySelector('button');
    const message = document.getElementById('message');
    btn.disabled = true;
    message.textContent = '';
    try {
      const data = await post('/api/auth/login', {
        username: document.getElementById('username').value,
        password: document.getElementById('password').value
      });
      finish(data.user);
    } catch (err) {
      message.textContent = err.message;
      message.scrollIntoView({ block: 'center' });
      btn.disabled = false;
    }
  });
}

function renderBootstrap() {
  authBody.innerHTML = `
    <h1 class="auth-title">初始化点墨平台</h1>
    <form class="auth-grid" id="bootstrapForm">
      <div class="auth-section">
        <h2>平台管理员</h2>
        ${field('管理员用户名', 'adminUsername', 'text')}
        ${field('管理员显示名称', 'adminDisplayName', 'text')}
        ${field('管理员密码', 'adminPassword', 'password')}
      </div>
      <div class="auth-section">
        <h2>首位教师</h2>
        ${field('教师用户名', 'teacherUsername', 'text')}
        ${field('教师显示名称', 'teacherDisplayName', 'text')}
        ${field('教师密码', 'teacherPassword', 'password')}
      </div>
      <div class="auth-message" id="message"></div>
      <button class="auth-button" type="submit">创建账户并进入平台</button>
    </form>
  `;
  document.getElementById('adminDisplayName').value = '平台管理员';
  document.getElementById('teacherDisplayName').value = '王智迪';
  document.getElementById('bootstrapForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = ev.currentTarget.querySelector('button');
    const message = document.getElementById('message');
    btn.disabled = true;
    message.textContent = '';
    const values = {};
    new FormData(ev.currentTarget).forEach((value, key) => { values[key] = String(value); });
    if (String(values.adminPassword || '').length < 8) {
      message.textContent = '管理员密码至少 8 位';
      document.getElementById('adminPassword').focus();
      btn.disabled = false;
      return;
    }
    if (String(values.teacherPassword || '').length < 8) {
      message.textContent = '教师密码至少 8 位';
      document.getElementById('teacherPassword').focus();
      btn.disabled = false;
      return;
    }
    try {
      const data = await post('/api/auth/bootstrap', values);
      finish(data.user);
    } catch (err) {
      message.textContent = err.message;
      message.scrollIntoView({ block: 'center' });
      btn.disabled = false;
    }
  });
}

fetch('/api/auth/bootstrap-status', { cache: 'no-store' })
  .then((res) => res.json())
  .then((data) => {
    if (!data.ok) throw new Error(data.error || '无法读取平台状态');
    if (data.needsSetup) renderBootstrap();
    else renderLogin();
  })
  .catch((err) => {
    authBody.innerHTML = '<div class="auth-message">平台连接失败：' + String(err.message || err) + '</div>';
  });
