# SyncView

Watch a video together in a private room. Each person plays the video on their own device. SyncView shares playback controls, a queue, and a small text chat. It never uploads the video.

This desktop preview uses the [SyncView relay](https://syncview.syncview.workers.dev/privacy). Both viewers need builds configured for the same relay. The local development build connects only to this computer. See [build and release instructions](RELEASE.md) for a shared build.

## Try it locally

Use Node.js 24 and pnpm 11. Run these commands from the project folder.

```sh
pnpm install --frozen-lockfile
pnpm local
pnpm relay
```

Leave the relay running. Open two browser profiles and install the same build in each.

- In Chromium, open the extensions page, turn on **Developer mode**, choose **Load unpacked**, and select `.output/chrome-mv3-localdev`.
- In Firefox 142 or later, open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select the manifest in `.output/firefox-mv3-localdev`. Restarting Firefox removes the temporary add-on.

## Watch together

1. Open a public HTTPS video. Click SyncView, choose a nickname, and select **Start watching together**. You can set a room password first.
2. Share the invite privately. Send any password separately. The address and title of your page go to the room, so avoid pages with access tokens or personal information.
3. In the second profile, open the invite and click SyncView, or paste the invite into **I have an invite**. Check the destination before opening the video. If you already have the same video open, paste the invite there and choose **Use this tab once** to skip a permanent site grant.
4. Select **Resync me** or press **Alt+Shift+Y** if playback drifts. Change the shortcut in your browser if another extension uses it.

Use **I’m ready** to check who has settled in. **Go to video** brings your player back into focus. Under **Playback tools**, replay ten seconds, save up to ten moments for this video, or adjust your personal timing by up to two minutes. Jumping to a saved moment moves the whole room. The saved list stays private.

Guests can suggest one video at a time under **Up next**. The host can review each address, add it to the queue, and move an entry to the front. Use Settings to rename yourself or mute reactions.

The host can lock the room, restrict controls, wait for buffering, pick the next video, or transfer ownership. To exclude someone or change the password, create a replacement room in Settings. Everyone disconnects and the host shares a fresh invite with the remaining viewers.

## Permissions and privacy

SyncView uses `activeTab` to read the selected page when you click the toolbar icon, `scripting` to connect the player, and `storage` for session recovery. Grant access to one site when joining or opt into all HTTPS sites in Settings. Only the selected video tab needs the player script. Embedded players may require access to another site.

The invite contains the room secret. The background script derives separate authentication and encryption keys with Web Crypto. Passwords use PBKDF2 with SHA-256 and 600,000 iterations. Room content uses AES-GCM. The relay sees connection metadata, room membership, settings, and message types. It retains encrypted room snapshots and hashed credentials. It does not keep a chat log. Members can save anything they receive.

Keep the link private. Anyone with the full link and password can join an unlocked room. Links can remain in browser history and on the clipboard. Use the popup to paste an invite directly if you prefer to avoid the landing page.

## Development

Run these in a second terminal while the local relay is running.

```sh
pnpm check
pnpm test
pnpm exec playwright install chromium
node tests/browser.mjs
pnpm audit
```

The browser test runs two disposable Chromium profiles. It generates its own video, grants only the fixture site in a temporary copy of the extension, and checks control latency, drift, seeking, speed, chat, and queue changes. It uses PowerShell 7 on Windows or OpenSSL on Linux for a temporary test certificate.

After building the shared preview, run `node tests/sites.mjs youtube` or `node tests/sites.mjs html` for optional tests against public video pages. These tests contact the video site and the configured relay. They use disposable profiles with access to the test site.

See [browser and site coverage](SUPPORT_MATRIX.md) before relying on a player. Report bugs with browser version, site, and steps to reproduce. Leave invites, credentials, and private URLs out of reports.

[MIT license](LICENSE)


