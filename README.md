![SyncView](docs/banner.svg)

<p align="center">Watch the same video with up to 12 people. When someone pauses, everyone pauses.</p>
<p align="center"><a href="https://join.syncview.workers.dev/features">Features</a> · <a href="#watch-together">How to watch</a> · <a href="#installation">Installation</a> · <a href="https://join.syncview.workers.dev/indicators">Player icons</a> · <a href="https://join.syncview.workers.dev/privacy">Privacy</a></p>

![Chat, a five-person room and settings in SyncView](docs/showcase.png)

## Watch together

Enter your nickname and a room name, then choose **Create room**. Friends can use your invite link or enter the room name and choose **Join room**. You can create the room before opening a video.

Passwords are optional. Without one, anyone who guesses the room name can join unless you restrict access. If you set a password, friends need it even when they use the link.

For a private invite link, leave the room name blank.

1. Open a video, click SyncView and enter your name.
2. Choose **Start watching together**. Add a password first if you want one.
3. Send the invite privately. If you set a password, share it separately.
4. Friends open the invite, click SyncView and choose **Join room**, then **Watch**.

Everyone needs the extension and access to the video. Each browser streams directly from the video site. If a browser blocks autoplay, press Play once.

### During a watch party

- **Resync me** catches you up. The default shortcut is `Alt+Shift+Y`.
- The moon button marks you **AFK**. Click it again to catch up.
- **Playback tools** lets you choose an embedded player, check for delays or save a moment. Your bookmarks are private. Jumping to one moves everyone.
- **Share this tab instead** switches the room to a different video. Opening the popup on another tab keeps the current video playing. Guests can turn off autoplay in **Settings → Playback**.

Under **Settings**, turn on **Up next** in Appearance to share a queue. In Chat, you can let incoming messages appear over a fullscreen video. Use this only on sites you trust. The page may see what you type.

Under **Host controls**, you can approve new guests, lock the room or limit playback controls to yourself. Guest approval and automatic host handoff are off by default. **Revoke invite** keeps current viewers connected and stops anyone new from joining. Open the **···** menu beside a name in **People** to assign a co-host, transfer hosting or kick someone.

Co-hosts can share videos, control playback, manage the queue, review join requests and kick guests. Only the host can remove co-hosts, change roles, edit room settings or end the room. Kicking someone turns on guest approval. Anyone with the invite can ask to come back. Verify their guest code before approving.

## Installation

The desktop extension works with YouTube and standard HTML video players. Some embedded players need additional site access. Protected video, ads and live streams can interrupt sync.

To build both packages from source, use Node.js 24 and pnpm 11.25.0.

```sh
pnpm install --frozen-lockfile
pnpm zip
```

The packages and unpacked extensions are in `.output`. The default build uses the hosted SyncView relay. No API key is required.

| Browser | Load a development build |
| --- | --- |
| Firefox 142+ | Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on** and select `.output/firefox-mv3/manifest.json`. Repeat after restarting Firefox. |
| Chrome 116+, Brave, Edge or Opera | Open the browser’s extensions page, enable developer mode and choose **Load unpacked**. Select `.output/chrome-mv3`. |

## Privacy

SyncView connects to the video tab you choose. It requests access to HTTPS sites so it can find embedded players. As host, opening SyncView on a YouTube video shares it with the room by default. New episodes in the shared tab can also be shared automatically. Turn off **Auto-share videos** in Playback to choose each one yourself. Your display name stays saved in this browser. Chromium uses the favicon permission to show the site icon.

Your browser encrypts the shared video link, title, playback events, names, chat, reactions, status and queue. The relay handles connection metadata and stores encrypted room snapshots. It keeps no chat history. Anyone admitted to the room can read shared content.

Rooms close after 24 hours or ten minutes empty. On a shared computer, choose **Forget** to clear the temporary rejoin shortcut.

## Development

Run `pnpm check` to build both extensions and check types. Run `pnpm test` for the protocol and playback tests.

For an end-to-end test, run `pnpm exec playwright install chromium` and then `node tests/browser.mjs`. This opens two disposable browser profiles and sends test events through the configured relay.

Report bugs with the browser version, video site and steps to reproduce. Leave out invite links, passwords and private URLs.

[MIT license](LICENSE)


