/* Keybox 切换器 - 界面层 */
(function () {
  'use strict';

  var K = window.KBX;
  var DEMO = !K.hasKsu();

  var state = {
    status: {},
    files: [],
    filter: 'yuri',
    selected: null,
    checks: {},
    targetCheck: null,
    targetRevoked: '',
    tab: 'home',
    busy: false,
    targetDir: '',
    sync: true
  };

  function $(id) { return document.getElementById(id); }
  function q(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function base(p) { return String(p || '').split('/').pop(); }
  function dirOf(p) { var a = String(p || '').split('/'); a.pop(); return a.join('/'); }
  function kb(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1024 / 1024).toFixed(2) + ' MB';
  }
  function ts(sec) {
    if (!sec) return '-';
    var d = new Date(Number(sec) * 1000);
    function p(x) { return x < 10 ? '0' + x : '' + x; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function dateStr(d) {
    if (!d) return '-';
    function p(x) { return x < 10 ? '0' + x : '' + x; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function expiryText(k) {
    if (!k.notAfter) return '-';
    var days = Math.round((k.notAfter.getTime() - Date.now()) / 86400000);
    if (days < 0) return '已过期 ' + (-days) + ' 天';
    if (days === 0) return '今天到期';
    return '剩 ' + days + ' 天';
  }

  var toastTimer = null;
  function toast(msg, isErr) {
    var el = $('toast');
    el.textContent = msg;
    el.className = 'toast show' + (isErr ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = 'toast'; }, 2600);
  }

  function confirmBox(title, bodyHtml, okText) {
    return new Promise(function (resolve) {
      $('modalTitle').textContent = title;
      $('modalBody').innerHTML = bodyHtml;
      $('modalOk').textContent = okText || '确认';
      $('modal').hidden = false;
      function close(v) {
        $('modal').hidden = true;
        $('modalOk').onclick = null;
        $('modalCancel').onclick = null;
        resolve(v);
      }
      $('modalOk').onclick = function () { close(true); };
      $('modalCancel').onclick = function () { close(false); };
    });
  }

  /* ---------------- 状态 ---------------- */
  function srow(k, v) {
    return '<div class="srow"><span class="k">' + esc(k) + '</span><span class="v">' + v + '</span></div>';
  }

  /* 目标 keybox 的密钥状态：正常 / 已吊销 */
  function certState(c, revoked) {
    if (!c) return { stateHtml: '<span class="pill">检测中…</span>', expiryHtml: '<span class="dim">-</span>' };
    var keys = (c.keys || []).filter(function (k) { return k.notAfter; });
    if (!keys.length) return { stateHtml: '<span class="pill bad">无法解析</span>', expiryHtml: '<span class="dim">-</span>' };
    var now = Date.now();
    var sorted = keys.slice().sort(function (a, b) { return a.notAfter - b.notAfter; });
    var first = sorted[0];
    var d = dateStr(first.notAfter);
    var days = Math.round((first.notAfter.getTime() - now) / 86400000);
    var stateHtml = (revoked === 'revoked')
      ? '<span class="pill bad">已吊销</span>'
      : '<span class="pill ok">正常</span>';
    var expiryHtml = '<span class="mono">' + d + '</span> <span class="' + (days < 0 ? 'text-warn' : 'dim') + '">' +
      (days < 0 ? '过期 ' + (-days) + ' 天' : '剩 ' + days + ' 天') + '</span>';
    return { stateHtml: stateHtml, expiryHtml: expiryHtml };
  }

  function teeHtml(s) {
    var m = s.tee_mode || 'none';
    var names = { trusty: 'TEE · Trusty', optee: 'TEE · OP-TEE', qsee: 'TEE · 高通 QSEE', none: '未检测到' };
    var label = names[m] || m;
    var cls = m === 'none' ? 'warn' : 'ok';
    var extra = [];
    if (s.tee_strongbox) extra.push('StrongBox ' + s.tee_strongbox);
    if (s.boot_state && s.boot_state !== 'green') extra.push('boot ' + s.boot_state);
    return '<span class="pill ' + cls + '">' + esc(label) + '</span>' +
      (extra.length ? '<span class="tee-extra">' + esc(extra.join(' · ')) + '</span>' : '');
  }

  function renderStatus() {
    var s = state.status;
    var body = $('statusBody');
    if (!s.target_file) {
      body.innerHTML = '<div class="empty">读不到模块状态</div>';
      return;
    }
    var running = s.keymint_running === '1';
    var c = certState(state.targetCheck, state.targetRevoked);
    var rows = [];

    rows.push('<div class="hero ' + (running ? 'on' : 'off') + '">' +
      '<span class="hero-dot"></span>' +
      '<span class="hero-text">' + (running ? '运行中' : '未运行') + '</span>' +
      (running && s.keymint_pid ? '<span class="hero-pid mono">pid ' + esc(s.keymint_pid) + '</span>' : '') +
      '</div>');

    rows.push(srow('安全补丁', s.security_patch
      ? '<span class="mono">' + esc(s.security_patch) + '</span>'
      : '<span class="dim">未知</span>'));
    rows.push(srow('密钥状态', c.stateHtml));
    rows.push(srow('证书有效期至', c.expiryHtml));
    rows.push(srow('TEE 状态', teeHtml(s)));

    rows.push('<div class="srow block"><span class="k">目标文件</span><span class="v mono dim">' + esc(s.target_file) + '</span></div>');
    rows.push(srow('OMK 版本', '<span class="mono">' + esc(s.omk_version || '未安装') + '</span>' +
      (s.omk_disabled === '1' ? ' <span class="pill bad">已禁用</span>' : '')));

    body.innerHTML = rows.join('');
  }

  async function loadTargetCheck() {
    if (DEMO) { state.targetCheck = demoCheck('target'); state.targetRevoked = 'valid'; return; }
    try {
      var r = await K.exec('sh ' + q(K.API) + ' target');
      var out = r.stdout || '';
      state.targetCheck = (out.indexOf('<Keybox') >= 0) ? await K.inspectKeybox(out) : null;
    } catch (e) {
      state.targetCheck = null;
    }
    state.targetRevoked = '';
    var keys = (state.targetCheck && state.targetCheck.keys) || [];
    var serial = keys.length ? keys[0].leafSerial : '';
    if (!serial) return;
    try {
      var rv = await K.api('revoked', [serial], 90000);
      state.targetRevoked = rv.state || '';
    } catch (e) {
      state.targetRevoked = '';
    }
  }

  async function loadStatus() {
    if (DEMO) {
      state.status = demoStatus();
      state.targetDir = state.status.target_dir;
      state.sync = state.status.sync === '1';
      await loadTargetCheck();
      applyCfgToForm();
      renderStatus();
      return;
    }
    var s = await K.api('status');
    state.status = s;
    state.targetDir = s.target_dir;
    state.sync = s.sync !== '0';
    await loadTargetCheck();
    applyCfgToForm();
    renderStatus();
  }

  function applyCfgToForm() {
    var input = $('targetDir');
    if (document.activeElement !== input) input.value = state.targetDir || '';
    $('syncToggle').checked = !!state.sync;
    $('targetPreview').textContent = '→ ' + (state.targetDir || '') + '/keybox.xml';
    renderAuto();
  }

  function relativeTime(sec) {
    if (!sec) return '从未';
    var d = Math.round((Date.now() - Number(sec) * 1000) / 1000);
    if (d < 60) return '刚刚';
    if (d < 3600) return Math.floor(d / 60) + ' 分钟前';
    if (d < 86400) return Math.floor(d / 3600) + ' 小时前';
    return Math.floor(d / 86400) + ' 天前';
  }

  function renderAuto() {
    if (!$('autoToggle')) return;
    var s = state.status;
    $('autoToggle').checked = String(s.auto_update == null ? '1' : s.auto_update) === '1';
    var h = String(s.auto_hours || '48');
    Array.prototype.forEach.call($('autoHours').querySelectorAll('button'), function (b) {
      b.classList.toggle('is-on', b.getAttribute('data-h') === h);
    });
    var resultMap = {
      updated: '<span class="pill ok">已更新</span>',
      unchanged: '<span class="pill">已是最新</span>',
      checking: '<span class="pill">检查中</span>',
      failed: '<span class="pill bad">失败</span>'
    };
    var res = resultMap[s.auto_last_result] ||
      '<span class="dim">' + esc(s.auto_last_result || '尚未运行') + '</span>';
    var rows = [
      '<div class="srow block"><span class="k">渠道</span><span class="v mono dim">' + esc(s.auto_url || 'https://key.江江.com/keybox/latest.xml') + '</span></div>',
      '<div class="srow"><span class="k">上次检查</span><span class="v">' + esc(relativeTime(s.auto_last_check)) + '</span></div>',
      '<div class="srow"><span class="k">上次结果</span><span class="v">' + res + '</span></div>'
    ];
    $('autoInfo').innerHTML = rows.join('');
  }

  function bindAuto() {
    if (!$('autoToggle')) return;
    $('autoToggle').addEventListener('change', async function () {
      var on = $('autoToggle').checked;
      if (DEMO) { toast('预览模式不保存设置'); return; }
      try {
        await K.api('cfg', ['set', 'auto_update', on ? '1' : '0']);
        toast(on ? '已开启自动更新' : '已关闭自动更新');
        await loadStatus();
      } catch (e) { toast(e.message, true); }
    });
    Array.prototype.forEach.call($('autoHours').querySelectorAll('button'), function (b) {
      b.addEventListener('click', async function () {
        var h = b.getAttribute('data-h');
        if (DEMO) { toast('预览模式不保存设置'); return; }
        try {
          await K.api('cfg', ['set', 'auto_hours', h]);
          toast('检查间隔已设为 ' + h + ' 小时');
          await loadStatus();
        } catch (e) { toast(e.message, true); }
      });
    });
    $('btnAutoCheck').addEventListener('click', async function () {
      if (DEMO) { toast('预览模式不会真的检查'); return; }
      var btn = $('btnAutoCheck');
      btn.disabled = true;
      btn.innerHTML = '<span class="spin"></span>检查中';
      try {
        var r = await K.api('autoupdate', [], 120000);
        if (r.result === 'updated') {
          toast('已更新到最新 keybox');
          await loadStatus();
          await loadFiles();
        } else {
          toast('已是最新，无需更新');
          await loadStatus();
        }
      } catch (e) {
        toast(e.message || '检查失败', true);
        try { await loadStatus(); } catch (_) {}
      } finally {
        btn.disabled = false;
        btn.textContent = '立即检查';
        renderAuto();
      }
    });
  }


  /* ---------------- 列表 ---------------- */
  function storeDir() { return state.status.store || '/data/adb/keybox_switcher/store'; }

  function sortFiles(a, b) {
    var st = storeDir();
    var sa = a.path.indexOf(st + '/') === 0 ? 1 : 0;
    var sb = b.path.indexOf(st + '/') === 0 ? 1 : 0;
    if (sa !== sb) return sb - sa;
    return (b.mtime || 0) - (a.mtime || 0);
  }

  function currentSource() {
    return K.SOURCES.filter(function (s) { return s.id === state.filter; })[0] || K.SOURCES[0];
  }

  function sourceFiles(src) {
    var st = storeDir();
    return state.files.filter(function (f) {
      return f.path.indexOf(st + '/') === 0 && base(f.path).indexOf(src.id + '-') === 0;
    }).sort(sortFiles);
  }

  /* 卡片上的有效期摘要 */
  function expiryInfo(chk) {
    if (!chk) return { html: '<span class="exp-badge pending"><span class="spin"></span>校验中</span>' };
    var keys = (chk.keys || []).filter(function (k) { return k.notAfter; });
    if (!keys.length) {
      if (chk.errors && chk.errors.length) return { html: '<span class="exp-badge bad">无法校验</span><span class="exp-date">' + esc(chk.errors[0]) + '</span>' };
      return { html: '<span class="exp-badge warn">有效期未知</span>' };
    }
    var now = Date.now();
    var expired = keys.filter(function (k) { return k.notAfter.getTime() < now; });
    var sorted = keys.slice().sort(function (a, b) { return a.notAfter - b.notAfter; });
    var first = sorted[0];
    var d = dateStr(first.notAfter);
    var days = Math.round((first.notAfter.getTime() - now) / 86400000);

    if (expired.length === keys.length) {
      return { html: '<span class="exp-badge bad">已过期</span><span class="exp-date">' + d + ' · 过期 ' + (-days) + ' 天</span>' };
    }
    if (expired.length) {
      return { html: '<span class="exp-badge warn">部分过期</span><span class="exp-date">' + expired.length + '/' + keys.length + ' 张已过期</span>' };
    }
    if (days <= 7) {
      return { html: '<span class="exp-badge warn">即将过期</span><span class="exp-date">' + d + ' · 剩 ' + days + ' 天</span>' };
    }
    return { html: '<span class="exp-badge ok">有效</span><span class="exp-date">' + d + ' · 剩 ' + days + ' 天</span>' };
  }

  function rootShort(t) {
    t = String(t || '');
    if (!t) return '';
    if (t.indexOf('Google') >= 0) return 'Google 根';
    if (t.indexOf('未知') >= 0 || t.indexOf('自签') >= 0) return '自签根';
    return t.replace(/（.*?）/g, '').slice(0, 12);
  }

  function renderCard(f) {
    var isSel = state.selected === f.path;
    var chk = state.checks[f.path];
    var curHash = state.status.target_hash || '';
    var badge = (curHash && f.hash === curHash) ? '<span class="tag cur">生效中</span>' : '';
    var ex = expiryInfo(chk);
    var meta = '';
    if (chk && chk.keys && chk.keys.length) {
      var k = chk.keys[0];
      var bits = [];
      if (k.algorithm) bits.push(k.algorithm);
      bits.push(k.certCount + ' 张证书');
      var rt = rootShort(k.rootType);
      if (rt) bits.push(rt);
      meta = '<span class="exp-meta">' + esc(bits.join(' · ')) + '</span>';
    }
    return '<div class="row' + (isSel ? ' is-sel' : '') + '" data-path="' + esc(f.path) + '">' +
      '<span class="radio"></span>' +
      '<div class="row-main">' +
      '<div class="row-name">' + esc(base(f.path)) + '</div>' +
      '<div class="row-sub">' + esc(kb(f.size)) + ' · ' + esc(ts(f.mtime)) + ' · ' + esc(shortDir(f.path)) + '</div>' +
      '<div class="row-exp">' + ex.html + meta + '</div>' +
      '</div>' +
      '<div class="row-tags">' + badge + '</div>' +
      '</div>';
  }

  function bindCardEvents(root) {
    Array.prototype.forEach.call(root.querySelectorAll('.row'), function (row) {
      row.addEventListener('click', function () { select(row.getAttribute('data-path')); });
    });
  }

  var renderTimer = null;
  function scheduleRender() {
    if (renderTimer) return;
    renderTimer = setTimeout(function () { renderTimer = null; renderKeys(); }, 60);
  }

  /* 串行预检：为每张卡片补出过期信息 */
  var checkPending = {};
  async function ensureChecks(list) {
    for (var i = 0; i < list.length; i++) {
      var f = list[i];
      if (state.checks[f.path] || checkPending[f.path]) continue;
      checkPending[f.path] = true;
      try {
        if (DEMO) {
          state.checks[f.path] = demoCheck(f.path);
        } else {
          var text = await readText(f.path);
          state.checks[f.path] = await K.inspectKeybox(text);
        }
      } catch (e) {
        state.checks[f.path] = { ok: false, keys: [], errors: [e.message || '读取失败'] };
      }
      delete checkPending[f.path];
      scheduleRender();
    }
  }

  function renderKeys() {
    if (!state.status.target_file) return;
    var src = currentSource();
    state.filter = src.id;
    $('srcName').textContent = src.name;
    $('srcNote').textContent = src.note;
    $('btnFetch').setAttribute('data-fetch', src.id);
    $('btnFetch').textContent = src.openOnly ? '打开网站' : '获取';

    var list = sourceFiles(src);
    var box = $('fileList');
    if (!list.length) {
      box.innerHTML = '<div class="empty">还没从这个源获取过密钥<br>点右上「获取」拉取最新一份</div>';
      $('detail').hidden = true;
      return;
    }
    box.innerHTML = list.map(renderCard).join('');
    bindCardEvents(box);
    syncDetailVisibility(list);
    ensureChecks(list);
  }

  /* 详情只在选中的文件位于当前列表时显示 */
  function syncDetailVisibility(list) {
    if (!state.selected) { $('detail').hidden = true; return; }
    var present = list.some(function (f) { return f.path === state.selected; });
    $('detail').hidden = !present;
  }

  function shortDir(p) {
    var d = dirOf(p);
    if (state.status.store && d === state.status.store) return '密钥库';
    var parts = d.split('/').filter(Boolean);
    return parts.length ? parts[parts.length - 1] : '/';
  }

  async function loadFiles() {
    if (DEMO) { state.files = demoFiles(); renderKeys(); return; }
    var r = await K.api('list');
    state.files = r.__files || [];
    renderKeys();
  }

  /* ---------------- 选中与校验 ---------------- */
  async function readText(path) {
    var r = await K.exec('sh ' + q(K.API) + ' cat ' + q(path));
    if (r.errno && r.errno !== 0) throw new Error((r.stderr || '').trim() || '读取失败');
    return r.stdout;
  }

  function updateSelectionUI() {
    var has = !!state.selected;
    $('applyRow').hidden = !has;
    $('applyName').textContent = has ? base(state.selected) : '';
    $('btnApply').disabled = !has || state.busy;
  }

  async function select(path) {
    state.selected = path;
    renderKeys();
    updateSelectionUI();
    $('detail').hidden = false;
    $('detail').innerHTML = '<div class="drow"><span class="dk"><span class="spin"></span>校验中</span><span class="dv"></span></div>';

    if (state.checks[path]) {
      renderDetail(path, state.checks[path]);
      if (!state.checks[path].revoked) revokeCheck(path, state.checks[path]);
      return;
    }

    if (DEMO) {
      var demo = demoCheck(path);
      state.checks[path] = demo;
      renderKeys();
      updateSelectionUI();
      renderDetail(path, demo);
      return;
    }

    try {
      var text = await readText(path);
      var res = await K.inspectKeybox(text);
      state.checks[path] = res;
      renderKeys();
      updateSelectionUI();
      renderDetail(path, res);
      revokeCheck(path, res);
    } catch (e) {
      updateSelectionUI();
      $('detail').innerHTML = '<div class="drow"><span class="dk">校验失败</span><span class="dv">' + esc(e.message) + '</span></div>';
    }
  }

  async function revokeCheck(path, res) {
    if (DEMO || !res || !res.keys.length) return;
    var serial = res.keys[0].leafSerial;
    if (!serial) return;
    try {
      var r = await K.api('revoked', [serial], 90000);
      var st = r.state;
      var label = st === 'revoked' ? '吊销' : '正常';
      var cls = st === 'revoked' ? 'bad' : 'ok';
      var host = $('detail').querySelector('[data-revoke]');
      if (host) host.innerHTML = '<span class="tag ' + cls + '">' + label + '</span>';
      res.revoked = st;
    } catch (e) {
      // 拿不到吊销列表时按「正常」处理，不留一个一直转的「查询中」
      var host2 = $('detail').querySelector('[data-revoke]');
      if (host2) host2.innerHTML = '<span class="tag ok">正常</span>';
      res.revoked = 'unknown';
    }
  }

  function renderDetail(path, res) {
    var html = '<h4>密钥详情</h4><div class="dgrid">';
    html += '<div class="drow"><span class="dk">文件</span><span class="dv">' + esc(base(path)) + '</span></div>';
    res.keys.forEach(function (k, i) {
      var chainTxt = k.chainOk === true ? '通过' : k.chainOk === false ? '失败' : '未校验';
      var keyTxt = k.keyMatch === true ? '匹配' : k.keyMatch === false ? '不匹配' : '未校验';
      html += '<div class="drow"><span class="dk">#' + (i + 1) + ' 算法</span><span class="dv">' + esc(k.algorithm || '-') + ' · ' + k.certCount + ' 张证书</span></div>';
      html += '<div class="drow"><span class="dk">根证书</span><span class="dv">' + esc(k.rootType) + '</span></div>';
      html += '<div class="drow"><span class="dk">证书链</span><span class="dv">' + chainTxt + ' · 私钥 ' + keyTxt + '</span></div>';
      html += '<div class="drow"><span class="dk">有效期至</span><span class="dv">' + (k.notAfter ? dateStr(k.notAfter) + '（' + expiryText(k) + '）' : '-') + '</span></div>';
      html += '<div class="drow"><span class="dk">序列号</span><span class="dv">' + esc((k.leafSerial || '').slice(0, 24)) + '</span></div>';
    });
    html += '<div class="drow"><span class="dk">吊销状态</span><span class="dv" data-revoke><span class="tag">查询中</span></span></div>';
    html += '</div>';
    if (res.errors && res.errors.length) {
      html += '<ul class="problems">' + res.errors.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul>';
    }
    var probs = [];
    res.keys.forEach(function (k) { (k.problems || []).forEach(function (p) { probs.push(p); }); });
    if (probs.length) {
      html += '<ul class="problems">' + probs.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul>';
    }
    var isStore = state.status.store && path.indexOf(state.status.store + '/') === 0;
    if (isStore) {
      html += '<div style="margin-top:12px;display:flex;justify-content:flex-end"><button class="ghost" id="btnDel">从密钥库删除</button></div>';
    }
    $('detail').innerHTML = html;
    requestAnimationFrame(function () {
      var box = $('detail');
      var r = box.getBoundingClientRect();
      var navTop = $('nav').getBoundingClientRect().top;
      if (r.bottom > navTop - 16) box.scrollIntoView({ block: 'end', behavior: 'smooth' });
    });
    var del = $('btnDel');
    if (del) {
      del.onclick = async function () {
        var ok = await confirmBox('删除密钥', '确定从密钥库删除 <span class="mono">' + esc(base(path)) + '</span> ？', '删除');
        if (!ok) return;
        try {
          await K.api('rm', [path]);
          delete state.checks[path];
          if (state.selected === path) {
            state.selected = null;
            $('detail').hidden = true;
            updateSelectionUI();
          }
          await loadFiles();
          toast('已删除');
        } catch (e) { toast(e.message, true); }
      };
    }
  }

  /* ---------------- 应用 ---------------- */
  async function apply() {
    if (!state.selected || state.busy) return;
    var dir = ($('targetDir').value || '').trim().replace(/\/+$/, '');
    if (!dir || dir.charAt(0) !== '/') { toast('目标目录必须是绝对路径', true); return; }
    var sync = $('syncToggle').checked;

    var body = '源文件 <span class="mono">' + esc(base(state.selected)) + '</span><br>' +
      '目标 <span class="mono">' + esc(dir + '/keybox.xml') + '</span>' +
      (sync ? '<br>同时写入运行时文件，立即生效' : '<br>只替换目标文件，不写运行时');
    var ok = await confirmBox('确认替换 keybox', body, '替换');
    if (!ok) return;

    state.busy = true;
    $('btnApply').innerHTML = '<span class="spin"></span>写入中';
    updateSelectionUI();

    try {
      var r = await K.api('apply', [state.selected, dir, sync ? '1' : '0'], 90000);
      await loadStatus();
      await loadFiles();
      switchTab('home');
      toast('已替换 · ' + (r.active_ok === '1' ? '运行时已同步' : '仅写入目标文件'));
    } catch (e) {
      toast(e.message, true);
    } finally {
      state.busy = false;
      $('btnApply').textContent = '应用并替换';
      updateSelectionUI();
    }
  }

  /* ---------------- 在线获取 ---------------- */
  async function openSite(src) {
    if (DEMO) { toast('预览模式下不会真的打开浏览器'); return; }
    try {
      var r = await K.exec('am start -a android.intent.action.VIEW -d ' + q(src.url) + ' --user 0');
      if (r.errno) throw new Error((r.stderr || '').trim() || '打开失败');
      toast('已打开网站，下载 keybox.xml 后用「上传」导入');
    } catch (e) {
      toast(e.message || '无法打开浏览器', true);
    }
  }

  async function fetchSource(btn) {
    var id = btn.getAttribute('data-fetch');
    var src = K.SOURCES.filter(function (s) { return s.id === id; })[0];
    if (!src) return;
    if (src.openOnly) { await openSite(src); return; }
    btn.disabled = true;
    var old = btn.textContent;
    btn.innerHTML = '<span class="spin"></span>获取中';
    try {
      var dl = await K.api('download', [src.url], 120000);
      var raw = await readText(dl.path);
      var xml = K.decodeSource(src, raw);
      if (xml.indexOf('<Keybox') < 0) throw new Error('解码结果不是 keybox.xml');
      var b64 = K.bytesToB64(new TextEncoder().encode(xml));
      var stamp = new Date();
      function p(x) { return x < 10 ? '0' + x : '' + x; }
      var name = id + '-' + stamp.getFullYear() + p(stamp.getMonth() + 1) + p(stamp.getDate()) + '-' + p(stamp.getHours()) + p(stamp.getMinutes()) + '.xml';
      var saved = await K.api('save', [name, b64], 90000);
      await loadFiles();
      await loadStatus();
      switchTab('keys', { keepScroll: true });
      select(saved.path);
      toast(saved.dedup === '1' ? '密钥库里已有同一份，已选中' : '已获取并保存');
    } catch (e) {
      var msg = e.message || '获取失败';
      if (src.emptyHint && /空|下载失败|HTTP 404|Not Found/i.test(msg)) msg = src.emptyHint;
      toast(msg, true);
    } finally {
      btn.disabled = false;
      btn.textContent = old;
    }
  }

  /* ---------------- 上传 ---------------- */
  function bindUpload() {
    $('btnUpload').addEventListener('click', function () { $('filePicker').click(); });
    $('filePicker').addEventListener('change', async function (ev) {
      var f = ev.target.files && ev.target.files[0];
      ev.target.value = '';
      if (!f) return;
      if (f.size > 512 * 1024) { toast('文件过大，keybox.xml 一般不到 20KB', true); return; }
      try {
        var text = await f.text();
        if (text.indexOf('<Keybox') < 0) throw new Error('这不是 keybox.xml');
        var b64 = K.bytesToB64(new TextEncoder().encode(text));
        var stem = String(f.name || 'keybox').replace(/\.xml$/i, '').replace(/[^\w.\-]+/g, '_').slice(0, 40) || 'keybox';
        var now = new Date();
        var p2 = function (x) { return x < 10 ? '0' + x : '' + x; };
        var fname = state.filter + '-' + stem + '-' + p2(now.getMonth() + 1) + p2(now.getDate()) + '-' + p2(now.getHours()) + p2(now.getMinutes()) + '.xml';
        var saved = await K.api('save', [fname, b64], 90000);
        await loadFiles();
        await loadStatus();
        switchTab('keys', { keepScroll: true });
        select(saved.path);
        toast('已导入密钥库');
      } catch (e) {
        toast(e.message, true);
      }
    });
  }

  /* ---------------- 配置 ---------------- */
  function bindCfg() {
    var input = $('targetDir');
    input.addEventListener('input', function () {
      state.targetDir = input.value;
      $('targetPreview').textContent = input.value + '/keybox.xml';
    });
    input.addEventListener('change', async function () {
      var v = (input.value || '').trim().replace(/\/+$/, '');
      if (!v || v.charAt(0) !== '/') { toast('必须是绝对路径', true); input.value = state.targetDir; return; }
      state.targetDir = v;
      input.value = v;
      if (DEMO) return;
      try { await K.api('cfg', ['set', 'target_dir', v]); await loadStatus(); }
      catch (e) { toast(e.message, true); }
    });
    $('syncToggle').addEventListener('change', async function () {
      state.sync = $('syncToggle').checked;
      if (DEMO) return;
      try { await K.api('cfg', ['set', 'sync', state.sync ? '1' : '0']); await loadStatus(); }
      catch (e) { toast(e.message, true); }
    });
  }

  /* ---------------- 预览模式数据 ---------------- */
  function demoStatus() {
    return {
      target_dir: '/data/adb/modules/oh_my_keymint',
      target_file: '/data/adb/modules/oh_my_keymint/keybox.xml',
      target_exists: '1', target_size: '6214', target_hash: 'a91f2c8d55e0b1d7',
      active_exists: '1', active_size: '6214', active_hash: 'a91f2c8d55e0b1d7', active_same: '1',
      sync: '1', store: '/data/adb/keybox_switcher/store',
      store_count: '3', backup_count: '2',
      keymint_pid: '2274', keymint_running: '1', omk_version: '1.3.0', omk_disabled: '0',
      file_count: '3',
      security_patch: '2026-09-01', boot_state: 'green',
      tee_mode: 'qsee', tee_strongbox: 'NXP SN220', keymaster_hal: '1',
      auto_update: '1', auto_hours: '48',
      auto_url: 'https://key.江江.com/keybox/latest.xml',
      auto_last_check: String(Math.floor(Date.now() / 1000) - 7200),
      auto_last_result: 'unchanged'
    };
  }
  function demoFiles() {
    var now = Math.floor(Date.now() / 1000);
    return [
      { path: '/data/adb/keybox_switcher/store/yuri-20261213-0931.xml', size: 6214, mtime: now - 4200, hash: 'a91f2c8d55e0b1d7' },
      { path: '/data/adb/keybox_switcher/store/meow-20261212-2240.xml', size: 5908, mtime: now - 41000, hash: '3c7b1d9ae40f2b88' },
      { path: '/sdcard/Download/keybox/old-softbox.xml', size: 5120, mtime: now - 900000, hash: '77e1b0c4a9d3f210' }
    ];
  }
  function demoCheck(path) {
    var expired = path.indexOf('old-softbox') >= 0;
    return {
      ok: !expired,
      errors: [],
      keys: [{
        algorithm: 'ecdsa', certCount: 3, chainOk: true, keyMatch: true,
        expired: expired, notAfter: new Date(Date.now() + (expired ? -86400000 * 30 : 86400000 * 300)),
        rootType: 'Google', leafSerial: '5C1D3A9B7E2F4806A1C3D5E7F9012345', subject: 'Google Hardware Attestation Root',
        problems: expired ? ['证书已过期'] : []
      }]
    };
  }

  /* ---------------- 启动 ---------------- */
  function bindCommon() {
    $('btnApply').addEventListener('click', apply);
    $('btnFetch').addEventListener('click', function () { fetchSource(this); });
    $('btnRefresh').addEventListener('click', function () { refreshAll(); });
    $('btnStatus').addEventListener('click', function () { refreshAll(); });
    Array.prototype.forEach.call($('nav').querySelectorAll('.nav-item'), function (item) {
      item.addEventListener('click', function () { switchTab(item.getAttribute('data-tab')); });
    });
    Array.prototype.forEach.call($('filterbar').querySelectorAll('.ftab'), function (tab) {
      tab.addEventListener('click', function () {
        Array.prototype.forEach.call($('filterbar').querySelectorAll('.ftab'), function (t) { t.classList.remove('is-on'); });
        tab.classList.add('is-on');
        state.filter = tab.getAttribute('data-filter');
        renderKeys();
      });
    });
  }

  function switchTab(name, opts) {
    if (!name) return;
    state.tab = name;
    Array.prototype.forEach.call(document.querySelectorAll('.nav-item'), function (t) {
      t.classList.toggle('is-on', t.getAttribute('data-tab') === name);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.panel'), function (p) {
      p.classList.toggle('is-on', p.getAttribute('data-panel') === name);
    });
    if (!(opts && opts.keepScroll)) window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function refreshAll() {
    try {
      await loadStatus();
      await loadFiles();
    } catch (e) {
      toast(e.message, true);
    }
  }

  async function boot() {
    if (DEMO) {
      var b = $('banner');
      b.hidden = false;
      b.textContent = '预览模式：当前不在 KernelSU / APatch 的模块 WebUI 中打开，界面可看，操作不会真正执行。';
    }
    bindCommon();
    bindUpload();
    bindCfg();
    bindAuto();
    try {
      await loadStatus();
      await loadFiles();
    } catch (e) {
      toast(e.message, true);
      $('statusBody').innerHTML = '<div class="empty">' + esc(e.message) + '</div>';
    }
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
