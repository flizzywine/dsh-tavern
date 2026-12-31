import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Buffer } from 'node:buffer'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { turnRepairFileForPreview } from '../tavern-plugin/lib/domain/turn-repair-inputs.js'
import { READ_ATTACHMENT_TOOL } from '../tavern-plugin/lib/domain/foreground-tools.js'
import {
  collectSessionFileAttachments,
  hasSessionFileAttachments,
  readSessionAttachmentContent,
  registerAttachmentTools,
  searchSessionAttachmentContent
} from '../tavern-plugin/lib/tools/attachments.js'
import { projectEnvelopeRequest } from '../tavern-plugin/lib/domain/history-tool-call.js'
import { createStoryTranscriptReader, storyTranscriptMessageFields } from '../tavern-plugin/lib/domain/story-transcript-reader.js'
import { sourceFunction } from './fixtures/source-function.mjs'

function streamOf(chunks) {
  return async function * () {
    for (const chunk of chunks) yield chunk
  }
}

function makeToolHarness({ chats = {}, sessions = {}, files = {}, hostPaths = {}, backgroundIds = new Set() } = {}) {
  const registered = new Map()
  registerAttachmentTools({
    defineTool,
    tools: {
      register(def) { registered.set(def.name, def) }
    },
    chatForSession: async id => chats[id],
    sessionFor: id => sessions[id] || null,
    isBackgroundSession: id => backgroundIds.has(id),
    attachments: () => ({
      fileHostPath: ref => hostPaths[ref.attachmentId],
      readFileStream: ref => {
        const buf = files[ref.attachmentId]
        if (!buf) throw new Error('ENOENT')
        return streamOf([buf])()
      }
    })
  })
  return registered.get(READ_ATTACHMENT_TOOL)
}

test('hasSessionFileAttachments 仅在会话存在文件附件时为 true', () => {
  assert.equal(hasSessionFileAttachments({ chat: { messages: [{ role: 'user', text: 'hi' }] } }), false)
  assert.equal(hasSessionFileAttachments({
    chat: { messages: [{ role: 'user', inputAttachments: [{ type: 'image', attachment: { attachmentId: 'img-1' } }] }] }
  }), false)
  const fileBlock = { type: 'file', attachment: { attachmentId: 'sha256:11112222', name: 'guide.md', bytes: 100 } }
  assert.equal(hasSessionFileAttachments({
    chat: { messages: [{ role: 'user', inputAttachments: [fileBlock] }] }
  }), true)
  assert.equal(hasSessionFileAttachments({
    session: { events: [{ seq: 1, type: 'user/message', data: { content: [fileBlock] } }] }
  }), true)
})

test('tavern_read_attachment 支持列出与按名称/ID/提示路径分页读取本会话附件', async () => {
  const md = '# 见山盯盘自建指南\n\n' + '正文内容。'.repeat(100)
  const ref = { attachmentId: 'sha256:abcdef1234567890', name: '见山盯盘自建指南.md', bytes: Buffer.byteLength(md, 'utf8') }
  const hostPath = '/home/hh/.dsh-tavern/attachments/files/ab/见山盯盘自建指南.md'
  const chat = {
    id: 'c-1',
    sessionId: 's-1',
    mode: 'story',
    messages: [{ role: 'user', text: '这是什么', inputAttachments: [{ type: 'file', attachment: ref }] }]
  }
  const tool = makeToolHarness({
    chats: { 's-1': chat },
    files: { [ref.attachmentId]: Buffer.from(md, 'utf8') },
    hostPaths: { [ref.attachmentId]: hostPath }
  })

  const exec = { agent: { session: { id: 's-1', events: [] } } }

  // 1. 列出本会话附件
  const listed = await tool.execute({ action: 'list' }, exec)
  assert.match(listed.content, /见山盯盘自建指南\.md/)
  assert.match(listed.content, /sha256:abcdef12/)

  // 2. 按文件名分页读取
  const page1 = await tool.execute({ name: '见山盯盘自建指南.md', offset: 0, limit: 200 }, exec)
  assert.match(page1.content, /# 见山盯盘自建指南/)
  assert.match(page1.content, /offset=200/)

  const page2 = await tool.execute({ attachmentId: 'abcdef12', offset: 200, limit: 500 }, exec)
  assert.match(page2.content, /当前展示 200–/)

  // 3. 按 DSH 提示的只读路径匹配本会话白名单
  const byPath = await tool.execute({ path: hostPath, limit: 200 }, exec)
  assert.match(byPath.content, /# 见山盯盘自建指南/)
})

test('tavern_read_attachment 严格隔离：拒绝跨会话、任意路径、非游玩模式与后台调用', async () => {
  const ref1 = { attachmentId: 'sha256:aaa111', name: 's1.md', bytes: 10 }
  const ref2 = { attachmentId: 'sha256:bbb222', name: 'secret.md', bytes: 10 }
  const tool = makeToolHarness({
    chats: {
      's-1': { id: 'c-1', sessionId: 's-1', mode: 'story', messages: [{ role: 'user', inputAttachments: [{ type: 'file', attachment: ref1 }] }] },
      's-2': { id: 'c-2', sessionId: 's-2', mode: 'story', messages: [{ role: 'user', inputAttachments: [{ type: 'file', attachment: ref2 }] }] },
      's-card': { id: 'c-3', sessionId: 's-card', mode: 'card', messages: [{ role: 'user', inputAttachments: [{ type: 'file', attachment: ref1 }] }] },
      's-empty': { id: 'c-4', sessionId: 's-empty', mode: 'story', messages: [{ role: 'user', text: '无附件' }] }
    },
    files: {
      [ref1.attachmentId]: Buffer.from('session 1', 'utf8'),
      [ref2.attachmentId]: Buffer.from('session 2 secret', 'utf8')
    },
    hostPaths: {
      [ref1.attachmentId]: '/attachments/s1.md',
      [ref2.attachmentId]: '/attachments/secret.md'
    },
    backgroundIds: new Set(['s-bg'])
  })

  // 跨会话读取被拒
  await assert.rejects(
    tool.execute({ name: 'secret.md' }, { agent: { session: { id: 's-1', events: [] } } }),
    /仅允许读取本会话已上传的附件/
  )
  await assert.rejects(
    tool.execute({ attachmentId: 'sha256:bbb222' }, { agent: { session: { id: 's-1', events: [] } } }),
    /仅允许读取本会话已上传的附件/
  )
  // 宿主机任意路径被拒
  await assert.rejects(
    tool.execute({ path: '/etc/passwd' }, { agent: { session: { id: 's-1', events: [] } } }),
    /仅允许读取本会话已上传的附件/
  )
  // 非游玩模式被拒
  await assert.rejects(
    tool.execute({ name: 's1.md' }, { agent: { session: { id: 's-card', events: [] } } }),
    /仅在游玩模式下可用/
  )
  // 后台会话被拒
  await assert.rejects(
    tool.execute({ name: 's1.md' }, { agent: { session: { id: 's-bg', events: [] } } }),
    /仅在游玩模式前台会话中可用/
  )
  // 无附件会话被拒
  await assert.rejects(
    tool.execute({ action: 'list' }, { agent: { session: { id: 's-empty', events: [] } } }),
    /本会话没有已上传的文件附件/
  )
})

test('tavern_read_attachment 对二进制文件给出清晰提示', async () => {
  const ref = { attachmentId: 'sha256:bin000', name: 'doc.pdf', bytes: 256 }
  const tool = makeToolHarness({
    chats: {
      's-1': { id: 'c-1', sessionId: 's-1', mode: 'story', messages: [{ role: 'user', inputAttachments: [{ type: 'file', attachment: ref }] }] }
    },
    files: { [ref.attachmentId]: Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]) }
  })
  const result = await tool.execute({ name: 'doc.pdf' }, { agent: { session: { id: 's-1', events: [] } } })
  assert.match(result.content, /二进制文件/)
})

test('collectSessionFileAttachments 合并 chat 与 session 并按 attachmentId 去重', () => {
  const ref = { attachmentId: 'sha256:same', name: 'a.md', bytes: 10 }
  const list = collectSessionFileAttachments({
    chat: { messages: [{ role: 'user', inputAttachments: [{ type: 'file', attachment: ref }] }] },
    session: { events: [{ seq: 1, type: 'user/message', data: { content: [{ type: 'file', attachment: ref }] } }] }
  })
  assert.equal(list.length, 1)
  assert.equal(list[0].name, 'a.md')
})

test('projectEnvelopeRequest 保留文件附件块', () => {
  const fileBlock = { type: 'file', attachment: { attachmentId: 'sha256:f1', name: 'guide.md', bytes: 42 } }
  const res = projectEnvelopeRequest({
    system: '系统设定',
    toolName: 'submit_story',
    contextToolName: 'read_story_context',
    inputIndex: 1,
    messages: [
      { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '看附件' }, fileBlock] },
      { id: 'u2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '继续' }, fileBlock] }
    ]
  })
  const hasFile = res.messages.some(m => Array.isArray(m.content) && m.content.some(b => b?.type === 'file'))
  assert.equal(hasFile, true)
})

test('storyTranscriptReader 传输玩家消息的 inputAttachments', async () => {
  assert.equal(storyTranscriptMessageFields.includes('inputAttachments'), true)
  const fileBlock = { type: 'file', attachment: { attachmentId: 'sha256:f1', name: '见山盯盘自建指南.md', bytes: 10956 } }
  const reader = createStoryTranscriptReader({
    readSessionMap: async () => ({ 's-1': 'c-1' }),
    readWindow: async () => null,
    readRecentSummaries: async () => null,
    readChat: async () => ({
      id: 'c-1',
      sessionId: 's-1',
      mode: 'story',
      _storageRevision: 2,
      messages: [
        { role: 'user', text: '这是什么', source: { kind: 'user', rpcId: 'r-1' }, inputAttachments: [fileBlock] },
        { role: 'assistant', turn: 1, text: '这是一份指南。' }
      ]
    })
  })
  const result = await reader('s-1')
  const userEntry = result.storyTranscript.messages.find(entry => entry.message.role === 'user')
  assert.deepEqual(userEntry.message.inputAttachments, [fileBlock])
})

test('客户端 userContentParts 与 storyTranscriptPendingRows 正确提取文件与图片附件', () => {
  const frameSrc = readFileSync(new URL('../tavern-plugin/src/client/ui/message-frame.js', import.meta.url), 'utf8')
  const userContentParts = new Function(sourceFunction(frameSrc, 'userContentParts') + '\nreturn userContentParts')()

  const fileRef = { attachmentId: 'sha256:f1', name: 'guide.md', bytes: 1024 }
  const imgRef = { attachmentId: 'sha256:i1', mediaType: 'image/png' }
  const parts = userContentParts([
    { type: 'text', text: '你好' },
    { type: 'file', attachment: fileRef },
    { type: 'image', attachment: imgRef }
  ])
  assert.equal(parts.text, '你好')
  assert.deepEqual(parts.files, [fileRef])
  assert.deepEqual(parts.images, [{ attachment: imgRef }])
  assert.deepEqual(parts.rest, [])

  const dataSrc = readFileSync(new URL('../tavern-plugin/src/client/features/story-transcript-data.js', import.meta.url), 'utf8')
  const pendingRows = new Function(sourceFunction(dataSrc, 'tavernStoryTranscriptPendingRows') + '\nreturn tavernStoryTranscriptPendingRows')()
  const next = pendingRows([], [{
    requestId: 'req-1',
    text: '',
    attachments: [{ type: 'file', value: fileRef }]
  }])
  assert.equal(next.length, 1)
  assert.deepEqual(next[0].attachments, [{ type: 'file', attachment: fileRef }])
})

test('readSessionAttachmentContent 供前端预览分页读取且同样隔离跨会话访问', async () => {
  const text = '第一行\n' + '内容'.repeat(200)
  const ref = { attachmentId: 'sha256:prev1234', name: 'preview.md', bytes: Buffer.byteLength(text, 'utf8') }
  const chat = {
    id: 'c-1',
    sessionId: 's-1',
    mode: 'story',
    messages: [{ role: 'user', inputAttachments: [{ type: 'file', attachment: ref }] }]
  }
  const service = {
    readFileStream: () => streamOf([Buffer.from(text, 'utf8')])()
  }
  const page1 = await readSessionAttachmentContent({ chat, attachments: service, attachmentId: ref.attachmentId, offset: 0, limit: 200 })
  assert.equal(page1.binary, false)
  assert.equal(page1.name, 'preview.md')
  assert.equal(page1.offset, 0)
  assert.equal(page1.nextOffset, 200)
  assert.equal(page1.hasMore, true)
  assert.match(page1.text, /^第一行/)

  await assert.rejects(
    readSessionAttachmentContent({ chat, attachments: service, attachmentId: 'sha256:other' }),
    /仅允许读取本会话已上传的附件/
  )
})

test('暂停输入的文件只通过当前会话精确附件 ID 预览', async () => {
  const file = { attachmentId: 'sha256:blocked', name: 'blocked.txt', bytes: 6 }
  const chat = { sessionId: 's-1', messages: [], turnRepairInputs: [{
    sessionId: 's-1', state: 'pending', content: [{ type: 'file', attachment: file }]
  }] }
  const attachments = { readFileStream: () => streamOf([Buffer.from('paused')])() }
  const request = { chat, attachments, attachmentId: file.attachmentId }
  const recoverableFile = turnRepairFileForPreview(chat, 's-1', file.attachmentId)
  assert.equal((await readSessionAttachmentContent({ ...request, recoverableFile })).text, 'paused')
  assert.deepEqual(collectSessionFileAttachments({ chat, attachments }), [])
  assert.equal(turnRepairFileForPreview(chat, 'other-session', file.attachmentId), undefined)
  assert.equal(turnRepairFileForPreview(chat, 's-1', 'other-id'), undefined)
  await assert.rejects(readSessionAttachmentContent({ ...request, attachmentId: 'other-id', recoverableFile }), /没有已上传/)
})

test('attachment reads preserve older size metadata and close the stream on cancellation', async () => {
  const ref = { attachmentId: 'sha256:older', name: 'guide.txt', bytes: 3 }
  const chat = { messages: [{ inputAttachments: [{ type: 'file', attachment: ref }] }] }
  const abort = new AbortController()
  let opened = 0
  let closed = 0
  const attachments = {
    async *readFileStream(_ref, signal) {
      opened++
      try {
        yield Buffer.from('old')
        if (signal) abort.abort(new Error('attachment canceled'))
        yield Buffer.from(' metadata')
      } finally {
        closed++
      }
    }
  }
  const args = { chat, attachments, name: ref.name }
  assert.equal((await readSessionAttachmentContent(args)).text, 'old metadata')
  await assert.rejects(readSessionAttachmentContent({ ...args, signal: abort.signal }), /attachment canceled/)
  await assert.rejects(readSessionAttachmentContent({ ...args, signal: abort.signal }), /attachment canceled/)
  assert.equal(opened, 2)
  assert.equal(closed, 2)
})

test('large attachment searches limit concurrent streams and cancel before a queued read opens', async () => {
  const ref = { attachmentId: 'sha256:large', name: 'guide.txt', bytes: 32 * 1024 * 1024 }
  const chat = { messages: [{ inputAttachments: [{ type: 'file', attachment: ref }] }] }
  const firstReads = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const abort = new AbortController()
  let started = 0
  let active = 0
  let peak = 0
  const args = { chat, name: ref.name, query: 'needle', attachments: {
    async *readFileStream() {
      peak = Math.max(peak, ++active)
      if (++started === 2) firstReads.resolve()
      try {
        await resume.promise
        yield Buffer.from('one needle')
      } finally {
        active--
      }
    }
  } }
  const calls = [searchSessionAttachmentContent(args), searchSessionAttachmentContent(args)]
  const canceled = searchSessionAttachmentContent({ ...args, signal: abort.signal })
  const last = searchSessionAttachmentContent(args)
  try {
    await firstReads.promise
    assert.equal(started, 2)
    abort.abort(new Error('queued attachment canceled'))
    await assert.rejects(canceled, /queued attachment canceled/)
    assert.equal(started, 2)
  } finally {
    resume.resolve()
    await Promise.allSettled([...calls, canceled, last])
  }
  assert.deepEqual((await Promise.all([...calls, last])).map(result => result.totalMatches), [1, 1, 1])
  assert.equal(started, 3)
  assert.equal(peak, 2)
})

function encodeLegacyAttachmentBytes(text, encoding) {
  const table = new Map()
  const decoder = new TextDecoder(encoding, { fatal: true })
  for (let b1 = 0x81; b1 <= 0xfe; b1++) {
    for (let b2 = 0x40; b2 <= 0xfe; b2++) {
      if (b2 === 0x7f) continue
      try {
        const ch = decoder.decode(Uint8Array.from([b1, b2]))
        if (ch.length === 1 && !table.has(ch)) table.set(ch, [b1, b2])
      } catch {}
    }
  }
  const out = []
  for (const ch of text) {
    const code = ch.charCodeAt(0)
    if (code < 0x80) out.push(code)
    else {
      const pair = table.get(ch)
      if (!pair) throw new Error(`missing ${ch}`)
      out.push(...pair)
    }
  }
  return Buffer.from(out)
}

test('tavern_read_attachment 与侧栏附件预览支持 GBK/GB18030、Big5、无 BOM UTF-16、UTF-32 与 HZ-GB-2312 中文 txt', async () => {
  const gbkText = '第一章 雨夜酒馆\r\n这是一份 GBK 编码的简体中文附件设定，包含人物与线索。'
  const big5Text = '第一章 繁體劇本\r\n這是一份 Big5 編碼的繁體中文附件，測試對話：「請問這裡是酒館嗎？」'
  const utf16Text = '第一章 无 BOM 设定\r\n这是一份无 BOM UTF-16LE 编码的中文附件。'
  const utf32Text = '第一章 UTF-32 附件\n夜雨灯火长明。'
  const utf32Buf = Buffer.alloc(4 + Array.from(utf32Text).length * 4)
  utf32Buf[0] = 0xff; utf32Buf[1] = 0xfe; utf32Buf[2] = 0x00; utf32Buf[3] = 0x00
  Array.from(utf32Text).forEach((ch, idx) => utf32Buf.writeUInt32LE(ch.codePointAt(0), 4 + idx * 4))

  const cases = [
    { id: 'sha256:gbk001', name: 'gbk.txt', buf: encodeLegacyAttachmentBytes(gbkText, 'gb18030'), encoding: 'gb18030', expected: gbkText },
    { id: 'sha256:big501', name: 'big5.txt', buf: encodeLegacyAttachmentBytes(big5Text, 'big5'), encoding: 'big5', expected: big5Text },
    { id: 'sha256:u16001', name: 'utf16le.txt', buf: Buffer.from(utf16Text, 'utf16le'), encoding: 'utf-16le', expected: utf16Text },
    { id: 'sha256:u32001', name: 'utf32le.txt', buf: utf32Buf, encoding: 'utf-32le', expected: utf32Text },
    { id: 'sha256:hz0001', name: 'hz.txt', buf: Buffer.from('~{5ZR;UB~} ~{VPND8=<~~}', 'ascii'), encoding: 'hz-gb-2312', expected: '第一章 中文附件' },
  ]

  const files = Object.fromEntries(cases.map(item => [item.id, item.buf]))
  const chat = {
    id: 'c-enc',
    sessionId: 's-enc',
    mode: 'story',
    messages: [{
      role: 'user',
      inputAttachments: cases.map(item => ({
        type: 'file',
        attachment: { attachmentId: item.id, name: item.name, bytes: item.buf.length }
      }))
    }]
  }
  const service = {
    readFileStream: ref => streamOf([files[ref.attachmentId]])()
  }
  const tool = makeToolHarness({ chats: { 's-enc': chat }, files })
  const exec = { agent: { session: { id: 's-enc', events: [] } } }

  for (const item of cases) {
    const preview = await readSessionAttachmentContent({ chat, attachments: service, attachmentId: item.id })
    assert.equal(preview.binary, false, `${item.name} should not be treated as binary`)
    assert.equal(preview.encoding, item.encoding)
    assert.equal(preview.text, item.expected)

    const toolRes = await tool.execute({ name: item.name }, exec)
    assert.equal(toolRes.content.includes(item.expected), true, `tool output for ${item.name} should include decoded text`)
  }
})

test('readSessionAttachmentContent 在超过 2MB 截断边界切半汉字时仍能正确解码 GBK 附件', async () => {
  const unit = encodeLegacyAttachmentBytes('第一章夜雨酒馆灯火长明。\r\n', 'gb18030')
  const repeats = Math.ceil((2 * 1024 * 1024 + 100) / unit.length)
  // 前置 1 字节 ASCII，让 2 MiB 截断点恰好落在双字节汉字中间
  const bigGbk = Buffer.concat([Buffer.from('A', 'ascii'), ...Array.from({ length: repeats }, () => unit)])
  const ref = { attachmentId: 'sha256:biggbk', name: 'huge-gbk.txt', bytes: bigGbk.length }
  const chat = {
    id: 'c-big',
    sessionId: 's-big',
    mode: 'story',
    messages: [{ role: 'user', inputAttachments: [{ type: 'file', attachment: ref }] }]
  }
  const service = {
    readFileStream: () => streamOf([bigGbk])()
  }
  const res = await readSessionAttachmentContent({ chat, attachments: service, attachmentId: ref.attachmentId, offset: 0, limit: 300 })
  assert.equal(res.binary, false)
  assert.equal(res.encoding, 'gb18030')
  assert.equal(res.truncated, true)
  assert.match(res.text, /^A第一章夜雨酒馆灯火长明。/)
})

test('tavern_read_attachment 支持全文关键词检索、拒绝未知参数并修复越界 hasMore', async () => {
  const prefix = '序章：平静的夜晚。\n'.repeat(250000) // > 2MB UTF-8
  const tailMarker = '后半卷关键线索：NetCafe_Corner_Room。'
  const fullText = prefix + '\n第一处 netcafe_corner_room 线索。\n' + tailMarker
  const buf = Buffer.from(fullText, 'utf8')
  assert.equal(buf.length > 2 * 1024 * 1024, true)
  const ref = { attachmentId: 'sha256:search001', name: 'long-story.txt', bytes: buf.length }
  const chat = {
    id: 'c-search',
    sessionId: 's-search',
    mode: 'story',
    messages: [{ role: 'user', inputAttachments: [{ type: 'file', attachment: ref }] }]
  }
  const tool = makeToolHarness({ chats: { 's-search': chat }, files: { [ref.attachmentId]: buf } })
  const exec = { agent: { session: { id: 's-search', events: [] } } }

  // 1. 未知参数应显式报错，而不是静默从 offset=0 返回正文
  await assert.rejects(
    tool.execute({ name: 'long-story.txt', keyword: '网吧' }, exec),
    /不支持的参数：keyword/
  )
  await assert.rejects(
    tool.execute({ name: 'long-story.txt', search: '网吧' }, exec),
    /不支持的参数：search/
  )

  // 2. action=search 且缺少 query 应明确报错
  await assert.rejects(
    tool.execute({ name: 'long-story.txt', action: 'search' }, exec),
    /需要传入非空 query 关键词/
  )

  // 3. 默认 2MB 预览读取越界时 hasMore 必须为 false；工具读取则共享 32MB 预算，能直达 2MB 之后的命中位置
  const beyond = await readSessionAttachmentContent({
    chat,
    attachments: { readFileStream: () => streamOf([buf])() },
    attachmentId: ref.attachmentId,
    offset: 1_500_000,
    limit: 200
  })
  assert.equal(beyond.truncated, true)
  assert.equal(beyond.hasMore, false)

  const beyondTool = await tool.execute({ name: 'long-story.txt', offset: 5_000_000, limit: 200 }, exec)
  assert.match(beyondTool.content, /已超出文件末尾/)
  assert.doesNotMatch(beyondTool.content, /还有更多内容/)

  // 4. 全文检索能命中 2MB 之后的后半本内容（大小写不敏感 + 分页 + 自动识别单附件），且 action="read" 能按返回的 offset 直接读取
  const page1 = await tool.execute({ query: 'NetCafe_Corner_Room', maxResults: 1, contextChars: 20 }, exec)
  assert.match(page1.content, /共命中 2 处，展示 1 处/)
  assert.match(page1.content, /还有更多命中/)
  const firstOffsetMatch = page1.content.match(/\[offset=(\d+), line=\d+\]/)
  assert.ok(firstOffsetMatch)
  const readAfter2Mb = await tool.execute({ action: 'read', name: 'long-story.txt', offset: Number(firstOffsetMatch[1]), limit: 200 }, exec)
  assert.match(readAfter2Mb.content, /netcafe_corner_room 线索/)
  const nextMatch = page1.content.match(/offset=(\d+) 继续检索/)
  assert.ok(nextMatch)

  const page2 = await tool.execute({ action: 'search', name: 'long-story.txt', query: 'NetCafe_Corner_Room', offset: Number(nextMatch[1]), maxResults: 5 }, exec)
  assert.match(page2.content, /后半卷关键线索/)

  // 5. 无命中时返回明确说明，不返回正文开头
  const miss = await tool.execute({ name: 'long-story.txt', action: 'search', query: '绝对不存在的词_XYZ' }, exec)
  assert.match(miss.content, /未找到关键词/)
  assert.doesNotMatch(miss.content, /序章：平静的夜晚/)
})

test('tavern_read_attachment 容忍大文本中的零星控制字符/NUL/孤立坏字节，同时仍拒绝真二进制文件', async () => {
  // 1. UTF-8 长文本：前 2MB 干净，后半段混入零星 NUL(0x00)、退格(0x08)、EOF(0x1a)、C1 控制符(\u0080) 与孤立无效字节(0xff)
  const prefix = '序章：小镇夏夜蝉鸣不止。\n'.repeat(180000) // > 2MB UTF-8
  const dirtyUtf8 = Buffer.concat([
    Buffer.from(prefix, 'utf8'),
    Buffer.from([0x00, 0x08, 0x1a]),
    Buffer.from('\n第十二章：', 'utf8'),
    Buffer.from([0xc2, 0x80, 0xff]),
    Buffer.from('午后网吧的角落包间里传来微弱的键盘声。\n', 'utf8')
  ])
  assert.equal(dirtyUtf8.length > 2 * 1024 * 1024, true)
  const utf8Ref = { attachmentId: 'sha256:dirtyutf8', name: '天若有情.txt', bytes: dirtyUtf8.length }

  // 2. GB18030 文本中混入零星 NUL 字节
  const dirtyGbk = Buffer.concat([
    encodeLegacyAttachmentBytes('第一章：雨夜车站灯火微明。\r\n'.repeat(200), 'gb18030'),
    Buffer.from([0x00, 0x1a]),
    encodeLegacyAttachmentBytes('第二章：旧书店门口的蓝色雨伞。\r\n', 'gb18030')
  ])
  const gbkRef = { attachmentId: 'sha256:dirtygbk', name: '旧本GBK.txt', bytes: dirtyGbk.length }

  // 3. 真二进制（PDF 魔数 + 大量 NUL 的随机字节流）必须仍被识别为二进制
  const pdfBuf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from('纯文本伪装内容'.repeat(200), 'utf8')])
  const pdfRef = { attachmentId: 'sha256:realpdf', name: 'doc.pdf', bytes: pdfBuf.length }
  const binaryNoise = Buffer.alloc(4096)
  for (let i = 0; i < binaryNoise.length; i += 1) binaryNoise[i] = i % 256
  const binRef = { attachmentId: 'sha256:realbin', name: 'raw.bin', bytes: binaryNoise.length }

  const chat = {
    id: 'c-dirty',
    sessionId: 's-dirty',
    mode: 'story',
    messages: [{
      role: 'user',
      inputAttachments: [
        { type: 'file', attachment: utf8Ref },
        { type: 'file', attachment: gbkRef },
        { type: 'file', attachment: pdfRef },
        { type: 'file', attachment: binRef }
      ]
    }]
  }
  const tool = makeToolHarness({
    chats: { 's-dirty': chat },
    files: {
      [utf8Ref.attachmentId]: dirtyUtf8,
      [gbkRef.attachmentId]: dirtyGbk,
      [pdfRef.attachmentId]: pdfBuf,
      [binRef.attachmentId]: binaryNoise
    }
  })
  const exec = { agent: { session: { id: 's-dirty', events: [] } } }

  // 检索超过 2MB 含脏字节的 UTF-8 小说：不能误报二进制，且能定位并继续 read
  const searchRes = await tool.execute({ action: 'search', name: '天若有情.txt', query: '网吧' }, exec)
  assert.doesNotMatch(searchRes.content, /为二进制文件/)
  assert.match(searchRes.content, /午后网吧的角落包间/)
  const hitOffset = searchRes.content.match(/\[offset=(\d+), line=\d+\]/)
  assert.ok(hitOffset)

  const readRes = await tool.execute({ action: 'read', name: '天若有情.txt', offset: Math.max(0, Number(hitOffset[1]) - 10), limit: 200 }, exec)
  assert.doesNotMatch(readRes.content, /为二进制文件/)
  assert.match(readRes.content, /午后网吧的角落包间里传来微弱的键盘声/)

  // 检索含零星 NUL 的 GB18030 小说：仍按 GB18030 正确解码并命中
  const gbkSearch = await tool.execute({ action: 'search', name: '旧本GBK.txt', query: '蓝色雨伞' }, exec)
  assert.doesNotMatch(gbkSearch.content, /为二进制文件/)
  assert.match(gbkSearch.content, /旧书店门口的蓝色雨伞/)

  // 真二进制依然被拒
  const pdfSearch = await tool.execute({ action: 'search', name: 'doc.pdf', query: '纯文本' }, exec)
  assert.match(pdfSearch.content, /为二进制文件/)
  const binSearch = await tool.execute({ action: 'search', name: 'raw.bin', query: 'abc' }, exec)
  assert.match(binSearch.content, /为二进制文件/)
})
