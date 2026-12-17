const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tracklight', {
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  walk: root => ipcRenderer.invoke('walk', root),
  checkFolder: p => ipcRenderer.invoke('check-folder', p),
  watchFolders: paths => ipcRenderer.invoke('watch-folders', paths),
  onFoldersChanged: cb => ipcRenderer.on('folders-changed', () => cb()),
  folderStats: paths => ipcRenderer.invoke('folder-stats', paths),
  mbGroups: id => ipcRenderer.invoke('mb-groups', id),
  mbRgOf: id => ipcRenderer.invoke('mb-rg-of', id),
  meta: abs => ipcRenderer.invoke('meta', abs),
  forgetRoot: p => ipcRenderer.invoke('roots-forget', p),
  svcKeys: () => ipcRenderer.sendSync('svc-keys-get'),
  setSvcKey: (k, v) => ipcRenderer.invoke('svc-key-set', k, v),
  http: (url, opt) => ipcRenderer.invoke('http', url, opt || {}),
  albumArt: (artist, album) => ipcRenderer.invoke('album-art', artist, album),
  artistArt: name => ipcRenderer.invoke('artist-art', name),
  artistPic: name => ipcRenderer.invoke('artist-pic', name),
  pickImage: () => ipcRenderer.invoke('pick-image'),
  version: () => ipcRenderer.invoke('app-version'),
  platform: process.platform,
  lyrics: q => ipcRenderer.invoke('lyrics', q),
  npState: d => ipcRenderer.send('np-state', d),
  trayConfig: d => ipcRenderer.send('tray-config', d),
  onMediaCmd: cb => ipcRenderer.on('media-cmd', (_e, c) => cb(c)),
  titleBar: (c, s) => ipcRenderer.invoke('title-bar', c, s),
  update: {
    get: () => ipcRenderer.invoke('update-get'),
    check: () => ipcRenderer.invoke('update-check'),
    install: () => ipcRenderer.invoke('update-install'),
    onStatus: cb => ipcRenderer.on('update-status', (_e, d) => cb(d))
  },
  integ: Object.fromEntries(['spLogin', 'spLogout', 'spStatus', 'spPlaylists', 'spPlaylist', 'spEmbed', 'dcConfig', 'dcSet', 'lfStart', 'lfFinish', 'lfLogout', 'lfStatus', 'lfNow', 'lfScrobble', 'lbLogin', 'lbLogout', 'lbStatus', 'lbNow', 'lbScrobble']
    .map(n => [n, (...a) => ipcRenderer.invoke('integ-' + n, ...a)])),
  dzTracks: q => ipcRenderer.invoke('dz-tracks', q),
  mbTracks: id => ipcRenderer.invoke('mb-tracks', id),
  cast: {
    discover: () => ipcRenderer.invoke('cast-discover'),
    select: id => ipcRenderer.invoke('cast-select', id),
    load: m => ipcRenderer.invoke('cast-load', m),
    play: () => ipcRenderer.invoke('cast-play'),
    pause: () => ipcRenderer.invoke('cast-pause'),
    seek: t => ipcRenderer.invoke('cast-seek', t),
    volume: v => ipcRenderer.invoke('cast-volume', v),
    stop: () => ipcRenderer.invoke('cast-stop'),
    onDevices: cb => ipcRenderer.on('cast-devices', (_e, d) => cb(d)),
    onStatus: cb => ipcRenderer.on('cast-status', (_e, d) => cb(d))
  }
});
