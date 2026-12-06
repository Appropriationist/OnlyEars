/* ==========================================================================
   播放列表按钮（完整桌面模式的替代触发）
   --------------------------------------------------------------------------
   背景：
     原来在完整桌面模式（desktop-fullscreen）下，鼠标移到屏幕最左侧
     就会自动弹出「歌单 / 队列」面板。问题是那个区域和左侧内容重叠，
     用户想切窗口、拖窗口边缘时面板会莫名其妙弹出来。

   现在的行为：
     · 完整桌面模式：左边缘不再触发，改点顶部「播放列表」按钮
     · 普通窗口模式：保持原来的边缘悬停（那个模式下面板在左下有空间）

   面板位置：
     按钮在右上角，所以面板从右侧滑出更自然（不会再盖住左侧内容）。
   ========================================================================== */

(function () {
  var OPEN_CLASS = 'pl-right-mode';
  var pinnedByButton = false;

  /** 是否处于完整桌面模式（和 Mineradio 内部判定保持一致） */
  function isFullDesktop() {
    try {
      if (typeof isPlaylistFullscreenEdgeMode === 'function') return isPlaylistFullscreenEdgeMode();
    } catch (e) { /* 忽略 */ }
    return document.body.classList.contains('desktop-fullscreen');
  }

  function panelEl() {
    return document.getElementById('playlist-panel');
  }

  /**
   * 点按钮：切换面板
   * 打开时切到「右侧模式」并钉住，避免鼠标一移开就被自动关掉
   */
  window.togglePlaylistPanelFromButton = function () {
    var panel = panelEl();
    if (!panel) return;

    var isOpen = panel.classList.contains('show') || panel.classList.contains('peek');

    if (isOpen && pinnedByButton) {
      closePanel();
      return;
    }
    if (isOpen && !pinnedByButton) {
      /* 边缘悬停打开的，转成钉住状态，不要关掉 */
      pinPanel();
      return;
    }
    openPanel();
  };

  function openPanel() {
    var panel = panelEl();
    if (!panel) return;

    document.body.classList.add(OPEN_CLASS);
    panel.classList.add('show');
    panel.classList.remove('peek');
    pinnedByButton = true;

    /* 告诉 Mineradio 不要因为鼠标移开而自动关闭 */
    try {
      if (typeof playlistPanelPinned !== 'undefined') {
        window.playlistPanelPinned = true;
      }
    } catch (e) { /* 忽略 */ }

    updateButtonState(true);

    /* 关掉「鼠标离开就收」的逻辑：把 panel 标记成 pinned */
    panel.setAttribute('data-pl-pinned', '1');

    /* 面板打开后刷新一次列表，确保数据是最新的 */
    if (typeof loadLocalPlaylists === 'function') {
      try { loadLocalPlaylists(); } catch (e) { /* 忽略 */ }
    }
  }

  function pinPanel() {
    var panel = panelEl();
    if (!panel) return;
    pinnedByButton = true;
    panel.setAttribute('data-pl-pinned', '1');
    panel.classList.add('show');
    panel.classList.remove('peek');
    updateButtonState(true);
  }

  function closePanel() {
    var panel = panelEl();
    if (!panel) return;

    pinnedByButton = false;
    panel.removeAttribute('data-pl-pinned');
    panel.classList.remove('show', 'peek');
    document.body.classList.remove(OPEN_CLASS);

    try {
      if (typeof playlistPanelPinned !== 'undefined') {
        window.playlistPanelPinned = false;
      }
    } catch (e) { /* 忽略 */ }

    updateButtonState(false);
  }

  window.closePlaylistPanelFromButton = closePanel;

  function updateButtonState(open) {
    var btn = document.getElementById('playlist-toggle-btn');
    if (!btn) return;
    if (open) btn.classList.add('active');
    else btn.classList.remove('active');
  }

  /* ---- 面板上的关闭按钮 / 点空白处关 ---- */
  document.addEventListener('click', function (e) {
    if (!pinnedByButton) return;
    var panel = panelEl();
    var btn = document.getElementById('playlist-toggle-btn');
    if (!panel) return;

    /* 点在面板内 → 不关 */
    if (panel.contains(e.target)) return;
    /* 点在按钮上 → 交给按钮自己处理 */
    if (btn && (btn === e.target || btn.contains(e.target))) return;
    /* 点在其它弹层上 → 不关（避免和别的面板打架） */
    if (e.target.closest && e.target.closest('.modal-mask, #fx-panel, #search-area, .bili-add-menu')) return;

    closePanel();
  }, true);

  /* ---- ESC 关闭 ---- */
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (!pinnedByButton) return;
    e.stopPropagation();
    closePanel();
  }, true);

  /* ---- 进入完整桌面模式时自动关闭（避免状态残留）---- */
  var lastFullDesktop = null;
  setInterval(function () {
    var now = isFullDesktop();
    if (lastFullDesktop === null) { lastFullDesktop = now; return; }
    if (now !== lastFullDesktop) {
      lastFullDesktop = now;
      if (pinnedByButton) closePanel();
    }
  }, 800);

  /* ---- 同步按钮高亮（别的地方打开面板时也要亮）---- */
  setInterval(function () {
    var panel = panelEl();
    if (!panel) return;
    var open = panel.classList.contains('show') || panel.classList.contains('peek');
    if (open !== pinnedByButton) updateButtonState(open);
  }, 500);
})();
