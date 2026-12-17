# Tracklight

A Spotify-style desktop music player for your own music library, with Lidarr built in.

- Plays local and NAS music folders, reads tags and artwork, finds missing covers and artist photos online
- Liked songs, playlists, queue, shuffle and repeat, media keys and system media controls
- Lidarr: search and add artists, monitor albums, wanted list, download queue, upcoming releases
- Plays to speakers on your network: Google Cast and DLNA/UPnP (including Sonos), on several at once
- MusicBee-style tag editor: fix titles, artists, track numbers, years, genres and covers, or fill them in from MusicBrainz; a Tag check page finds albums that need it
- Imports Spotify playlists and gets the missing songs through Lidarr
- Search artists, albums and songs to add to Lidarr
- Discord Rich Presence and Last.fm scrobbling
- Skins (Classic, Deck, Editorial, Compact) and your own themes, shareable as a code or .tlskin file
- A yearly Tracklight Recap from your own listening history, kept on your PC
- Local folders, mapped drives and network shares
- Updates itself from this repository's GitHub releases

## Building

Builds for Windows (.exe installer), macOS (universal .dmg and .zip) and Linux (AppImage and .deb). The Release workflow builds all three.

Needs Node 20+, Python 3 and (for the Windows installer on Linux) the NSIS that electron-builder downloads.

```
npm install
npm start        # run it
npm run dist     # build dist/Tracklight-Setup-<version>.exe, its blockmap and latest.yml
```

To release: bump `version` in package.json, add a section to CHANGELOG.md, commit, then push a tag `v<version>`. The Release workflow builds the Windows, Mac and Linux versions and publishes the GitHub release. Windows and the Linux AppImage update themselves; the Mac app and the .deb show a Download button, because macOS only installs updates for apps signed with a paid Apple certificate. Installed copies pick it up within a few hours, or straight away from Settings → Updates.

## Installing on a Mac or Linux

- **Mac:** open the .dmg and drag Tracklight into Applications. It isn't notarised by Apple, so the first time, right-click Tracklight and choose Open (on macOS 15, open it once, then go to System Settings → Privacy & Security and click Open Anyway).
- **Linux:** the AppImage runs anywhere (make it executable, then open it) and updates itself. The .deb installs on Debian, Ubuntu and Mint.
