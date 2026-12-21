# Changelog

## 1.8.3
- Fixed: Connect ListenBrainz could look like it did nothing. It now shows a clear message if the token is missing or wrong, shows that it is connecting, and gives up with an explanation after 15 seconds if ListenBrainz doesn't answer

## 1.8.2
- Menus and navigation lists (the sidebar, Settings sections, right-click menus, the Collection menu and the speaker list) now always have square corners. The button shape setting only changes buttons
- The selected Settings section no longer has a coloured stripe down its left edge

## 1.8.1
- Lagoon skin: the bottom bar now has a gradient in the colour of the album cover that's playing, like Music Assistant

## 1.8.0
- Tag editor: right-click a song or album and choose Edit tags. Change the title, artist, album, album artist, year, genre, track and disc numbers for one song or a whole album at once, and set the cover (from a file or found online). Undo straight after saving
- Find tags online: Tracklight looks the album up on MusicBrainz, shows the matching releases, fills in every song's details and fetches the cover. Changes are highlighted so you can check them before saving
- Tag check (Collection menu, or Settings → Library): lists albums with no cover, missing track numbers, no year or genre, mixed album artists or duplicate songs, with buttons to fix each one
- Play on several speakers at once: connect to one, then tick others under "Also play on". Sonos speakers with a Sonos main speaker join a proper Sonos group and stay in sync

## 1.7.1
- Fixed: 1.7.0 could find no songs (or mix up their details) when scanning your music folders. Your library is rebuilt automatically after updating
- The release checks now scan a test song on Windows, Mac and Linux before anything is published, so a broken scanner can't ship again

## 1.7.0
- Fixed: since 1.5.0, newly scanned songs lost their track number, disc number, album artist and genre (the tag reader renamed them). Tracklight re-reads your tags once after updating to put them back
- Crossfade between songs (Settings → Playback), with gapless playback and an option to play albums straight through
- Volume levelling: loud songs are turned down to a common loudness, using ReplayGain tags or a one-off measurement Tracklight remembers
- Synced lyrics in a new Lyrics tab beside the queue: from the song's tags, a .lrc file beside it, or LRCLIB. Lines follow along and you can click one to jump there
- ListenBrainz scrobbling, alongside or instead of Last.fm (Settings → Accounts)
- New Lagoon skin, in the style of Music Assistant: a navigation column listing your library, rounded cards, Roboto and a light-blue accent

## 1.6.0
- Smoother pause and play: the sound fades out and back in over a split second, instead of cutting and stuttering as the audio device wakes up
- Tracklight remembers what you were listening to: the song, the queue and where you were, ready to carry on when you open it again
- Tray icon with what's playing and Play/Pause, Next, Previous, Show and Quit. Minimising sends Tracklight to the tray (on by default), and you can choose to keep playing in the tray when you close the window (Settings → Appearance → Window and tray)
- Windows: Previous, Play/Pause and Next buttons in the taskbar preview when you hover over Tracklight's icon
- Playback keeps running at full speed in the background, so song changes and scrobbles happen on time while Tracklight is hidden

## 1.5.1
- Collection in the top menu has a hover menu: Albums, Artists, Songs, Playlists and Favourites, each with how many you have and the one you're on marked
- Collection tabs have their own links (#library-artists and so on), so Back and Forward return to the right tab
- Hover menus close as soon as you pick something, so they don't cover the page

## 1.5.0 (security)
A full security review. Nothing here was known to be exploited; these close every hole found and harden the rest.
- The app's window is sandboxed and has a strict Content-Security-Policy: only Tracklight's own code can run, so even text that slipped past escaping couldn't execute
- File access is limited to the music folders you chose, and only to music and cover files in them. The unused "read any file" function is gone
- The window can't be navigated away from Tracklight, and camera, microphone, location and similar permission requests are refused
- Lidarr and SoulSync API keys are now stored encrypted with your Spotify and Last.fm sign-ins, and removed from the settings file
- Skins: custom CSS can no longer load anything from the web (which could have tracked you or leaked what's on screen). Images embedded in the skin still work
- Speakers: a speaker on your network can only point Tracklight at itself, control commands stay on that device, and the music server stops when you stop casting
- Lidarr requests only follow redirects on the same server, so the API key can't be forwarded elsewhere
- Spotify sign-in ignores any request that isn't Spotify's reply
- Test switches are ignored in the installed app, and the app can't be run as plain Node.js or with debugging flags (Electron fuses)
- Updated music-metadata (fixes crashes from malformed files), electron-updater and the Google Cast library's protobufjs; no known vulnerabilities in the shipped app
- Every release is now started and checked on Windows, Mac and Linux before it's published

## 1.4.1
- Squircle buttons are real squircles now (superellipse corners), instead of stretched rounded corners. Round buttons become true squircles; wider buttons get squircle ends or corners
- Updated to Electron 45 (from 33, which no longer gets security fixes)
- Collection → Playlists has an Import playlist card, so every skin can import from Spotify or a CSV file

## 1.4.0
- Settings is split into sections (Appearance, Library, Downloads, Accounts, You and Recap, About and updates) with a menu down the side, and a "Find a setting" search
- Button shape per skin: keep the skin's own, or switch to squircles (rounded squares)
- Fonts per skin: change the text font and heading font of any skin without making a new one
- Five more fonts: Manrope, DM Sans, IBM Plex Sans, Playfair Display and JetBrains Mono, plus your system's own font

## 1.3.5
- Artist photos in download results: SoulSync doesn't send artist pictures, so Tracklight now looks them up (on Deezer, by exact name) for search results, the Downloads artist list and artist pages

## 1.3.4
- Fixed cover.jpg and folder.jpg files in album folders not being used as album covers

## 1.3.3
- The Lidarr and SoulSync menu items are now one Downloads item. With both turned on, hover over it to choose which one to use
- Deck skin: the favourite heart sits beside the song title

## 1.3.2
- The download bar has an × to hide it until a new download starts, and Settings → Download services can turn it off completely
- Fixed SoulSync downloads showing as "408 × [object Object]": names are read properly, falling back to the file's folder names
- Deck skin: more space between the playback buttons and the progress bar, and the speaker, queue and volume controls now sit at the bottom of the player, set apart by a line

## 1.3.1
- SoulSync: when SoulSync refuses the API key (403), Tracklight now shows SoulSync's own reason and how to fix it, instead of just "SoulSync replied 403". The usual cause is a Read key: the /lidarr connection needs an Admin key

## 1.3.0
- New Tracklight skin, now the default: tabs along the top, and a player bar with the controls on the left and the song in the middle. Square corners. Classic, Deck, Editorial and Compact are still in Settings → Appearance
- The player stays at the bottom in every skin (Editorial and Compact had it on top)
- Mini player: make the window small and Tracklight becomes just the player. Tall and narrow shows a big cover; short and wide is a single strip; very small keeps only the song and controls
- Mac and Linux versions: a universal Mac app (Apple silicon and Intel) and a Linux AppImage and .deb

## 1.2.0
- Skins: choose Classic, Deck, Editorial or Compact in Settings → Appearance. Each has its own layout, colours, fonts and home page
  - Deck: tabs across the top and a big now-playing panel with hardware-style controls
  - Editorial: light, magazine-style home with the player docked on top
  - Compact: an icon rail, the player on top and your albums as a sortable table
- Make your own skin: pick a layout, every colour, the fonts, heading style and corner shape, with live preview, plus optional custom CSS
- Share skins as a code (TLSKIN1:…) or a .tlskin file, and import other people's
- The window's title bar follows the skin's colours

## 1.1.1
- Wrapped is now called Tracklight Recap

## 1.1.0
- First-run setup: pick a name (or a random musical pun) and choose your download services
- SoulSync support alongside Lidarr, through SoulSync's Lidarr compatible API. Choose Lidarr, SoulSync, both or neither; the menu shows only the ones you use
- Downloads bar along the bottom: "Downloading Artist × Album 42%", from Lidarr and SoulSync
- Adding an artist now lists their albums, EPs, singles and other releases to tick, instead of a vague monitor setting; the artist page waits for the album list instead of showing nothing
- Remove an artist, with the choice to keep or delete their files
- Search by MusicBrainz ID or link
- Spotify import: choose which albums to fetch, and a step-by-step guide to connecting your own Spotify safely
- Music folders are watched and the library updates by itself (on by default, in Settings)
- Storage: music size per folder, drive space and the total
- Settings moved to the menu on the left
- Rounder buttons and controls, "Collection" and "Favourites" in place of Spotify's names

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
