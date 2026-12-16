/* 诗境 · 离线诗词阅读原型 — 交互逻辑 */
(function () {
  'use strict';

  /* ---------- 数据合并（原 37 首详注版优先） ---------- */
  var POEMS = [];
  var seen = {};
  // 去重键：id，以及 title|author|dynasty（专题分片按用户要求用此三元组）
  function keyTAD(p) { return p.title + '|' + p.author + '|' + p.dynasty; }
  (window.POEMS || []).forEach(function (p) {
    if (seen['id:' + p.id]) return;
    seen['id:' + p.id] = true;
    seen['ta:' + p.title + '|' + p.author] = true;
    seen['tad:' + keyTAD(p)] = true;
    var copy = {};
    for (var k in p) copy[k] = p[k];
    copy.star = 9999;
    POEMS.push(copy);
  });

  // 吸收专题分片（陆游、近现代旧体、毛泽东补编、苏轼诗）。静态引入，此时已在 window 上。
  // 若现有条目仅为「佚名」占位，则用带正确作者的专题版本替换之。
  var SPECIAL = (window.POEMS_LUYOU || [])
    .concat(window.POEMS_MODERN_CLASSICAL || [])
    .concat(window.POEMS_MAO_EXTRA || [])
    .concat(window.POEMS_SUSHI_SHI || []);
  SPECIAL.forEach(function (p) {
    var kTad = 'tad:' + keyTAD(p);
    if (seen[kTad]) return;
    // 同题、作者为「佚名」的占位条目：移除后用本条替换（兼容近代/现代/近现代等朝代字样）
    var replaced = false;
    for (var j = 0; j < POEMS.length; j++) {
      var old = POEMS[j];
      if (old.title === p.title && p.category === 'modern' &&
          (old.author === '佚名' || !old.author)) {
        delete seen['id:' + old.id];
        delete seen['ta:' + old.title + '|' + old.author];
        delete seen['tad:' + keyTAD(old)];
        POEMS.splice(j, 1);
        replaced = true;
        break;
      }
    }
    seen['id:' + p.id] = true;
    seen['ta:' + p.title + '|' + p.author] = true;
    seen[kTad] = true;
    POEMS.push(p);
  });

  // 若待加入条目对应的「佚名」占位已在集合中，移除占位（用正确作者版本替换）
  function dropAnonymousPlaceholder(p) {
    if (p.category !== 'modern') return;
    for (var j = 0; j < POEMS.length; j++) {
      var old = POEMS[j];
      if (old.title === p.title && (old.author === '佚名' || !old.author)) {
        delete seen['id:' + old.id];
        delete seen['ta:' + old.title + '|' + old.author];
        delete seen['tad:' + keyTAD(old)];
        POEMS.splice(j, 1);
        return;
      }
    }
  }

  var loadedFromAll = 0;
  function absorbNew() {
    var all = window.POEMS_ALL || [];
    for (var i = loadedFromAll; i < all.length; i++) {
      var p = all[i];
      loadedFromAll = i + 1;
      if (seen['id:' + p.id]) continue;
      if (seen['ta:' + p.title + '|' + p.author]) continue;
      if (seen['tad:' + keyTAD(p)]) continue;
      // 专题分片已提供带正确作者的现代篇目，跳过「佚名」占位
      if (p.category === 'modern' && (p.author === '佚名' || !p.author) && seen['tad:' + p.title + '|special']) continue;
      dropAnonymousPlaceholder(p);
      seen['id:' + p.id] = true;
      seen['ta:' + p.title + '|' + p.author] = true;
      seen['tad:' + keyTAD(p)] = true;
      POEMS.push(p);
    }
  }
  // 标记专题分片提供的现代篇目标题，供 absorbNew 跳过旧「佚名」占位
  SPECIAL.forEach(function (p) {
    if (p.category === 'modern') seen['tad:' + p.title + '|special'] = true;
  });
  absorbNew();

  var DICT = window.CHAR_DICT || {};
  var FAV_KEY = 'shijing_favs';
  var REV_KEY = 'shijing_review';
  var REVIEW_STEPS = [1, 3, 7, 15, 30, 60];
  var DAY = 24 * 60 * 60 * 1000;
  var PAGE = 200;
  var CHUNKS = [1, 2, 3, 4, 5, 6, 7, 8].map(function (n) { return 'data-poems-all-' + n + '.js'; });
  var MODULES = ['text', 'notes', 'trans', 'appr'];

  var $ = function (id) { return document.getElementById(id); };
  var els = {
    library: $('library'), reader: $('reader'), list: $('poemList'), foot: $('libFoot'),
    search: $('searchInput'), clear: $('searchClear'), tabs: $('tabs'),
    tapLayer: $('tapLayer'), stage: $('readerStage'), flip: $('flipLayer'), sheet: $('poemSheet'),
    title: $('poemTitle'), author: $('poemAuthor'), body: $('poemBody'),
    notes: $('moduleNotes'), trans: $('moduleTrans'), appr: $('moduleAppr'),
    chrome: $('chrome'), chromeTitle: $('chromeTitle'), back: $('backBtn'),
    fav: $('favBtn'), review: $('reviewBtn'), sealBar: $('sealBar'),
    prev: $('prevBtn'), next: $('nextBtn'),
    charPop: $('charPop'), cpChar: $('cpChar'), cpPinyin: $('cpPinyin'),
    cpMeaning: $('cpMeaning'), cpAlt: $('cpAlt'), toast: $('toast')
  };
  function moduleEl(kind) {
    return kind === 'text' ? els.body.parentNode.parentNode : els[kind];
  }

  var state = {
    view: 'library', tab: 'all', query: '', poem: null,
    panel: 'text', chrome: false, charTarget: null,
    limit: PAGE, list: [], chunksLoaded: 0, chunksTotal: CHUNKS.length,
    readerList: [], readerIndex: -1, suppressClick: false,
    scrollMemo: {}, flipping: false, canGoBack: false, pendingDeepLink: null,
    librarySnapshot: null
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
  function findPoem(id) {
    for (var i = 0; i < POEMS.length; i++) if (POEMS[i].id === id) return POEMS[i];
    return null;
  }

  /* ---------- 渐进加载 ---------- */
  function tryDeepLink() {
    if (!state.pendingDeepLink) return;
    var p = findPoem(decodeURIComponent(state.pendingDeepLink));
    if (p) {
      state.pendingDeepLink = null;
      state.readerList = [p]; state.readerIndex = 0;
      openPoem(p.id, { fromHistory: true });
    }
  }
  function loadNextChunk() {
    if (state.chunksLoaded >= CHUNKS.length) return;
    var s = document.createElement('script');
    s.src = CHUNKS[state.chunksLoaded];
    s.onload = function () {
      state.chunksLoaded++;
      absorbNew();
      if (state.view === 'library') renderList(true);
      tryDeepLink();
      setTimeout(loadNextChunk, state.chunksLoaded === 1 ? 60 : 260);
    };
    s.onerror = function () {
      state.chunksLoaded++;
      if (state.view === 'library') renderList(true);
      tryDeepLink();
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
    var div = document.createElement('div');
    div.innerHTML = slice.map(function (p) { return rowHTML(p, q); }).join('');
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

  /* ---------- 阅读器：四个模块独立分页 ---------- */
  function innerOf(kind) {
    var el = moduleEl(kind);
    return el ? el.querySelector('.module-inner') : null;
  }
  function saveScroll(kind, poemId) {
    var el = moduleEl(kind);
    if (!el) return;
    var key = (poemId || (state.poem && state.poem.id) || '') + '|' + kind;
    state.scrollMemo[key] = el.scrollTop;
  }
  function restoreScroll(kind) {
    var el = moduleEl(kind);
    if (!el) return;
    var key = (state.poem && state.poem.id || '') + '|' + kind;
    el.scrollTop = state.scrollMemo[key] || 0;
  }
  function panelLabel(kind, p) {
    var label = { notes: '注释', trans: '译文', appr: '赏析' }[kind];
    var tag = p.ai ? '<span class="ai-tag">AI 辅助</span>' : '';
    return '<div class="panel-label">' + label + tag + '</div>';
  }
  // 仅对真正超出容器宽度的句子降级：先确定字号后的实际宽度，再给该句加 overflow
  function adjustLongLines() {
    var lines = els.body.querySelectorAll('.line');
    Array.prototype.forEach.call(lines, function (ln) {
      ln.classList.remove('overflow');
      if (ln.scrollWidth > ln.clientWidth + 1) ln.classList.add('overflow');
    });
  }
  function fillModules(p) {
    els.title.textContent = p.title;
    els.author.textContent = p.dynasty + ' · ' + p.author;
    els.chromeTitle.textContent = p.title;
    // 按标点断句：每个短句（到逗号/句号/分号/问号/叹号为止）独占一行，标点保留在句末
    function clausesOf(line) {
      var parts = line.match(/[^，。！？；：、]+[，。！？；：、]?/g);
      return parts && parts.length ? parts : (line ? [line] : []);
    }
    function renderLine(text) {
      return '<p class="line">' + Array.prototype.map.call(text, function (ch) {
        if (/[\u4e00-\u9fff]/.test(ch)) {
          return '<span class="ch" data-ch="' + ch + '">' + ch + '</span>';
        }
        return '<span class="punct">' + ch + '</span>';
      }).join('') + '</p>';
    }
    els.body.innerHTML = p.stanzas.map(function (stanza) {
      return '<div class="stanza">' + stanza.map(function (line) {
        return clausesOf(line).map(renderLine).join('');
      }).join('') + '</div>';
    }).join('');
    adjustLongLines();

    var notesHTML = panelLabel('notes', p);
    if (p.notes && p.notes.length) {
      notesHTML += p.notes.map(function (n) {
        var term = String(n.t || '').trim();
        var meaning = String(n.m || '').trim();
        // 纯序号（如「(2)」「⑴」）不作为词条，避免无意义竖排
        if (/^[（(]?\d+[）).]?$/.test(term) || /^[⑴⑵⑶⑷⑸⑹⑺⑻⑼⑽⑾⑿⒀⒁⒂⒃⒄⒅⒆⒇]$/.test(term)) term = '';
        // 长词条单独成行，短词条保持左栏对齐
        var stacked = term.length > 8 || !term;
        return '<div class="note-row' + (stacked ? ' stacked' : '') + '">' +
          (term ? '<span class="note-term">' + escapeHTML(term) + '</span>' : '') +
          '<span class="note-text">' + escapeHTML(meaning) + '</span></div>';
      }).join('');
    } else {
      notesHTML += '<div class="empty-note">此篇暂无注释，只保留原文。</div>';
    }
    var transHTML = panelLabel('trans', p) +
      (p.translation ? '<p>' + escapeHTML(p.translation) + '</p>' : '<div class="empty-note">此篇暂无译文，只保留原文。</div>');
    var apprHTML = panelLabel('appr', p) +
      (p.appreciation ? '<p>' + escapeHTML(p.appreciation) + '</p>' : '<div class="empty-note">此篇暂无赏析，只保留原文。</div>');
    innerOf('notes').innerHTML = notesHTML;
    innerOf('trans').innerHTML = transHTML;
    innerOf('appr').innerHTML = apprHTML;
  }
  function setPanel(kind, skipSave) {
    if (MODULES.indexOf(kind) === -1) return;
    if (!skipSave && state.panel && state.panel !== kind) saveScroll(state.panel);
    state.panel = kind;
    MODULES.forEach(function (m) {
      var el = moduleEl(m);
      if (el) el.classList.toggle('active', m === kind);
    });
    els.sheet.classList.toggle('with-panel', kind !== 'text');
    restoreScroll(kind);
    Array.prototype.forEach.call(els.sealBar.querySelectorAll('.seal'), function (b) {
      if (b.getAttribute('data-panel') === 'audio') return;
      b.classList.toggle('active', state.chrome && state.panel === b.getAttribute('data-panel'));
    });
    if (state.view === 'reader') replaceReaderState();
  }
  function updateNavButtons() {
    if (!els.prev || !els.next) return;
    els.prev.classList.toggle('dim', state.readerIndex <= 0);
    els.next.classList.toggle('dim', state.readerIndex >= state.readerList.length - 1);
  }
  function setChrome(show) {
    state.chrome = show;
    els.chrome.classList.toggle('hidden', !show);
    els.sealBar.classList.toggle('hidden', !show);
    // 两侧翻页按钮与底部印章同显隐（CSS 中手机端始终 display:none）
    [els.prev, els.next].forEach(function (b) { if (b) b.classList.toggle('hidden', !show); });
    if (!show && state.panel !== 'text') setPanel('text');
    Array.prototype.forEach.call(els.sealBar.querySelectorAll('.seal'), function (b) {
      if (b.getAttribute('data-panel') === 'audio') return;
      b.classList.toggle('active', show && state.panel === b.getAttribute('data-panel'));
    });
  }
  function updateChromeButtons() {
    if (!state.poem) return;
    var f = isFav(state.poem.id);
    els.fav.textContent = f ? '★' : '☆';
    els.fav.classList.toggle('on', f);
    var r = !!reviews[state.poem.id];
    els.review.classList.toggle('on', r);
    els.review.title = r ? '从复习计划移除' : '加入复习计划';
  }
  function openPoem(id, opts) {
    opts = opts || {};
    var p = findPoem(id);
    if (!p) return;
    if (state.poem && state.poem.id !== p.id) saveScroll(state.panel, state.poem.id);
    if (!opts.fromSwipe) {
      state.librarySnapshot = {
        tab: state.tab, query: state.query, limit: state.limit, scroll: els.library.scrollTop
      };
      state.readerList = state.list.slice();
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
    fillModules(p);
    setPanel(state.panel, true);
    setChrome(!!opts.fromSwipe && state.chrome);
    els.library.classList.add('hidden');
    els.reader.classList.remove('hidden');
    state.view = 'reader';
    adjustLongLines(); // 阅读页显示后再测量真实宽度
    updateChromeButtons();
    updateNavButtons();
    if (!opts.fromSwipe && !opts.fromHistory) {
      history.pushState({ sg: 'reader', id: p.id, panel: state.panel }, '', '#poem=' + encodeURIComponent(p.id));
      state.canGoBack = true;
    } else {
      replaceReaderState();
    }
  }

  /* ---------- 平滑翻页（跟手拖拽 / 滚轮 / 键盘） ---------- */
  function springBack(px) {
    var layer = els.flip;
    layer.classList.add('animating');
    layer.style.transform = 'translate3d(0,0,0)';
    layer.style.opacity = '1';
    setTimeout(function () { layer.classList.remove('animating'); }, 300);
  }
  function doFlip(dir, startPx) {
    if (state.flipping) return;
    var next = state.readerIndex + dir;
    var layer = els.flip;
    if (next < 0 || next >= state.readerList.length) {
      showToast(dir > 0 ? '已是最后一首' : '已是第一首');
      springBack(startPx || 0);
      return;
    }
    state.flipping = true;
    hideCharPop();
    state.suppressClick = true;
    setTimeout(function () { state.suppressClick = false; }, 380);
    saveScroll(state.panel);
    var w = layer.clientWidth || window.innerWidth;
    layer.classList.remove('animating');
    layer.style.transform = 'translate3d(' + (startPx || 0) + 'px,0,0)';
    void layer.offsetWidth;
    layer.classList.add('animating');
    layer.style.transform = 'translate3d(' + (dir > 0 ? -w : w) + 'px,0,0)';
    layer.style.opacity = '.18';
    setTimeout(function () {
      openPoem(state.readerList[next].id, { fromSwipe: true });
      layer.classList.remove('animating');
      layer.style.transform = 'translate3d(' + (dir > 0 ? w : -w) + 'px,0,0)';
      void layer.offsetWidth;
      layer.classList.add('animating');
      layer.style.transform = 'translate3d(0,0,0)';
      layer.style.opacity = '1';
      setTimeout(function () {
        state.flipping = false;
        layer.classList.remove('animating');
        layer.style.transform = 'translate3d(0,0,0)';
        layer.style.opacity = '';
      }, 300);
    }, 290);
  }

  /* ---------- 返回书架 / history ---------- */
  function replaceReaderState() {
    if (state.view !== 'reader' || !state.poem) return;
    history.replaceState({ sg: 'reader', id: state.poem.id, panel: state.panel },
      '', '#poem=' + encodeURIComponent(state.poem.id));
  }
  function restoreLibraryState() {
    var s = state.librarySnapshot;
    if (s) {
      state.tab = s.tab; state.query = s.query; state.limit = s.limit;
      els.search.value = s.query; els.clear.hidden = !s.query;
      Array.prototype.forEach.call(els.tabs.querySelectorAll('.tab'), function (b) {
        b.classList.toggle('active', b.getAttribute('data-tab') === s.tab);
      });
    }
    renderList(false);
    if (s) els.library.scrollTop = s.scroll;
  }
  function backToLibrary(fromPop) {
    if (!fromPop && state.canGoBack) { history.back(); return; }
    state.chrome = false;
    state.view = 'library';
    state.canGoBack = false;
    hideCharPop();
    els.reader.classList.add('hidden');
    els.library.classList.remove('hidden');
    els.flip.classList.remove('animating');
    els.flip.style.transform = 'translate3d(0,0,0)';
    els.flip.style.opacity = '';
    restoreLibraryState();
    history.replaceState({ sg: 'library' }, '', location.pathname + location.search);
  }
  window.addEventListener('popstate', function (e) {
    if (state.view === 'reader') {
      backToLibrary(true);
    } else if (e.state && e.state.sg === 'reader' && e.state.id) {
      var p = findPoem(e.state.id);
      if (p) {
        state.readerList = [p]; state.readerIndex = 0;
        state.panel = e.state.panel || 'text';
        openPoem(p.id, { fromHistory: true });
      }
    }
  });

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
    if (e && e.target && e.target.closest('.ch')) return;
    if (!els.charPop.classList.contains('hidden')) { hideCharPop(); return; }
    setChrome(!state.chrome);
  }
  els.tapLayer.addEventListener('click', onBlankTap);
  els.stage.addEventListener('click', onBlankTap);
  els.back.addEventListener('click', function (e) { e.stopPropagation(); backToLibrary(false); });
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
      if (e.key === 'ArrowLeft') doFlip(-1, 0);
      else if (e.key === 'ArrowRight') doFlip(1, 0);
    }
  });

  /* ---------- 跟手拖拽翻页 ---------- */
  var drag = null;
  function onTouchStart(e) {
    if (state.view !== 'reader' || e.touches.length !== 1) return;
    if (e.target.closest('.seal-bar') || e.target.closest('.chrome')) return;
    var t = e.touches[0];
    drag = { x: t.clientX, y: t.clientY, t: Date.now(), active: false, dx: 0 };
  }
  function onTouchMove(e) {
    if (!drag || e.touches.length !== 1 || state.flipping) return;
    var dx = e.touches[0].clientX - drag.x;
    var dy = e.touches[0].clientY - drag.y;
    if (!drag.active) {
      if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.2) drag.active = true;
      else return;
    }
    if (e.cancelable) e.preventDefault();
    drag.dx = dx;
    els.flip.classList.remove('animating');
    els.flip.style.transform = 'translate3d(' + dx + 'px,0,0)';
    var w = els.flip.clientWidth || window.innerWidth;
    els.flip.style.opacity = String(Math.max(.35, 1 - Math.abs(dx) / w * .55));
  }
  function onTouchEnd(e) {
    if (!drag) return;
    var d = drag; drag = null;
    if (!d.active) return;
    var ct = (e.changedTouches && e.changedTouches[0]) || {};
    var dx = (typeof ct.clientX === 'number' ? ct.clientX : d.x + d.dx) - d.x;
    var dt = Math.max(1, Date.now() - d.t);
    var speed = Math.abs(dx) / dt; // px/ms
    var w = els.flip.clientWidth || window.innerWidth;
    if (Math.abs(dx) > w * .22 || (Math.abs(dx) > 45 && speed > .38)) {
      doFlip(dx < 0 ? 1 : -1, dx);
    } else {
      springBack(dx);
    }
  }
  els.stage.addEventListener('touchstart', onTouchStart, { passive: true });
  els.stage.addEventListener('touchmove', onTouchMove, { passive: false });
  els.stage.addEventListener('touchend', onTouchEnd, { passive: false });
  els.stage.addEventListener('touchcancel', function () { if (drag && drag.active) springBack(drag.dx); drag = null; }, { passive: true });

  /* ---------- 电脑端两侧按钮翻页（滚轮已恢复为正常上下滚动） ---------- */
  if (els.prev) els.prev.addEventListener('click', function (e) {
    e.stopPropagation(); doFlip(-1, 0);
  });
  if (els.next) els.next.addEventListener('click', function (e) {
    e.stopPropagation(); doFlip(1, 0);
  });

  /* ---------- 启动 ---------- */
  history.replaceState({ sg: 'library' }, '', location.pathname + location.search);
  var hashMatch = /^#poem=(.+)$/.exec(location.hash || '');
  if (hashMatch) state.pendingDeepLink = hashMatch[1];
  renderList();
  tryDeepLink();
  setTimeout(loadNextChunk, 120);
})();
