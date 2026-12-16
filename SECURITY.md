# Security

Please report security problems privately through GitHub: **Security → Report a vulnerability** on this repository, rather than in a public issue.

## How Tracklight protects you
- The window is sandboxed with a strict Content-Security-Policy, so only Tracklight's own code runs.
- It can only read music and cover files inside the folders you choose.
- Spotify, Last.fm, Lidarr and SoulSync credentials are stored encrypted with your operating system's protection (Windows data protection, the macOS Keychain or your Linux keyring).
- Skins can't load anything from the web.
- Updates come only from this repository's GitHub releases, and each release is started and checked on Windows, Mac and Linux before it's published.
