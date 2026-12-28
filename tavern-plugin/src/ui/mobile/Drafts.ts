// One in-memory owner per shell. A request can outlive its reader when the
// player switches conversations. Acknowledgements clear only the exact draft
// revision sent, even if the replacement happens to contain the same text.
type Draft = { text: string; revision: number; pending: string; error: string }
const empty: Draft = { text: '', revision: 0, pending: '', error: '' }
const handoffKey = 'dsh-tavern.mobile.drafts.v1'
export class Drafts {
  // Only explicit full-interface handoffs persist text. Never replay a pending request.
  saveForReturn() {
    if ([...this.values.values()].some(draft => draft.pending)) throw Error('正在发送，请等待发送结果后再切换。')
    const texts = [...this.values].filter(([, draft]) => draft.text).map(([id, draft]) => [id, draft.text])
    if (texts.length) sessionStorage.setItem(handoffKey, JSON.stringify(texts))
  }
  restore() {
    try {
      const data = JSON.parse(sessionStorage.getItem(handoffKey) || '[]')
      if (Array.isArray(data)) for (const entry of data) {
        if (Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'string' &&
          !this.values.has(entry[0])) this.edit(entry[0], entry[1])
      }
      sessionStorage.removeItem(handoffKey)
    } catch { /* Storage may be disabled. Ordinary editing stays in memory. */ }
  }
  private values = new Map<string, Draft>()
  private listeners = new Set<() => void>()
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  get size() {
    return this.values.size
  }
  get(id: string) {
    return this.values.get(id) || empty
  }
  private patch(id: string, change: Partial<Draft>) {
    const next = { ...this.get(id), ...change }
    if (next.text || next.pending || next.error) this.values.set(id, next)
    else this.values.delete(id)
    for (const listener of this.listeners) listener()
  }
  edit(id: string, text: string) {
    this.patch(id, { text, revision: this.get(id).revision + 1 })
  }
  report(id: string, error: string) {
    this.patch(id, { error })
  }
  async send(id: string, submit: (text: string) => Promise<unknown>) {
    const draft = this.get(id)
    const text = draft.text.trim()
    if (!text || draft.pending) return
    this.patch(id, { pending: text, error: '' })
    try {
      await submit(text)
      this.patch(id, { pending: '', ...(this.get(id).revision === draft.revision ? { text: '' } : {}) })
    } catch (error) {
      this.patch(id, {
        pending: '',
        error: '请核对最新记录后再操作。' + (error instanceof Error ? error.message : String(error)),
      })
    }
  }
}
