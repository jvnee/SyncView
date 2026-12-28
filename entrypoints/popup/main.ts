import { browser } from 'wxt/browser'
import { media } from '../../lib/protocol'
import type { State } from '../../lib/types'

const el = (id: string) => document.getElementById(id)!
const field = (id: string) => el(id) as HTMLInputElement
const button = (id: string) => el(id) as HTMLButtonElement
const set = (id: string, value: string) => {
  if (el(id).textContent !== value) el(id).textContent = value
}
function tag(name: string, value = '', css = '') {
  const node = document.createElement(name)
  node.textContent = value
  node.className = css
  return node
}
function control(text: string, handler: () => unknown) {
  const node = tag('button', text, 'compact')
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
const allSites = { origins: ['https://*/*'] }

function notify(message: string) {
  set('notice', message)
  window.clearTimeout(dismiss)
  dismiss = window.setTimeout(() => set('notice', ''), 3500)
}

async function send(action: string, data: Record<string, unknown> = {}) {
  if (pending) return false
  const current = ++version
  pending = action !== 'state'
  if (pending) button('connect').disabled = true
  try {
    const next: State = await browser.runtime.sendMessage({ type: 'ui', action, ...data })
    if (current !== version) return false
    render(next)
    return !next.error
  } catch {
    set('error', 'Could not reach SyncView. Close the popup and try again.')
    return false
  } finally {
    if (current === version) {
      pending = false
      button('connect').disabled = !!state?.connecting
    }
  }
}

function screens() {
  el('options').hidden = !options
  el('home').hidden = options || !!state.invite
  el('room').hidden = options || !state.invite
  set('settings', options ? 'Done' : 'Settings')
  el('settings').setAttribute('aria-expanded', String(options))
  set('origin', joining ? 'Private room' : site)
  set('page-title', joining ? 'Join a room' : page || 'Open a video to start')
  set(
    'intro',
    joining
      ? 'You’ll see the video site before opening it.'
      : 'Friends will see this page’s link and title. Only share public video links.',
  )
  el('invitation').hidden = !joining
  field('link').required = joining
  set('mode', joining ? 'Start a room instead' : 'I have an invite')
  set('connect', state.connecting ? 'Connecting…' : joining ? 'Join room' : 'Start watching together')
}

function confirmAction(question: string, label: string, run: () => unknown) {
  const dialog = el('confirm') as HTMLDialogElement
  set('question', question)
  set('approve', label)
  dialog.returnValue = ''
  dialog.onclose = () => {
    if (dialog.returnValue === 'ok') run()
  }
  dialog.showModal()
}

const tabs = document.querySelectorAll<HTMLButtonElement>('nav button')
for (const tab of tabs) {
  tab.onclick = () => {
    for (const candidate of tabs) {
      candidate.setAttribute('aria-pressed', String(tab === candidate))
      el(candidate.dataset.view!).hidden = tab !== candidate
    }
    if (tab.dataset.view === 'chat') el('messages').scrollTop = el('messages').scrollHeight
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

function render(next: State) {
  if (!state) field('name').value = next.name || 'Guest'
  if (state?.invite !== next.invite) {
    const failedJoin = !!state?.invite && !next.invite && !state.connected && !!next.error
    if (state) joining = failedJoin
    options = false
    el('fallback').hidden = true
    for (const id of ['manual', 'message', 'url', 'new-password', 'password']) field(id).value = ''
    if (failedJoin) field('link').value = state.invite
    else if (next.invite) field('link').value = ''
    tabs[0]?.click()
  }
  if (next.error !== state?.error && /password/i.test(next.error) && joining) {
    ;(el('protection') as HTMLDetailsElement).open = true
    field('password').value = ''
  }
  state = next
  screens()
  const host = !!state.id && state.id === state.host
  const active = !!state.invite
  set('error', state.error || (active && !state.connected ? 'Connecting…' : ''))
  el('retry').hidden = !active || state.connected || state.connecting
  el('personal').hidden = !active
  el('host').hidden = !active || !host
  for (const key of ['overlay', 'auto', 'locked', 'wait', 'hostOnly'] as const)
    field(key).checked = state[key]
  if (!active && keys.size) {
    for (const id of ['messages', 'members', 'items', 'videos', 'title', 'site'])
      el(id).replaceChildren()
    keys.clear()
  }
  if (!active) return
  set(
    'site',
    [
      state.media && hostname(state.media.url),
      state.locked && 'Locked',
      state.passwordSet && 'Password protected',
    ]
      .filter(Boolean)
      .join(' · '),
  )
  set('title', state.media?.title || 'Waiting for a video')
  el('destination').hidden = state.following || !state.media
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
  set('add', host ? 'Add' : 'Suggest')
  set(
    'ready',
    (state.ready ? 'Ready ✓' : "I'm ready") +
      ' · ' +
      state.members.filter((m) => m.ready).length +
      '/' +
      state.members.length,
  )
  el('ready').setAttribute('aria-pressed', String(state.ready))
  el('focus').hidden = el('tools').hidden = !state.following
  field('muted').checked = state.muted
  if (document.activeElement !== field('seconds') && !el('tools').hasAttribute('open'))
    field('seconds').value = String(state.adjustment)
  const canControl = host || !state.hostOnly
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
  list('suggestions', [state.members, state.queue, host, state.id], () =>
    state.members.flatMap((member) => {
      const item = member.suggestion
      if (!item || state.queue.some((q) => q.url === item.url)) return []
      const row = tag('div', '', 'row')
      const label = tag('small', member.name + ' suggested ' + hostname(item.url))
      label.title = item.url
      row.append(label)
      if (host)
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
    state.wait &&
    state.members.some((m) => ['Buffering', 'In an ad'].includes(m.status))
  )
  const count = 'People (' + state.members.length + ')'
  if (tabs[0]?.textContent !== count) tabs[0]!.textContent = count
  list('members', [state.members, state.host, state.id], () =>
    state.members.map((member) => {
      const row = tag('div', '', 'row')
      const me = member.id === state.id
      row.append(
        tag('span', Array.from(member.name)[0]?.toUpperCase() || '?', 'avatar'),
        tag('bdi', member.name + (me ? ' (you)' : '')),
      )
      if (member.id === state.host) row.append(tag('small', 'Host'))
      if (host && !me)
        row.append(
          control('Make host', () =>
            confirmAction('Give host controls to ' + member.name + '?', 'Transfer', () =>
              send('transfer', { id: member.id }),
            ),
          ),
        )
      row.append(tag('small', (member.ready ? 'Ready · ' : '') + member.status, 'end'))
      return row
    }),
  )
  el('picker').hidden = state.videos.length < 2
  el('missing').hidden =
    !state.following || state.members.find((m) => m.id === state.id)?.status !== 'No video found'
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
  const log = el('messages')
  const atEnd = log.scrollTop + log.clientHeight >= log.scrollHeight - 8
  list('messages', state.chat, () =>
    state.chat.length
      ? state.chat.map((message) => {
          const line = tag('div')
          line.append(tag('b', message.name), tag('bdi', message.text))
          return line
        })
      : [tag('p', 'No messages yet.')],
  )
  if (atEnd) log.scrollTop = log.scrollHeight
  list('items', [state.queue, host], () =>
    state.queue.length
      ? state.queue.map((item, index) => {
          const row = tag('div', '', 'row')
          const label = tag('div', item.title)
          label.append(tag('br'), tag('small', hostname(item.url)))
          row.append(label)
          if (host && index > 0) row.append(control('First', () => send('first', { index })))
          if (host)
            row.append(
              control('Play', () => send('next', { index })),
              control('Remove', () => send('remove', { index })),
            )
          return row
        })
      : [
          tag(
            'p',
            host ? 'Add a video for everyone to watch next.' : 'The host hasn’t added a video yet.',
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
  field('password').value = ''
  if (!joining) field('link').value = ''
  screens()
  field(joining ? 'link' : 'name').focus()
}
el('welcome').onsubmit = async (event) => {
  event.preventDefault()
  const create = !joining
  const name = field('name').value.trim() || 'Guest'
  const password = field('password').value
  const raw = field('link').value.trim()
  const invite = /^[\w-]{22}#[\w-]{43}$/.test(raw) ? inviteBase + raw : raw
  const ok = create
    ? await send('start', { name, password })
    : await send('join', { name, password, invite })
  if (ok && create && state.invite) await copy()
}
el('copy').onclick = copy
el('useTab').onclick = () => send('useTab')
el('retry').onclick = () => send('retry')
el('continue').onclick = () => send('continue')
el('resync').onclick = async () => {
  if (await send('resync')) notify('Requested the latest playback position.')
}
el('follow').onclick = async () => {
  const url = state.media?.url
  if (!url || !url.startsWith('https://')) return
  const permission =
    field('access').value === 'all' ? allSites : { origins: ['https://' + hostname(url) + '/*'] }
  try {
    if (!(await browser.permissions.request(permission)))
      return notify('Allow video access to follow the room.')
    if (url === state.media?.url) await send('follow', { url })
    else notify('The video changed. Check the new site before joining.')
  } catch {
    notify('Check site permissions in your browser.')
  }
}
el('end').onclick = () => confirmAction('End the room for everyone?', 'End room', () => send('end'))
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
    (await send(state.id === state.host ? 'enqueue' : 'suggest', { url, title: hostname(url) })) &&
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
for (const id of ['auto', 'overlay']) {
  field(id).onchange = () =>
    send('prefs', { auto: field('auto').checked, overlay: field('overlay').checked })
}

for (const action of ['ready', 'focus', 'mark', 'rewind']) el(action).onclick = () => send(action)
field('muted').onchange = () => send('mute')
el('adjust').onsubmit = async (event) => {
  event.preventDefault()
  if (await send('adjust', { index: field('seconds').valueAsNumber }))
    notify('Your playback offset is ' + state.adjustment + ' s.')
}
el('rename').onsubmit = async (event) => {
  event.preventDefault()
  if (await send('rename', { name: field('nickname').value })) {
    field('nickname').value = ''
    notify('You’re now ' + state.name + '.')
  }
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
  field('all-sites').checked = await browser.permissions.contains(allSites)
}
field('all-sites').onchange = async () => {
  try {
    if (field('all-sites').checked) await browser.permissions.request(allSites)
    else await browser.permissions.remove(allSites)
  } catch {
    notify('Check site permissions in your browser.')
  } finally {
    await checkAccess()
  }
}
el('settings').onclick = () => {
  if (!state) return
  options = !options
  screens()
  if (options) void checkAccess()
}

async function init() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true }).catch(() => [])
  const url = tab?.url || ''
  try {
    currentVideo = media(url, '').url
  } catch {
    currentVideo = ''
  }
  site = hostname(url)
  page = site ? tab?.title || site : ''
  const shortcuts = await browser.commands.getAll().catch(() => [])
  const shortcut = shortcuts.find((c) => c.name === 'resync')?.shortcut
  if (shortcut) {
    button('resync').title = shortcut
    set('shortcut', 'Press ' + shortcut + ' to resync your player.')
  }
  if (url.startsWith(inviteBase) && /^[\w-]{22}#[\w-]{43}$/.test(url.slice(inviteBase.length))) {
    joining = true
    field('link').value = url
  }
  await send('state')
  window.setInterval(() => void send('state'), 1000)
}
void init()
