/* ==========================================================================
   歌单导入
   --------------------------------------------------------------------------
   支持三种来源：

     1. 歌单链接
        · 网易云：https://music.163.com/playlist?id=123456
        · QQ音乐：https://y.qq.com/n/ryqq/playlist/123456
        只读「公开歌单」，不需要用户登录。

     2. 粘贴歌曲文本
        每行「歌名 - 歌手」或「歌手 - 歌名」，也接受只有歌名。

     3. 扫描本地音乐文件夹
        读 mp3/flac/m4a 的标签（歌名 + 歌手）。
        QQ音乐/网易云下载的歌都在本地文件夹里，扫一遍就行。

   导入流程：
       解析出 [ {name, artist} ] → 逐首搜 B站 音源 → 存成本地歌单
       每首歌会带上匹配到的 bvid，所以点开就能直接播。

   注意：
     · 搜音源是逐首进行的，几十首的歌单需要一点时间
     · 用并发控制（同时 3 个），避免触发 B站 风控
     · 匹配失败的歌也会存进去（bvid 为空），播放时再找
   ========================================================================== */

const fs = require('fs');
const path = require('path');

/* ---------------------------------------------------------------- 解析链接 */

/**
 * 从各种歌单链接里提取 { provider, id }
 * 解析失败返回 null。
 */
function parsePlaylistUrl(input) {
  const s = String(input || '').trim();
  if (!s) return null;

  /* 网易云：music.163.com/playlist?id=xxx 或 /#/playlist?id=xxx */
  let m = /music\.163\.com.*?[?&#]id=(\d+)/i.exec(s);
  if (m) return { provider: 'netease', id: m[1] };

  /* 网易云短链：163cn.tv/xxx（需要跟随跳转，先标记） */
  if (/163cn\.tv\//i.test(s)) return { provider: 'netease-short', id: s };

  /* QQ音乐：y.qq.com/n/ryqq/playlist/123456 */
  m = /y\.qq\.com.*?playlist\/(\d+)/i.exec(s);
  if (m) return { provider: 'qq', id: m[1] };
  /* QQ音乐旧版：y.qq.com/n/yqq/playlist/123456.html */
  m = /y\.qq\.com.*?\/playlist\/(\d+)/i.exec(s);
  if (m) return { provider: 'qq', id: m[1] };

  /* 酷狗：kugou.com/yy/special/single/123456.html */
  m = /kugou\.com.*?single\/(\d+)/i.exec(s);
  if (m) return { provider: 'kugou', id: m[1] };

  /* B站 收藏夹：space.bilibili.com/xxx/favlist?fid=xxx */
  m = /space\.bilibili\.com.*?fid=(\d+)/i.exec(s);
  if (m) return { provider: 'bili-fav', id: m[1] };

  return null;
}

/* ---------------------------------------------------------------- 文本解析 */

/**
 * 解析粘贴的歌曲文本。
 * 支持格式：
 *   歌名 - 歌手
 *   歌手 - 歌名      （无法自动判断，按第一个「-」切分，歌手在前时也能搜到）
 *   歌名             （只有歌名）
 *   1. 歌名 - 歌手   （带序号）
 *
 * 返回 [ { name, artist } ]
 */
function parseSongText(text) {
  const lines = String(text || '').split(/\r?\n/);
  const out = [];

  for (let raw of lines) {
    let line = String(raw || '').trim();
    if (!line) continue;

    /* 先去掉时间戳 —— 必须在序号之前，
       否则 [00:00] 会被序号正则吃掉一部分。
       支持 [00:00] / [00:00.00] / 多个连在一起。 */
    line = line.replace(/^(?:\[\d{1,2}:\d{2}(?:[.:]\d+)?\]\s*)+/, '').trim();
    if (!line) continue;

    /* 再去掉行首序号：1. 1、 (1) 1) */
    line = line.replace(/^\s*[\(\[]?\d+[\)\].、:：\s-]+\s*/, '').trim();
    if (!line) continue;

    /* 跳过明显的标题行 */
    if (/^(歌单|playlist|曲目|歌曲列表|共\s*\d+\s*首)/i.test(line)) continue;

    /* 用 - – — 分隔 */
    const parts = line.split(/\s*[-–—]\s*/).filter(Boolean);

    if (parts.length >= 2) {
      /* 默认「歌名 - 歌手」。
         如果第一段像歌手（含「乐队」「组合」「合唱」等），也当歌手处理。 */
      const a = parts[0].trim();
      const b = parts.slice(1).join(' - ').trim();
      out.push({ name: a, artist: b });
    } else {
      out.push({ name: line, artist: '' });
    }
  }

  /* 去重（同名同歌手只留一个） */
  const seen = new Set();
  return out.filter(x => {
    const k = (x.name || '').toLowerCase() + '|' + (x.artist || '').toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return x.name;
  });
}

/* ---------------------------------------------------------------- 本地扫描 */

const AUDIO_EXT = new Set(['.mp3', '.flac', '.m4a', '.aac', '.wav', '.ogg', '.wma']);

/**
 * 扫描文件夹里的音频文件，从文件名推断歌名和歌手。
 *
 * 文件名通常是：
 *   歌手 - 歌名.mp3
 *   歌名 - 歌手.mp3
 *   01. 歌名.mp3
 *
 * 这里不做 ID3 解析（要额外依赖），只用文件名 —— 主流下载器的命名都规整。
 */
function scanLocalFolder(dir, maxDepth) {
  maxDepth = maxDepth == null ? 4 : maxDepth;
  const out = [];

  function walk(d, depth) {
    if (depth > maxDepth) return;
    let entries = [];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch (e) {
      return;
    }
    for (const ent of entries) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) {
        if (/^(\.|node_modules|System Volume Information)/i.test(ent.name)) continue;
        walk(full, depth + 1);
        continue;
      }
      const ext = path.extname(ent.name).toLowerCase();
      if (!AUDIO_EXT.has(ext)) continue;

      const base = path.basename(ent.name, ext);
      /* 去掉序号前缀 */
      let name = base.replace(/^\s*\d{1,3}[\s.\-_、]+/, '').trim();
      if (!name) continue;

      const parts = name.split(/\s*[-–—]\s*/).filter(Boolean);
      if (parts.length >= 2) {
        out.push({ name: parts[0].trim(), artist: parts.slice(1).join(' - ').trim() });
      } else {
        out.push({ name: name, artist: '' });
      }
    }
  }

  walk(dir, 0);

  /* 去重 */
  const seen = new Set();
  return out.filter(x => {
    const k = (x.name || '').toLowerCase() + '|' + (x.artist || '').toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return x.name;
  });
}

/* ---------------------------------------------------------------- 网易云 */

/**
 * 读网易云公开歌单的歌曲列表。
 *
 * 用公开接口，不需要登录。
 * 接口可能变动，失败时返回 null 让调用方降级。
 */
async function fetchNeteasePlaylist(playlistId) {
  const url = 'https://music.163.com/api/v6/playlist/detail?id=' + encodeURIComponent(playlistId) +
    '&n=1000&s=0';

  const resp = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0.0.0 Safari/537.36',
      'Referer': 'https://music.163.com/',
      'Cookie': 'NMTID=00Oxxxxx; appver=2.0.2',
    },
  });

  if (!resp.ok) throw new Error('NETEASE_HTTP_' + resp.status);
  const j = await resp.json();

  if (!j || j.code !== 200 || !j.playlist) {
    throw new Error('NETEASE_BAD_RESPONSE');
  }

  const pl = j.playlist;
  let tracks = Array.isArray(pl.tracks) ? pl.tracks : [];
  const trackIds = Array.isArray(pl.trackIds) ? pl.trackIds : [];

  /* 网易云这个接口为了性能，tracks 只返回前 10 首完整数据，
     完整列表在 trackIds 里（94 个 id）。
     如果两者数量对不上，用 trackIds 逐个补查。 */
  if (trackIds.length > tracks.length) {
    const have = new Set(tracks.map(t => String(t.id)));
    const missing = trackIds
      .map(x => String(x && x.id ? x.id : x))
      .filter(id => id && !have.has(id));

    /* 分批查详情，每批 500 个 id（网易云单次上限） */
    const BATCH = 500;
    for (let i = 0; i < missing.length; i += BATCH) {
      const chunk = missing.slice(i, i + BATCH);
      try {
        /* 注意：ids 参数必须是 JSON 数组格式 [1,2,3]，
           不能把方括号编码掉，否则接口返回 code=400。 */
        const detailUrl = 'https://music.163.com/api/song/detail?ids=[' +
          chunk.map(String).join(',') + ']';
        const dResp = await fetch(detailUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0.0.0 Safari/537.36',
            'Referer': 'https://music.163.com/',
          },
        });
        if (dResp.ok) {
          const dj = await dResp.json();
          const songs = Array.isArray(dj.songs) ? dj.songs : [];
          tracks = tracks.concat(songs);
        }
      } catch (e) {
        console.warn('[Import] 补查详情失败', e.message);
      }
    }
  }

  return {
    name: pl.name || '导入的歌单',
    cover: pl.coverImgUrl || '',
    songs: tracks.map(t => ({
      name: t.name || '',
      artist: (Array.isArray(t.ar) ? t.ar.map(a => a.name).join(' / ')
        : (Array.isArray(t.artists) ? t.artists.map(a => a.name).join(' / ') : '')),
    })).filter(x => x.name),
  };
}

/* ---------------------------------------------------------------- 导出 */

module.exports = {
  parsePlaylistUrl,
  parseSongText,
  scanLocalFolder,
  fetchNeteasePlaylist,
  AUDIO_EXT,
};
