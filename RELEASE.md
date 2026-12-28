# Build a shared preview

Use Node.js 24 and pnpm 11.25.0. Run these PowerShell commands from the repository root.

1. Install the pinned tools with `pnpm install --frozen-lockfile`.
2. Run the tests in the [README](README.md). Check the [support matrix](SUPPORT_MATRIX.md).
3. Set the public relay address and build both packages.

```powershell
$env:SYNCVIEW_RELAY = 'https://syncview.syncview.workers.dev'
pnpm zip
```

4. Inspect the manifests in `.output/chrome-mv3` and `.output/firefox-mv3`. The home page must use HTTPS. The connection policy must point to the matching WSS origin. Keep the source archive separate from the extension ZIPs.
5. To verify the live relay with generated video and temporary rooms, set `$env:TEST_WORKER = $env:SYNCVIEW_RELAY` and run `node tests/browser.mjs`. Clear the variable before local testing.

## Install a preview

1. Extract the ZIP for your browser.
2. In Chrome, Brave, Opera, or Edge, open the browser’s extension manager. Enable developer mode, choose **Load unpacked**, and select the folder containing `manifest.json`.
3. In Firefox, open `about:debugging#/runtime/this-firefox`. Choose **Load Temporary Add-on** and select the Firefox manifest. Temporary installs last until you close Firefox.
4. Pin SyncView to the toolbar. Each person needs a separate profile and access to the same video.

## Run your own relay

1. Open a [Cloudflare Workers](https://developers.cloudflare.com/workers/get-started/guide/) Free account and choose a workers.dev subdomain.
2. Run `pnpm exec wrangler login`. Use the account that owns the relay. Check `pnpm exec wrangler whoami`.
3. Review `wrangler.jsonc`. Pick a unique Worker name and unused rate limit namespace IDs if the account already runs other projects. Keep the SQLite migration.
4. Run `pnpm exec wrangler deploy --dry-run`. Check the room and rate limit bindings. Deploy with `pnpm exec wrangler deploy`.
5. Wait for the HTTPS certificate. Check the privacy page under `/privacy`. Put the new HTTPS origin in `SYNCVIEW_RELAY` and rebuild. Distribute the same build to everyone.

The relay has no paid fallback. Review Worker requests, Durable Object duration, and SQLite writes in Cloudflare before expanding the test group. A free quota can run out even if viewers are idle.

## Before a store release

Verify the name and icon in the target stores and trademark databases. Test the final ZIPs on every advertised site. Review the privacy policy, data declarations, and permission prompts against the exact build. Have someone independent review room security. Use real screenshots with private links hidden.

- [Chrome Web Store](https://developer.chrome.com/docs/webstore/register). Enable two-step verification on the developer account. Register, upload the Chromium ZIP, and complete the privacy and permission forms. Only the account owner should pay registration fees.
- [Firefox Add-ons](https://extensionworkshop.com/documentation/publish/submitting-an-add-on/). Upload the Firefox ZIP and separate source archive. Include build versions, the public relay origin, and the commands above. Check the data collection declarations and request signing.
- [Microsoft Edge Add-ons](https://learn.microsoft.com/en-us/microsoft-edge/extensions-chromium/publish/publish-extension). Register in Partner Center. Test the Chromium package on Edge, then upload it with the listing and privacy URL.

Describe the single purpose as synchronizing video playback for invited viewers. Disclose the shared URL, page title, player activity, nickname, communications, and room authentication data. Explain that the relay handles encrypted content and connection metadata. The extension does not sell data, serve ads, or load remote executable code. Use the permission explanations in the README.

