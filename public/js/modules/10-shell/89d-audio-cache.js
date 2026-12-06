/* ==========================================================================
   音频缓存（前端）
   --------------------------------------------------------------------------
   和后端 cache.js 配合：

     播放前 → /api/cache/check?bvid=xxx
              有缓存 → 用 mineradio-local:// 直接播本地文件，不走网络
              无缓存 → 正常走网络

     播完后 → /api/cache/save
              只有 audio 触发 ended（完整播完）才缓存
              试听、中途切歌都不缓存

   关键：缓存文件用 bvid 命名，所以「同一首歌不同音源」天然不会串。
   ========================================================================== */

(function () {

  var CACHE_SCHEME_PREFIX = 'mineradio-local://audio/';
  var checkingBvids = {};     /* 防止同一个 bvid 并发多次检查 */

  /** 是否已有缓存（同步返回缓存信息，异步查询） */
  window.cacheCheck = function (bvid) {
    return new Promise(function (resolve) {
      if (!bvid || !/^BV[0-9A-Za-z]{10}$/.test(String(bvid))) {
        resolve(null);
        return;
      }
      fetch('/api/cache/check?bvid=' + encodeURIComponent(bvid))
        .then(function (r) { return r.json(); })
        .then(function (j) {
          resolve(j && j.cached ? j.info : null);
        })
        .catch(function () { resolve(null); });
    });
  };

  /**
   * 把缓存文件路径转成可播放的 URL。
   * 用现有的 mineradio-local:// 协议（下载功能已经在用）。
   */
  window.cacheFileUrl = function (info) {
    if (!info || !info.path) return '';
    /* 协议格式参考本地播放：mineradio-local://audio/<绝对路径> */
    return CACHE_SCHEME_PREFIX + encodeURIComponent(info.path);
  };

  /**
   * 播放前尝试用缓存。
   * 返回 URL 字符串表示命中，返回 '' 表示没命中。
   *
   * 调用点：13-playback-start-audio.js 里生成 proxyAudioUrl 之前。
   */
  window.tryUseCachedAudio = async function (bvid) {
    if (!bvid || checkingBvids[bvid]) return '';
    checkingBvids[bvid] = true;
    try {
      var info = await cacheCheck(bvid);
      if (!info || !info.path) return '';
      console.log('[Cache] 命中缓存', bvid, Math.round(info.size / 1024) + 'KB');
      return cacheFileUrl(info);
    } catch (e) {
      return '';
    } finally {
      delete checkingBvids[bvid];
    }
  };

  /* ---------------------------------------------------------------- 播完自动缓存 */

  var savingBvids = {};

  /** 触发缓存保存（幂等，重复调用会被后端 skipped） */
  window.cacheCurrentSong = function (bvid, name, artist, cid) {
    if (!bvid || !/^BV[0-9A-Za-z]{10}$/.test(String(bvid))) return;
    if (savingBvids[bvid]) return;
    savingBvids[bvid] = true;

    fetch('/api/cache/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bvid: bvid,
        cid: cid || 0,
        name: name || '',
        artist: artist || ''
      })
    })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j && j.ok) {
          if (j.skipped) {
            console.log('[Cache] 已存在，跳过', bvid);
          } else {
            console.log('[Cache] 缓存完成', bvid,
              Math.round((j.info && j.info.size || 0) / 1024) + 'KB');
          }
        } else {
          console.warn('[Cache] 缓存失败', j && j.error);
        }
      })
      .catch(function (e) { console.warn('[Cache] 请求失败', e); })
      .then(function () { delete savingBvids[bvid]; });
  };

  /* ---------------------------------------------------------------- 监听 ended */

  function attachEndedListener() {
    var media = (typeof audio !== 'undefined') ? audio : null;
    if (!media) { setTimeout(attachEndedListener, 1000); return; }
    if (media.__onlyearsCacheHooked) return;
    media.__onlyearsCacheHooked = true;

    media.addEventListener('ended', function () {
      /* 完整播完 → 缓存当前歌曲 */
      try {
        var song = null;
        if (typeof playQueue !== 'undefined' && typeof currentIdx !== 'undefined'
            && currentIdx >= 0 && playQueue[currentIdx]) {
          song = playQueue[currentIdx];
        }
        if (!song) return;

        var bvid = song.bvid || '';
        /* 本地文件不缓存 */
        if (song.localUrl || song.localPath) return;

        if (!/^BV[0-9A-Za-z]{10}$/.test(String(bvid))) {
          console.log('[Cache] 无有效 bvid，跳过缓存', song.name);
          return;
        }

        console.log('[Cache] 播完，开始缓存', song.name, bvid);
        cacheCurrentSong(bvid, song.name, song.artist, song.cid);
      } catch (e) {
        console.warn('[Cache] ended 处理失败', e);
      }
    });

    console.log('[Cache] ended 监听已挂载');
  }

  attachEndedListener();
  setTimeout(attachEndedListener, 3000);
  setTimeout(attachEndedListener, 8000);

  /* ---------------------------------------------------------------- 缓存管理 UI */

  /** 格式化字节 */
  function fmtBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
    return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  }
  window.fmtCacheBytes = fmtBytes;

  /** 打开缓存管理面板 */
  window.openCacheManager = function () {
    var old = document.getElementById('cache-mgr');
    if (old) old.parentNode.removeChild(old);

    var d = document.createElement('div');
    d.id = 'cache-mgr';
    d.className = 'cache-mgr-mask';
    d.innerHTML =
      '<div class="cache-mgr-card">' +
        '<div class="cache-mgr-head">' +
          '<div class="cache-mgr-title">音频缓存</div>' +
          '<button type="button" class="cache-mgr-close" onclick="closeCacheManager()">×</button>' +
        '</div>' +
        '<div class="cache-mgr-body" id="cache-mgr-body">载入中…</div>' +
        '<div class="cache-mgr-foot">' +
          '<button type="button" class="cache-btn ghost" onclick="openCacheFolder()">打开文件夹</button>' +
          '<button type="button" class="cache-btn danger" onclick="clearAllCache()">清空缓存</button>' +
          '<button type="button" class="cache-btn" onclick="closeCacheManager()">关闭</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(d);

    d.addEventListener('click', function (e) {
      if (e.target === d) closeCacheManager();
    });

    renderCacheManager();
  };

  window.closeCacheManager = function () {
    var d = document.getElementById('cache-mgr');
    if (d && d.parentNode) d.parentNode.removeChild(d);
  };

  function renderCacheManager() {
    var body = document.getElementById('cache-mgr-body');
    if (!body) return;

    fetch('/api/cache/list')
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j || !j.ok) { body.innerHTML = '<div class="cache-empty">读取失败</div>'; return; }

        var items = j.items || [];
        var head = '<div class="cache-summary">' +
          '<b>' + items.length + '</b> 首 · 共 <b>' + fmtBytes(j.bytes) + '</b>' +
          '<div class="cache-dir">' + (j.dir || '') + '</div>' +
          '</div>';

        if (!items.length) {
          body.innerHTML = head + '<div class="cache-empty">还没有缓存<br>' +
            '<span>完整播放一首歌后会自动缓存</span></div>';
          return;
        }

        var rows = items.map(function (it) {
          return '<div class="cache-row" data-bvid="' + it.bvid + '">' +
            '<div class="cache-row-main">' +
              '<div class="cache-row-name">' + (it.name || it.bvid) + '</div>' +
              '<div class="cache-row-meta">' + (it.artist || '') +
                ' · ' + fmtBytes(it.size) + '</div>' +
            '</div>' +
            '<button type="button" class="cache-row-del" onclick="removeCacheItem(\'' + it.bvid + '\')" title="删除">×</button>' +
            '</div>';
        }).join('');

        body.innerHTML = head + '<div class="cache-list">' + rows + '</div>';
      })
      .catch(function () {
        body.innerHTML = '<div class="cache-empty">网络错误</div>';
      });
  }

  window.removeCacheItem = function (bvid) {
    fetch('/api/cache/remove', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bvid: bvid })
    })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j && j.ok) {
          if (typeof showToast === 'function') showToast('已删除');
          renderCacheManager();
        }
      });
  };

  window.clearAllCache = function () {
    var doClear = function () {
      fetch('/api/cache/clear', { method: 'POST' })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (j && j.ok) {
            if (typeof showToast === 'function') {
              showToast('已清空 ' + j.removed + ' 首，释放 ' + fmtBytes(j.freed));
            }
            renderCacheManager();
          }
        });
    };

    if (typeof askConfirm === 'function') {
      askConfirm('清空缓存', '所有已缓存的音频文件会被删除。\n下次播放这些歌会重新走网络。', '清空')
        .then(function (ok) { if (ok) doClear(); });
    } else {
      doClear();
    }
  };

  window.openCacheFolder = function () {
    fetch('/api/cache/open-folder')
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j || !j.ok) {
          if (typeof showToast === 'function') showToast('打开失败');
        }
      })
      .catch(function () {
        if (typeof showToast === 'function') showToast('打开失败');
      });
  };

})();
