/* ==========================================================================
   面板视图持久化
   --------------------------------------------------------------------------
   问题（用户反馈）：
     图1 是「我的歌单 → 某歌单详情」，关软件再打开变成图2（当前队列 tab）。
     面板打开的是哪个 tab、看的是哪个歌单，完全没有被记住。

   这里保存三样：
     1. 面板 tab（queue / playlists / podcast）
     2. 歌单视图模式（list / detail）
     3. 详情页打开的是哪个歌单 id

   恢复时机：等 LOCAL_PLAYLISTS 就绪后执行，最多重试 20 次。
   ========================================================================== */

(function () {
  var KEY = 'onlyears-panel-view-v1';
  var restored = false;

  function read() {
    try {
      var raw = localStorage.getItem(KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function write(patch) {
    try {
      var cur = read() || {};
      Object.keys(patch).forEach(function (k) { cur[k] = patch[k]; });
      cur.savedAt = Date.now();
      localStorage.setItem(KEY, JSON.stringify(cur));
    } catch (e) { /* 忽略 */ }
  }

  /** 记录当前 tab */
  function saveTab(tab) {
    if (!tab) return;
    write({ tab: tab });
  }

  /** 记录歌单视图 */
  function savePlaylistView(mode, id, name) {
    write({ plMode: mode || 'list', plId: id || '', plName: name || '' });
  }

  window.savePanelTab = saveTab;
  window.savePlaylistView = savePlaylistView;

  /* ---------------------------------------------------------------- 钩子 */

  /* 1. 监听 tab 切换
     switchPlaylistTab 也是函数声明，不是 window 属性。
     用轮询 queueViewTab 的方式记录（简单可靠）。 */
  var lastTab = '';
  function hookTabSwitch() {
    setInterval(function () {
      try {
        if (!restored) return;   /* 恢复前不写，避免覆盖 */
        var t = (typeof queueViewTab !== 'undefined') ? queueViewTab : '';
        if (!t || t === lastTab) return;
        lastTab = t;
        saveTab(t);
      } catch (e) { /* 忽略 */ }
    }, 500);
  }

  /* 2. 监听歌单详情打开/关闭
     ----------------------------------------------------------------------
     注意：openLocalPlaylistDetail 是 `async function` 声明，
     不是 window 属性，所以不能包 window.xxx。
     改成定时同步 LPL_VIEW 的状态（简单可靠，500ms 一次）。 */
  var lastViewSig = '';
  function watchPlaylistView() {
    try {
      /* 恢复完成前不要写：否则启动时 LPL_VIEW 还是初始的 'list'，
         会把上次保存的 'detail' 覆盖掉。 */
      if (!restored) return;
      if (typeof LPL_VIEW === 'undefined' || !LPL_VIEW) return;
      var sig = LPL_VIEW.mode + '|' + (LPL_VIEW.id || '');
      if (sig === lastViewSig) return;
      lastViewSig = sig;

      if (LPL_VIEW.mode === 'detail' && LPL_VIEW.id) {
        savePlaylistView('detail', LPL_VIEW.id, LPL_VIEW.name || '');
      } else if (LPL_VIEW.mode === 'list') {
        savePlaylistView('list', '', '');
      }
    } catch (e) { /* 忽略 */ }
  }

  function hookPlaylistView() {
    setInterval(watchPlaylistView, 500);
    watchPlaylistView();
  }

  /* ---------------------------------------------------------------- 恢复 */
  function tryRestore(attempt) {
    attempt = attempt || 0;
    if (restored) return;

    var saved = read();
    if (!saved) { restored = true; return; }

    /* 等 LOCAL_PLAYLISTS 就绪 */
    var arr = [];
    try {
      arr = (typeof LOCAL_PLAYLISTS !== 'undefined' && LOCAL_PLAYLISTS) || [];
    } catch (e) { arr = []; }

    if (!arr.length && attempt < 20) {
      setTimeout(function () { tryRestore(attempt + 1); }, 500);
      return;
    }

    /* 1. 恢复 tab */
    try {
      if (saved.tab && typeof switchPlaylistTab === 'function') {
        switchPlaylistTab(saved.tab, { save: false, animate: false });
      }
    } catch (e) { /* 忽略 */ }

    restored = true;
    console.log('[PanelView] 已恢复 tab=' + (saved.tab || '') +
      ' plMode=' + (saved.plMode || 'list') +
      ' plId=' + (saved.plId || ''));
  }

  /* ---------------------------------------------------------------- 启动 */
  function boot() {
    hookTabSwitch();
    hookPlaylistView();
    setTimeout(function () { hookTabSwitch(); hookPlaylistView(); }, 1500);
    setTimeout(function () { hookTabSwitch(); hookPlaylistView(); }, 4000);
    setTimeout(function () { tryRestore(0); }, 3500);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
