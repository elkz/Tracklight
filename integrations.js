/* Spotify playlist import, Discord Rich Presence and Last.fm scrobbling.
   Credentials are kept in the app's data folder, encrypted with Windows' own data protection. */
const { app, safeStorage, net, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { Client: RPC } = require('@xhayper/discord-rpc');
const env = k => (app.isPackaged ? undefined : process.env[k]); // test switches: source runs only

const sleep = ms => new Promise(r => setTimeout(r, ms));
const b64url = b => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/\(.*?\)|\[.*?\]/g, '').replace(/[^a-z0-9]+/g, '');

/* ---------- encrypted account store ---------- */
let sec = null;
const secFile = () => path.join(app.getPath('userData'), 'accounts.dat');
function load() {
  if (sec) return sec;
  try { const b = fs.readFileSync(secFile()); sec = JSON.parse(safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(b) : b.toString()); } catch { sec = {}; }
  return sec;
}
function save() {
  const s = JSON.stringify(sec || {});
  fs.writeFileSync(secFile(), safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(s) : Buffer.from(s), { mode: 0o600 });
}
function openUrl(url) {
  if (env('TL_TEST_OPEN')) return net.fetch(url).catch(() => {}); // tests: follow the URL instead of opening a browser
  return shell.openExternal(url);
}

/* ---------- Lidarr / SoulSync API keys ---------- */
function svcKeys() { const k = load().svc || {}; return { lidarr: String(k.lidarr || ''), soulsync: String(k.soulsync || '') }; }
function setSvcKey(k, v) {
  if (k !== 'lidarr' && k !== 'soulsync') throw new Error('Unknown service');
  v = String(v || '').trim().slice(0, 200);
  load().svc = { ...(sec.svc || {}), [k]: v }; save();
}

/* ---------- Spotify ---------- */
const SP_ACC = env('TL_SP_ACCOUNTS') || 'https://accounts.spotify.com';
const SP_API = env('TL_SP_API') || 'https://api.spotify.com/v1';
const SP_PORT = 43117, SP_REDIRECT = `http://127.0.0.1:${SP_PORT}/callback`;
const donePage = msg => `<!doctype html><meta charset="utf-8"><title>Tracklight</title><body style="background:#121212;color:#fff;font:16px system-ui;display:grid;place-items:center;height:90vh"><div><h2 style="margin:0 0 8px">Tracklight</h2><p>${msg}</p></div>`;

async function spToken(form) {
  const r = await net.fetch(SP_ACC + '/api/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error_description || j.error || `Spotify replied ${r.status}`);
  return j;
}
async function spLogin(clientId) {
  clientId = String(clientId || '').trim();
  if (!/^[a-z0-9]{20,40}$/i.test(clientId)) throw new Error('That does not look like a Spotify Client ID');
  const verifier = b64url(crypto.randomBytes(48)), challenge = b64url(crypto.createHash('sha256').update(verifier).digest()), state = b64url(crypto.randomBytes(12));
  const code = await new Promise((res, rej) => {
    let to;
    const srv = http.createServer((req, resp) => {
      const u = new URL(req.url, SP_REDIRECT);
      // only Spotify's answer to this sign-in (matching state) counts; anything else is ignored
      if (u.pathname !== '/callback' || u.searchParams.get('state') !== state) { resp.writeHead(404); return resp.end(); }
      const ok = u.searchParams.get('state') === state && u.searchParams.get('code');
      resp.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      resp.end(donePage(ok ? 'Signed in to Spotify. You can close this tab and go back to Tracklight.' : 'Spotify sign-in was cancelled. You can close this tab.'));
      clearTimeout(to); srv.close();
      ok ? res(u.searchParams.get('code')) : rej(new Error(u.searchParams.get('error') === 'access_denied' ? 'Sign-in was cancelled' : (u.searchParams.get('error') || 'Sign-in failed')));
    });
    srv.on('error', e => rej(new Error(`Could not listen on port ${SP_PORT}: ${e.message}`)));
    srv.listen(SP_PORT, '127.0.0.1', () => openUrl(`${SP_ACC}/authorize?` + new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: SP_REDIRECT, code_challenge_method: 'S256', code_challenge: challenge, state, scope: 'playlist-read-private playlist-read-collaborative' })));
    to = setTimeout(() => { srv.close(); rej(new Error('Sign-in timed out. Try again.')); }, 5 * 60 * 1000);
  });
  const t = await spToken({ grant_type: 'authorization_code', code, redirect_uri: SP_REDIRECT, client_id: clientId, code_verifier: verifier });
  load().spotify = { clientId, access: t.access_token, refresh: t.refresh_token, exp: Date.now() + (t.expires_in - 60) * 1000, user: '' };
  try { const me = await spGet('/me'); sec.spotify.user = me.display_name || me.id || ''; } catch {}
  save();
  return spStatus();
}
function spStatus() { const s = load().spotify; return s ? { signedIn: true, user: s.user, clientId: s.clientId } : { signedIn: false }; }
function spLogout() { delete load().spotify; save(); return spStatus(); }
async function spAccess() {
  const s = load().spotify;
  if (!s) throw new Error('Sign in to Spotify first (Settings → Spotify)');
  if (Date.now() < s.exp) return s.access;
  try {
    const t = await spToken({ grant_type: 'refresh_token', refresh_token: s.refresh, client_id: s.clientId });
    s.access = t.access_token; if (t.refresh_token) s.refresh = t.refresh_token; s.exp = Date.now() + (t.expires_in - 60) * 1000; save();
    return s.access;
  } catch { delete sec.spotify; save(); throw new Error('Your Spotify sign-in has expired. Sign in again in Settings.'); }
}
async function spGet(p, tries = 0) {
  const r = await net.fetch(p.startsWith('http') ? p : SP_API + p, { headers: { Authorization: 'Bearer ' + await spAccess() } });
  if (r.status === 429 && tries < 5) { await sleep((+r.headers.get('retry-after') || 2) * 1000); return spGet(p, tries + 1); }
  const j = await r.json().catch(() => ({}));
  if (r.ok) return j;
  if (r.status === 401) { if (sec.spotify) sec.spotify.exp = 0; if (tries < 1) return spGet(p, tries + 1); }
  if (r.status === 403) throw new Error('Spotify would not share this playlist. Its Personal tier only allows playlists your account can open, and the account needs Premium. The CSV import works for any playlist.');
  if (r.status === 404) throw new Error('Spotify could not find that playlist. Check the link, or use the CSV import.');
  throw new Error((j.error && j.error.message) || `Spotify replied ${r.status}`);
}
async function spPlaylists() {
  const out = []; let url = '/me/playlists?limit=50';
  while (url && out.length < 1000) {
    const j = await spGet(url);
    for (const p of j.items || []) if (p) out.push({ id: p.id, name: p.name, owner: p.owner && p.owner.display_name, count: ((p.items || p.tracks) || {}).total || 0, image: (p.images && p.images[0] && p.images[0].url) || '' });
    url = j.next;
  }
  return out;
}
async function spPlaylist(ref) {
  const m = /playlist[/:]([A-Za-z0-9]+)/.exec(String(ref)) || /^([A-Za-z0-9]{22})$/.exec(String(ref).trim());
  if (!m) throw new Error('Paste a Spotify playlist link, like https://open.spotify.com/playlist/…');
  const id = m[1];
  const meta = await spGet(`/playlists/${id}?fields=name,owner(display_name)`);
  const items = []; let url = `/playlists/${id}/items?limit=50&additional_types=track`;
  while (url) {
    const j = await spGet(url);
    for (const it of j.items || []) {
      const t = it && (it.item || it.track);
      if (!t || !t.name || (t.type && t.type !== 'track')) continue;
      items.push({ t: t.name, a: (t.artists || []).map(x => x.name).filter(Boolean), al: (t.album && t.album.name) || '', d: Math.round((t.duration_ms || 0) / 1000) });
    }
    url = j.next;
  }
  return { name: meta.name || 'Spotify playlist', items };
}

/* Public playlist preview: no sign-in, first 100 songs, no album names */
const SP_EMBED = env('TL_SP_EMBED') || 'https://open.spotify.com/embed/playlist/';
async function spEmbed(ref) {
  const m = /playlist[/:]([A-Za-z0-9]+)/.exec(String(ref)) || /^([A-Za-z0-9]{22})$/.exec(String(ref).trim());
  if (!m) throw new Error('Paste a Spotify playlist link, like https://open.spotify.com/playlist/…');
  const r = await net.fetch(SP_EMBED + m[1], { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36', 'Accept-Language': 'en-GB,en' } });
  if (r.status === 404) throw new Error('Spotify could not find that playlist. Check the link, and that the playlist is public.');
  if (!r.ok) throw new Error(`Spotify replied ${r.status}. Try again, or use the CSV import.`);
  const html = await r.text();
  const nd = /<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!nd) throw new Error("Spotify's playlist preview didn't load. Make sure the playlist is public, or use the CSV import.");
  let ent = null;
  (function find(o, d) { if (ent || !o || typeof o !== 'object' || d > 12) return; if (Array.isArray(o.trackList)) { ent = o; return; } for (const v of Object.values(o)) find(v, d + 1); })(JSON.parse(nd[1]), 0);
  if (!ent || !ent.trackList.length) throw new Error('That playlist looks empty, or it is private. Private playlists need Spotify sign-in or the CSV import.');
  const items = ent.trackList.filter(t => t && t.title).map(t => ({ t: t.title, a: [String(t.subtitle || '').replace(/\u00a0/g, ' ').trim()].filter(Boolean), al: '', d: Math.round((t.duration || 0) / 1000) }));
  return { name: ent.name || ent.title || 'Spotify playlist', items, partial: items.length >= 100 };
}

/* ---------- cover URLs for Discord (it needs a web address, not a file) ---------- */
const DZ = env('TL_DZ') || 'https://api.deezer.com';
const ITUNES = env('TL_ITUNES') || 'https://itunes.apple.com';
const covers = new Map();
const jget = async u => { try { const r = await net.fetch(u); return r.ok ? await r.json() : null; } catch { return null; } };
const https = u => (u && /^https:\/\//.test(u) && u.length < 250) ? u : '';
async function coverUrl(artist, album, title) {
  const k = norm(artist) + '|' + norm(album || title);
  if (covers.has(k)) return covers.get(k);
  const A = norm(artist), B = norm(album), T = norm(title);
  const pickAlb = list => (list || []).find(d => norm(d.title) === B && norm(d.artist && d.artist.name) === A) || (list || []).find(d => norm(d.title) === B) || (list || []).find(d => B && norm(d.title).startsWith(B) && norm(d.artist && d.artist.name) === A);
  let url = '';
  if (album) {
    let j = await jget(`${DZ}/search/album?q=${encodeURIComponent(`artist:"${artist}" album:"${album}"`)}`);
    let hit = pickAlb(j && j.data);
    if (!hit) { j = await jget(`${DZ}/search/album?q=${encodeURIComponent(`${artist} ${album}`)}`); hit = pickAlb(j && j.data); }
    url = https(hit && (hit.cover_big || hit.cover_xl));
  }
  if (!url && title) {
    const j = await jget(`${DZ}/search/track?q=${encodeURIComponent(`artist:"${artist}" track:"${title}"`)}`);
    const list = (j && j.data) || [];
    const hit = list.find(d => norm(d.album && d.album.title) === B) || list.find(d => norm(d.title) === T && norm(d.artist && d.artist.name) === A);
    url = https(hit && hit.album && (hit.album.cover_big || hit.album.cover_xl));
  }
  if (!url) {
    const j = await jget(`${ITUNES}/search?entity=album&limit=10&term=${encodeURIComponent(`${artist} ${album || title}`)}`);
    const list = (j && j.results) || [];
    const hit = list.find(d => norm(d.collectionName) === B && norm(d.artistName) === A) || list.find(d => norm(d.artistName) === A && B && norm(d.collectionName).startsWith(B)) || (!album && list.find(d => norm(d.artistName) === A));
    url = https(hit && hit.artworkUrl100 && hit.artworkUrl100.replace(/\/\d+x\d+bb\./, '/600x600bb.'));
  }
  if (covers.size > 500) covers.clear();
  covers.set(k, url);
  return url;
}

/* ---------- Discord Rich Presence ---------- */
let rpc = null, rpcId = '', rpcReady = false, retryT = null, want = null, applying = Promise.resolve();
const dcLen = s => { s = String(s || '').slice(0, 128); return s.length < 2 ? (s + '  ').slice(0, 2) : s; };
async function dcStop() {
  clearTimeout(retryT); retryT = null;
  const r = rpc; rpc = null; rpcReady = false; rpcId = '';
  if (r) { try { await r.user?.clearActivity(); } catch {} try { await r.destroy(); } catch {} }
}
function dcRetry(id) { clearTimeout(retryT); retryT = setTimeout(() => { if (rpcId === id) { const r = rpc; rpc = null; rpcId = ''; try { r && r.destroy(); } catch {} dcConfig(id); } }, 30000); }
async function dcConfig(id) {
  id = String(id || '').trim();
  if (!id) return dcStop();
  if (rpc && rpcId === id) return;
  await dcStop();
  rpcId = id;
  const c = new RPC({ clientId: id, transport: { type: 'ipc' } });
  rpc = c;
  c.on('ready', () => { if (rpc !== c) return; rpcReady = true; if (want !== null) dcSet(want); });
  c.on('disconnected', () => { if (rpc !== c) return; rpcReady = false; dcRetry(id); });
  c.login().catch(() => { if (rpc === c) { rpcReady = false; dcRetry(id); } }); // Discord not running yet: try again every 30 s
}
function dcSet(a) {
  want = a || false;
  if (!rpcReady || !rpc) return;
  const c = rpc;
  applying = applying.then(async () => {
    if (!want || !want.playing) { await c.user?.clearActivity(); return; }
    const w = want, img = await coverUrl(w.artist, w.album, w.title), start = Date.now() - Math.max(0, w.position) * 1000;
    await c.user?.setActivity({
      type: 2, // Listening to …
      status_display_type: 2, // show the song title in the member list
      details: dcLen(w.title), state: dcLen(w.artist),
      largeImageKey: img || 'tracklight', // falls back to the app's own art asset largeImageText: w.album ? dcLen(w.album) : undefined,
      startTimestamp: Math.round(start), endTimestamp: w.duration ? Math.round(start + w.duration * 1000) : undefined
    });
  }).catch(() => {});
}

/* ---------- Last.fm ---------- */
const LF = env('TL_LASTFM_API') || 'https://ws.audioscrobbler.com/2.0/';
const LF_AUTH = env('TL_LASTFM_AUTH') || 'https://www.last.fm/api/auth/';
async function lfCall(method, params, opts = {}) {
  const L = load().lastfm || {};
  if (!L.key || !L.secret) throw new Error('Add your Last.fm API key and shared secret first');
  const p = { method, api_key: L.key, ...params };
  if (opts.session) { if (!L.sk) throw new Error('Connect your Last.fm account first'); p.sk = L.sk; }
  p.api_sig = crypto.createHash('md5').update(Object.keys(p).sort().map(k => k + p[k]).join('') + L.secret, 'utf8').digest('hex');
  p.format = 'json';
  const r = await net.fetch(LF, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(p).toString() });
  const j = await r.json().catch(() => ({}));
  if (j.error) {
    if (j.error === 9) { delete L.sk; delete L.user; save(); }
    const e = new Error(j.message || `Last.fm error ${j.error}`); e.code = j.error; throw e;
  }
  if (!r.ok) throw new Error(`Last.fm replied ${r.status}`);
  return j;
}
function lfStatus() { const L = load().lastfm; return L && L.sk ? { connected: true, user: L.user, queued: (L.queue || []).length } : { connected: false, hasKey: !!(L && L.key) }; }
async function lfStart(key, secret) {
  key = String(key || '').trim(); secret = String(secret || '').trim();
  if (!/^[0-9a-f]{32}$/i.test(key) || !/^[0-9a-f]{32}$/i.test(secret)) throw new Error('The API key and shared secret are both 32-character codes from last.fm/api/account/create');
  load().lastfm = { key, secret, queue: (sec.lastfm && sec.lastfm.queue) || [] }; save();
  const j = await lfCall('auth.getToken', {});
  openUrl(`${LF_AUTH}?api_key=${encodeURIComponent(key)}&token=${encodeURIComponent(j.token)}`);
  return { token: j.token };
}
async function lfFinish(token) {
  let j;
  try { j = await lfCall('auth.getSession', { token }); }
  catch (e) { if (e.code === 14) throw new Error('Approve Tracklight on the Last.fm page that opened, then press Finish again.'); throw e; }
  sec.lastfm.sk = j.session.key; sec.lastfm.user = j.session.name; save();
  return lfStatus();
}
function lfLogout() { delete load().lastfm; save(); return lfStatus(); }
async function lfNow(m) {
  if (!lfStatus().connected) return;
  await lfCall('track.updateNowPlaying', { artist: m.artist, track: m.title, ...(m.album ? { album: m.album } : {}), ...(m.duration ? { duration: Math.round(m.duration) } : {}) }, { session: true });
}
async function lfScrobble(m) {
  const L = load().lastfm;
  if (!L || !L.sk) return;
  L.queue = L.queue || [];
  L.queue.push({ artist: m.artist, track: m.title, album: m.album || '', duration: Math.round(m.duration || 0), timestamp: m.timestamp });
  if (L.queue.length > 1000) L.queue = L.queue.slice(-1000);
  save();
  await lfFlush();
}
let flushing = false;
async function lfFlush() {
  const L = load().lastfm;
  if (flushing || !L || !L.sk || !(L.queue || []).length) return;
  flushing = true;
  try {
    while (L.queue.length) {
      const batch = L.queue.slice(0, 50), p = {};
      batch.forEach((s, i) => { p[`artist[${i}]`] = s.artist; p[`track[${i}]`] = s.track; p[`timestamp[${i}]`] = s.timestamp; if (s.album) p[`album[${i}]`] = s.album; if (s.duration) p[`duration[${i}]`] = s.duration; });
      try { await lfCall('track.scrobble', p, { session: true }); }
      catch (e) { if (e.code && e.code !== 11 && e.code !== 16 && e.code !== 29) L.queue.splice(0, batch.length); save(); break; } // keep for later only when Last.fm is down or busy
      L.queue.splice(0, batch.length); save();
    }
  } finally { flushing = false; }
}
setInterval(() => lfFlush().catch(() => {}), 10 * 60 * 1000);

/* ---------- ListenBrainz ----------
   Sign in with your user token (listenbrainz.org/settings). Listens wait in a queue when ListenBrainz can't be reached. */
const LB_API = env('TL_LB_API') || 'https://api.listenbrainz.org';
async function lbCall(path, token, body) {
  let r;
  try { r = await net.fetch(LB_API + path, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Token ' + token, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) }); }
  catch (e) { throw new Error(/abort|timeout/i.test(e.name + e.message) ? 'ListenBrainz did not answer. Try again in a minute' : 'Could not reach ListenBrainz. Check your internet connection'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || `ListenBrainz replied ${r.status}`); e.status = r.status; throw e; }
  return j;
}
function lbStatus() { const B = load().listenbrainz; return B && B.token ? { connected: true, user: B.user, queued: (B.queue || []).length } : { connected: false }; }
async function lbLogin(token) {
  token = String(token || '').trim();
  if (!/^[\w-]{20,80}$/.test(token)) throw new Error('Paste your user token from listenbrainz.org/settings');
  const j = await lbCall('/1/validate-token', token);
  if (!j.valid) throw new Error('ListenBrainz did not accept that token');
  load().listenbrainz = { token, user: j.user_name, queue: [] }; save();
  return lbStatus();
}
function lbLogout() { delete load().listenbrainz; save(); return lbStatus(); }
const lbTrack = m => ({ artist_name: m.artist, track_name: m.title, ...(m.album ? { release_name: m.album } : {}),
  additional_info: { media_player: 'Tracklight', submission_client: 'Tracklight', submission_client_version: app.getVersion(), ...(m.duration ? { duration_ms: Math.round(m.duration * 1000) } : {}) } });
async function lbNow(m) {
  const B = load().listenbrainz; if (!B || !B.token) return;
  await lbCall('/1/submit-listens', B.token, { listen_type: 'playing_now', payload: [{ track_metadata: lbTrack(m) }] });
}
async function lbScrobble(m) {
  const B = load().listenbrainz; if (!B || !B.token) return;
  B.queue = B.queue || [];
  B.queue.push({ listened_at: m.timestamp, track_metadata: lbTrack(m) });
  if (B.queue.length > 1000) B.queue = B.queue.slice(-1000);
  save();
  await lbFlush();
}
let lbBusy = false;
async function lbFlush() {
  const B = load().listenbrainz;
  if (lbBusy || !B || !B.token || !(B.queue || []).length) return;
  lbBusy = true;
  try {
    while (B.queue.length) {
      const batch = B.queue.slice(0, 100);
      try { await lbCall('/1/submit-listens', B.token, { listen_type: batch.length > 1 ? 'import' : 'single', payload: batch }); }
      catch (e) { if (e.status && e.status >= 400 && e.status < 500 && e.status !== 429) { B.queue.splice(0, batch.length); save(); } break; } // keep for later when ListenBrainz is down or busy
      B.queue.splice(0, batch.length); save();
    }
  } finally { lbBusy = false; }
}
setInterval(() => lbFlush().catch(() => {}), 10 * 60 * 1000);

module.exports = { svcKeys, setSvcKey, spLogin, spLogout, spStatus, spPlaylists, spPlaylist, spEmbed, dcConfig, dcSet, dcStop, lfStart, lfFinish, lfLogout, lfStatus, lfNow, lfScrobble, lbLogin, lbLogout, lbStatus, lbNow, lbScrobble };
