import type { State } from './types'
type Message = State['chat'][number]
const labels = {
  en: ['Chat', 'Write a message', 'Send', 'Close'],
  ar: ['الدردشة', 'اكتب رسالة', 'إرسال', 'إغلاق'],
  fr: ['Discussion', 'Écrire un message', 'Envoyer', 'Fermer'],
  de: ['Chat', 'Nachricht schreiben', 'Senden', 'Schließen'],
  es: ['Chat', 'Escribe un mensaje', 'Enviar', 'Cerrar'],
} as const
export class FullscreenChat {
  private timeout?: ReturnType<typeof setTimeout>
  private panel?: HTMLElement
  private log?: HTMLElement
  private recent: Message[] = []
  private enabled = false
  private locale = 'en'
  constructor(private send: (text: string) => void) {}
  configure(enabled: boolean, locale: string) {
    if (enabled === this.enabled && locale === this.locale) return
    this.enabled = enabled
    this.locale = locale
    if (!enabled) this.recent = []
    this.mount()
  }
  receive(message: Message) {
    if (!this.enabled) return
    this.recent.push(message)
    if (this.recent.length > 8) this.recent.shift()
    if (!this.panel && !message.own) this.show()
    else this.append(message)
    if (this.panel) this.dismissLater()
  }
  private dismissLater = () => {
    clearTimeout(this.timeout)
    this.timeout = setTimeout(() => {
      const panel = this.panel
      if (panel && !panel.matches(':hover,:focus-within') && !this.draft?.value) this.mount()
    }, 7000)
  }
  private draft?: HTMLInputElement
  private append(message: Message) {
    const log = this.log
    if (!log) return
    const nearEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 12
    const row = document.createElement('div')
    const name = document.createElement('bdi')
    name.textContent = message.name
    const text = document.createElement('bdi')
    text.textContent = message.text
    row.append(name, text)
    log.append(row)
    if (log.childElementCount > 8) log.firstElementChild?.remove()
    if (nearEnd) log.scrollTop = log.scrollHeight
  }
  mount = () => {
    clearTimeout(this.timeout)
    this.draft = undefined
    this.panel?.remove()
    this.panel = this.log = undefined
  }
  private show() {
    const target = document.fullscreenElement
    if (!target || !this.enabled || target instanceof HTMLVideoElement) return
    const [chat, placeholder, send, close] = labels[this.locale as keyof typeof labels] ?? labels.en
    const panel = (this.panel = document.createElement('div'))
    panel.style.cssText = 'all:initial;position:fixed;top:5%;right:3%;z-index:2147483647'
    const root = panel.attachShadow({ mode: 'closed' })
    const style = document.createElement('style')
    style.textContent = `
      section{width:min(284px,80vw);font:14px/1.45 system-ui;background:#121214eb;color:white;padding:14px;border:1px solid #ffffff26;border-radius:16px;box-shadow:0 8px 30px #0002}
      @media(prefers-reduced-motion:no-preference){section{animation:appear .15s ease-out}@keyframes appear{from{opacity:0;transform:translateY(-5px)}}}
      div{overflow-wrap:anywhere;margin:9px 0}
      article{overflow:auto;max-height:30vh}
      bdi:first-child{display:block;font-weight:600;font-size:12px;color:#bdbdc3}
      form{display:flex;gap:6px;margin:12px 0 0}
      input,button{border:0;border-radius:9px;padding:9px;font:inherit}
      button{background:white;color:#111;cursor:pointer;font-weight:600}
      section>button{display:flex;justify-content:space-between;align-items:center;width:100%;background:transparent;color:white;padding:3px}
      section>button:after{content:'−';font-size:18px;margin-inline-start:10px}

      input{min-width:0;flex:1;background:#ffffff18;color:white}
      input::placeholder{color:#bbb}
    `
    const box = document.createElement('section')
    box.dir = this.locale === 'ar' ? 'rtl' : 'ltr'
    const toggle = document.createElement('button')
    toggle.textContent = chat
    toggle.setAttribute('aria-expanded', 'true')
    toggle.title = close
    const log = (this.log = document.createElement('article'))
    log.setAttribute('role', 'log')
    const form = document.createElement('form')
    const input = document.createElement('input')
    this.draft = input
    box.onmouseleave = this.dismissLater
    box.addEventListener('focusout', this.dismissLater)
    input.maxLength = 500
    input.placeholder = placeholder
    input.autocomplete = 'off'
    input.setAttribute('aria-label', placeholder)
    const submit = document.createElement('button')
    submit.textContent = send
    form.append(input, submit)
    for (const type of ['keydown', 'keyup', 'keypress', 'click', 'pointerdown'])
      box.addEventListener(type, (e) => e.stopPropagation())
    form.onsubmit = (e) => {
      e.preventDefault()
      if (!e.isTrusted || !input.value.trim()) return
      this.send(input.value)
      input.value = ''
    }
    toggle.onclick = this.mount
    box.append(toggle, log, form)
    root.append(style, box)
    target.append(panel)
    for (const message of this.recent) this.append(message)
  }
}
