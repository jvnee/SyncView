# Browser and player coverage

Tests run in two disposable Chromium profiles on the same computer. The fixture uses a generated WebM clip. The public site checks use the deployed relay. Test manifests pre-grant the selected site, so browser permission prompts still need a manual check.

| Browser | Verified | Still to check |
| --- | --- | --- |
| Chromium for Testing | Two profiles, password room, follow, play, pause, seek, speed, chat, ready state, queue, offsets, and saved moments on both local and deployed relays | Native prompts, long sessions, separate devices |
| Firefox desktop | Manifest validation and temporary installation | Playback, reconnect, and interoperability |
| Brave, Opera, Edge, Chrome stable | Shared Chromium build only | Installation, permissions, shortcuts, and playback in each browser |

| Player | Coverage |
| --- | --- |
| Standard HTML5 video | Local fixture and W3Schools HTML Video page. Paused late join, play, pause, seek, and speed changes passed |
| YouTube watch page | Public Big Buck Bunny video. Paused late join, play, pause, seek, and speed changes passed |
| YouTube Shorts, ads, and embeds | Untested |
| Vimeo | Human verification prevented playback testing |
| Dailymotion, Drive, Twitch VOD | Generic adapter only. Untested |
| Twitch and YouTube live | Untested. Different live windows can prevent matching positions |
| Netflix and Prime Video | Untested. Protected players may reject controls |

## Manual checks

1. Use separate profiles. Deny a site permission, then grant it. Confirm other tabs keep playing independently.
2. Start a room with multiple videos and pick a different player. Check an embedded player and an open shadow root.
3. Join while the host is playing. Test blocked autoplay, buffering, a real ad, and changing episodes. Confirm new sites require approval.
4. Switch to host-only playback, transfer the role, lock the room, and replace the invite. Confirm the old link fails.
5. Disconnect one profile, reconnect, close the popup, and suspend the background process. Check playback and membership after each change.
6. Check keyboard navigation, screen reader labels, high zoom, both themes, and reduced motion.
7. Record 30 play and pause events on separate networks, then measure drift for 15 minutes. Aim for under 500 ms for both. Compare idle CPU use and network traffic with the extension disabled.

Use your own provider account. SyncView cannot bypass ads, DRM, or subscriptions.


