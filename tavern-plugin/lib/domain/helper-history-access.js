import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

// A read-only capability for one immutable Chat revision. No caller-supplied
// chat/revision can widen it; restarting the host invalidates all capabilities.
export function createHelperHistoryAccess({read, currentChat}) {
  const secret = randomBytes(32)
  const sign = body => createHmac('sha256', secret).update(body).digest()
  function issue({ chatId, revision, messageCount }) {
    const body = Buffer.from(JSON.stringify({ chatId, revision, messageCount })).toString('base64url')
    return { token: body + '.' + sign(body).toString('base64url'), revision, messageCount }
  }

  async function selected(token, from, to, sessionId) {
    if (typeof token !== 'string') throw new Error('Invalid history capability')
    const [body, signature, ...extra] = token.split('.')
    const supplied = Buffer.from(signature || '', 'base64url'), expected = sign(body)
    if (extra.length || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw new Error('Invalid history capability')
    const { chatId, revision, messageCount } = JSON.parse(Buffer.from(body, 'base64url').toString())
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from || to >= messageCount || to - from >= 48) {
      throw new Error('Invalid history range')
    }
    const matches = chat => chat?.id === chatId && chat.sessionId === sessionId && chat._storageRevision === revision
    if (sessionId !== undefined && !matches(await currentChat(sessionId))) throw new Error('History revision unavailable for this session')
    const result = await read(chatId, { from, to, revision })
    if (!result) throw new Error('History revision unavailable')
    // A save may change while the pinned page is being read.
    if (sessionId !== undefined && (!matches(result.chat) || !matches(await currentChat(sessionId)))) {
      throw new Error('History revision unavailable for this session')
    }
    return { revision, from, to, messages: result.context.messages }
  }

  async function readForSession(sessionId, token, from, to) {
    if (typeof sessionId !== 'string' || sessionId === '') throw new Error('History session required')
    return selected(token, from, to, sessionId)
  }

  return Object.freeze({ issue, read: (token, from, to) => selected(token, from, to), readForSession })
}
