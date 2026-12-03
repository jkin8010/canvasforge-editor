(function () {
  var cfg = window.__CF__ || { base: '/', version: '0.0.0' };
  var root = document.documentElement;

  // ── 主题 ──
  var themeBtn = document.querySelector('[data-cf-theme]');
  if (themeBtn) {
    themeBtn.addEventListener('click', function () {
      var next = root.dataset.theme === 'dark' ? 'light' : 'dark';
      root.dataset.theme = next;
      try { localStorage.setItem('cf-theme', next); } catch (error) { /* 隐私模式下忽略 */ }
    });
  }

  // ── 版本切换：只有存在历史快照时才出现 ──
  var versionBadge = document.querySelector('.cf-version');
  // 快照页的 cfg.base 自带 v<version>/ 前缀，版本清单与跳转一律以站点根为基准。
  var rootBase = (cfg.base || '/').replace(/(^|\/)v[^/]+\/$/, '/');
  function versionRoute(version, isCurrent) {
    var rest = window.location.pathname;
    if (rest.indexOf(rootBase) === 0) rest = rest.slice(rootBase.length);
    rest = rest.replace(/^v[^/]+\//, '');
    return rootBase + (isCurrent ? '' : 'v' + version + '/') + rest;
  }
  if (versionBadge) {
    fetch(rootBase + 'versions.json')
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        var versions = (data && data.versions) || [];
        if (versions.length < 2) return;
        var current = (data && data.current) || cfg.version;
        var select = document.createElement('select');
        select.className = 'cf-version-select';
        select.setAttribute('aria-label', '文档版本');
        versions.forEach(function (version) {
          var option = document.createElement('option');
          option.value = version;
          option.textContent = version === current ? 'v' + version + '（最新）' : 'v' + version;
          if (version === cfg.version) option.selected = true;
          select.appendChild(option);
        });
        select.addEventListener('change', function () {
          window.location.href = versionRoute(select.value, select.value === current);
        });
        versionBadge.replaceWith(select);
      })
      .catch(function () { /* 没有 versions.json 时保留静态徽标 */ });
  }


  // ── 移动端抽屉 ──
  var side = document.querySelector('[data-cf-side]');
  var scrim = document.querySelector('[data-cf-scrim]');
  var burger = document.querySelector('[data-cf-burger]');
  function setDrawer(open) {
    if (!side) return;
    side.classList.toggle('is-open', open);
    if (scrim) scrim.hidden = !open;
  }
  if (burger) burger.addEventListener('click', function () { setDrawer(!side.classList.contains('is-open')); });
  if (scrim) scrim.addEventListener('click', function () { setDrawer(false); });

  // ── 代码复制 ──
  document.querySelectorAll('.cf-copy').forEach(function (button) {
    button.addEventListener('click', function () {
      var wrapper = button.closest('.cf-code');
      var code = wrapper && wrapper.querySelector('code');
      if (!code) return;
      var text = button.dataset.copy || code.textContent || '';
      var done = function () {
        var old = button.textContent;
        button.textContent = '已复制';
        setTimeout(function () { button.textContent = old; }, 1200);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, function () { fallback(text, done); });
      } else {
        fallback(text, done);
      }
    });
  });

  function fallback(text, done) {
    var area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try { document.execCommand('copy'); done(); } catch (error) { /* 忽略 */ }
    document.body.removeChild(area);
  }

  // ── 整页 Markdown 复制：给 coding agent 递料用 ──
  document.querySelectorAll('[data-cf-copy-md]').forEach(function (button) {
    var label = button.querySelector('.cf-md-btn-label') || button;
    var idle = label.textContent;
    var busy = false;
    var restore = function (text, delay) {
      setTimeout(function () { label.textContent = idle; busy = false; }, delay || 1600);
      label.textContent = text;
    };
    var copy = function (text) {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { restore('已复制 Markdown'); }, function () { fallback(text, function () { restore('已复制 Markdown'); }); });
      } else {
        fallback(text, function () { restore('已复制 Markdown'); });
      }
    };
    button.addEventListener('click', function () {
      if (busy) return;
      busy = true;
      label.textContent = '读取中…';
      // 页面旁就有同名 .md，直接取原文，避免再从 DOM 反推 Markdown。
      fetch(button.dataset.cfCopyMd, { cache: 'no-store' })
        .then(function (res) { return res.ok ? res.text() : Promise.reject(new Error('HTTP ' + res.status)); })
        .then(copy)
        .catch(function () { restore('读取失败，请开原文 .md', 2600); });
    });
  });

  // ── 目录高亮 ──
  var tocLinks = Array.prototype.slice.call(document.querySelectorAll('.cf-toc a'));
  if (tocLinks.length && 'IntersectionObserver' in window) {
    var byId = {};
    tocLinks.forEach(function (link) {
      var id = decodeURIComponent((link.getAttribute('href') || '').slice(1));
      if (id) byId[id] = link;
    });
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var link = byId[entry.target.id];
        if (!link) return;
        tocLinks.forEach(function (item) { item.classList.remove('is-active'); });
        link.classList.add('is-active');
      });
    }, { rootMargin: '-64px 0px -70% 0px', threshold: 0 });
    Object.keys(byId).forEach(function (id) {
      var heading = document.getElementById(id);
      if (heading) observer.observe(heading);
    });
  }

  // ── 搜索 ──
  var modal = document.querySelector('[data-cf-search]');
  var input = document.querySelector('[data-cf-search-input]');
  var results = document.querySelector('[data-cf-search-results]');
  var index = null;
  var fetching = null;
  var active = -1;
  var current = [];

  function loadIndex() {
    if (index) return Promise.resolve(index);
    if (fetching) return fetching;
    fetching = fetch(cfg.base + 'search-index.json')
      .then(function (response) { return response.ok ? response.json() : []; })
      .then(function (data) { index = Array.isArray(data) ? data : []; return index; })
      .catch(function () { index = []; return index; });
    return fetching;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (character) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character];
    });
  }

  function highlight(text, terms) {
    var escaped = escapeHtml(text);
    terms.forEach(function (term) {
      if (!term) return;
      var safe = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      escaped = escaped.replace(new RegExp('(' + safe + ')', 'gi'), '<em>$1</em>');
    });
    return escaped;
  }

  function snippet(entry, terms) {
    var text = entry.x || '';
    var at = -1;
    for (var i = 0; i < terms.length; i++) {
      var found = text.toLowerCase().indexOf(terms[i]);
      if (found !== -1 && (at === -1 || found < at)) at = found;
    }
    if (at === -1) return '';
    var start = Math.max(0, at - 40);
    return (start > 0 ? '…' : '') + text.slice(start, start + 150) + '…';
  }

  function render(query) {
    var terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) { current = []; results.innerHTML = '<p class="cf-empty">输入关键词开始搜索</p>'; return; }
    var scored = [];
    for (var i = 0; i < index.length; i++) {
      var entry = index[i];
      var title = (entry.t || '').toLowerCase();
      var body = (entry.x || '').toLowerCase();
      var score = 0;
      for (var k = 0; k < terms.length; k++) {
        var term = terms[k];
        if (title === term) score += 40;
        else if (title.indexOf(term) !== -1) score += 16;
        if (body.indexOf(term) !== -1) score += 4;
        if (((entry.s || '').toLowerCase()).indexOf(term) !== -1) score += 2;
      }
      if (score > 0) scored.push({ entry: entry, score: score });
    }
    scored.sort(function (left, right) { return right.score - left.score; });
    current = scored.slice(0, 20);
    active = -1;
    if (!current.length) { results.innerHTML = '<p class="cf-empty">没有匹配的页面</p>'; return; }
    results.innerHTML = current.map(function (item, position) {
      var body = snippet(item.entry, terms);
      return '<a class="cf-result" data-index="' + position + '" href="' + item.entry.u + '">'
        + highlight(item.entry.t, terms)
        + '<small>' + highlight(item.entry.s || '', terms) + '</small>'
        + (body ? '<small>' + highlight(body, terms) + '</small>' : '')
        + '</a>';
    }).join('');
  }

  function openSearch() {
    if (!modal) return;
    modal.hidden = false;
    setDrawer(false);
    loadIndex().then(function () { setTimeout(function () { input.focus(); }, 10); });
    render(input.value || '');
  }

  function closeSearch() {
    if (!modal) return;
    modal.hidden = true;
    active = -1;
  }

  function moveActive(step) {
    if (!current.length) return;
    active = (active + step + current.length) % current.length;
    var nodes = results.querySelectorAll('.cf-result');
    nodes.forEach ? null : null;
    Array.prototype.forEach.call(nodes, function (node, position) {
      node.classList.toggle('is-active', position === active);
      if (position === active) node.scrollIntoView({ block: 'nearest' });
    });
  }

  document.querySelectorAll('[data-cf-search-open]').forEach(function (button) {
    button.addEventListener('click', openSearch);
  });

  if (modal) {
    modal.addEventListener('click', function (event) { if (event.target === modal) closeSearch(); });
  }
  if (input) {
    input.addEventListener('input', function () { render(input.value || ''); });
    input.addEventListener('keydown', function (event) {
      if (event.key === 'ArrowDown') { event.preventDefault(); moveActive(1); }
      else if (event.key === 'ArrowUp') { event.preventDefault(); moveActive(-1); }
      else if (event.key === 'Enter' && active >= 0 && current[active]) { window.location.href = current[active].entry.u; }
      else if (event.key === 'Escape') { closeSearch(); }
    });
  }

  document.addEventListener('keydown', function (event) {
    var typing = /^(input|textarea|select)$/i.test((event.target && event.target.tagName) || '');
    if (typing) return;
    if (event.key === '/' || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k')) {
      event.preventDefault();
      openSearch();
    } else if (event.key === 'Escape') {
      closeSearch();
      setDrawer(false);
    }
  });
})();
