# Tracklight

A Spotify-style desktop music player for your own music library, with Lidarr built in.

- Plays local and NAS music folders, reads tags and artwork, finds missing covers and artist photos online
- Liked songs, playlists, queue, shuffle and repeat, Windows media controls
- Lidarr: search and add artists, monitor albums, wanted list, download queue, upcoming releases
- Plays to speakers on your network: Google Cast and DLNA/UPnP (including Sonos)
- Updates itself from this repository's GitHub releases

## Building

Needs Node 20+, Python 3 and (for the Windows installer on Linux) the NSIS that electron-builder downloads.

```
npm install
npm start        # run it
npm run dist     # build dist/Tracklight-Setup-<version>.exe, its blockmap and latest.yml
```

To release: bump `version` in package.json, run `npm run dist`, then create a GitHub release tagged `v<version>` with the `.exe`, `.exe.blockmap` and `latest.yml` from `dist/`. Installed copies pick it up within a few hours, or straight away from Settings → Updates.
