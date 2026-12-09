import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { exportOfflineChatMarkdown, listOfflineChats, parseChatCliArgs } from '../bin/chat-cli.mjs'

const execFileAsync = promisify(execFile)
const launcher = fileURLToPath(new URL('../bin/dsh-tavern.mjs', import.meta.url))
const chatCliScript = fileURLToPath(new URL('../bin/chat-cli.mjs', import.meta.url))

async function createFixtureDataRoot() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-chat-cli-'))
  const dataRoot = path.join(dir, 'data')
  await mkdir(path.join(dataRoot, 'chats'), { recursive: true })
  await writeFile(path.join(dataRoot, 'index.json'), JSON.stringify({
    schemaVersion: 1,
    chats: [
      { id: 'chat-story', sessionId: 'sess-story', title: '雨夜来客', cardPath: 'cards/alice.json', cardName: '爱丽丝', mode: 'story', createdAt: 1000, updatedAt: 2000 },
      { id: 'chat-card', sessionId: 'sess-card', title: '改卡工作台', cardPath: 'cards/alice.json', cardName: '爱丽丝', mode: 'card', createdAt: 1500, updatedAt: 3000 },
    ]
  }), 'utf8')
  await writeFile(path.join(dataRoot, 'sessions.json'), JSON.stringify({
    'sess-story': 'chat-story',
    'sess-card': 'chat-card',
  }), 'utf8')
  await writeFile(path.join(dataRoot, 'chats', 'chat-story.json'), JSON.stringify({
    id: 'chat-story',
    sessionId: 'sess-story',
    title: '雨夜来客',
    cardPath: 'cards/alice.json',
    cardName: '爱丽丝',
    mode: 'story',
    messages: [
      { role: 'assistant', greeting: true, turn: 1, text: '窗外下着细雨。' },
      { role: 'user', text: '我推开木门。' },
      { role: 'assistant', turn: 2, text: '爱丽丝抬起头看你。' },
    ],
  }), 'utf8')
  return { dir, dataRoot }
}

async function runCli(args, env = {}) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [launcher, ...args], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', DSH_TAVERN_RUNTIME_HOST: 'cli', DSH_TAVERN_NO_OPEN: '1', ...env },
      timeout: 20000,
    })
    return { exitCode: 0, stdout, stderr }
  } catch (error) {
    if (typeof error.code !== 'number') throw error
    return { exitCode: error.code, stdout: error.stdout ?? '', stderr: error.stderr ?? '' }
  }
}

test('parseChatCliArgs 解析子命令、位置参数与选项', () => {
  const parsed = parseChatCliArgs(['export', 'sess-1', '--out', 'a.md', '--json', '--data-root=/tmp/data'])
  assert.deepEqual(parsed, {
    subcommand: 'export',
    target: 'sess-1',
    out: 'a.md',
    title: '',
    json: true,
    all: false,
    dataRoot: '/tmp/data',
    dshHome: '',
  })
})

test('离线 chat list 与 chat export 支持 chatId / sessionId、Markdown 文件输出与 host=next', async () => {
  const { dir, dataRoot } = await createFixtureDataRoot()
  try {
    const playOnly = await listOfflineChats({ dataRoot })
    assert.deepEqual(playOnly.map(r => r.chatId), ['chat-story'])

    const allChats = await listOfflineChats({ dataRoot, all: true })
    assert.deepEqual(allChats.map(r => r.chatId), ['chat-card', 'chat-story'])

    const bySession = await exportOfflineChatMarkdown('sess-story', { dataRoot })
    assert.equal(bySession.chatId, 'chat-story')
    assert.equal(bySession.messageCount, 3)
    assert.ok(bySession.text.includes('# 雨夜来客'))
    assert.ok(bySession.text.includes('> 我推开木门。'))
    assert.ok(bySession.text.includes('爱丽丝抬起头看你。'))

    // 通过 CLI 验证：在 host=next 下也允许离线 chat list / export
    const listed = await runCli(['chat', 'list', '--json', '--data-root', dataRoot], { DSH_TAVERN_RUNTIME_HOST: 'next' })
    assert.equal(listed.exitCode, 0, listed.stderr)
    const parsedList = JSON.parse(listed.stdout)
    assert.equal(parsedList.length, 1)
    assert.equal(parsedList[0].chatId, 'chat-story')

    const outFile = path.join(dir, 'exported', 'story.md')
    const exported = await runCli(['chat', 'export', 'chat-story', '--out', outFile, '--json', '--data-root', dataRoot], { DSH_TAVERN_RUNTIME_HOST: 'next' })
    assert.equal(exported.exitCode, 0, exported.stderr)
    const summary = JSON.parse(exported.stdout)
    assert.equal(summary.out, outFile)
    const md = await readFile(outFile, 'utf8')
    assert.equal(md, bySession.text)

    // 直接执行 bin/chat-cli.mjs 时也正常响应 --help 与 list / chat list（不静默退出）
    const directHelp = await execFileAsync(process.execPath, [chatCliScript, '--help'], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      timeout: 20000,
    })
    assert.match(directHelp.stdout, /dsh-tavern chat list/)

    const directList = await execFileAsync(process.execPath, [chatCliScript, 'chat', 'list', '--json', '--data-root', dataRoot], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      timeout: 20000,
    })
    assert.equal(JSON.parse(directList.stdout)[0].chatId, 'chat-story')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
