const { app, BrowserWindow, ipcMain, dialog, net, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const { pathToFileURL } = require('url');
const mm = require('music-metadata');
const cast = require('./cast');
const integ = require('./integrations');
const { autoUpdater } = require('electron-updater');

const AUDIO = /\.(mp3|flac|m4a|aac|ogg|oga|opus|wav|wma|aiff?)$/i;
const DIRIMG = /^(cover|folder|front|albumart|album)\.(jpe?g|png|webp)$/i;
const stateFile = () => path.join(app.getPath('userData'), 'window.json');

if (!app.requestSingleInstanceLock()) app.quit();
app.setAppUserModelId('net.notelkz.tracklight');

const IS_MAC = process.platform === 'darwin';
// Windows and the Linux AppImage update themselves; the Mac app and the .deb link to the download instead.
const MANUAL_UPD = IS_MAC || (process.platform === 'linux' && !process.env.APPIMAGE);
let win;
function createWindow() {
  let st = {};
  try { st = JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch {}
  win = new BrowserWindow({
    width: st.width || 1400, height: st.height || 880, x: st.x, y: st.y,
    // Small sizes are allowed: the window turns into a mini player as it shrinks.
    minWidth: 280, minHeight: 150, backgroundColor: '#000000', show: false,
    title: 'Tracklight', icon: path.join(__dirname, 'build', 'icon.png'),
    ...(IS_MAC
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 11 } }
      : { titleBarStyle: 'hidden', titleBarOverlay: { color: '#000000', symbolColor: '#b3b3b3', height: 36 } }),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false, nodeIntegration: false }
  });
  if (st.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'app', 'index.html'));
  // Links to other sites open in the normal browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url); } });
  win.on('close', () => {
    try { fs.writeFileSync(stateFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); } catch {}
  });
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(() => { Menu.setApplicationMenu(null); createWindow(); setupUpdates(); });
cast.init((ch, data) => { if (win && !win.isDestroyed()) win.webContents.send(ch, data); });
app.on('before-quit', () => { cast.stop().catch(() => {}); integ.dcStop().catch(() => {}); });

/* Speakers on the network */
ipcMain.handle('cast-discover', () => cast.discover());
/* Spotify, Discord, Last.fm */
for (const n of ['spLogin', 'spLogout', 'spStatus', 'spPlaylists', 'spPlaylist', 'spEmbed', 'dcConfig', 'dcSet', 'lfStart', 'lfFinish', 'lfLogout', 'lfStatus', 'lfNow', 'lfScrobble'])
  ipcMain.handle('integ-' + n, (_e, ...a) => integ[n](...a));
ipcMain.handle('cast-select', (_e, id) => cast.select(id));
ipcMain.handle('cast-load', (_e, m) => cast.load(m));
ipcMain.handle('cast-play', () => cast.play());
ipcMain.handle('cast-pause', () => cast.pause());
ipcMain.handle('cast-seek', (_e, t) => cast.seek(t));
ipcMain.handle('cast-volume', (_e, v) => cast.volume(v));
ipcMain.handle('cast-stop', () => cast.stop());
app.on('window-all-closed', () => app.quit());
app.on('activate', () => { if (!win || win.isDestroyed()) createWindow(); else win.show(); });

/* Pick a music folder */
ipcMain.handle('pick-folder', async () => {
  if (process.env.TL_TEST_FOLDER) return process.env.TL_TEST_FOLDER;
  const r = await dialog.showOpenDialog(win, { title: 'Choose your music folder', properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});

/* Check a typed folder or network path, e.g. \\NAS\Music */
ipcMain.handle('check-folder', async (_e, p) => {
  p = String(p || '').trim().replace(/^["']|["']$/g, '');
  if (process.platform === 'win32' && p.startsWith('//')) p = p.replace(/\//g, '\\');
  if (!p) throw new Error('Type a folder or network path');
  try {
    const st = await fsp.stat(p);
    if (!st.isDirectory()) throw Object.assign(new Error(), { code: 'ENOTDIR' });
    await fsp.readdir(p);
    return path.resolve(p);
  } catch (e) {
    const c = e.code;
    throw new Error(c === 'ENOENT' ? `Can't find ${p}. Check the spelling, and that the share name is right.`
      : c === 'ENOTDIR' ? `${p} is a file, not a folder.`
      : c === 'EACCES' || c === 'EPERM' || c === 'UNKNOWN' ? (process.platform === 'win32' ? `Windows wouldn't let Tracklight read ${p}. Open it once in File Explorer, sign in and tick "Remember my credentials", then try again.`
        : IS_MAC ? `macOS wouldn't let Tracklight read ${p}. Connect to the share in Finder first, and if asked, allow Tracklight to access the folder in System Settings → Privacy & Security.`
        : `You don't have permission to read ${p}. Check the share is mounted and your user can open it.`)
      : `Can't reach ${p} right now (${c || e.message}). Check the NAS is on and connected to the network.`);
  }
});

/* List audio files and cover images under a folder */
ipcMain.handle('walk', async (_e, root) => {
  const out = [];
  async function walk(dir, rel) {
    let items;
    try { items = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const d of items) {
      if (d.name.startsWith('.') || d.name === '$RECYCLE.BIN' || d.name === 'System Volume Information' || d.name === '@eaDir') continue;
      const abs = path.join(dir, d.name), r = rel ? rel + '/' + d.name : d.name;
      if (d.isDirectory()) await walk(abs, r);
      else if (AUDIO.test(d.name) || DIRIMG.test(d.name)) {
        try { const s = await fsp.stat(abs); out.push({ rel: r, abs, url: pathToFileURL(abs).href, size: s.size, mtime: Math.round(s.mtimeMs) }); } catch {}
      }
    }
  }
  await fsp.access(root);
  await walk(root, '');
  return out;
});

/* Read tags, duration and embedded artwork */
ipcMain.handle('meta', async (_e, abs) => {
  const m = await mm.parseFile(abs, { duration: false, skipPostHeaders: true });
  const c = m.common, pic = c.picture && c.picture[0];
  return {
    title: c.title || '', artist: c.artist || '', albumArtist: c.albumartist || '', album: c.album || '',
    year: c.year || '', track: (c.track && c.track.no) || 0, disc: (c.disk && c.disk.no) || 1,
    genre: (c.genre && c.genre[0]) || '', duration: m.format.duration || 0,
    picture: pic ? { format: pic.format, data: new Uint8Array(pic.data) } : null
  };
});

ipcMain.handle('read-file', async (_e, abs) => new Uint8Array(await fsp.readFile(abs)));

/* Lidarr requests go through the app, so there are no browser network limits */
ipcMain.handle('http', async (_e, url, opt) => {
  if (!/^https?:\/\//i.test(url)) throw new Error('Lidarr address must start with http:// or https://');
  const r = await net.fetch(url, { method: opt.method || 'GET', headers: opt.headers || {}, body: opt.body });
  return { ok: r.ok, status: r.status, text: await r.text() };
});

/* ---------- Online artwork: MusicBrainz + Cover Art Archive, then Deezer ---------- */
const ART = {
  mb: process.env.TL_MB || 'https://musicbrainz.org',
  caa: process.env.TL_CAA || 'https://coverartarchive.org',
  dz: process.env.TL_DZ || 'https://api.deezer.com'
};
const UA = `Tracklight/${app.getVersion()} (personal desktop music player)`;
const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/\(.*?\)|\[.*?\]/g, '').replace(/[^a-z0-9]+/g, '');
const lucene = s => String(s).replace(/([+\-!(){}\[\]^"~*?:\\\/]|&&|\|\|)/g, '\\$1');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let mbChain = Promise.resolve();
function mbJson(url) { // MusicBrainz allows about one request a second
  const p = mbChain.then(async () => {
    const r = await net.fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    await sleep(1100);
    return r.ok ? r.json() : null;
  });
  mbChain = p.catch(() => {});
  return p;
}
async function getJson(url) { const r = await net.fetch(url, { headers: { 'User-Agent': UA } }); return r.ok ? r.json() : null; }
async function getImage(url) {
  if (!url) return null;
  try {
    const r = await net.fetch(url, { headers: { 'User-Agent': UA } });
    if (!r.ok || !/^image\//.test(r.headers.get('content-type') || '')) return null;
    const b = new Uint8Array(await r.arrayBuffer());
    return b.length > 1500 ? b : null;
  } catch { return null; }
}
ipcMain.handle('album-art', async (_e, artist, album) => {
  const va = !artist || /^various artists$/i.test(artist);
  try {
    const q = `releasegroup:"${lucene(album)}"` + (va ? '' : ` AND artist:"${lucene(artist)}"`);
    const j = await mbJson(`${ART.mb}/ws/2/release-group/?query=${encodeURIComponent(q)}&fmt=json&limit=5`);
    const groups = ((j && j['release-groups']) || []).filter(g => g.score >= 85 && norm(g.title) === norm(album)).slice(0, 3);
    for (const g of groups) { const img = await getImage(`${ART.caa}/release-group/${g.id}/front-500`); if (img) return img; }
  } catch {}
  try {
    const j = await getJson(`${ART.dz}/search/album?q=${encodeURIComponent(va ? `album:"${album}"` : `artist:"${artist}" album:"${album}"`)}`);
    const list = (j && j.data) || [];
    const hit = list.find(d => norm(d.title) === norm(album) && (va || norm(d.artist && d.artist.name) === norm(artist))) || list.find(d => norm(d.title) === norm(album));
    if (hit) return await getImage(hit.cover_xl || hit.cover_big);
  } catch {}
  return null;
});
ipcMain.handle('artist-art', async (_e, name) => {
  try {
    const j = await getJson(`${ART.dz}/search/artist?q=${encodeURIComponent(name)}`);
    const hit = ((j && j.data) || []).find(d => norm(d.name) === norm(name));
    const url = hit && (hit.picture_xl || hit.picture_big);
    if (url && !/\/artist\/\//.test(url)) return await getImage(url); // empty path = Deezer placeholder
  } catch {}
  return null;
});
// Artist photo address for download-service results that come without one (SoulSync sends none)
const picCache = new Map();
ipcMain.handle('artist-pic', async (_e, name) => {
  const k = norm(String(name || ''));
  if (!k) return '';
  if (picCache.has(k)) return picCache.get(k);
  let url = '';
  try {
    const j = await getJson(`${ART.dz}/search/artist?q=${encodeURIComponent(name)}`);
    const hit = ((j && j.data) || []).find(d => norm(d.name) === k);
    const u = hit && (hit.picture_xl || hit.picture_big);
    if (u && !/\/artist\/\//.test(u) && /^https?:\/\//.test(u)) url = u;
  } catch { return ''; } // don't cache a failed lookup
  picCache.set(k, url);
  return url;
});
ipcMain.handle('pick-image', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose an image', properties: ['openFile'], filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'] }] });
  return r.canceled ? null : new Uint8Array(await fsp.readFile(r.filePaths[0]));
});

/* ---------- Updates from GitHub releases (elkz/Tracklight) ---------- */
let upd = { state: 'idle' };
function updSend(state, extra) { upd = { state, ...extra }; if (win && !win.isDestroyed()) win.webContents.send('update-status', upd); }
function setupUpdates() {
  if (!app.isPackaged) return;
  // macOS only installs updates for apps signed with a paid Apple certificate, so the Mac
  // build checks for new versions and links to the download instead.
  autoUpdater.autoDownload = !MANUAL_UPD;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => updSend('checking'));
  autoUpdater.on('update-available', i => updSend(MANUAL_UPD ? 'manual' : 'downloading', { version: i.version, percent: 0 }));
  autoUpdater.on('update-not-available', () => updSend('current'));
  autoUpdater.on('download-progress', p => updSend('downloading', { version: upd.version, percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', i => updSend('ready', { version: i.version }));
  autoUpdater.on('error', e => updSend('error', { message: String((e && e.message) || e).split('\n')[0] }));
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, 4000);
  setInterval(check, 4 * 3600 * 1000);
}
ipcMain.handle('app-version', () => app.getVersion());
ipcMain.handle('update-get', () => upd);
ipcMain.handle('update-check', async () => { if (!app.isPackaged) return updSend('error', { message: 'Updates only work in the installed app' }); await autoUpdater.checkForUpdates().catch(() => {}); });
ipcMain.handle('update-install', () => { if (MANUAL_UPD) return shell.openExternal('https://github.com/elkz/Tracklight/releases/latest'); setImmediate(() => { cast.stop().catch(() => {}); autoUpdater.quitAndInstall(true, true); }); });

/* ---------- Song search (Deezer) and album tracklists (MusicBrainz) for "Get new music" ---------- */
ipcMain.handle('dz-tracks', async (_e, q) => {
  const j = await getJson(`${ART.dz}/search/track?q=${encodeURIComponent(q)}&limit=25`);
  return ((j && j.data) || []).map(t => ({ title: t.title, artist: t.artist && t.artist.name, album: t.album && t.album.title, cover: t.album && (t.album.cover_medium || t.album.cover), duration: t.duration || 0 }));
});
ipcMain.handle('mb-tracks', async (_e, rgid) => {
  if (!/^[0-9a-f-]{36}$/i.test(rgid)) return [];
  const j = await mbJson(`${ART.mb}/ws/2/release?release-group=${rgid}&inc=recordings+media&fmt=json&limit=25`);
  const rels = ((j && j.releases) || []).filter(r => (r.media || []).some(m => (m.tracks || []).length));
  const rel = rels.find(r => r.status === 'Official' && /GB|XE|XW|US/.test(r.country || '')) || rels.find(r => r.status === 'Official') || rels[0];
  if (!rel) return [];
  return rel.media.flatMap((m, mi) => (m.tracks || []).map(t => ({ disc: m.position || mi + 1, no: t.position || 0, title: t.title, length: Math.round((t.length || 0) / 1000) })));
});

/* ---------- Watch music folders for changes ---------- */
const watchers = new Map();
let watchT = null, pollT = null;
function libChanged() { clearTimeout(watchT); watchT = setTimeout(() => { if (win && !win.isDestroyed()) win.webContents.send('folders-changed'); }, 5000); }
ipcMain.handle('watch-folders', (_e, paths) => {
  for (const [p, w] of watchers) { try { w.close(); } catch {} watchers.delete(p); }
  clearInterval(pollT); pollT = null;
  let failed = 0;
  for (const p of paths || []) {
    try {
      const w = fs.watch(p, { recursive: true, persistent: false }, (_ev, name) => { if (!name || AUDIO.test(name) || DIRIMG.test(name) || !path.extname(String(name))) libChanged(); });
      w.on('error', () => { try { w.close(); } catch {} watchers.delete(p); failed++; if (!pollT) pollT = setInterval(libChanged, 15 * 60 * 1000); });
      watchers.set(p, w);
    } catch { failed++; }
  }
  // Some network shares can't report changes: check those every 15 minutes instead
  if (failed && !pollT) pollT = setInterval(libChanged, 15 * 60 * 1000);
  return { watching: watchers.size, polling: !!failed };
});

/* ---------- Drive space for the folders in Settings ---------- */
ipcMain.handle('folder-stats', async (_e, paths) => Promise.all((paths || []).map(async p => {
  try { const s = await fsp.statfs(p); return { path: p, free: s.bavail * s.bsize, total: s.blocks * s.bsize }; }
  catch { return { path: p, error: true }; }
})));

/* ---------- MusicBrainz: an artist's releases, and the release group of a release ---------- */
ipcMain.handle('mb-groups', async (_e, mbid) => {
  if (!/^[0-9a-f-]{36}$/i.test(mbid)) return [];
  const out = [];
  for (let offset = 0; offset < 500; offset += 100) {
    const j = await mbJson(`${ART.mb}/ws/2/release-group?artist=${mbid}&limit=100&offset=${offset}&fmt=json`);
    const rg = (j && j['release-groups']) || [];
    for (const g of rg) out.push({ id: g.id, title: g.title, type: g['primary-type'] || 'Other', secondary: g['secondary-types'] || [], date: g['first-release-date'] || '' });
    if (!j || out.length >= (j['release-group-count'] || 0) || !rg.length) break;
  }
  return out.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
});
ipcMain.handle('mb-rg-of', async (_e, mbid) => {
  if (!/^[0-9a-f-]{36}$/i.test(mbid)) return null;
  const j = await mbJson(`${ART.mb}/ws/2/release/${mbid}?inc=release-groups&fmt=json`);
  return (j && j['release-group'] && j['release-group'].id) || null;
});

/* Match the window's title bar to the skin */
ipcMain.handle('title-bar', (_e, color, symbol) => {
  if (!win || win.isDestroyed() || !/^#[0-9a-f]{6}$/i.test(color) || !/^#[0-9a-f]{6}$/i.test(symbol)) return;
  try { win.setBackgroundColor(color); if (!IS_MAC) win.setTitleBarOverlay({ color, symbolColor: symbol, height: 36 }); } catch {}
});
