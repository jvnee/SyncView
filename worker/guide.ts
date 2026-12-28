import { signals, type Signal } from '../shared/indicators'
const help: Record<Signal, string> = {
  'In sync': 'The player is following the room.',
  Connecting: 'SyncView is connecting to the room.',
  Loading: 'The video is opening. Wait for the player to load.',
  'Click to join playback': 'The browser blocked autoplay. Press Play on the video.',
  Away: 'This person stepped away. They’re still in the room.',
  Buffering: 'The player needs more video data before it can continue.',
  'Falling behind': 'SyncView is catching up. Choose Resync me if the delay persists.',
  'In an ad': 'This viewer is watching an ad. The room can resume when it ends.',
  'Different video': 'Choose Watch to open the video everyone else is watching.',
  Disconnected: 'The connection dropped. Choose Reconnect if it doesn’t return.',
  'Video unavailable': 'The site stopped playback. Choose Retry playback.',
  'No video found': 'Start the video or choose a player under Playback tools.',
}
export const guideStyle = `
.guide{max-width:800px}
.guide h1{font-size:clamp(32px,5vw,46px);margin-top:30px}
.guide h2{margin:22px 0 8px}
.guide ul{list-style:none;padding:0 18px;margin:0;background:var(--card);border-radius:18px}
.guide li{padding:13px 0;display:grid;align-items:center;grid-template-columns:30px 178px 1fr;gap:12px}
.guide li+li{border-top:1px solid var(--line)}
.guide li svg{display:block;width:28px;height:28px}
.guide footer{margin-top:20px;display:flex;gap:12px;align-items:center;color:var(--sub)}
.guide a{margin-inline-start:auto;font-size:14px;letter-spacing:0}
@media(max-width:660px){.guide li{grid-template-columns:30px 1fr;gap:2px 12px}.guide li svg{grid-row:1/3}.guide li p{grid-column:2}}
`
const groups = [
  ['green', 'In sync', '#39d88a', '#063922'],
  ['yellow', 'Waiting or catching up', '#ffcc49', '#502f01'],
  ['red', 'Needs attention', '#fb6367', '#410508'],
] as const
export const guide =
  `<p class="lead">In People, hover over an icon or focus it with Tab to see the status.</p>` +
  groups
    .map(
      ([color, heading, fill, stroke]) => `
<h2>${heading}</h2><ul>${(Object.keys(signals) as Signal[])
        .filter((key) => signals[key][0] === color)
        .map(
          (key) => `
<li title="${help[key]}"><svg aria-hidden="true" viewBox="0 0 28 28"><circle cx="14" cy="14" r="14" fill="${fill}"/><path transform="translate(2 2)" d="${signals[key][1]}" fill="none" stroke="${stroke}" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round"/></svg><strong>${key}</strong><p>${help[key]}</p></li>`,
        )
        .join('')}</ul>`,
    )
    .join('') +
  `<footer><svg width="28" height="22" viewBox="0 0 26 20" aria-hidden="true"><path fill="#39d88a" d="M0 2Q5 2 9 6L10 1L12 4H14L16 1L17 6Q21 2 26 2Q23 6 25 11Q20 10 19 15Q15 14 13 19Q11 14 7 15Q6 10 1 11Q3 6 0 2Z"/><path d="M11 9V8a2 2 0 0 1 4 0v1" fill="none" stroke="white" stroke-width="1.4"/><rect x="10" y="9" width="6" height="4.5" fill="white" rx="1"/></svg>The green bat beside the video means the room requires a password.</footer>`
