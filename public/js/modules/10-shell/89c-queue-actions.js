/* ==========================================================================
   队列操作（清空 / 移除失效）
   --------------------------------------------------------------------------
   背景：
     原来面板里有两个按钮，用户分不清：
       「删除全部」 → pruneInvalidLocalTracks()  实际是清理失效的本地文件
       「清空」     → clearQueue()               实际是清空队列

     用户点「删除全部」想清空列表，结果提示「本地曲库是空的」——
     因为他点错了按钮，而按钮的名字又指向了错误的功能。

   现在：
       「清空队列」 → 真的清空队列（这是用户最常做的）
       「移除失效」 → 只在「本地和下载」来源时显示，清理指向已删文件的条目
   ========================================================================== */

(function () {

  /** 清空队列（带确认，避免误点） */
  window.clearQueueConfirmed = function () {
    var count = (typeof playQueue !== 'undefined' && playQueue) ? playQueue.length : 0;

    if (!count) {
      if (typeof showToast === 'function') showToast('队列已经是空的');
      return;
    }

    /* 没有 askConfirm 时直接清空（老版本兼容） */
    if (typeof askConfirm !== 'function') {
      doClearQueue();
      return;
    }

    askConfirm(
      '清空播放队列',
      '队列里的 ' + count + ' 首歌会全部移除，正在播的也会停。\n歌单和下载的文件不受影响。',
      '清空'
    ).then(function (ok) {
      if (ok) doClearQueue();
    });
  };

  function doClearQueue() {
    try {
      /* 关键：必须同时清掉 PLAY_CTX.songs。
         否则 watchQueueChanges 会看到 playQueue(0) !== PLAY_CTX.songs(25)，
         判定为「队列被外部改动」，立刻 captureQueueAsContext 把队列恢复回来 ——
         这就是「清空不掉」的真正原因。 */
      try {
        if (typeof PLAY_CTX !== 'undefined' && PLAY_CTX) {
          PLAY_CTX.songs = [];
          PLAY_CTX.id = '';
          PLAY_CTX.name = '当前队列';
          PLAY_CTX.type = 'queue';
        }
      } catch (e) { /* 忽略 */ }

      if (typeof clearQueue === 'function') {
        clearQueue();
      } else {
        /* 兜底：自己清 */
        if (typeof playQueue !== 'undefined') playQueue.length = 0;
        if (typeof currentIdx !== 'undefined') window.currentIdx = -1;
        if (typeof audio !== 'undefined' && audio) {
          try { audio.pause(); audio.src = ''; } catch (e) {}
        }
        if (typeof renderQueue === 'function') renderQueue();
      }
      if (typeof showToast === 'function') showToast('队列已清空');
    } catch (e) {
      console.warn('[ClearQueue]', e);
      if (typeof showToast === 'function') showToast('清空失败');
    }
    syncPruneButton();
  }

  /** 「移除失效」按钮只在本地来源时显示 */
  function syncPruneButton() {
    var btn = document.getElementById('queue-prune-btn');
    if (!btn) return;
    var isLocal = false;
    try {
      isLocal = (typeof PLAY_CTX !== 'undefined' && PLAY_CTX && PLAY_CTX.type === 'local');
    } catch (e) { /* 忽略 */ }
    btn.style.display = isLocal ? '' : 'none';
  }

  window.syncQueuePruneButton = syncPruneButton;

  /* 定时同步（播放来源切换时按钮要跟着变） */
  setInterval(syncPruneButton, 900);
  document.addEventListener('DOMContentLoaded', syncPruneButton);
  setTimeout(syncPruneButton, 1500);
  setTimeout(syncPruneButton, 4000);

})();

