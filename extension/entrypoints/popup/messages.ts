import type { State } from '../../lib/types'

export function messageList(log: HTMLElement, locale: string, you: string, empty: string) {
  const clock = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' })
  let last = 0
  function clear() {
    last = 0
    log.replaceChildren()
  }
  function render(messages: State['chat']) {
    const end = messages.at(-1)?.id ?? 0
    if (!end) {
      if (last || !log.childElementCount) {
        clear()
        const p = document.createElement('p')
        p.textContent = empty
        log.append(p)
      }
      return
    }
    if (end === last) return
    const pinned = !last || log.scrollTop + log.clientHeight >= log.scrollHeight - 8
    if (!last || end < last || end - last >= messages.length) clear()
    const start = Math.max(0, messages.length - (end - last))
    while (log.childElementCount > start) log.firstElementChild!.remove()
    for (let i = start; i < messages.length; i++) {
      const m = messages[i]!
      const row = document.createElement('div')
      if (m.own) row.className = 'mine'
      row.tabIndex = 0
      const author = document.createElement('b')
      author.textContent = m.own ? you : m.name
      const time = document.createElement('time')
      time.textContent = clock.format(m.at)
      const body = document.createElement('bdi')
      body.textContent = m.text
      row.append(author, time, body)
      log.append(row)
    }
    last = end
    if (pinned) log.scrollTop = log.scrollHeight
  }
  return { render, clear }
}
