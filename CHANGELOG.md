# Changelog

## 1.0.4
- Discord Rich Presence works for everyone with no setup: Tracklight's own Discord application is built in, and it is on by default (turn it off in Settings)
- Discord now finds cover art for far more songs: it tries Deezer by album and by song, then Apple's iTunes catalogue, and falls back to the Tracklight icon

## 1.0.3
- Paste a Spotify playlist link without signing in: public playlists import up to their first 100 songs (sign in for longer or private playlists). Tracklight finds each missing song's album before asking Lidarr.
- The Wrapped card only appears once you have some listening to show

## 1.0.2
- New red look in place of green
- Import Spotify playlists: sign in with Spotify, or import a CSV from exportify.app. Songs are matched to your library, and Lidarr can fetch the missing ones by adding the artists and searching only the albums those songs are on. The playlist fills in as downloads arrive.
- Get new music with Lidarr on the search page: search artists, albums and songs; open any album to see its tracklist and add just that album
- Album pages for Lidarr albums, showing which tracks are downloaded
- Discord Rich Presence: "Listening to" with song, artist, cover and progress
- Last.fm scrobbling, with an offline queue
- Wrapped: Tracklight now keeps a private record of what you play, and every December turns it into your year in music (top songs, artists, album, genre, minutes, listening habits) with a playlist of your top songs
- Add network paths (like \\NAS\Music) and as many music folders as you like; songs on an offline share stay in your library

## 1.0.1
- Play to speakers on your network: Google Cast (Nest, Chromecast) and DLNA/UPnP, including Sonos
- Automatic updates from GitHub releases
- Online album art and artist photos, with options to re-fetch or choose your own
- YouTube and Bandcamp links for music Lidarr is missing

## 1.0.0
- First release: local music library, playlists, queue, Lidarr integration
