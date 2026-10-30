'use strict';

(function () {
  const nativeFetch = window.fetch.bind(window);
  const esc = function (value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };
  const ready = nativeFetch('/api/auth/session', { cache: 'no-store' })
    .then(async (res) => {
      const data = await res.json().catch(() => null);
      return res.ok && data && data.ok ? data : null;
    })
    .catch(() => null);

  window.DianmoAuth = { ready: ready, session: null };

  window.fetch = async function (input, init) {
    const session = await ready;
    const opts = Object.assign({}, init || {});
    const method = String(opts.method || (input && input.method) || 'GET').toUpperCase();
    if (session && session.csrf && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      const headers = new Headers(opts.headers || (input && input.headers) || {});
      headers.set('x-dianmo-csrf', session.csrf);
      opts.headers = headers;
    }
    return nativeFetch(input, opts);
  };

  ready.then(function (session) {
    window.DianmoAuth.session = session;
    if (!session) return;
    const style = document.createElement('style');
    style.textContent = `
      .session-card{margin-top:auto;padding:14px 12px 4px;border-top:1px solid var(--line);display:grid;gap:6px}
      .session-card b{font-size:12px;color:var(--ink)}
      .session-card span{font-size:11px;color:var(--ink3)}
      .session-card button{border:0;background:transparent;color:var(--ink3);font-size:11px;text-align:left;padding:2px 0;cursor:pointer}
      .session-card button:hover{color:var(--danger)}
    `;
    document.head.appendChild(style);
    const sidebar = document.getElementById('appSidebar');
    if (!sidebar) return;
    const card = document.createElement('div');
    card.className = 'session-card';
    card.innerHTML = '<b>' + esc(session.user.displayName || session.user.username) + '</b>' +
      '<span>' + esc(session.user.role === 'platform_admin' ? '平台管理员' : '教师') + '</span>' +
      '<button type="button" id="btnLogout">退出登录</button>';
    sidebar.appendChild(card);
    card.querySelector('#btnLogout').addEventListener('click', async function () {
      await window.fetch('/api/auth/logout', { method: 'POST' });
      location.href = '/login';
    });
  });
})();
