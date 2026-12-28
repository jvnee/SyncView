import { savedMoments, saveMoments, clearMoments } from './bookmarks'
import type { RoomUpdate } from '../../lib/types'
import { messageList } from './messages'
import { indicator } from './status'
import { t, locale, translatePage } from './language'
import { browser } from 'wxt/browser'
import { publicVideo } from '../../lib/episodes'
import { media } from '../../lib/protocol'
import type { State } from '../../lib/types'

const el = (id: string) => document.getElementById(id)!
const field = (id: string) => el(id) as HTMLInputElement
const button = (id: string) => el(id) as HTMLButtonElement
const set = (id: string, value: string) => {
  if (!['title', 'page-title', 'nickname', 'site'].includes(id)) value = t(value)
  if (el(id).textContent !== value) el(id).textContent = value
}
function tag(name: string, value = '', css = '') {
  const node = document.createElement(name)
  node.textContent = value
  node.className = css
  return node
}
function control(text: string, handler: () => unknown) {
  const node = tag('button', t(text), 'compact')
  node.onclick = handler
  return node
}
function hostname(url: string) {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}

function siteIcon(url: string) {
  const host = hostname(url)
  const holder = tag('span', host.charAt(0).toUpperCase(), 'favicon')
  holder.setAttribute('aria-hidden', 'true')
  if (!host) return holder
  const icon = new Image(16, 16)
  icon.alt = ''
  icon.onload = () => holder.replaceChildren(icon)
  if (/(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/.test(host)) {
    icon.src = '/youtube.svg'
  } else if (browser.runtime.getManifest().permissions?.includes('favicon')) {
    const cache = new URL('/_favicon/', location.href)
    cache.searchParams.set('pageUrl', 'https://' + host + '/')
    cache.searchParams.set('size', '32')
    icon.src = cache.href
  } else if (host === site && localIcon) {
    icon.src = localIcon
  }
  return holder
}
function labelSite(id: string, url: string, text: string) {
  const label = el(id)
  if (label.dataset.label === text && label.childNodes.length) return
  label.dataset.label = text
  label.textContent = text
  if (url) label.prepend(siteIcon(url))
}
translatePage()
for (const id of ['indicators', 'privacy'])
  el(id).setAttribute('href', browser.runtime.getManifest().homepage_url + id)
field('keepMarks').checked = localStorage.getItem('keepMarks') === 'true'
field('keepMarks').onchange = () => {
  const enabled = field('keepMarks').checked
  localStorage.setItem('keepMarks', String(enabled))
  if (!enabled) clearMoments()
  else if (state.media) void saveMoments(state.media.url, state.marks)
}
const messages = messageList(el('messages'), locale, t('You'), t('No messages yet.'))
function showMessages() {
  if (!options && !el('chat').hidden && state?.invite) messages.render(state.chat)
}
field('locale').value = locale
field('subtitles').value = localStorage.getItem('subtitles') || 'default'
field('fullscreenChat').checked = localStorage.getItem('fullscreenChat') === 'true'
el('chatPrivacy').hidden = !field('fullscreenChat').checked
function personal() {
  const fullscreenChat = field('fullscreenChat').checked
  const subtitles = field('subtitles').value
  if (state?.invite)
    void browser.runtime.sendMessage({
      type: 'ui',
      action: 'personal',
      fullscreenChat,
      subtitles,
      locale,
    })
}
field('locale').onchange = () => {
  localStorage.setItem('locale', field('locale').value)
  location.reload()
}
for (const key of ['subtitles', 'fullscreenChat']) {
  field(key).onchange = () => {
    localStorage.setItem(key, key === 'subtitles' ? field(key).value : String(field(key).checked))
    el('chatPrivacy').hidden = !field('fullscreenChat').checked
    personal()
  }
}
let localIcon = ''
let state: State
let joining = false
let options = false
let pending = false
let version = 0
let page = ''
let site = ''
let currentVideo = ''
const inviteBase = browser.runtime.getManifest().homepage_url + 'j/'
let dismiss: number

function notify(message: string) {
  set('notice', message)
  window.clearTimeout(dismiss)
  dismiss = window.setTimeout(() => set('notice', ''), 3500)
}

async function send(action: string, data: Record<string, unknown> = {}) {
  if (pending) return false
  const current = ++version
  pending = action !== 'state'
  if (pending) button('joinNamed').disabled = button('connect').disabled = true
  try {
    const next: State = await browser.runtime.sendMessage({ type: 'ui', action, ...data })
    if (current !== version) return false
    render(next)
    if ((action === 'mark' || action === 'forget') && next.media && field('keepMarks').checked)
      await saveMoments(next.media.url, next.marks)
    return !next.error
  } catch {
    set('error', 'Could not reach SyncView. Close the popup and try again.')
    return false
  } finally {
    if (current === version) {
      pending = false
      button('joinNamed').disabled = button('connect').disabled = !!state?.connecting
    }
  }
}

function screens() {
  el('options').hidden = !options
  el('home').hidden = options || !!state.invite
  el('room').hidden = options || !state.invite
  set('settings', options ? 'Done' : 'Settings')
  el('settings').setAttribute('aria-expanded', String(options))
  labelSite('origin', joining ? '' : currentVideo, joining ? t('Private room') : site)
  set('page-title', joining ? 'Join a room' : page || 'Open a video to start')
  set(
    'intro',
    joining
      ? 'You’ll see the video site before opening it.'
      : 'Friends will see this page’s link and title. Only share public video links.',
  )
  el('named').hidden = joining
  el('invitation').hidden = !joining
  field('link').required = joining
  set('mode', joining ? 'Start a room instead' : 'I have an invite')
  const named = !joining && !!field('roomName').value.trim()
  button('joinNamed').hidden = !named
  el('origin').hidden = named && !publicVideo(currentVideo)
  el('password-summary').hidden = named
  if (named) (el('protection') as HTMLDetailsElement).open = true
  field('password').setAttribute('aria-required', String(named))
  set('password-label', named ? 'Password (8 characters or more)' : 'Password (optional)')
  if (named) {
    set('page-title', 'Create or join a room')
    set('intro', 'Create the room first. Friends can join with the same room name and password.')
    set('connect', 'Create room')
    return
  }
  if (joining)
    set(
      'intro',
      state.auto
        ? 'Shared YouTube videos open automatically. You can change this in Playback.'
        : 'You’ll see the video site before opening it.',
    )
  set('connect', state.connecting ? 'Connecting…' : joining ? 'Join room' : 'Start watching together')
}

function confirmAction(question: string, label: string, run: () => unknown, consequence = '') {
  const dialog = el('confirm') as HTMLDialogElement
  set('question', question)
  set('consequence', consequence)
  set('approve', label)
  dialog.returnValue = ''
  dialog.onclose = () => {
    if (dialog.returnValue === 'ok') run()
  }
  dialog.showModal()
}

const actions = el('member-actions') as HTMLDialogElement
const isManager = () => !!state.id && (state.id === state.host || !!state.cohosts?.includes(state.id))
function memberActions(id: string, name: string) {
  const owner = state.host === state.id
  const cohost = !!state.cohosts?.includes(id)
  const container = el('member-buttons')
  container.replaceChildren()
  actions.dataset.id = id
  actions.dataset.cohost = String(cohost)
  actions.dataset.owner = String(owner)
  el('selected-member').textContent = name
  function option(label: string, question: string, description: string, run: () => unknown) {
    const item = control(label, () => {
      actions.close()
      confirmAction(
        t(question).replace('{name}', () => name),
        label,
        run,
        description,
      )
    })
    container.append(item)
    return item
  }
  if (owner) {
    option(
      cohost ? 'Remove co-host role' : 'Make co-host',
      cohost ? 'Remove the co-host role from {name}?' : 'Make {name} a co-host?',
      cohost
        ? 'They’ll stay in the room as a guest.'
        : 'They can share videos, manage playback and the queue, approve requests and kick guests.',
      () => send('cohost', { id, enabled: !cohost }),
    )
    option(
      'Make host',
      'Make {name} the host?',
      'They’ll control the room settings and can end the session for everyone.',
      () => send('transfer', { id }),
    )
  }
  option(
    'Kick from room',
    'Kick {name} from the room?',
    'They’ll disconnect now. New guests will need approval, even with the invite and password.',
    () => send('kick', { id }),
  ).classList.add('kick')
  actions.showModal()
}

const tabs = document.querySelectorAll<HTMLButtonElement>('nav button')
for (const tab of tabs) {
  tab.onclick = () => {
    for (const candidate of tabs) {
      candidate.setAttribute('aria-pressed', String(tab === candidate))
      el(candidate.dataset.view!).hidden = tab !== candidate
    }
    if (tab.dataset.view === 'chat') {
      showMessages()
      el('messages').scrollTop = el('messages').scrollHeight
      markRead()
    }
  }
}

const keys = new Map<string, string>()
function list(id: string, data: unknown, build: () => HTMLElement[]) {
  const key = JSON.stringify(data)
  if (keys.get(id) === key) return
  keys.set(id, key)
  const container = el(id)
  const nodes = build()
  container.replaceChildren(...nodes)
}

const hint: Record<string, string> = {
  Connecting: 'Joining the room',
  Loading: 'Opening the video',
  'Click to join playback': 'Press Play on the video',
  Buffering: 'Waiting for video data',
  'Falling behind': 'Catching up with the room',
  Away: 'Still in the room',
  'No video found': 'Choose a player',
  'Video unavailable': 'Retry playback',
  'Different video': 'Choose Watch',
  Disconnected: 'Trying to reconnect',
  'In an ad': 'Waiting for the ad to end',
  'In sync': 'Following the room',
}
function render(next: State) {
  if (!state) field('name').value = next.name || localStorage.getItem('nickname') || ''
  if (
    (next.connected && next.name && next.name !== state?.name) ||
    (next.connected && !state?.connected)
  ) {
    if (localStorage.getItem('nickname') !== next.name) localStorage.setItem('nickname', next.name)
    field('name').value = next.name
  }
  if (!next.invite && state?.connected) field('roomName').value = ''
  el('room-heading').hidden = !next.roomName && !next.passwordSet
  el('room-name').textContent = next.roomName || t('Private room')
  const changedRoom = state?.invite !== next.invite
  if (changedRoom) {
    messages.clear()
    for (const item of document.querySelectorAll<HTMLDetailsElement>('#people details'))
      item.open = false
    const failedJoin = !!state?.invite && !next.invite && !state.connected && !!next.error
    if (state) joining = failedJoin && !state.roomName
    if ((el('confirm') as HTMLDialogElement).open) (el('confirm') as HTMLDialogElement).close('cancel')
    options = false
    el('fallback').hidden = true
    for (const id of ['manual', 'message', 'url', 'new-password', 'password']) field(id).value = ''
    if (failedJoin && state.roomName) {
      field('roomName').value = state.roomName
      ;(el('protection') as HTMLDetailsElement).open = true
    } else if (failedJoin) field('link').value = state.invite
    else if (next.invite) field('link').value = ''
    tabs[0]?.click()
  }
  if (next.error !== state?.error && /password/i.test(next.error)) {
    ;(el('protection') as HTMLDetailsElement).open = true
    field('password').value = ''
  }
  if (
    next.media &&
    (changedRoom || next.media.url !== state?.media?.url) &&
    field('keepMarks').checked
  ) {
    const url = next.media.url
    void savedMoments(url).then((points) => {
      if (points.length && field('keepMarks').checked && url === state.media?.url)
        void browser.runtime.sendMessage({ type: 'ui', action: 'restoreMarks', url, points })
    })
  }
  state = next
  button('joinNamed').disabled = button('connect').disabled = pending || state.connecting
  if (changedRoom) personal()
  screens()
  const host = !!state.id && state.id === state.host
  const manager = isManager()
  const target = actions.dataset.id ?? ''
  if (
    actions.open &&
    (!manager ||
      !state.connected ||
      state.host === target ||
      String(host) !== actions.dataset.owner ||
      String(!!state.cohosts?.includes(target)) !== actions.dataset.cohost ||
      !state.members.some(
        (m) =>
          m.id === target && m.status !== 'Disconnected' && m.name === el('selected-member').textContent,
      ))
  )
    actions.close()
  const active = !!state.invite
  set('error', state.error || (active && !state.connected ? 'Connecting…' : ''))
  el('retry').hidden = !active || state.connected || state.connecting
  for (const el of document.querySelectorAll<HTMLElement>('.room-only')) el.hidden = !active
  el('personal').hidden = !active
  if (state.waitingCode) set('error', t('Waiting for host approval') + ' · ' + state.waitingCode)
  field('approval').checked = !!state.approval
  field('handoff').checked = state.handoff !== false
  field('locked').disabled = field('approval').disabled = !!state.revoked
  el('revoke').hidden = !!state.revoked
  el('copy').hidden = !!state.revoked || !state.connected
  set('away', state.away ? 'I’m back' : 'Step away')
  el('away').hidden = !state.connected
  list('requests', [manager, state.requests], () =>
    manager
      ? (state.requests ?? []).map((id) => {
          const row = tag('div', '', 'row')
          row.append(
            tag('bdi', t('Guest code') + ' · ' + id.slice(0, 8)),
            control('Admit', () => send('decide', { id, accept: true })),
            control('Deny', () => send('decide', { id, accept: false })),
          )
          return row
        })
      : [],
  )
  el('host').hidden = !active || !host
  for (const key of ['overlay', 'auto', 'autoShare', 'locked', 'wait', 'hostOnly'] as const)
    field(key).checked = state[key]
  if (!active && keys.size) {
    for (const id of ['messages', 'members', 'items', 'videos', 'title', 'site'])
      el(id).replaceChildren()
    keys.clear()
  }
  el('recent').hidden = active || !state.recent || joining
  if (state.recent) set('rejoin', t('Rejoin') + ' · ' + state.recent.site)
  if (!active) return
  el('protected').hidden = !state.passwordSet
  updateUnread()
  const d = state.diagnostics
  set('latency', d?.latency == null ? 'Measuring…' : Math.round(d.latency) + ' ms')
  set(
    'drift',
    d?.drift == null
      ? 'Unavailable'
      : d.drift === 0
        ? 'In sync'
        : Math.abs(d.drift) + ' ms ' + (d.drift > 0 ? t('ahead') : t('behind')),
  )
  set('buffered', d?.buffered == null ? 'Unavailable' : d.buffered.toFixed(1) + ' s')
  el('diagnostics').hidden = !state.following
  labelSite(
    'site',
    state.media?.url || '',
    [state.media && hostname(state.media.url), state.locked && t('Locked')].filter(Boolean).join(' · '),
  )
  set('title', state.media?.title || 'Waiting for a video')
  el('follow').hidden = state.following || !state.media
  el('share').hidden =
    !manager || !currentVideo || currentVideo === state.media?.url || currentVideo.startsWith(inviteBase)
  for (const id of ['focus', 'follow', 'title', 'site']) el(id).title = state.media?.url || ''
  el('episode').hidden = !(
    (state.episode && !state.following) ||
    (host && state.candidate?.url === currentVideo)
  )
  set('share', state.candidate?.url === currentVideo ? 'Share next episode' : 'Share this tab instead')
  el('destination').hidden =
    state.following || !state.media || (state.auto && publicVideo(state.media.url) && !state.error)
  el('useTab').hidden = !currentVideo || currentVideo !== state.media?.url
  el('resync').hidden = !state.following
  button('resync').disabled = !state.connected
  button('follow').disabled = !state.connected
  field('message').disabled = !state.connected
  field('url').disabled = !state.connected
  for (const action of document.querySelectorAll<HTMLButtonElement>(
    '#reactions button, #compose button, #enqueue button',
  )) {
    action.disabled = !state.connected
  }
  set('add', manager ? 'Add' : 'Suggest')
  const online = state.members.filter((m) => m.status !== 'Disconnected').length
  set(
    'ready',
    (state.ready ? t('Ready') + ' ✓' : t("I'm ready")) +
      ' · ' +
      state.members.filter((m) => m.ready).length +
      '/' +
      online,
  )
  el('ready').setAttribute('aria-pressed', String(state.ready))
  el('focus').hidden = el('tools').hidden = !state.following
  field('muted').checked = state.muted
  if (document.activeElement !== field('seconds') && !el('tools').hasAttribute('open'))
    field('seconds').value = String(state.adjustment)
  const canControl = manager || !state.hostOnly
  button('rewind').disabled = !canControl
  list('marks', [state.marks, canControl], () =>
    state.marks.map((index) => {
      const row = tag('div', '', 'row')
      const stamp = Math.floor(index / 60) + ':' + String(index % 60).padStart(2, '0')
      row.append(tag('b', stamp))
      if (canControl) row.append(control('Jump', () => send('jump', { index })))
      row.append(control('Forget', () => send('forget', { index })))
      return row
    }),
  )
  list('suggestions', [state.members, state.queue, manager, state.id], () =>
    state.members.flatMap((member) => {
      const item = member.suggestion
      if (!item || state.queue.some((q) => q.url === item.url)) return []
      const row = tag('div', '', 'row')
      const label = tag('small', member.name + ' · ' + hostname(item.url))
      label.title = item.url
      row.append(label)
      if (manager)
        row.append(
          control('Review', () =>
            confirmAction('Add ' + item.url + ' to the queue?', 'Add', () =>
              send('enqueue', { url: item.url, title: hostname(item.url) }),
            ),
          ),
        )
      if (member.id === state.id) row.append(control('Withdraw', () => send('suggest', { url: '' })))
      return [row]
    }),
  )
  set('leave', host ? 'End room' : 'Leave room')
  el('continue').hidden = !(
    host &&
    state.members.some((m) => m.status === 'In an ad' || (state.wait && m.status === 'Buffering'))
  )
  const count = t('People') + ' (' + online + ')'
  if (tabs[0]?.textContent !== count) tabs[0]!.textContent = count
  list('members', [state.members, state.cohosts, state.host, state.id, state.connected], () =>
    [...state.members]
      .sort((a, b) => Number(b.id === state.host) - Number(a.id === state.host))
      .map((member) => {
        const row = tag('div', '', 'row')
        const me = member.id === state.id
        row.append(
          tag('span', Array.from(member.name)[0]?.toUpperCase() || '?', 'avatar'),
          tag('bdi', member.name + (me ? ' (' + t('you') + ')' : '')),
        )
        if (member.id === state.host) row.append(tag('small', t('Host')))
        const cohost = !!state.cohosts?.includes(member.id)
        if (cohost) row.append(tag('small', t('Co-host')))
        if (
          manager &&
          state.connected &&
          !me &&
          member.id !== state.host &&
          (host || !cohost) &&
          member.status !== 'Disconnected'
        ) {
          const more = control('···', () => memberActions(member.id, member.name))
          more.title = t('Manage {name}').replace('{name}', () => member.name)
          more.setAttribute('aria-label', more.title)
          more.setAttribute('aria-haspopup', 'dialog')
          row.append(more)
        }
        const status = !state.connected ? 'Disconnected' : member.status
        row.append(
          indicator(
            status,
            (member.ready ? t('Ready') + ' · ' : '') +
              t(status) +
              (Object.hasOwn(hint, status) ? ' · ' + t(hint[status]!) : ''),
          ),
        )
        return row
      }),
  )
  el('picker').hidden = !state.following
  const status = state.members.find((m) => m.id === state.id)?.status
  el('retryVideo').hidden =
    !state.following || !['Video unavailable', 'No video found'].includes(status ?? '')
  el('missing').hidden =
    !state.following || (status !== 'No video found' && status !== 'Video unavailable')
  set(
    'missing',
    status === 'Video unavailable'
      ? 'The video site stopped playback. Reload the video tab, then choose Resync me.'
      : 'Start the video on the page. For an embedded player, check site access in Settings.',
  )
  list('videos', [state.videos, state.index], () =>
    state.videos.map((video, index) => {
      const pick = control(video, () => send('pick', { index }))
      pick.setAttribute('aria-pressed', String(state.index === index))
      pick.onfocus = pick.onmouseenter = () => {
        void browser.runtime.sendMessage({ type: 'ui', action: 'highlight', index }).catch(() => {})
      }
      return pick
    }),
  )
  showMessages()
  list('items', [state.queue, manager], () =>
    state.queue.length
      ? state.queue.map((item, index) => {
          const row = tag('div', '', 'row')
          const label = tag('div', item.title)
          const domain = tag('small', hostname(item.url))
          domain.prepend(siteIcon(item.url))
          label.append(tag('br'), domain)
          row.append(tag('span', String(index + 1), 'number'), label)
          if (manager && index > 0) row.append(control('First', () => send('first', { index })))
          if (manager)
            row.append(
              control('Play', () => send('next', { index })),
              control('Remove', () => send('remove', { index })),
            )
          return row
        })
      : [
          tag(
            'p',
            t(
              manager ? 'Add a video for everyone to watch next.' : 'The host hasn’t added a video yet.',
            ),
          ),
        ],
  )
}

async function copy() {
  try {
    await navigator.clipboard.writeText(state.invite)
    notify('Invite copied. Share it privately.')
  } catch {
    el('fallback').hidden = false
    field('manual').value = state.invite
    field('manual').select()
  }
}

el('mode').onclick = () => {
  joining = !joining
  el('recent').hidden = joining || !state?.recent
  field('password').value = ''
  if (!joining) field('link').value = ''
  screens()
  field(joining ? 'link' : 'name').focus()
}
field('roomName').oninput = screens
el('welcome').oninput = () => set('error', '')
el('welcome').onsubmit = async (event) => {
  event.preventDefault()
  const byInvite = joining
  const name = field('name').value.trim() || 'Guest'
  const password = field('password').value
  const roomName = !byInvite ? field('roomName').value.trim() : ''
  if (roomName) {
    if (password.trim().length < 8) {
      ;(el('protection') as HTMLDetailsElement).open = true
      set(
        'error',
        password.trim()
          ? 'Named rooms need a password of at least 8 characters.'
          : 'Enter the room password.',
      )
      field('password').focus()
      return
    }
    if (event.submitter !== button('joinNamed')) return void send('start', { name, password, roomName })
    return confirmAction(
      'Join this room?',
      'Join room',
      () => send('join', { name, password, roomName }),
      roomName +
        ' · ' +
        (state.auto ? 'Shared YouTube videos open automatically.' : 'Choose Watch to open the video.'),
    )
  }
  const raw = field('link').value.trim()
  const invite = /^[\w-]{22}#[\w-]{43}$/.test(raw) ? inviteBase + raw : raw
  if (byInvite)
    return confirmAction(
      'Join this room?',
      'Join room',
      () => send('join', { name, password, invite }),
      state.auto
        ? 'Everyone will see your name. Shared YouTube videos open automatically.'
        : 'Everyone in the room will see your name. You choose whether to open the video.',
    )
  if ((await send('start', { name, password })) && state.invite) await copy()
}
el('copy').onclick = copy
el('useTab').onclick = () => send('useTab')
el('away').onclick = () => send('away')
el('retryVideo').onclick = () => send('retryVideo')
for (const key of ['approval', 'handoff'])
  field(key).onchange = () =>
    send('policy', { approval: field('approval').checked, handoff: field('handoff').checked })
el('revoke').onclick = () =>
  confirmAction(
    'Revoke invite?',
    'Revoke invite',
    () => send('revoke'),
    'Current viewers stay. Nobody new can join this room, even with the password.',
  )
el('retry').onclick = () => send('retry')
el('continue').onclick = () => send('continue')
el('resync').onclick = async () => {
  if (await send('resync')) notify('Requested the latest playback position.')
}
el('share').onclick = () => {
  const url = currentVideo
  confirmAction(
    'Share this video?',
    'Share',
    () => send('share', { url }),
    t('Everyone will see the page title and link.') + ' ' + url,
  )
}
el('follow').onclick = async () => {
  const url = state.media?.url
  if (!url || !state.connected || state.following) return
  const id = crypto.randomUUID()
  const permission = { origins: [new URL(url).origin + '/*'] }
  // Register the click before the native permission dialog can dismiss this popup.
  const watch = (action: string) =>
    browser.runtime.sendMessage({ type: 'ui', action, id, url, member: state.id })
  const started = watch('watch').catch(() => null)
  try {
    // Firefox requires the original user gesture. Do not await anything before this call.
    const allowed = await browser.permissions.request(permission)
    if (!(await started)) return notify('Could not reach SyncView. Close the popup and try again.')
    await watch(allowed ? 'watchGranted' : 'watchDenied')
  } catch {
    await started
    await watch('watchDenied').catch(() => {})
  }
}
el('end').onclick = () =>
  confirmAction(
    'End the room for everyone?',
    'End room',
    () => send('end'),
    'Everyone will disconnect and the invite will stop working.',
  )
el('leave').onclick = () => (state.id && state.id === state.host ? el('end').click() : send('leave'))
el('rotate').onsubmit = (event) => {
  event.preventDefault()
  confirmAction('Disconnect everyone and replace the invite?', 'Replace', async () => {
    if (await send('rotate', { password: field('new-password').value })) await copy()
  })
}
el('compose').onsubmit = async (event) => {
  event.preventDefault()
  const text = field('message').value
  if (text.trim() && (await send('chat', { text })) && text === field('message').value)
    field('message').value = ''
}
for (const text of ['👍', '❤️', '😂', '👏', '😮']) {
  el('reactions').append(control(text, () => send('reaction', { text })))
}
el('enqueue').onsubmit = async (event) => {
  event.preventDefault()
  const url = field('url').value
  if (!url.startsWith('https://')) return notify('Use an HTTPS video link.')
  if (
    (await send(isManager() ? 'enqueue' : 'suggest', { url, title: hostname(url) })) &&
    url === field('url').value
  )
    field('url').value = ''
}
for (const id of ['locked', 'hostOnly', 'wait']) {
  field(id).onchange = () =>
    send('settings', {
      locked: field('locked').checked,
      hostOnly: field('hostOnly').checked,
      wait: field('wait').checked,
    })
}
for (const id of ['auto', 'autoShare', 'overlay']) {
  field(id).onchange = () =>
    send('prefs', {
      autoShare: field('autoShare').checked,
      auto: field('auto').checked,
      overlay: field('overlay').checked,
    })
}

for (const action of ['ready', 'focus', 'mark', 'rewind']) el(action).onclick = () => send(action)
field('muted').onchange = () => send('mute')
el('adjust').onsubmit = async (event) => {
  event.preventDefault()
  if (await send('adjust', { index: field('seconds').valueAsNumber }))
    notify(t('My timing offset (seconds)') + ' · ' + state.adjustment)
}
el('rename').onsubmit = async (event) => {
  event.preventDefault()
  if (await send('rename', { name: field('nickname').value })) {
    field('nickname').value = ''
    notify(t('New nickname') + ' · ' + state.name)
  }
}
const queueTab = document.querySelector<HTMLButtonElement>('[data-view=queue]')!
function showQueue(enabled: boolean) {
  queueTab.hidden = !enabled
  field('showQueue').checked = enabled
  if (!enabled && !el('queue').hidden) tabs[0]?.click()
}
showQueue(localStorage.getItem('showQueue') === 'true')
field('showQueue').onchange = () => {
  const enabled = field('showQueue').checked
  localStorage.setItem('showQueue', String(enabled))
  showQueue(enabled)
}
const system = matchMedia('(prefers-color-scheme: dark)')
field('theme').value = localStorage.getItem('theme') || 'system'
function theme() {
  const choice = field('theme').value
  document.documentElement.dataset.theme =
    choice === 'system' ? (system.matches ? 'dark' : 'light') : choice
}
theme()
system.onchange = theme
field('theme').onchange = () => {
  localStorage.setItem('theme', field('theme').value)
  theme()
}
async function checkAccess() {
  field('all-sites').checked = (await browser.storage.local.get('frames')).frames !== false
}
field('all-sites').onchange = async () => {
  await browser.storage.local.set({ frames: field('all-sites').checked })
  if (state.following) await send('scan')
}
el('settings').onclick = () => {
  if (!state) return
  options = !options
  screens()
  if (options) void checkAccess()
  else {
    showMessages()
    markRead()
  }
}

async function init() {
  subscribe()
  const shortcuts = browser.commands.getAll().catch(() => [])
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true }).catch(() => [])
  const url = tab?.url || ''
  try {
    currentVideo = media(url, '').url
  } catch {
    currentVideo = ''
  }
  if (
    tab?.favIconUrl &&
    tab.favIconUrl.length < 64000 &&
    /^data:image\/(png|jpeg|webp|x-icon);base64,/i.test(tab.favIconUrl)
  )
    localIcon = tab.favIconUrl
  site = hostname(url)
  page = site ? tab?.title || site : ''
  if (url.startsWith(inviteBase) && /^[\w-]{22}#[\w-]{43}$/.test(url.slice(inviteBase.length))) {
    joining = true
    field('link').value = url
  }
  tabReady = true
  if (initialState) receive(initialState)
  else if (state) receive(state)
  const shortcut = (await shortcuts).find((c) => c.name === 'resync')?.shortcut
  if (shortcut) {
    button('resync').title = shortcut
    set('shortcut', t('Resync me') + ' · ' + shortcut)
  }
}
function updateUnread() {
  const badge = el('unread')
  if (badge.hidden === !!state.unread) badge.hidden = !state.unread
  if (state.unread) set('unread', state.unread > 99 ? '99+' : String(state.unread))
  markRead()
}
let tabReady = false
let initialState: State | undefined
let checkedTab = false
function receive(update: RoomUpdate) {
  if (!('memberId' in update)) {
    if (!tabReady && !update.invite) {
      initialState = update
      return
    }
    initialState = undefined
    if (update !== state) render(update)
    else screens()
    if (tabReady && !checkedTab && !update.connecting) {
      checkedTab = true
      if (
        update.connected &&
        update.autoShare &&
        update.host === update.id &&
        publicVideo(currentVideo) &&
        currentVideo !== update.media?.url
      )
        void send('share', { url: currentVideo })
    }
    return
  }
  if (!state || state.id !== update.memberId) return
  const message = update.message
  if (message) {
    const last = state.chat.at(-1)?.id ?? 0
    if (last >= message.id) return
    if (last + 1 !== message.id) {
      void send('state')
      return
    }
    if (state.chat.length >= 100) state.chat.shift()
    state.chat.push(message)
    showMessages()
  }
  state.unread = update.unread
  updateUnread()
}
function subscribe() {
  const port = browser.runtime.connect({ name: 'room-view' })
  port.onMessage.addListener(receive)
  port.onDisconnect.addListener(() => window.setTimeout(subscribe, 1000))
}
let reading = false
function markRead() {
  if (reading || !state?.unread || el('chat').hidden || el('room').hidden || document.hidden) return
  reading = true
  void browser.runtime.sendMessage({ type: 'ui', action: 'read' }).finally(() => {
    reading = false
  })
}
document.addEventListener('visibilitychange', markRead)
for (const action of ['rejoin', 'forgetRoom', 'scan']) el(action).onclick = () => send(action)
el('refresh').onclick = () => send('diagnostics')
for (const details of document.querySelectorAll<HTMLDetailsElement>('#tools details')) {
  details.ontoggle = () => {
    if (!details.open) return
    for (const other of document.querySelectorAll<HTMLDetailsElement>('#tools details'))
      if (other !== details) other.open = false
    if (details.id === 'diagnostics') void send('diagnostics')
  }
}
void init()
