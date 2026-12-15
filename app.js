/* 诗境 · 离线诗词阅读原型 — 交互逻辑 */
(function () {
  'use strict';

  /* ---------- 数据合并（原 37 首详注版优先） ---------- */
  var POEMS = [];
  var seen = {};
  (window.POEMS || []).forEach(function (p) {
    if (seen['id:' + p.id]) return;
    seen['id:' + p.id] = true;
    seen['ta:' + p.title + '|' + p.author] = true; // 只用于保护原有条目
    var copy = {};
    for (var k in p) copy[k] = p[k];
    copy.star = 9999; // 原有详注版始终置顶
    POEMS.push(copy);
  });
  var loadedFromAll = 0;
  function absorbNew() {
    var all = window.POEMS_ALL || [];
    var added = 0;
    for (var i = loadedFromAll; i < all.length; i++) {
      var p = all[i];
      loadedFromAll = i + 1;
      if (seen['id:' + p.id]) continue;
      // 仅当与原有详注条目同名同作者时跳过；新条目之间只按 id 去重
      if (seen['ta:' + p.title + '|' + p.author]) continue;
      seen['id:' + p.id] = true;
      POEMS.push(p);
      added++;
    }
    return added;
  }
  absorbNew();

  var DICT = window.CHAR_DICT || {};
  var FAV_KEY = 'shijing_favs';
  var REV_KEY = 'shijing_review';
  var REVIEW_STEPS = [1, 3, 7, 15, 30, 60];
  var DAY = 24 * 60 * 60 * 1000;
  var PAGE = 200;
  var CHUNKS = [1, 2, 3, 4, 5].map(function (n) { return 'data-poems-all-' + n + '.js'; });

  var $ = function (id) { return document.getElementById(id); };
  var els = {
    library: $('library'), reader: $('reader'), list: $('poemList'), foot: $('libFoot'),
    search: $('searchInput'), clear: $('searchClear'), tabs: $('tabs'),
    tapLayer: $('tapLayer'), stage: $('readerStage'), sheet: $('poemSheet'),
    title: $('poemTitle'), author: $('poemAuthor'), body: $('poemBody'), panel: $('panel'),
    chrome: $('chrome'), chromeTitle: $('chromeTitle'), back: $('backBtn'),
    fav: $('favBtn'), review: $('reviewBtn'), sealBar: $('sealBar'),
    charPop: $('charPop'), cpChar: $('cpChar'), cpPinyin: $('cpPinyin'),
    cpMeaning: $('cpMeaning'), cpAlt: $('cpAlt'), toast: $('toast')
  };

  var state = {
    view: 'library', tab: 'all', query: '', poem: null,
    panel: 'text', chrome: false, charTarget: null,
    limit: PAGE, list: [], chunksLoaded: 0, chunksTotal: CHUNKS.length,
    readerList: [], readerIndex: -1, suppressClick: false
  };

  /* ---------- 本地存储 ---------- */
  function loadJSON(key, fallback) {
    try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; }
    catch (e) { return fallback; }
  }
  function saveJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
  }
  var favs = loadJSON(FAV_KEY, []);
  var reviews = loadJSON(REV_KEY, {});

  function isFav(id) { return favs.indexOf(id) !== -1; }
  function toggleFav(id) {
    var i = favs.indexOf(id);
    if (i === -1) favs.push(id); else favs.splice(i, 1);
    saveJSON(FAV_KEY, favs);
    return i === -1;
  }
  function isDue(item) { return !item.last || Date.now() >= (item.due || 0); }
  function daysUntil(item) { return Math.ceil(((item.due || 0) - Date.now()) / DAY); }

  /* ---------- 工具 ---------- */
  function escapeHTML(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function highlight(s, q) {
    s = escapeHTML(s);
    if (!q) return s;
    var re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    return s.replace(re, function (m) { return '<mark>' + m + '</mark>'; });
  }
  function poemText(p) {
    return [p.title, p.author, p.dynasty].concat(p.stanzas.reduce(function (a, b) { return a.concat(b); }, [])).join('');
  }
  function showToast(msg, ms) {
    els.toast.textContent = msg;
    els.toast.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(function () { els.toast.classList.add('hidden'); }, ms || 1800);
  }

  /* ---------- 渐进加载聚合分片 ---------- */
  function loadNextChunk() {
    if (state.chunksLoaded >= CHUNKS.length) return;
    var file = CHUNKS[state.chunksLoaded];
    var s = document.createElement('script');
    s.src = file;
    s.onload = function () {
      state.chunksLoaded++;
      absorbNew();
      if (state.view === 'library') renderList(true);
      var delay = state.chunksLoaded === 1 ? 60 : 260;
      setTimeout(loadNextChunk, delay);
    };
    s.onerror = function () {
      state.chunksLoaded++;
      if (state.view === 'library') renderList(true);
      setTimeout(loadNextChunk, 300);
    };
    document.body.appendChild(s);
  }

  /* ---------- 书架渲染（分页） ---------- */
  function filteredPoems() {
    var q = state.query.trim();
    var tab = state.tab;
    var list = POEMS.filter(function (p) {
      if (tab === 'tang' || tab === 'song' || tab === 'modern' || tab === 'other') {
        if (p.category !== tab) return false;
      } else if (tab === 'fav') {
        if (!isFav(p.id)) return false;
      } else if (tab === 'review') {
        if (!reviews[p.id]) return false;
      }
      return !q || poemText(p).toLowerCase().indexOf(q.toLowerCase()) !== -1;
    });
    // 名篇优先：按 star 降序，原 37 首详注版始终置顶（用户自定义的收藏/复习/搜索保持收藏顺序）
    if (tab === 'fav' || tab === 'review' || q) return list;
    list.sort(function (a, b) { return (b.star || 0) - (a.star || 0); });
    return list;
  }
  function rowHTML(p, q) {
    var excerpt = (p.stanzas[0] && p.stanzas[0][0] || '').replace(/[，。！？；]/g, ' ');
    var badges = (p.ai ? '<span class="badge-ai">AI 辅助</span>' : '') +
      (isFav(p.id) ? '<span class="badge-rev">★</span>' : '');
    var revMeta = '';
    if (state.tab === 'review' && reviews[p.id]) {
      var item = reviews[p.id];
      var due = isDue(item);
      revMeta = '<span class="review-meta' + (due ? ' due' : '') + '">' +
        (due ? '待复习' : daysUntil(item) + ' 天后') + ' · 间隔 ' + item.interval + ' 天</span>' +
        '<button class="review-done" data-id="' + p.id + '">已复习</button>';
    }
    return '<div class="poem-row" data-id="' + p.id + '">' +
      '<span class="title">' + highlight(p.title, q) + badges + '</span>' +
      '<span class="author">' + highlight(p.author, q) + '</span>' +
      revMeta +
      '<span class="excerpt">' + highlight(excerpt, q) + '</span>' +
      '</div>';
  }
  function updateFoot() {
    var n = state.list.length;
    var shown = Math.min(state.limit, n);
    var loading = state.chunksLoaded < state.chunksTotal ? ' · 后台加载中 ' + state.chunksLoaded + '/' + state.chunksTotal : '';
    els.foot.textContent = n ? '共 ' + n + ' 首 · 已显示 ' + shown + ' · 全部内容离线可用' + loading : '';
  }
  function renderList(keepScroll) {
    var scroll = keepScroll ? els.library.scrollTop : 0;
    state.list = filteredPoems();
    els.list.innerHTML = '';
    appendRows(0, state.limit);
    els.library.scrollTop = scroll;
    updateFoot();
  }
  function appendRows(from, to) {
    var q = state.query.trim();
    var slice = state.list.slice(from, to);
    if (!slice.length) return;
    var html = slice.map(function (p) { return rowHTML(p, q); }).join('');
    var div = document.createElement('div');
    div.innerHTML = html;
    while (div.firstChild) els.list.appendChild(div.firstChild);
  }
  function maybeMore() {
    if (state.limit >= state.list.length) return;
    var nearBottom = els.library.scrollTop + els.library.clientHeight >=
      els.list.offsetTop + els.list.offsetHeight - 500;
    if (nearBottom) {
      var from = state.limit;
      state.limit += PAGE;
      appendRows(from, state.limit);
      updateFoot();
    }
  }
  els.library.addEventListener('scroll', maybeMore, { passive: true });

  /* ---------- 阅读器 ---------- */
  function renderPoemContent(p) {
    els.title.textContent = p.title;
    els.author.textContent = p.dynasty + ' · ' + p.author;
    els.chromeTitle.textContent = p.title;
    els.body.innerHTML = p.stanzas.map(function (stanza) {
      return '<div class="stanza">' + stanza.map(function (line) {
        return '<p class="line">' + Array.prototype.map.call(line, function (ch) {
          if (/[\u4e00-\u9fff]/.test(ch)) {
            return '<span class="ch" data-ch="' + ch + '">' + ch + '</span>';
          }
          return '<span class="punct">' + ch + '</span>';
        }).join('') + '</p>';
      }).join('') + '</div>';
    }).join('');
  }
  function openPoem(id, opts) {
    opts = opts || {};
    var p = POEMS.filter(function (x) { return x.id === id; })[0];
    if (!p) return;
    if (!opts.fromSwipe) {
      state.readerList = state.list.slice(); // 进入时锁定当前筛选列表
      state.readerIndex = state.readerList.indexOf(p);
      if (state.readerIndex < 0) { state.readerList = [p]; state.readerIndex = 0; }
      state.panel = 'text';
      state.chrome = false;
    } else {
      var idx = state.readerList.indexOf(p);
      if (idx >= 0) state.readerIndex = idx;
    }
    state.poem = p;
    hideCharPop();
    renderPoemContent(p);
    setPanel(state.panel); // 滑动时保留当前面板状态
    if (!opts.fromSwipe) setChrome(false);
    else setChrome(state.chrome);
    els.library.classList.add('hidden');
    els.reader.classList.remove('hidden');
    if (!opts.fromSwipe) els.reader.scrollTop = 0;
    state.view = 'reader';
    updateChromeButtons();
  }
  function swipePoem(dir) {
    var next = state.readerIndex + dir;
    if (next < 0 || next >= state.readerList.length) {
      showToast(dir > 0 ? '已是最后一首' : '已是第一首');
      return;
    }
    openPoem(state.readerList[next].id, { fromSwipe: true });
  }
  function backToLibrary() {
    state.chrome = false;
    state.view = 'library';
    hideCharPop();
    els.reader.classList.add('hidden');
    els.library.classList.remove('hidden');
    renderList(true);
  }
  function setChrome(show) {
    state.chrome = show;
    els.chrome.classList.toggle('hidden', !show);
    els.sealBar.classList.toggle('hidden', !show);
    if (!show) setPanel('text');
    Array.prototype.forEach.call(els.sealBar.querySelectorAll('.seal'), function (b) {
      if (b.getAttribute('data-panel') === 'audio') return;
      b.classList.toggle('active', show && state.panel === b.getAttribute('data-panel'));
    });
  }
  function setPanel(kind) {
    state.panel = kind;
    els.panel.innerHTML = '';
    var p = state.poem;
    if (kind === 'text' || !p) {
      els.panel.classList.add('hidden');
      els.stage.classList.remove('with-panel');
    } else {
      if (kind === 'audio') {
        showToast('音频功能暂未开放');
        setPanel('text');
        setChrome(state.chrome);
        return;
      }
      els.stage.classList.add('with-panel');
      els.panel.classList.remove('hidden');
      var label = { notes: '注释', trans: '译文', appr: '赏析' }[kind];
      var tag = p.ai ? '<span class="ai-tag">AI 辅助</span>' : '';
      var html = '<div class="panel-label">' + label + tag + '</div>';
      if (kind === 'notes') {
        if (p.notes && p.notes.length) {
          html += p.notes.map(function (n) {
            return '<div class="note-row"><span class="note-term">' + escapeHTML(n.t) +
              '</span><span class="note-text">' + escapeHTML(n.m) + '</span></div>';
          }).join('');
        } else {
          html += '<div class="empty-note">此篇暂无注释，只保留原文。</div>';
        }
      } else if (kind === 'trans') {
        html += p.translation ? '<p>' + escapeHTML(p.translation) + '</p>'
          : '<div class="empty-note">此篇暂无译文，只保留原文。</div>';
      } else if (kind === 'appr') {
        html += p.appreciation ? '<p>' + escapeHTML(p.appreciation) + '</p>'
          : '<div class="empty-note">此篇暂无赏析，只保留原文。</div>';
      }
      els.panel.innerHTML = html;
      els.reader.scrollTop = 0;
    }
    Array.prototype.forEach.call(els.sealBar.querySelectorAll('.seal'), function (b) {
      if (b.getAttribute('data-panel') === 'audio') return;
      b.classList.toggle('active', state.chrome && state.panel === b.getAttribute('data-panel'));
    });
  }
  function updateChromeButtons() {
    if (!state.poem) return;
    var f = isFav(state.poem.id);
    els.fav.textContent = f ? '★' : '☆';
    els.fav.classList.toggle('on', f);
    var r = !!reviews[state.poem.id];
    els.review.textContent = r ? '复' : '复';
    els.review.classList.toggle('on', r);
    els.review.title = r ? '从复习计划移除' : '加入复习计划';
  }

  /* ---------- 单字浮层 ---------- */
  function hideCharPop() {
    els.charPop.classList.add('hidden');
    if (state.charTarget) state.charTarget.classList.remove('active');
    state.charTarget = null;
  }
  function showCharPop(span) {
    var ch = span.getAttribute('data-ch');
    var entry = DICT[ch];
    hideCharPop();
    state.charTarget = span;
    span.classList.add('active');
    els.cpChar.textContent = ch;
    if (entry) {
      els.cpPinyin.textContent = entry.p;
      els.cpMeaning.textContent = entry.m;
      if (entry.r && entry.r.length) {
        els.cpAlt.textContent = '又读：' + entry.r.join('、');
        els.cpAlt.classList.remove('hidden');
      } else {
        els.cpAlt.classList.add('hidden');
      }
    } else {
      els.cpPinyin.textContent = '—';
      els.cpMeaning.textContent = '字典暂未收录此字。';
      els.cpAlt.classList.add('hidden');
    }
    els.charPop.classList.remove('hidden');
    var rect = span.getBoundingClientRect();
    var w = els.charPop.offsetWidth, h = els.charPop.offsetHeight;
    var left = rect.left + rect.width / 2 - w / 2;
    var top = rect.bottom + 10;
    if (top + h > window.innerHeight - 12) top = rect.top - h - 10;
    left = Math.max(12, Math.min(left, window.innerWidth - w - 12));
    top = Math.max(12, top);
    els.charPop.style.left = left + 'px';
    els.charPop.style.top = top + 'px';
  }

  /* ---------- 事件绑定 ---------- */
  els.search.addEventListener('input', function () {
    state.query = els.search.value;
    state.limit = PAGE;
    els.clear.hidden = !state.query;
    renderList();
  });
  els.clear.addEventListener('click', function () {
    els.search.value = ''; state.query = ''; state.limit = PAGE;
    els.clear.hidden = true; renderList(); els.search.focus();
  });
  els.tabs.addEventListener('click', function (e) {
    var btn = e.target.closest('.tab');
    if (!btn) return;
    state.tab = btn.getAttribute('data-tab');
    state.limit = PAGE;
    Array.prototype.forEach.call(els.tabs.querySelectorAll('.tab'), function (b) {
      b.classList.toggle('active', b === btn);
    });
    renderList();
  });
  els.list.addEventListener('click', function (e) {
    var done = e.target.closest('.review-done');
    if (done) {
      e.stopPropagation();
      var id = done.getAttribute('data-id');
      var item = reviews[id];
      if (!item) return;
      item.step = Math.min((item.step || 0) + 1, REVIEW_STEPS.length - 1);
      item.interval = REVIEW_STEPS[item.step];
      item.last = Date.now();
      item.due = Date.now() + item.interval * DAY;
      saveJSON(REV_KEY, reviews);
      renderList(true);
      showToast('已复习 · ' + item.interval + ' 天后再见');
      return;
    }
    var row = e.target.closest('.poem-row');
    if (row) openPoem(row.getAttribute('data-id'));
  });

  function onBlankTap(e) {
    if (state.suppressClick) { state.suppressClick = false; return; }
    if (e && e.target && (e.target.closest('.ch') || e.target.closest('.panel'))) return;
    if (!els.charPop.classList.contains('hidden')) { hideCharPop(); return; }
    setChrome(!state.chrome);
  }
  els.tapLayer.addEventListener('click', onBlankTap);
  els.stage.addEventListener('click', onBlankTap);
  els.back.addEventListener('click', function (e) { e.stopPropagation(); backToLibrary(); });
  els.sealBar.addEventListener('click', function (e) {
    var btn = e.target.closest('.seal');
    if (!btn) return;
    e.stopPropagation();
    var kind = btn.getAttribute('data-panel');
    if (kind === 'audio') { showToast('音频功能待开放'); return; }
    setPanel(kind);
  });
  els.fav.addEventListener('click', function (e) {
    e.stopPropagation();
    if (!state.poem) return;
    var added = toggleFav(state.poem.id);
    updateChromeButtons();
    showToast(added ? '已收藏' : '已取消收藏');
  });
  els.review.addEventListener('click', function (e) {
    e.stopPropagation();
    if (!state.poem) return;
    var id = state.poem.id;
    if (reviews[id]) {
      delete reviews[id];
      saveJSON(REV_KEY, reviews);
      showToast('已从复习计划移除');
    } else {
      reviews[id] = { added: Date.now(), last: Date.now(), step: 0, interval: REVIEW_STEPS[0], due: Date.now() + REVIEW_STEPS[0] * DAY };
      saveJSON(REV_KEY, reviews);
      showToast('已加入复习计划 · 1 天后复习');
    }
    updateChromeButtons();
  });
  els.body.addEventListener('click', function (e) {
    var span = e.target.closest('.ch');
    if (!span) return;
    e.stopPropagation();
    if (state.charTarget === span) { hideCharPop(); return; }
    showCharPop(span);
  });
  document.addEventListener('click', function (e) {
    if (els.charPop.classList.contains('hidden')) return;
    if (!els.charPop.contains(e.target) && !e.target.closest('.ch')) hideCharPop();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (!els.charPop.classList.contains('hidden')) hideCharPop();
      else if (state.view === 'reader' && state.chrome) setChrome(false);
    } else if (state.view === 'reader') {
      if (e.key === 'ArrowLeft') swipePoem(-1);
      else if (e.key === 'ArrowRight') swipePoem(1);
    }
  });

  /* ---------- 滑动切诗（手势冲突处理） ---------- */
  var touch = null;
  var SWIPE_MIN = 90; // 阈值设大，避免误触
  function onTouchStart(e) {
    if (state.view !== 'reader' || e.touches.length !== 1) return;
    var t = e.touches[0];
    touch = { x: t.clientX, y: t.clientY, fired: false, t: Date.now() };
  }
  function onTouchMove(e) {
    if (!touch || touch.fired || e.touches.length !== 1) return;
    var dx = e.touches[0].clientX - touch.x;
    var dy = e.touches[0].clientY - touch.y;
    if (Math.abs(dx) > 16 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      touch.fired = true;
    }
  }
  function onTouchEnd(e) {
    if (!touch) return;
    var t = touch; touch = null;
    if (!t.fired) return;
    var ct = (e.changedTouches && e.changedTouches[0]) || {};
    var dx = (ct.clientX || t.x) - t.x;
    var dy = (ct.clientY || t.y) - t.y;
    if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < Math.abs(dy) * 1.2) return;
    if (e.cancelable) e.preventDefault();
    state.suppressClick = true;
    setTimeout(function () { state.suppressClick = false; }, 380);
    hideCharPop();
    swipePoem(dx < 0 ? 1 : -1); // 左滑下一首，右滑上一首
  }
  els.reader.addEventListener('touchstart', onTouchStart, { passive: true });
  els.reader.addEventListener('touchmove', onTouchMove, { passive: true });
  els.reader.addEventListener('touchend', onTouchEnd, { passive: false });

  /* ---------- 启动 ---------- */
  renderList();
  setTimeout(loadNextChunk, 120);
})();
