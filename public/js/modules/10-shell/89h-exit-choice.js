/* ==========================================================================
   退出询问
   --------------------------------------------------------------------------
   点右上角 × 时不再直接退出，而是问：
     · 退出软件
     · 最小化到后台

   并支持「记住我的选择」，下次不再问。

   实现：
     主进程 win.on('close') 拦截 → 发 IPC 'mineradio-exit-choice-request'
     → 本模块弹窗 → 用户选择 → sendExitChoice(action, remember) → 主进程执行
   ========================================================================== */

(function () {

  var pending = false;

  function ensureDialog() {
    var old = document.getElementById('exit-choice');
    if (old) return old;

    var d = document.createElement('div');
    d.id = 'exit-choice';
    d.className = 'exit-choice-mask';
    d.innerHTML =
      '<div class="exit-choice-card">' +
        '<div class="exit-choice-title">要退出 OnlyEars 吗？</div>' +
        '<div class="exit-choice-sub">最小化可以让音乐在后台继续播放</div>' +
        '<label class="exit-choice-remember">' +
          '<input type="checkbox" id="exit-choice-remember">' +
          '<span>记住我的选择，下次不再询问</span>' +
        '</label>' +
        '<div class="exit-choice-actions">' +
          '<button type="button" class="exit-choice-btn ghost" data-exit="cancel">取消</button>' +
          '<button type="button" class="exit-choice-btn" data-exit="minimize">最小化</button>' +
          '<button type="button" class="exit-choice-btn danger" data-exit="quit">退出软件</button>' +
        '</div>' +
      '</div>';

    document.body.appendChild(d);

    d.addEventListener('click', function (e) {
      if (e.target === d) {
        /* 点遮罩 = 取消 */
        finish('cancel');
        return;
      }
      var btn = e.target.closest('[data-exit]');
      if (!btn) return;
      finish(btn.getAttribute('data-exit'));
    });

    /* ESC = 取消 */
    d.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        finish('cancel');
      }
    });

    return d;
  }

  function finish(action) {
    if (!pending) return;
    pending = false;

    var d = document.getElementById('exit-choice');
    var remember = false;
    var cb = document.getElementById('exit-choice-remember');
    if (cb) remember = !!cb.checked;
    if (d) d.classList.remove('show');

    try {
      if (window.desktopWindow && typeof window.desktopWindow.sendExitChoice === 'function') {
        window.desktopWindow.sendExitChoice(action, remember);
      }
    } catch (e) {
      console.warn('[ExitChoice] 回传失败', e);
    }
  }

  function show() {
    if (pending) return;
    pending = true;

    var d = ensureDialog();
    var cb = document.getElementById('exit-choice-remember');
    if (cb) cb.checked = false;
    d.classList.add('show');

    /* 聚焦「最小化」，避免手滑直接退出 */
    setTimeout(function () {
      var btn = d.querySelector('[data-exit="minimize"]');
      if (btn) btn.focus();
    }, 80);
  }

  /* 主进程请求弹窗 */
  function bind() {
    if (!window.desktopWindow || typeof window.desktopWindow.onExitChoiceRequest !== 'function') {
      /* 纯浏览器模式：没有 IPC，不处理 */
      return;
    }
    if (window.__exitChoiceBound) return;
    window.__exitChoiceBound = true;
    window.desktopWindow.onExitChoiceRequest(function () {
      show();
    });
    console.log('[ExitChoice] 已挂载');
  }

  bind();
  setTimeout(bind, 1000);
  setTimeout(bind, 3000);

  /* 暴露给设置面板用 */
  window.openExitChoiceDialog = show;

})();
