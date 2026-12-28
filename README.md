![SyncView](docs/banner.svg)

<p align="center"><strong>Watch together in a private room for up to 12 people.</strong><br>
Play, pause or skip ahead and your friends’ players follow along.</p>

<p align="center"><a href="#install">Install</a> · <a href="#watch-together">Watch together</a> · <a href="https://join.syncview.workers.dev/privacy">Privacy</a> · <a href="#build-a-shared-preview">Build your own</a></p>

![Chat, a five-person room and settings in SyncView](docs/showcase.png)

## Install

SyncView is a desktop preview. Everyone needs the same preview and access to the video. Extract the ZIP for your browser, then pin SyncView to the toolbar.

| Browser | Build | Where to install |
| --- | --- | --- |
| Firefox 142+ | Firefox | Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on** and select `manifest.json`. Repeat after restarting Firefox. |
| Opera | Chromium | Open `opera://extensions`, enable **Developer mode** and click **Load unpacked**. Select the extracted folder. |
| Brave | Chromium | Use **Load unpacked** at `brave://extensions` in developer mode. |
| Chrome 116+ | Chromium | Use **Load unpacked** at `chrome://extensions` in developer mode. |
| Edge | Chromium | Use **Load unpacked** at `edge://extensions` in developer mode. |

No ZIP yet? [Build both packages](#build-a-shared-preview).

## Watch together

1. Open a video, click **SyncView** and enter your name.
2. Choose **Start watching together**. SyncView shares the current page with the room. You can set a password first.
3. Send the copied invite to your friends. Use **Copy invite** if you need it again. Send the password separately.
4. Friends open the invite, click **SyncView**, enter their name and confirm **Join room**. They can also paste it under **I have an invite**.
5. Check the site and click **Watch**. Allow access if prompted. If the browser pauses the video, click play once.

To change videos, open another video tab and choose **Share this tab instead**. Your friends can click **Watch** when they’re ready. Each person streams directly from the video site.

### During a room

- **Resync me** catches you up. The default shortcut is **Alt+Shift+Y**.
- **Playback tools** lets you choose an embedded player, check buffering and timing, replay ten seconds or save a moment. Jumping to a moment moves everyone.
- [**People**](https://join.syncview.workers.dev/indicators) shows a green check for synced players, amber icons for delays and ads, and red icons for disconnections and playback errors. Hover or focus an icon for details.
- When SyncView detects a YouTube ad, it pauses the room until the last detected ad finishes. The host can continue without waiting. Ads still play on each site.
- **Next episode** appears on supported video routes. Confirm before sharing a new episode outside YouTube. Guests choose **Watch** to open it.
- **Settings** lets you choose English, Arabic, Spanish, French or German, and select a personal subtitle language for compatible HTML caption tracks. Site-specific players may use their own caption controls.
- **Fullscreen chat** is off by default. Turn it on under **Settings → Chat**. The panel opens when someone writes to you and disappears after seven seconds unless you’re using it. The video page may observe keystrokes, and native video-only fullscreen cannot show the chat panel.
- **Chat** shows an unread count. Hover over a message or focus it to see when it arrived.
- **Settings → Appearance → Show Up next** turns on suggestions and the shared queue for you. Hiding the tab keeps the queue intact.
- **Rejoin** returns a guest to the last room they left for up to ten minutes. Choose **Forget** on a shared computer.

**Settings → Host controls** lets you lock the room, restrict playback controls or pause for buffering. Guest approval starts off. Turn it on to compare a guest’s code before admitting them. **Revoke invite** blocks new arrivals for the rest of the session. Existing viewers stay connected. If you disconnect for 90 seconds, another viewer takes over unless you turn off automatic handoff.

**Step away** tells the room you’re taking a break. Choose **I’m back** to catch up. Under **Settings → Playback**, turn on **Keep saved moments** to remember your bookmarks on this device. Turn it off to clear them.

Use **···** beside a friend to transfer hosting. To replace an invite, change the password in Settings and send the new link only to people you want back.

### Video support

Start with a YouTube watch page or a standard HTML video. Site permissions, ads, protected players and different live windows can interrupt sync. You still need your own access to paid content. Chrome and Firefox can join the same room. If Firefox blocks autoplay, press play in the video to catch up. If the site stops playing, choose **Retry playback** to reload the video tab. Other browsers and subscription services still need testing.

## Permissions and privacy

SyncView uses `activeTab` to read the selected page when you click the toolbar icon, `scripting` to connect the player, and `storage` for session recovery. Grant access to one site when joining or opt into all HTTPS sites in Settings. Chromium uses the favicon permission to display site icons from the browser. Only the selected video tab needs the player script. Embedded players may require access to another site.

The invite contains the room secret. The background script derives separate authentication and encryption keys with Web Crypto. Passwords use PBKDF2 with SHA-256 and 600,000 iterations. Room content uses AES-GCM. The relay sees connection metadata, room membership, settings, and message types. It retains encrypted room snapshots and hashed credentials. It does not keep a chat log. Members can save anything they receive.

Keep the link private. Anyone with the full link and any required password can join unless the host restricts access. Links can remain in browser history and on the clipboard. Use the popup to paste an invite directly if you prefer to avoid the landing page.

## Build a shared preview

Use Node.js 24 and pnpm 11. Run these commands in PowerShell.

```powershell
pnpm install --frozen-lockfile
$env:SYNCVIEW_RELAY = 'https://join.syncview.workers.dev'
pnpm zip
```

Use the Chrome or Firefox ZIP in `.output`. Everyone in a room needs the same relay. To host your own, review `worker/wrangler.jsonc`, run `pnpm exec wrangler deploy --config worker/wrangler.jsonc` from an authenticated account and rebuild with your own HTTPS address.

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

Report bugs with browser version, site, and steps to reproduce. Leave invites, credentials, and private URLs out of reports.

[MIT license](LICENSE)


