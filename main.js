const { app, BrowserWindow, ipcMain, dialog, net, shell, Menu, session, Tray, nativeImage } = require('electron');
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

if (!process.argv.includes('--self-test') && !app.requestSingleInstanceLock()) app.quit();
// Test switches (TL_*) only work when running from source, never in the installed app
const env = k => (app.isPackaged ? undefined : process.env[k]);
app.setAppUserModelId('net.notelkz.tracklight');

const IS_MAC = process.platform === 'darwin';
const SELF_TEST = process.argv.includes('--self-test');
// Windows and the Linux AppImage update themselves; the Mac app and the .deb link to the download instead.
const MANUAL_UPD = IS_MAC || (process.platform === 'linux' && !process.env.APPIMAGE);
const APP_URL = pathToFileURL(path.join(__dirname, 'app', 'index.html')).href;
const openWeb = url => { try { const u = new URL(url); if (u.protocol === 'https:' || u.protocol === 'http:') shell.openExternal(u.href); } catch {} };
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
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, spellcheck: false, backgroundThrottling: false }
  });
  if (st.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'app', 'index.html'));
  // The window only ever shows Tracklight's own page. Links to websites open in the normal browser.
  win.webContents.setWindowOpenHandler(({ url }) => { openWeb(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (url.split('#')[0] !== APP_URL) { e.preventDefault(); openWeb(url); } });
  win.webContents.on('will-redirect', (e, url) => { if (url.split('#')[0] !== APP_URL) e.preventDefault(); });
  win.webContents.on('will-attach-webview', e => e.preventDefault());
  win.on('close', e => {
    try { fs.writeFileSync(stateFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }), { mode: 0o600 }); } catch {}
    // "Keep playing in the tray": closing hides the window instead of quitting
    if (TRAY.close && !quitting) { e.preventDefault(); win.hide(); trayHint(); }
  });
  win.on('minimize', () => { if (TRAY.min) { win.hide(); trayHint(); } });
  win.on('show', () => setThumbar());
}

/* ---------- Tray and taskbar controls ----------
   The tray icon has the song and player controls; on Windows the taskbar preview gets Previous, Play/Pause and Next. */
let tray = null, quitting = false, hinted = false;
const TRAY = { min: false, close: false }, NP = { title: '', artist: '', playing: false, has: false };
const asset = n => nativeImage.createFromPath(path.join(__dirname, 'build', n));
const media = cmd => { if (win && !win.isDestroyed()) win.webContents.send('media-cmd', cmd); };
const showWin = () => { if (!win || win.isDestroyed()) return createWindow(); if (win.isMinimized()) win.restore(); win.show(); win.focus(); };
function trayMenu() {
  return Menu.buildFromTemplate([
    { label: NP.has ? `${NP.title}`.slice(0, 60) : 'Nothing playing', enabled: false },
    ...(NP.has && NP.artist ? [{ label: NP.artist.slice(0, 60), enabled: false }] : []),
    { type: 'separator' },
    { label: NP.playing ? 'Pause' : 'Play', click: () => media('toggle') },
    { label: 'Next', click: () => media('next'), enabled: NP.has },
    { label: 'Previous', click: () => media('prev'), enabled: NP.has },
    { type: 'separator' },
    { label: 'Show Tracklight', click: showWin },
    { label: 'Quit Tracklight', click: () => { quitting = true; app.quit(); } }
  ]);
}
function updateTray() {
  const want = TRAY.min || TRAY.close;
  if (want && !tray) {
    const img = asset('icon.png').resize({ width: IS_MAC ? 18 : 16, height: IS_MAC ? 18 : 16 });
    tray = new Tray(img);
    tray.on('click', () => { if (win && win.isVisible() && !win.isMinimized() && win.isFocused()) win.hide(); else showWin(); });
  } else if (!want && tray) { tray.destroy(); tray = null; return; }
  if (!tray) return;
  tray.setToolTip(NP.has ? `${NP.title} — ${NP.artist}`.slice(0, 120) : 'Tracklight');
  tray.setContextMenu(trayMenu());
}
function trayHint() {
  if (hinted || !tray || process.platform !== 'win32') return; hinted = true;
  try { tray.displayBalloon({ iconType: 'info', title: 'Tracklight is still playing', content: 'Click the Tracklight icon in the tray to bring it back.' }); } catch {}
}
function setThumbar() {
  if (process.platform !== 'win32' || !win || win.isDestroyed()) return;
  try {
    win.setThumbarButtons([
      { tooltip: 'Previous', icon: asset('tb-prev.png'), click: () => media('prev'), flags: NP.has ? [] : ['disabled'] },
      { tooltip: NP.playing ? 'Pause' : 'Play', icon: asset(NP.playing ? 'tb-pause.png' : 'tb-play.png'), click: () => media('toggle') },
      { tooltip: 'Next', icon: asset('tb-next.png'), click: () => media('next'), flags: NP.has ? [] : ['disabled'] }
    ]);
  } catch {}
}
ipcMain.on('np-state', (_e, d) => {
  d = d || {};
  Object.assign(NP, { title: String(d.title || '').slice(0, 200), artist: String(d.artist || '').slice(0, 200), playing: !!d.playing, has: !!d.title });
  updateTray(); setThumbar();
});
ipcMain.on('tray-config', (_e, d) => { TRAY.min = !!(d && d.min); TRAY.close = !!(d && d.close); updateTray(); });

app.on('second-instance', () => showWin());
app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  // Refuse camera, microphone, location, notifications and the like: Tracklight only needs to copy skin codes
  const allow = p => p === 'clipboard-sanitized-write';
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(allow(perm)));
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => allow(perm));
  createWindow();
  if (SELF_TEST) return selfTest();
  setupUpdates();
});
// Release check (--self-test): start, load the page, confirm it ran with no errors, then quit.
// The release workflow runs this on Windows, Mac and Linux before publishing anything.
function selfTest() {
  const errs = [];
  win.webContents.on('console-message', e => { if (e.level === 'error') errs.push(e.message); });
  win.webContents.on('render-process-gone', (_e, d) => { console.log('SELF-TEST FAIL renderer', d.reason); app.exit(1); });
  setTimeout(() => { console.log('SELF-TEST FAIL timeout'); app.exit(1); }, 60000);
  win.webContents.once('did-finish-load', () => setTimeout(async () => {
    let ok = false; try { ok = await win.webContents.executeJavaScript("!!document.querySelector('#main') && !!window.tracklight && typeof route === 'function'"); } catch {}
    // Scan a tiny generated song end to end, so a broken scanner can never ship again (1.7.0 found 0 songs)
    try {
      const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'tl-selftest-')), sub = path.join(dir, 'Self Test', 'Check');
      fs.mkdirSync(sub, { recursive: true });
      const n = 8000, h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + n * 2, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(8000, 24); h.writeUInt32LE(16000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(n * 2, 40);
      fs.writeFileSync(path.join(sub, '01 Tone.wav'), Buffer.concat([h, Buffer.alloc(n * 2)]));
      approve(dir);
      const r = await win.webContents.executeJavaScript(`selfTestScan(${JSON.stringify(dir)})`);
      console.log('SELF-TEST scan', r);
      if (!/^1\|/.test(r)) { ok = false; errs.push('scan found no songs: ' + r); }
      roots = roots.filter(x => !samePath(x, dir)); saveRoots(); fs.rmSync(dir, { recursive: true, force: true });
    } catch (e) { ok = false; errs.push('scan check: ' + e.message); }
    const real = errs.filter(m => !/Failed to load resource|ERR_/.test(m));
    console.log(ok && !real.length ? 'SELF-TEST OK' : 'SELF-TEST FAIL ' + JSON.stringify(real).slice(0, 2000));
    app.exit(ok && !real.length ? 0 : 1);
  }, 4000));
}
app.on('web-contents-created', (_e, wc) => { wc.on('will-attach-webview', e => e.preventDefault()); });
cast.init((ch, data) => { if (win && !win.isDestroyed()) win.webContents.send(ch, data); });
app.on('before-quit', () => { quitting = true; cast.stop().catch(() => {}); integ.dcStop().catch(() => {}); });

/* Speakers on the network */
ipcMain.handle('cast-discover', () => cast.discover());
/* Spotify, Discord, Last.fm */
/* Lidarr and SoulSync API keys: kept encrypted with Spotify and Last.fm, not in the settings file */
ipcMain.on('svc-keys-get', e => { e.returnValue = integ.svcKeys(); });
ipcMain.handle('svc-key-set', (_e, k, v) => integ.setSvcKey(k, v));
for (const n of ['spLogin', 'spLogout', 'spStatus', 'spPlaylists', 'spPlaylist', 'spEmbed', 'dcConfig', 'dcSet', 'lfStart', 'lfFinish', 'lfLogout', 'lfStatus', 'lfNow', 'lfScrobble', 'lbLogin', 'lbLogout', 'lbStatus', 'lbNow', 'lbScrobble'])
  ipcMain.handle('integ-' + n, (_e, ...a) => integ[n](...a));
ipcMain.handle('cast-select', (_e, id) => cast.select(id));
ipcMain.handle('cast-add', (_e, id) => cast.addSpeaker(String(id || '').slice(0, 260)));
ipcMain.handle('cast-remove', (_e, id) => cast.removeSpeaker(String(id || '').slice(0, 260)));
ipcMain.handle('cast-load', (_e, m) => { if (!m || !isMusicFile(m.abs)) throw new Error('Not a music file in your folders'); return cast.load(m); });
ipcMain.handle('cast-play', () => cast.play());
ipcMain.handle('cast-pause', () => cast.pause());
ipcMain.handle('cast-seek', (_e, t) => cast.seek(t));
ipcMain.handle('cast-volume', (_e, v) => cast.volume(v));
ipcMain.handle('cast-stop', () => cast.stop());
app.on('window-all-closed', () => app.quit());
app.on('activate', () => showWin());

/* ---------- Music folders ----------
   File access is limited to folders you chose (picker or typed path), and only to music and cover files in them. */
const rootsFile = () => path.join(app.getPath('userData'), 'roots.json');
let roots = null, bootstrap = false;
function loadRoots() {
  if (roots) return roots;
  try { roots = JSON.parse(fs.readFileSync(rootsFile(), 'utf8')).filter(x => typeof x === 'string'); }
  catch { roots = []; bootstrap = true; setTimeout(() => { bootstrap = false; }, 120000); } // first run after updating: adopt the folders the app already has
  return roots;
}
const samePath = (a, b) => process.platform === 'win32' || IS_MAC ? a.toLowerCase() === b.toLowerCase() : a === b;
function saveRoots() { try { fs.writeFileSync(rootsFile(), JSON.stringify(roots), { mode: 0o600 }); } catch {} }
function approve(p) { p = path.resolve(p); loadRoots(); if (!roots.some(r => samePath(r, p))) { roots.push(p); saveRoots(); } bootstrap = false; return p; }
function inRoots(p) {
  if (typeof p !== 'string' || !p) return false;
  const a = path.resolve(p);
  return loadRoots().some(root => { const rel = path.relative(process.platform === 'win32' ? root.toLowerCase() : root, process.platform === 'win32' ? a.toLowerCase() : a); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); });
}
const isMusicFile = p => inRoots(p) && AUDIO.test(p);
ipcMain.handle('roots-forget', (_e, p) => { loadRoots(); roots = roots.filter(r => !samePath(r, path.resolve(String(p || '')))); saveRoots(); });

/* Pick a music folder */
ipcMain.handle('pick-folder', async () => {
  if (env('TL_TEST_FOLDER')) return approve(env('TL_TEST_FOLDER'));
  const r = await dialog.showOpenDialog(win, { title: 'Choose your music folder', properties: ['openDirectory'] });
  return r.canceled ? null : approve(r.filePaths[0]);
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
    return approve(p);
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
  if (!inRoots(root)) { if (bootstrap && typeof root === 'string') approve(root); else throw new Error('That folder is not one of your music folders'); }
  await fsp.access(root);
  await walk(root, '');
  return out;
});

/* Read tags, duration and embedded artwork */
ipcMain.handle('meta', async (_e, abs) => {
  if (!isMusicFile(abs)) throw new Error('Not a music file in your folders');
  const m = await mm.parseFile(abs, { duration: false, skipPostHeaders: true });
  // music-metadata 8+ renamed several fields (trackNumber, discNumber, albumArtist, genres, replayGain…); accept both
  const c = m.common, pic = c.picture && c.picture[0];
  const num = (...v) => { for (const x of v) { const n = typeof x === 'object' && x ? x.no : x; if (Number.isFinite(+n) && +n > 0) return +n; } return 0; };
  const rg = c.replayGainTrackGain || c.replaygain_track_gain;
  return {
    title: c.title || '', artist: c.artist || '', albumArtist: c.albumArtist || c.albumartist || '', album: c.album || '',
    year: c.year || '', track: num(c.trackNumber, c.track), disc: num(c.discNumber, c.disk) || 1,
    genre: (c.genres && c.genres[0]) || (Array.isArray(c.genre) ? c.genre[0] : c.genre) || '', duration: m.format.duration || 0,
    rg: rg && typeof rg.dB === 'number' ? rg.dB : null,
    picture: pic ? { format: pic.format, data: new Uint8Array(pic.data) } : null
  };
});


/* ---------- Tag editor ----------
   Reads and writes tags with TagLib (node-taglib-sharp). Only music files inside your folders can be changed,
   and every write returns what was there before, so it can be undone. */
const TL = require('node-taglib-sharp');
const TAGF = ['title', 'artist', 'albumArtist', 'album', 'year', 'track', 'trackCount', 'disc', 'discCount', 'genre'];
function readTags(abs) {
  const f = TL.File.createFromPath(abs);
  try {
    const t = f.tag;
    return { title: t.title || '', artist: (t.performers || []).join('; '), albumArtist: (t.albumArtists || []).join('; '), album: t.album || '',
      year: t.year || 0, track: t.track || 0, trackCount: t.trackCount || 0, disc: t.disc || 0, discCount: t.discCount || 0,
      genre: (t.genres || []).join('; '), hasCover: (t.pictures || []).length > 0 };
  } finally { f.dispose(); }
}
const cleanText = v => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 500);
const cleanNum = (v, max) => { const n = Math.floor(+v || 0); return n > 0 && n <= max ? n : 0; };
const list = v => cleanText(v).split(/\s*;\s*/).filter(Boolean).slice(0, 20);
function writeTags(abs, set, pic) {
  const f = TL.File.createFromPath(abs);
  try {
    const t = f.tag;
    if ('title' in set) t.title = cleanText(set.title) || undefined;
    if ('artist' in set) t.performers = list(set.artist);
    if ('albumArtist' in set) t.albumArtists = list(set.albumArtist);
    if ('album' in set) t.album = cleanText(set.album) || undefined;
    if ('year' in set) t.year = cleanNum(set.year, 9999);
    if ('track' in set) t.track = cleanNum(set.track, 9999);
    if ('trackCount' in set) t.trackCount = cleanNum(set.trackCount, 9999);
    if ('disc' in set) t.disc = cleanNum(set.disc, 999);
    if ('discCount' in set) t.discCount = cleanNum(set.discCount, 999);
    if ('genre' in set) t.genres = list(set.genre);
    if (pic) {
      const p = TL.Picture.fromData(TL.ByteVector.fromByteArray(pic.data));
      p.type = TL.PictureType.FrontCover; p.mimeType = pic.mime;
      t.pictures = [p, ...(t.pictures || []).filter(x => x.type !== TL.PictureType.FrontCover)];
    }
    f.save();
  } finally { f.dispose(); }
}
const imgMime = b => b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : null;
ipcMain.handle('tags-get', async (_e, paths) => (Array.isArray(paths) ? paths : []).slice(0, 5000).map(abs => {
  if (!isMusicFile(abs)) return { abs, error: 'Not a music file in your folders' };
  try { return { abs, ...readTags(abs) }; } catch (e) { return { abs, error: String(e.message || e).slice(0, 200) }; }
}));
ipcMain.handle('tags-set', async (_e, edits, opts) => {
  opts = opts || {};
  let pic = null;
  if (opts.picture && opts.picture.data) {
    const data = new Uint8Array(opts.picture.data);
    const mime = imgMime(data);
    if (!mime || data.length > 20 * 1024 * 1024) throw new Error('The cover must be a JPEG or PNG under 20 MB');
    pic = { data, mime };
  }
  const ok = [], failed = [], undo = [], dirs = new Set();
  for (const ed of (Array.isArray(edits) ? edits : []).slice(0, 5000)) {
    const abs = ed && ed.abs;
    if (!isMusicFile(abs)) { failed.push({ abs, error: 'Not a music file in your folders' }); continue; }
    const set = {}; for (const k of TAGF) if (ed.set && k in ed.set) set[k] = ed.set[k];
    try {
      const before = readTags(abs), old = {}; for (const k of Object.keys(set)) old[k] = before[k];
      writeTags(abs, set, pic); ok.push(abs); undo.push({ abs, set: old }); dirs.add(path.dirname(abs));
    } catch (e) { failed.push({ abs, error: String(e.message || e).slice(0, 200) }); }
  }
  // also save the cover as cover.jpg in each album folder, so other players find it too
  if (pic && opts.folderCover && pic.mime === 'image/jpeg') for (const d of dirs) if (inRoots(d)) { try { await fsp.writeFile(path.join(d, 'cover.jpg'), pic.data); } catch {} }
  return { ok, failed, undo };
});
/* MusicBrainz lookups for "Find tags online" */
ipcMain.handle('mb-find-releases', async (_e, artist, album) => {
  const q = [album && `release:"${lucene(album)}"`, artist && !/^various artists$/i.test(artist) && `artist:"${lucene(artist)}"`].filter(Boolean).join(' AND ');
  if (!q) return [];
  const j = await mbJson(`${ART.mb}/ws/2/release?query=${encodeURIComponent(q)}&fmt=json&limit=15`);
  return ((j && j.releases) || []).map(r => ({
    id: r.id, title: r.title, artist: (r['artist-credit'] || []).map(c => (c.name || (c.artist && c.artist.name) || '') + (c.joinphrase || '')).join(''),
    date: r.date || '', country: r.country || '', status: r.status || '', disambiguation: r.disambiguation || '', score: r.score || 0,
    tracks: r['track-count'] || (r.media || []).reduce((n, m) => n + (m['track-count'] || 0), 0),
    format: [...new Set((r.media || []).map(m => m.format).filter(Boolean))].join(' + '), discs: (r.media || []).length
  }));
});
ipcMain.handle('mb-release', async (_e, id) => {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw new Error('Not a MusicBrainz release ID');
  const r = await mbJson(`${ART.mb}/ws/2/release/${id}?inc=recordings+artist-credits+release-groups+genres&fmt=json`);
  if (!r) throw new Error('MusicBrainz did not return that release');
  const credit = a => (a || []).map(c => (c.name || (c.artist && c.artist.name) || '') + (c.joinphrase || '')).join('');
  const rg = r['release-group'] || {};
  const genre = [...(r.genres || []), ...(rg.genres || [])].sort((a, b) => (b.count || 0) - (a.count || 0))[0];
  return {
    id: r.id, title: r.title, artist: credit(r['artist-credit']), year: +(String(r.date || rg['first-release-date'] || '').slice(0, 4)) || 0,
    genre: genre ? genre.name.replace(/\b\w/g, c => c.toUpperCase()) : '', discs: (r.media || []).length,
    tracks: (r.media || []).flatMap(m => (m.tracks || []).map(t => ({ disc: m.position || 1, track: +t.position || +t.number || 0, trackCount: m['track-count'] || (m.tracks || []).length,
      title: t.title || (t.recording && t.recording.title) || '', artist: credit(t['artist-credit'] || (t.recording && t.recording['artist-credit'])), length: Math.round((t.length || (t.recording && t.recording.length) || 0) / 1000) })))
  };
});
ipcMain.handle('caa-front', async (_e, id) => /^[0-9a-f-]{36}$/i.test(String(id)) ? getImage(`${ART.caa}/release/${id}/front-500`) : null);

/* Lyrics: the song's own tags first, then a .lrc file beside it, then LRCLIB (free, no account) */
const lyrCache = new Map();
const LRCLIB = () => env('TL_LRCLIB') || 'https://lrclib.net';
const isSynced = t => /^\s*\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/m.test(t || '');
ipcMain.handle('lyrics', async (_e, q) => {
  q = q || {};
  const key = JSON.stringify([q.abs, q.title, q.artist]);
  if (lyrCache.has(key)) return lyrCache.get(key);
  const done = v => { lyrCache.set(key, v); if (lyrCache.size > 300) lyrCache.delete(lyrCache.keys().next().value); return v; };
  if (q.abs && isMusicFile(q.abs)) {
    try {
      const m = await mm.parseFile(q.abs, { duration: false, skipCovers: true });
      for (const l of m.common.lyrics || []) {
        if (l && Array.isArray(l.syncText) && l.syncText.length) return done({ synced: l.syncText.filter(x => x.timestamp != null).map(x => `[${fmtLrc(x.timestamp / 1000)}]${x.text}`).join('\n'), source: 'the song file' });
        const t = typeof l === 'string' ? l : l && l.text;
        if (t) return done({ [isSynced(t) ? 'synced' : 'plain']: t, source: 'the song file' });
      }
    } catch {}
    const lrc = q.abs.replace(/\.[^.\\/]+$/, '.lrc');
    try { const t = await fsp.readFile(lrc, 'utf8'); if (t.trim()) return done({ [isSynced(t) ? 'synced' : 'plain']: t.slice(0, 200000), source: 'a .lrc file' }); } catch {}
  }
  if (!q.title || !q.artist) return done({ none: true });
  const H = { 'User-Agent': `Tracklight/${app.getVersion()} (https://github.com/elkz/Tracklight)` };
  const pick = j => j && (j.syncedLyrics || j.plainLyrics) ? { synced: j.syncedLyrics || null, plain: j.plainLyrics || null, instrumental: !!j.instrumental, source: 'LRCLIB' } : null;
  try {
    const u = new URL('/api/get', LRCLIB());
    u.searchParams.set('track_name', q.title); u.searchParams.set('artist_name', q.artist);
    if (q.album) u.searchParams.set('album_name', q.album); if (q.duration) u.searchParams.set('duration', Math.round(q.duration));
    let r = await net.fetch(u.href, { headers: H });
    if (r.ok) { const v = pick(await r.json()); if (v) return done(v); }
    const s2 = new URL('/api/search', LRCLIB()); s2.searchParams.set('track_name', q.title); s2.searchParams.set('artist_name', q.artist);
    r = await net.fetch(s2.href, { headers: H });
    if (r.ok) {
      const list = (await r.json()) || [];
      const close = list.filter(x => !q.duration || !x.duration || Math.abs(x.duration - q.duration) < 6);
      const v = pick(close.find(x => x.syncedLyrics) || close[0]); if (v) return done(v);
    }
    return done({ none: true });
  } catch { return { none: true, offline: true }; } // not cached: try again later
});
const fmtLrc = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(2).padStart(5, '0')}`;

/* Lidarr requests go through the app, so there are no browser network limits */
ipcMain.handle('http', async (_e, url, opt) => {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) throw new Error('Lidarr address must start with http:// or https://');
  opt = opt || {};
  const method = ['GET', 'POST', 'PUT', 'DELETE'].includes(opt.method) ? opt.method : 'GET';
  // follow redirects only on the same server, so the API key is never sent anywhere else
  let u = url, r;
  for (let hops = 0; ; hops++) {
    r = await net.fetch(u, { method, headers: opt.headers || {}, body: typeof opt.body === 'string' ? opt.body : undefined, redirect: 'manual' });
    const loc = r.status >= 300 && r.status < 400 && r.headers.get('location');
    if (!loc) break;
    const next = new URL(loc, u), cur = new URL(u);
    if (hops >= 5 || next.hostname !== cur.hostname || !/^https?:$/.test(next.protocol)) throw new Error(`Lidarr tried to send the request to ${next.host}. Use the address Lidarr redirects to.`);
    u = next.href;
  }
  return { ok: r.ok, status: r.status, text: await r.text() };
});

/* ---------- Online artwork: MusicBrainz + Cover Art Archive, then Deezer ---------- */
const ART = {
  mb: env('TL_MB') || 'https://musicbrainz.org',
  caa: env('TL_CAA') || 'https://coverartarchive.org',
  dz: env('TL_DZ') || 'https://api.deezer.com'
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
    if (u && !/\/artist\/\//.test(u) && (/^https:\/\//.test(u) || (env('TL_DZ') && /^http:\/\//.test(u)))) url = u;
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
  for (const p of (paths || []).filter(inRoots)) {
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
  if (!inRoots(p)) return { path: p, error: true };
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
