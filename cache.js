/* ==========================================================================
   音频缓存
   --------------------------------------------------------------------------
   目的：
     同一首歌反复听，每次都走网络重新取流非常浪费带宽。
     这里把「完整播完一遍」的歌曲存到本地，下次直接从磁盘播放。

   关键设计（和用户确认过）：

     1. 缓存文件用 **bvid** 命名：`<bvid>.m4a`
        —— bvid 就是「同一首歌 + 同一音源」的唯一标识。
        同一首歌的不同音源 bvid 不同，缓存文件也不同，绝不会播错版本。

     2. 只有 **完整播完** 才缓存（监听 audio 的 ended 事件）
        试听、中途切歌都不缓存。

     3. 缓存目录和下载目录分开：
        缓存 → <userData>/cache-audio/
        下载 → 用户音乐文件夹

     4. 播放时优先用缓存：
        有缓存 → mineradio-local:// 播放，不走网络
        无缓存 → 走网络，正常播放

   对外接口：
     ensureDir()                         初始化
     cachePath(bvid)                     取缓存文件路径
     has(bvid)                           是否已缓存
     stat(bvid)                          缓存文件信息
     save(bvid, url, headers)            下载并存入缓存
     remove(bvid)                        删除单个
     clearAll()                          清空所有缓存
     totalSize()                         总占用字节
     list()                              列出所有缓存
   ========================================================================== */

const fs = require('fs');
const path = require('path');
const os = require('os');

let CACHE_DIR = '';
let INDEX_PATH = '';
/* 索引：bvid → { bvid, name, artist, size, savedAt } */
let INDEX = {};

/* ---------------------------------------------------------------- 初始化 */
function init(userDataDir) {
  const base = userDataDir || process.cwd();
  CACHE_DIR = path.join(base, 'cache-audio');
  INDEX_PATH = path.join(CACHE_DIR, 'index.json');
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  } catch (e) { /* 忽略 */ }
  readIndex();
  return CACHE_DIR;
}

function ensureDir() {
  if (!CACHE_DIR) init();
  try { fs.mkdirSync(CACHE_DIR, { recursive: true }); } catch (e) { /* 忽略 */ }
  return CACHE_DIR;
}

function readIndex() {
  try {
    const raw = fs.readFileSync(INDEX_PATH, 'utf8');
    const j = JSON.parse(raw);
    INDEX = (j && typeof j === 'object') ? j : {};
  } catch (e) {
    INDEX = {};
  }
  return INDEX;
}

function writeIndex() {
  try {
    ensureDir();
    fs.writeFileSync(INDEX_PATH, JSON.stringify(INDEX, null, 2), 'utf8');
  } catch (e) {
    console.warn('[Cache] 写索引失败', e.message);
  }
}

/* ---------------------------------------------------------------- 路径 */
function validBvid(bvid) {
  return /^BV[0-9A-Za-z]{10}$/.test(String(bvid || ''));
}

function cachePath(bvid) {
  if (!validBvid(bvid)) return '';
  ensureDir();
  return path.join(CACHE_DIR, String(bvid) + '.m4a');
}

/* ---------------------------------------------------------------- 查询 */
function has(bvid) {
  const p = cachePath(bvid);
  if (!p) return false;
  try { return fs.statSync(p).size > 0; } catch (e) { return false; }
}

function stat(bvid) {
  const p = cachePath(bvid);
  if (!p) return null;
  try {
    const s = fs.statSync(p);
    if (!s.size) return null;
    const meta = INDEX[String(bvid)] || {};
    return {
      bvid: String(bvid),
      path: p,
      size: s.size,
      name: meta.name || '',
      artist: meta.artist || '',
      savedAt: meta.savedAt || s.mtimeMs,
    };
  } catch (e) { return null; }
}

function list() {
  ensureDir();
  let files = [];
  try {
    files = fs.readdirSync(CACHE_DIR).filter(f => /\.m4a$/i.test(f));
  } catch (e) { return []; }

  return files.map(f => {
    const bvid = f.replace(/\.m4a$/i, '');
    const info = stat(bvid);
    return info || { bvid: bvid, path: path.join(CACHE_DIR, f), size: 0, name: '', artist: '' };
  }).filter(Boolean);
}

function totalSize() {
  return list().reduce((sum, x) => sum + (x.size || 0), 0);
}

/* ---------------------------------------------------------------- 写入 */
/**
 * 下载音频并存入缓存。
 *
 * @param {string} bvid     B站 视频 id（缓存文件名）
 * @param {string} url      音频直链
 * @param {object} opts     { headers, onProgress, shouldCancel, name, artist }
 * @returns {Promise<{bvid, path, size}>}
 */
async function save(bvid, url, opts) {
  opts = opts || {};
  if (!validBvid(bvid)) throw new Error('ILLEGAL_BVID');
  if (!url) throw new Error('NO_URL');

  ensureDir();
  const finalPath = cachePath(bvid);

  /* 已有就直接返回（避免重复下载） */
  if (has(bvid)) {
    const info = stat(bvid);
    if (info) return info;
  }

  const cancelled = () => {
    try { return typeof opts.shouldCancel === 'function' && opts.shouldCancel(); } catch (e) { return false; }
  };

  /* 先下到临时文件，成功后再改名（避免半截文件被当成有效缓存） */
  const tmpPath = finalPath + '.part';

  const ctl = new AbortController();
  const resp = await fetch(url, {
    headers: Object.assign({
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0.0.0 Safari/537.36',
    }, opts.headers || {}),
    signal: ctl.signal,
  });
  if (!resp.ok) throw new Error('CACHE_HTTP_' + resp.status);

  const total = Number(resp.headers.get('content-length') || 0);
  let received = 0;

  const ws = fs.createWriteStream(tmpPath);
  const reader = resp.body.getReader();
  let wasCancelled = false;

  try {
    while (true) {
      if (cancelled()) {
        wasCancelled = true;
        try { await reader.cancel(); } catch (e) { /* 忽略 */ }
        try { ctl.abort(); } catch (e) { /* 忽略 */ }
        break;
      }
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
      ws.write(Buffer.from(value));
      if (opts.onProgress) {
        try { opts.onProgress(received, total); } catch (e) { /* 忽略 */ }
      }
    }
  } finally {
    await new Promise(res => ws.end(res));
  }

  if (wasCancelled) {
    try { fs.unlinkSync(tmpPath); } catch (e) { /* 忽略 */ }
    const err = new Error('CANCELLED');
    err.code = 'CANCELLED';
    throw err;
  }

  /* 小于 10 KB 视为异常（可能是错误页） */
  let size = 0;
  try { size = fs.statSync(tmpPath).size; } catch (e) { size = 0; }
  if (size < 10 * 1024) {
    try { fs.unlinkSync(tmpPath); } catch (e) { /* 忽略 */ }
    throw new Error('CACHE_TOO_SMALL');
  }

  try {
    fs.renameSync(tmpPath, finalPath);
  } catch (e) {
    try { fs.unlinkSync(tmpPath); } catch (e2) { /* 忽略 */ }
    throw new Error('CACHE_RENAME_FAILED');
  }

  INDEX[String(bvid)] = {
    bvid: String(bvid),
    name: opts.name || '',
    artist: opts.artist || '',
    size: size,
    savedAt: Date.now(),
  };
  writeIndex();

  return { bvid: String(bvid), path: finalPath, size: size };
}

/* ---------------------------------------------------------------- 删除 */
function remove(bvid) {
  const p = cachePath(bvid);
  if (!p) return false;
  try {
    fs.unlinkSync(p);
    delete INDEX[String(bvid)];
    writeIndex();
    return true;
  } catch (e) { return false; }
}

function clearAll() {
  ensureDir();
  let removed = 0;
  let freed = 0;
  try {
    const files = fs.readdirSync(CACHE_DIR).filter(f => /\.m4a$/i.test(f));
    files.forEach(f => {
      const p = path.join(CACHE_DIR, f);
      try {
        freed += fs.statSync(p).size;
        fs.unlinkSync(p);
        removed++;
      } catch (e) { /* 忽略 */ }
    });
    /* 清掉残留的 .part */
    fs.readdirSync(CACHE_DIR).filter(f => /\.part$/i.test(f)).forEach(f => {
      try { fs.unlinkSync(path.join(CACHE_DIR, f)); } catch (e) { /* 忽略 */ }
    });
  } catch (e) { /* 忽略 */ }

  INDEX = {};
  writeIndex();
  return { removed, freed };
}

/* ---------------------------------------------------------------- 统计 */
function stats() {
  const items = list();
  return {
    dir: CACHE_DIR,
    count: items.length,
    bytes: items.reduce((s, x) => s + (x.size || 0), 0),
    items: items.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0)),
  };
}

module.exports = {
  init,
  ensureDir,
  cachePath,
  has,
  stat,
  list,
  totalSize,
  save,
  remove,
  clearAll,
  stats,
  validBvid,
};
