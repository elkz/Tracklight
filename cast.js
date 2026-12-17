/* Tracklight Connect: play to speakers on the local network.
   Google Cast (mDNS _googlecast._tcp) and DLNA/UPnP MediaRenderers incl. Sonos (SSDP).
   Speakers fetch the music from a small HTTP server inside the app. */
const dgram = require('dgram');
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { net, app } = require('electron');
const env = k => (app.isPackaged ? undefined : process.env[k]); // test switches: source runs only
const { Bonjour } = require('bonjour-service');
const { Client, DefaultMediaReceiver } = require('castv2-client');

const MIME = { mp3: 'audio/mpeg', flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', aif: 'audio/aiff', aiff: 'audio/aiff', wma: 'audio/x-ms-wma', jpg: 'image/jpeg' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const xesc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const hms = t => { t = Math.max(0, Math.floor(t || 0)); return `${Math.floor(t / 3600)}:${String(Math.floor(t % 3600 / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };
const secs = s => { const m = /^(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(s || ''); return m ? (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]) : 0; };

let send = () => {};
function init(sendFn) { send = sendFn; }

/* ---------- stream server ---------- */
let server = null, port = 0;
const files = new Map(); // token -> {abs, mime} | {buf, mime}
function startServer() {
  if (server) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = http.createServer(handle);
    s.on('error', rej);
    s.listen(Number(env('TL_STREAM_PORT') || 0), '0.0.0.0', () => { server = s; port = s.address().port; res(); });
  });
}
function handle(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  const tok = (req.url.split('/')[2] || '').split('.')[0], f = files.get(tok);
  if (!f) { res.writeHead(404); return res.end(); }
  const h = { 'Content-Type': f.mime, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*', 'transferMode.dlna.org': 'Streaming', 'contentFeatures.dlna.org': 'DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000' };
  if (f.buf) { res.writeHead(200, { ...h, 'Content-Length': f.buf.length }); return res.end(req.method === 'HEAD' ? undefined : f.buf); }
  fs.stat(f.abs, (err, st) => {
    if (err) { res.writeHead(404); return res.end(); }
    const size = st.size, m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    let start = 0, end = size - 1, code = 200;
    if (m && (m[1] || m[2])) {
      if (m[1]) { start = +m[1]; if (m[2]) end = Math.min(+m[2], size - 1); } else start = Math.max(0, size - (+m[2]));
      if (start >= size) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
      code = 206; h['Content-Range'] = `bytes ${start}-${end}/${size}`;
    }
    res.writeHead(code, { ...h, 'Content-Length': end - start + 1 });
    if (req.method === 'HEAD') return res.end();
    const rs = fs.createReadStream(f.abs, { start, end });
    rs.on('error', () => res.destroy()); res.on('close', () => rs.destroy());
    rs.pipe(res);
  });
}
function localIpFor(target) {
  const nets = Object.values(os.networkInterfaces()).flat().filter(n => n && n.family === 'IPv4' && !n.internal);
  const toInt = ip => ip.split('.').reduce((a, b) => (a << 8) + (+b), 0) >>> 0;
  if (target && /^\d+\.\d+\.\d+\.\d+$/.test(target)) {
    if (target.startsWith('127.')) return '127.0.0.1';
    const hit = nets.find(n => (toInt(n.address) & toInt(n.netmask)) === (toInt(target) & toInt(n.netmask)));
    if (hit) return hit.address;
  }
  return (nets.find(n => /^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(n.address)) || nets[0] || { address: '127.0.0.1' }).address;
}
function publish(entry, ext, host) {
  const tok = crypto.randomBytes(12).toString('hex');
  files.set(tok, entry);
  while (files.size > 40) files.delete(files.keys().next().value);
  return `http://${localIpFor(host)}:${port}/s/${tok}.${ext}`;
}

/* ---------- discovery ---------- */
const devices = new Map();
let bonjour = null;
const list = () => [...devices.values()].map(({ id, name, type, model, host, rincon }) => ({ id, name, type, model, host, sync: !!rincon }));
const changed = () => send('cast-devices', list());

function discover() {
  // Test hook: TL_CAST_TEST="Name@host:port"
  if (env('TL_CAST_TEST')) { const [n, hp] = env('TL_CAST_TEST').split('@'); const [h, p] = hp.split(':'); devices.set('cast:test', { id: 'cast:test', type: 'cast', name: n, model: 'Google Cast', host: h, port: +p }); }
  try {
    if (!bonjour) bonjour = new Bonjour();
    const br = bonjour.find({ type: 'googlecast' }, svc => {
      const ip = (svc.addresses || []).find(a => /^\d+\.\d+\.\d+\.\d+$/.test(a)) || (svc.referer && svc.referer.address);
      if (!ip) return;
      const txt = svc.txt || {}, id = 'cast:' + (txt.id || svc.name);
      devices.set(id, { id, type: 'cast', name: String(txt.fn || svc.name).slice(0, 80), model: String(txt.md || 'Google Cast').slice(0, 80), host: ip, port: svc.port || 8009 });
      changed();
    });
    setTimeout(() => { try { br.stop(); } catch {} }, 9000);
  } catch (e) { console.warn('mdns', e); }
  ssdp();
  setTimeout(changed, 300);
  return list();
}

function ssdp() {
  const q = Buffer.from(['M-SEARCH * HTTP/1.1', 'HOST: 239.255.255.250:1900', 'MAN: "ssdp:discover"', 'MX: 2', 'ST: urn:schemas-upnp-org:device:MediaRenderer:1', '', ''].join('\r\n'));
  const seen = new Set();
  const onMsg = (msg, rinfo) => {
    const loc = (/^location:\s*(.+)$/im.exec(msg.toString()) || [])[1];
    if (!loc || seen.has(loc.trim())) return;
    seen.add(loc.trim());
    // a speaker may only point at itself: ignore answers that send Tracklight to another machine or a non-web address
    let u; try { u = new URL(loc.trim()); } catch { return; }
    if (u.protocol !== 'http:' || (u.hostname !== rinfo.address && !env('TL_SSDP_TARGET'))) return;
    describe(loc.trim()).then(d => { if (d) { devices.set(d.id, d); changed(); } }).catch(() => {});
  };
  // one socket per network adapter, so the search goes out on Wi-Fi/Ethernet even with a VPN adapter present
  const ips = Object.values(os.networkInterfaces()).flat().filter(n => n && n.family === 'IPv4' && !n.internal).map(n => n.address);
  const targets = env('TL_SSDP_TARGET') ? [env('TL_SSDP_TARGET').split(':')] : [['239.255.255.250', '1900']];
  for (const ip of (env('TL_SSDP_TARGET') ? ['0.0.0.0'] : ips)) {
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('message', onMsg); sock.on('error', () => { try { sock.close(); } catch {} });
    sock.bind(0, ip === '0.0.0.0' ? undefined : ip, () => {
      for (let i = 0; i < 3; i++) setTimeout(() => { for (const [h, p] of targets) try { sock.send(q, +p, h); } catch {} }, i * 800);
    });
    setTimeout(() => { try { sock.close(); } catch {} }, 7000);
  }
}

async function describe(loc) {
  const r = await net.fetch(loc, { redirect: 'error' }); if (!r.ok) return null;
  const x = (await r.text()).slice(0, 512 * 1024);
  const tag = (s, t) => { const m = new RegExp(`<${t}>([\\s\\S]*?)</${t}>`, 'i').exec(s); return m ? m[1].trim().replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&apos;/g, "'").replace(/&quot;/g, '"') : ''; };
  const base = tag(x, 'URLBase') || loc;
  const svcs = [...x.matchAll(/<service>([\s\S]*?)<\/service>/gi)].map(m => ({ type: tag(m[1], 'serviceType'), ctl: tag(m[1], 'controlURL') }));
  const avt = svcs.find(s => /AVTransport/.test(s.type)), rc = svcs.find(s => /RenderingControl/.test(s.type));
  if (!avt) return null;
  const host = new URL(loc).host, ctl = u => { const v = new URL(u, base); return v.host === host && v.protocol === 'http:' ? v.href : null; };
  if (!ctl(avt.ctl) || (rc && !ctl(rc.ctl))) return null; // control addresses must be on the speaker itself
  const sonos = /sonos/i.test(tag(x, 'manufacturer'));
  const udn = tag(x, 'UDN') || loc, rin = /^uuid:(RINCON_[0-9A-F]{12,20})$/i.exec(udn);
  return {
    id: 'dlna:' + udn.slice(0, 200), type: 'dlna', name: (tag(x, 'roomName') || tag(x, 'friendlyName') || new URL(loc).hostname).slice(0, 80),
    model: sonos ? 'Sonos' : (tag(x, 'modelName') || 'DLNA speaker').slice(0, 80), host: new URL(loc).hostname, sonos, rincon: sonos && rin ? rin[1] : '',
    avt: { type: avt.type.slice(0, 200), url: ctl(avt.ctl) }, rc: rc ? { type: rc.type.slice(0, 200), url: ctl(rc.ctl) } : null
  };
}

/* ---------- control ---------- */
let S = null; // the main speaker: its position and state drive the player
let F = []; // other speakers playing along with it
const extra = () => F.map(f => f.dev.id);
const along = () => F.filter(f => !f.joined); // Sonos speakers grouped with a Sonos main speaker follow it by themselves
function status(extra2) { if (S) send('cast-status', { state: S.state, time: S.time, duration: S.duration, volume: S.volume, group: extra(), ...extra2 }); }
// Run a command on the main speaker and every other speaker together. Only the main speaker's errors count.
async function onAll(fn) { const r = await Promise.allSettled([S, ...along()].map(s => fn(s))); if (r[0].status === 'rejected') throw r[0].reason; }

async function select(id) {
  await stop();
  const d = devices.get(id); if (!d) throw new Error('That speaker is no longer available. Search again.');
  await startServer();
  S = { dev: d, state: 'idle', time: 0, duration: 0, volume: 0.5, load: 0, sawPlay: false, finished: false, userStop: false };
  if (d.type === 'cast') await castConnect(S);
  else { try { S.volume = await dlnaGetVolume(S); } catch {} }
  S.timer = setInterval(() => poll().catch(() => {}), 1000);
  status();
  return { ok: true, volume: S.volume };
}

async function addSpeaker(id) {
  if (!S) throw new Error('Connect to a speaker first');
  if (S.dev.id === id || F.some(f => f.dev.id === id)) return { ok: true, group: extra() };
  if (F.length >= 8) throw new Error('Up to 9 speakers can play at once');
  const d = devices.get(id); if (!d) throw new Error('That speaker is no longer available. Search again.');
  const s = { dev: d, follower: true, volume: 0.5, load: 0 };
  if (d.type === 'cast') await castConnect(s);
  else { try { s.volume = await dlnaGetVolume(s); } catch {} }
  F.push(s);
  if (S.dev.rincon && d.rincon) {
    // Sonos with Sonos: make it a real Sonos group, so the speakers stay in perfect sync
    await soap(d.avt, 'SetAVTransportURI', { InstanceID: 0, CurrentURI: 'x-rincon:' + S.dev.rincon, CurrentURIMetaData: '' }).then(() => { s.joined = true; }).catch(() => {});
  }
  if (!s.joined && S.media) await loadOn(s, { ...S.media, start: S.time, autoplay: S.state === 'playing' || S.state === 'buffering' }).catch(() => {});
  status();
  return { ok: true, group: extra() };
}
async function removeSpeaker(id) { const s = F.find(f => f.dev.id === id); if (!s) return; F = F.filter(f => f !== s); await stopSession(s); status(); }

async function load(m) {
  if (!S) throw new Error('No speaker selected');
  S.media = m;
  Object.assign(S, { state: 'buffering', time: m.start || 0, duration: m.duration || 0, sawPlay: false, finished: false, userStop: false });
  status();
  await onAll(s => loadOn(s, m));
}
async function loadOn(s, m) {
  const d = s.dev, id = ++s.load;
  const ext = path.extname(m.abs).slice(1).toLowerCase(), mime = MIME[ext] || 'audio/mpeg';
  const url = publish({ abs: m.abs, mime }, ext, d.host);
  const art = m.art ? publish({ buf: Buffer.from(m.art), mime: 'image/jpeg' }, 'jpg', d.host) : '';
  if (d.type === 'cast') {
    const media = { contentId: url, contentType: mime, streamType: 'BUFFERED', metadata: { type: 0, metadataType: 3, title: m.title, artist: m.artist, albumName: m.album, images: art ? [{ url: art }] : [] } };
    await new Promise((res, rej) => s.player.load(media, { autoplay: m.autoplay !== false, currentTime: m.start || 0 }, (e, st) => e ? rej(friendly(e)) : (s === S && castStatus(st), res())));
  } else {
    const meta = `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="1" parentID="0" restricted="1"><dc:title>${xesc(m.title)}</dc:title><dc:creator>${xesc(m.artist)}</dc:creator><upnp:artist>${xesc(m.artist)}</upnp:artist><upnp:album>${xesc(m.album)}</upnp:album>${art ? `<upnp:albumArtURI>${xesc(art)}</upnp:albumArtURI>` : ''}<upnp:class>object.item.audioItem.musicTrack</upnp:class><res protocolInfo="http-get:*:${mime}:*"${m.duration ? ` duration="${hms(m.duration)}.000"` : ''}>${xesc(url)}</res></item></DIDL-Lite>`;
    try { await avtOn(s, 'Stop'); } catch {}
    await avtOn(s, 'SetAVTransportURI', { CurrentURI: url, CurrentURIMetaData: meta });
    if (m.autoplay !== false) await avtOn(s, 'Play', { Speed: 1 });
    if (m.start > 1) {
      const live = () => (s === S || F.includes(s)) && s.load === id;
      for (let i = 0; i < 20 && live(); i++) { const st = await dlnaStateOn(s).catch(() => ''); if (st === 'PLAYING' || st === 'PAUSED_PLAYBACK') break; await sleep(300); }
      if (live()) await avtOn(s, 'Seek', { Unit: 'REL_TIME', Target: hms(m.start) }).catch(() => {});
    }
  }
}

async function play() { if (!S) return; S.userStop = false; await onAll(s => s.dev.type === 'cast' ? castCallOn(s, 'play') : avtOn(s, 'Play', { Speed: 1 })); S.state = 'playing'; status(); }
async function pause() { if (!S) return; await onAll(s => s.dev.type === 'cast' ? castCallOn(s, 'pause') : avtOn(s, 'Pause')); S.state = 'paused'; status(); }
async function seek(t) { if (!S) return; S.time = t; status(); await onAll(s => s.dev.type === 'cast' ? castCallOn(s, 'seek', t) : avtOn(s, 'Seek', { Unit: 'REL_TIME', Target: hms(t) })); }
async function volume(v) {
  if (!S) return; v = Math.max(0, Math.min(1, v)); S.volume = v;
  // one volume for every speaker (Sonos group members included)
  await Promise.allSettled([S, ...F].map(s => s.dev.type === 'cast' ? new Promise(r => s.client.setVolume({ level: v }, () => r())) : s.dev.rc ? soap(s.dev.rc, 'SetVolume', { InstanceID: 0, Channel: 'Master', DesiredVolume: Math.round(v * 100) }) : null));
}
function stopServer() { files.clear(); if (server) { try { server.close(); } catch {} server = null; port = 0; } }
async function stopSession(s) {
  clearInterval(s.timer);
  try {
    if (s.dev.type === 'cast') { await new Promise(r => { try { s.player ? s.client.stop(s.player, () => r()) : r(); } catch { r(); } setTimeout(r, 2500); }); try { s.client.close(); } catch {} }
    else if (s.joined) await soap(s.dev.avt, 'BecomeCoordinatorOfStandaloneGroup', { InstanceID: 0 });
    else await soap(s.dev.avt, 'Stop', { InstanceID: 0 });
  } catch {}
}
async function stop() {
  const s = S, fs = F; S = null; F = []; stopServer(); if (!s) return;
  await Promise.allSettled([s, ...fs].map(stopSession));
}

/* Google Cast */
function friendly(e) { return new Error(e && e.message ? e.message : String(e)); }
function castConnect(s) {
  return new Promise((res, rej) => {
    const c = new Client(); s.client = c;
    const to = setTimeout(() => { try { c.close(); } catch {} rej(new Error(`Could not reach ${s.dev.name}`)); }, 12000);
    c.on('error', e => { clearTimeout(to); if (S === s) { send('cast-status', { disconnected: true, error: `Lost connection to ${s.dev.name}` }); clearInterval(s.timer); S = null; } else if (F.includes(s)) { F = F.filter(f => f !== s); status({ error: `Lost connection to ${s.dev.name}. The other speakers keep playing` }); } rej(friendly(e)); try { c.close(); } catch {} });
    c.connect({ host: s.dev.host, port: s.dev.port }, () => {
      c.getVolume((e, v) => { if (v && typeof v.level === 'number') s.volume = v.level; });
      c.launch(DefaultMediaReceiver, (e, player) => {
        clearTimeout(to);
        if (e) return rej(friendly(e));
        s.player = player;
        player.on('status', st => { if (S === s) castStatus(st); });
        res();
      });
    });
  });
}
function castCallOn(s, fn, arg) { return new Promise((res, rej) => { const cb = (e, st) => { if (e) return rej(friendly(e)); if (st && s === S) castStatus(st); res(); }; arg === undefined ? s.player[fn](cb) : s.player[fn](arg, cb); }); }
function castStatus(st) {
  if (!S || !st) return;
  const ps = st.playerState;
  if (typeof st.currentTime === 'number') S.time = st.currentTime;
  if (st.media && st.media.duration) S.duration = st.media.duration;
  if (ps === 'PLAYING') { S.state = 'playing'; S.sawPlay = true; }
  else if (ps === 'PAUSED') S.state = 'paused';
  else if (ps === 'BUFFERING') S.state = 'buffering';
  else if (ps === 'IDLE') {
    S.state = 'stopped';
    if (st.idleReason === 'FINISHED' && !S.finished) { S.finished = true; return status({ finished: true }); }
    if (st.idleReason === 'ERROR') return status({ error: `${S.dev.name} couldn't play this file` });
  }
  status();
}

/* DLNA / UPnP */
async function soap(svc, action, args) {
  const body = `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${svc.type}">${Object.entries(args || {}).map(([k, v]) => `<${k}>${xesc(v)}</${k}>`).join('')}</u:${action}></s:Body></s:Envelope>`;
  const r = await net.fetch(svc.url, { method: 'POST', headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPACTION: `"${svc.type}#${action}"` }, body });
  const t = await r.text();
  if (!r.ok) { const code = (/<errorDescription>(.*?)<\/errorDescription>/.exec(t) || [])[1]; throw new Error(`${[S, ...F].find(x => x && (x.dev.avt === svc || x.dev.rc === svc))?.dev.name || 'Speaker'} refused ${action}${code ? ': ' + code : ''}`); }
  return t;
}
const avtOn = (s, a, args) => soap(s.dev.avt, a, { InstanceID: 0, ...(args || {}) });
const avt = (a, args) => avtOn(S, a, args);
const dlnaState = () => dlnaStateOn(S);
async function dlnaStateOn(s) { const t = await avtOn(s, 'GetTransportInfo'); return (/<CurrentTransportState>(.*?)<\/CurrentTransportState>/.exec(t) || [])[1] || ''; }
async function dlnaGetVolume(s) { if (!s.dev.rc) return 0.5; const t = await soap(s.dev.rc, 'GetVolume', { InstanceID: 0, Channel: 'Master' }); return (+(/<CurrentVolume>(\d+)<\/CurrentVolume>/.exec(t) || [])[1] || 50) / 100; }

async function poll() {
  const s = S; if (!s) return;
  if (s.dev.type === 'cast') { if (s.player) s.player.getStatus((e, st) => { if (!e && S === s) castStatus(st); }); return; }
  const id = s.load, st = await dlnaState(), pos = await avt('GetPositionInfo');
  if (S !== s || s.load !== id) return;
  const rel = secs((/<RelTime>(.*?)<\/RelTime>/.exec(pos) || [])[1]), dur = secs((/<TrackDuration>(.*?)<\/TrackDuration>/.exec(pos) || [])[1]);
  if (dur) s.duration = dur;
  if (st === 'PLAYING') { s.state = 'playing'; s.sawPlay = true; s.time = rel; }
  else if (st === 'PAUSED_PLAYBACK') { s.state = 'paused'; s.time = rel; }
  else if (st === 'TRANSITIONING') s.state = 'buffering';
  else if (st === 'STOPPED' || st === 'NO_MEDIA_PRESENT') {
    if (s.sawPlay && !s.userStop && !s.finished) { s.finished = true; s.state = 'stopped'; return status({ finished: true }); }
    if (s.sawPlay) s.state = 'stopped';
  }
  status();
}

module.exports = { init, discover, select, addSpeaker, removeSpeaker, load, play, pause, seek, volume, stop, list };
