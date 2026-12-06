/* ==========================================================================
   队列「正在播放」高亮
   --------------------------------------------------------------------------
   只做一件事：让队列里正在播的那首有明显标识。

   说明：
     这里不再维护 PLAY_CTX.songs（那是旧方案，会导致「清空后又冒出来」）。
     队列就是队列，播放来源就是播放来源，两者完全解耦。
   ========================================================================== */

(function () {

  function markNowPlayingRow() {
    try {
      var list = document.getElementById('queue-list');
      if (!list) return;
      var rows = list.querySelectorAll('.queue-item');
      if (!rows.length) return;
      for (var i = 0; i < rows.length; i++) {
        var idx = Number(rows[i].getAttribute('data-queue-index'));
        rows[i].classList.toggle('now', idx === currentIdx);
      }
    } catch (e) { /* 忽略 */ }
  }

  setInterval(markNowPlayingRow, 800);
  window.markNowPlayingRow = markNowPlayingRow;

})();
