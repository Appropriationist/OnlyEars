/* ==========================================================================
   歌单导入（前端）
   --------------------------------------------------------------------------
   三种导入方式：
     1. 粘贴歌单链接（网易云公开歌单）
     2. 粘贴歌曲文本（每行一首）
     3. 扫描本地音乐文件夹

   流程：
     解析 → 预览（可编辑/删除）→ 匹配 B站 音源 → 保存为本地歌单
   ========================================================================== */

(function () {

  var STATE = {
    step: 'input',      /* input | preview | matching | done */
    name: '',
    songs: [],
    matched: [],
  };

  /* ---------------------------------------------------------------- 面板 */

  function ensurePanel() {
    var old = document.getElementById('import-panel');
    if (old) return old;

    var d = document.createElement('div');
    d.id = 'import-panel';
    d.className = 'import-mask';
    d.innerHTML =
      '<div class="import-card">' +
        '<div class="import-head">' +
          '<div class="import-title">导入歌单</div>' +
          '<button type="button" class="import-close" onclick="closeImportPanel()">×</button>' +
        '</div>' +
        '<div class="import-tabs">' +
          '<button type="button" class="import-tab on" data-imp-tab="url">歌单链接</button>' +
          '<button type="button" class="import-tab" data-imp-tab="text">粘贴文本</button>' +
          '<button type="button" class="import-tab" data-imp-tab="local">本地文件夹</button>' +
        '</div>' +
        '<div class="import-body" id="import-body"></div>' +
        '<div class="import-foot" id="import-foot"></div>' +
      '</div>';

    document.body.appendChild(d);

    d.addEventListener('click', function (e) {
      if (e.target === d) closeImportPanel();
    });

    d.querySelectorAll('[data-imp-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        d.querySelectorAll('[data-imp-tab]').forEach(function (b) { b.classList.remove('on'); });
        btn.classList.add('on');
        renderInputStep(btn.getAttribute('data-imp-tab'));
      });
    });

    return d;
  }

  window.openImportPanel = function () {
    ensurePanel().classList.add('show');
    renderInputStep('url');
  };

  window.closeImportPanel = function () {
    var d = document.getElementById('import-panel');
    if (d) d.classList.remove('show');
    STATE = { step: 'input', name: '', songs: [], matched: [] };
  };

  /* ---------------------------------------------------------------- 输入步骤 */

  function renderInputStep(kind) {
    var body = document.getElementById('import-body');
    var foot = document.getElementById('import-foot');
    if (!body) return;

    if (kind === 'url') {
      body.innerHTML =
        '<div class="import-hint">粘贴公开歌单的链接。目前支持网易云。</div>' +
        '<input id="import-url" class="import-input" type="text" ' +
          'placeholder="https://music.163.com/playlist?id=123456">' +
        '<div class="import-note">' +
          '· 歌单必须是「公开」的，私密歌单读不到<br>' +
          '· QQ音乐 / 酷狗 的歌单请用「粘贴文本」或「本地文件夹」' +
        '</div>';
      foot.innerHTML =
        '<button type="button" class="import-btn ghost" onclick="closeImportPanel()">取消</button>' +
        '<button type="button" class="import-btn" onclick="doImportFromUrl()">读取歌单</button>';
    } else if (kind === 'text') {
      body.innerHTML =
        '<div class="import-hint">每行一首，格式：歌名 - 歌手</div>' +
        '<textarea id="import-text" class="import-textarea" rows="10" ' +
          'placeholder="发如雪 - 周杰伦&#10;小半 - 陈粒&#10;长城 - Beyond"></textarea>' +
        '<div class="import-note">' +
          '· 只有歌名也行，匹配会稍慢<br>' +
          '· 自动去掉行首序号和时间戳' +
        '</div>';
      foot.innerHTML =
        '<button type="button" class="import-btn ghost" onclick="closeImportPanel()">取消</button>' +
        '<button type="button" class="import-btn" onclick="doImportFromText()">解析</button>';
    } else {
      body.innerHTML =
        '<div class="import-hint">扫描音乐文件夹（读文件名，不解析标签）</div>' +
        '<input id="import-dir" class="import-input" type="text" ' +
          'placeholder="例如：D:\\Music 或 C:\\Users\\你的名字\\Music\\QQMusic">' +
        '<div class="import-note">' +
          '· QQ音乐 / 网易云下载的歌都在各自的 Music 子文件夹里<br>' +
          '· 文件名要包含歌名（「歌手 - 歌名.mp3」这种最准）<br>' +
          '· 只扫 4 层目录，不会卡死' +
        '</div>';
      foot.innerHTML =
        '<button type="button" class="import-btn ghost" onclick="closeImportPanel()">取消</button>' +
        '<button type="button" class="import-btn" onclick="doImportFromFolder()">扫描</button>';
    }
  }

  /* ---------------------------------------------------------------- 请求 */

  function busy(text) {
    var body = document.getElementById('import-body');
    if (body) body.innerHTML = '<div class="import-loading">' + text + '</div>';
    var foot = document.getElementById('import-foot');
    if (foot) foot.innerHTML = '';
  }

  function fail(msg) {
    var body = document.getElementById('import-body');
    if (body) body.innerHTML = '<div class="import-error">' + esc(msg) + '</div>';
    var foot = document.getElementById('import-foot');
    if (foot) foot.innerHTML = '<button type="button" class="import-btn" onclick="openImportPanel()">重新开始</button>';
  }

  window.doImportFromUrl = async function () {
    var el = document.getElementById('import-url');
    var url = el ? el.value.trim() : '';
    if (!url) return fail('请粘贴歌单链接');

    busy('正在读取歌单…');
    try {
      var r = await fetch('/api/import/parse', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'url', url: url })
      }).then(x => x.json());

      if (!r || !r.ok) return fail((r && r.message) || '读取失败');

      STATE.name = r.name || '导入的歌单';
      STATE.songs = r.songs || [];
      renderPreview();
    } catch (e) {
      fail('网络错误：' + e.message);
    }
  };

  window.doImportFromText = async function () {
    var el = document.getElementById('import-text');
    var text = el ? el.value : '';
    if (!text.trim()) return fail('请粘贴歌曲列表');

    busy('正在解析…');
    try {
      var r = await fetch('/api/import/parse', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'text', text: text, name: '导入的歌单' })
      }).then(x => x.json());

      if (!r || !r.ok) return fail((r && r.message) || '解析失败');

      STATE.name = r.name || '导入的歌单';
      STATE.songs = r.songs || [];
      renderPreview();
    } catch (e) {
      fail('网络错误：' + e.message);
    }
  };

  window.doImportFromFolder = async function () {
    var el = document.getElementById('import-dir');
    var dir = el ? el.value.trim() : '';
    if (!dir) return fail('请填写文件夹路径');

    busy('正在扫描文件夹…');
    try {
      var r = await fetch('/api/import/scan', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dir: dir })
      }).then(x => x.json());

      if (!r || !r.ok) return fail((r && r.message) || '扫描失败');
      if (!r.count) return fail('这个文件夹里没找到音频文件');

      STATE.name = '本地音乐导入';
      STATE.songs = r.songs || [];
      renderPreview();
    } catch (e) {
      fail('网络错误：' + e.message);
    }
  };

  /* ---------------------------------------------------------------- 预览 */

  function renderPreview() {
    var body = document.getElementById('import-body');
    var foot = document.getElementById('import-foot');
    if (!body) return;

    var rows = STATE.songs.map(function (s, i) {
      return '<div class="import-row" data-idx="' + i + '">' +
        '<span class="import-row-idx">' + (i + 1) + '</span>' +
        '<span class="import-row-name">' + esc(s.name || '') + '</span>' +
        '<span class="import-row-artist">' + esc(s.artist || '') + '</span>' +
        '<button type="button" class="import-row-del" onclick="removeImportRow(' + i + ')">×</button>' +
        '</div>';
    }).join('');

    body.innerHTML =
      '<div class="import-preview-head">' +
        '<input id="import-name" class="import-name-input" type="text" value="' + escAttr(STATE.name) + '">' +
        '<span class="import-count">' + STATE.songs.length + ' 首</span>' +
      '</div>' +
      '<div class="import-rows">' + rows + '</div>';

    foot.innerHTML =
      '<button type="button" class="import-btn ghost" onclick="openImportPanel()">重新导入</button>' +
      '<button type="button" class="import-btn" onclick="doMatchAndSave()">匹配 B站 音源并保存</button>';
  }

  window.removeImportRow = function (idx) {
    STATE.songs.splice(idx, 1);
    if (!STATE.songs.length) return openImportPanel();
    renderPreview();
  };

  /* ---------------------------------------------------------------- 匹配并保存 */

  window.doMatchAndSave = async function () {
    var nameEl = document.getElementById('import-name');
    var name = nameEl ? nameEl.value.trim() : STATE.name;
    if (!name) name = '导入的歌单';

    busy('正在匹配 B站 音源…（' + STATE.songs.length + ' 首，可能需要一会儿）');

    try {
      var r = await fetch('/api/import/match', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ songs: STATE.songs })
      }).then(x => x.json());

      if (!r || !r.ok) return fail((r && r.message) || '匹配失败');

      STATE.matched = r.songs || [];

      /* 存成本地歌单 */
      var create = await fetch('/api/local-pl/create', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name, songs: STATE.matched })
      }).then(x => x.json());

      if (!create || !create.id) return fail('保存歌单失败');

      renderDone(r.matched, r.total, r.unresolved || 0, name, create.id);
    } catch (e) {
      fail('网络错误：' + e.message);
    }
  };

  function renderDone(matched, total, unresolved, name, playlistId) {
    var body = document.getElementById('import-body');
    var foot = document.getElementById('import-foot');
    if (!body) return;

    unresolved = unresolved || 0;
    var failed = Math.max(0, total - matched);
    var okAll = (failed === 0);

    var rows = '' +
      '<div class="import-stat-row">' +
        '<span class="import-stat-label">总计</span>' +
        '<span class="import-stat-value">' + total + ' 首</span>' +
      '</div>' +
      '<div class="import-stat-row ok">' +
        '<span class="import-stat-label">成功匹配</span>' +
        '<span class="import-stat-value">' + matched + ' 首</span>' +
      '</div>' +
      (failed > 0
        ? '<div class="import-stat-row fail">' +
            '<span class="import-stat-label">未匹配</span>' +
            '<span class="import-stat-value">' + failed + ' 首</span>' +
          '</div>'
        : '') +
      (unresolved > 0
        ? '<div class="import-stat-row warn">' +
            '<span class="import-stat-label">源冲突（播放时再找）</span>' +
            '<span class="import-stat-value">' + unresolved + ' 首</span>' +
          '</div>'
        : '');

    body.innerHTML =
      '<div class="import-done">' +
        '<div class="import-done-icon' + (okAll ? '' : ' warn') + '">' + (okAll ? '✓' : '!') + '</div>' +
        '<div class="import-done-title">已导入「' + esc(name) + '」</div>' +
        '<div class="import-stats">' + rows + '</div>' +
        (failed > 0
          ? '<div class="import-done-warn">未匹配的歌仍然在歌单里，播放时会再自动找一次音源</div>'
          : '') +
      '</div>';

    foot.innerHTML =
      '<button type="button" class="import-btn ghost" onclick="closeImportPanel()">关闭</button>' +
      '<button type="button" class="import-btn" onclick="openImportedPlaylist(\'' + playlistId + '\')">打开歌单</button>';
  }

  window.openImportedPlaylist = function (id) {
    closeImportPanel();
    /* 打开面板 → 切到我的歌单 → 进详情 */
    var panel = document.getElementById('playlist-panel');
    if (panel) panel.classList.add('show');
    if (typeof switchPlaylistTab === 'function') {
      switchPlaylistTab('playlists', { animate: false });
    }
    setTimeout(function () {
      if (typeof loadLocalPlaylists === 'function') loadLocalPlaylists();
      setTimeout(function () {
        if (typeof openLocalPlaylistDetail === 'function') openLocalPlaylistDetail(id);
      }, 600);
    }, 400);
  };

  /* ---------------------------------------------------------------- 工具 */

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function escAttr(s) {
    return esc(s).replace(/"/g, '&quot;');
  }

})();
