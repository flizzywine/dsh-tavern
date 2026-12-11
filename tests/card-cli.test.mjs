import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { parseCardCliArgs, summarizeCardDetail, runCardManagementCommand } from '../bin/card-cli.mjs'
import { runPlayCommand } from '../bin/play-cli.mjs'

test('parseCardCliArgs parses flags and positionals', () => {
  const opts = parseCardCliArgs(['delete', 'demo.json', '--yes', '--json', '--url', 'http://127.0.0.1:3081'])
  assert.equal(opts.subcommand, 'delete')
  assert.deepEqual(opts.positionals, ['demo.json'])
  assert.equal(opts.yes, true)
  assert.equal(opts.json, true)
  assert.equal(opts.url, 'http://127.0.0.1:3081')
})

test('summarizeCardDetail extracts core fields and counts', () => {
  const summary = summarizeCardDetail({
    path: 'cards/hero.json',
    data: {
      name: 'Hero',
      creator: 'Tester',
      description: 'Brave adventurer',
      first_mes: 'Hello!',
      alternate_greetings: ['Alt 1', 'Alt 2'],
      tags: ['fantasy'],
      character_book: { entries: [{ id: 1 }, { id: 2 }] },
      extensions: { regex_scripts: [{}], tavern_helper: { scripts: [{ name: 'MVU Core' }] } },
    },
  })
  assert.equal(summary.name, 'Hero')
  assert.equal(summary.file, 'hero.json')
  assert.equal(summary.alternateGreetingsCount, 2)
  assert.equal(summary.worldBookEntryCount, 2)
  assert.equal(summary.regexScriptCount, 1)
  assert.equal(summary.helperScriptCount, 1)
  assert.equal(summary.hasMvu, true)
})

test('runCardManagementCommand supports list, show, worldbook, duplicate, rename, import/export, and delete safety', async () => {
  const calls = []
  const cards = [{ path: 'cards/inn.json', name: '旅店' }]
  const fakeClient = {
    rpc: async (method, payload) => {
      calls.push({ method, payload })
      if (method === 'listCards') return { cards }
      if (method === 'getCard') {
        return {
          card: {
            path: payload.path,
            data: { name: '旅店', description: '一间温暖的酒馆', first_mes: '欢迎光临', alternate_greetings: ['备用开场'] },
          },
        }
      }
      if (method === 'getWorldBookBinding') return { binding: { characterBook: { source: 'card:cards/inn.json' } } }
      if (method === 'getWorldBook') return { name: '旅店世界书', entries: [{ id: 'e1', comment: '菜单', keys: ['酒'], enabled: true, constant: false }] }
      if (method === 'duplicateCard') return { card: { path: 'cards/inn-copy.json', name: payload.name || '旅店 副本' } }
      if (method === 'renameResource') return { resource: { path: 'cards/inn-new.json', name: payload.name } }
      if (method === 'exportCard') return { document: { spec: 'chara_card_v3', data: { name: '旅店' } } }
      if (method === 'importCard') return { card: { path: 'cards/imported.json', name: payload.payload?.data?.name || 'Imported' } }
      if (method === 'deleteCard') return { deleted: true }
      throw new Error('Unexpected RPC: ' + method)
    },
  }

  async function captureJson(args) {
    let out = ''
    await runCardManagementCommand(args, { client: fakeClient, stdout: chunk => { out += String(chunk) } })
    return JSON.parse(out)
  }

  const list = await captureJson(['list', '--json'])
  assert.equal(list.cards.length, 1)

  const shown = await captureJson(['show', '旅店', '--json'])
  assert.equal(shown.description, '一间温暖的酒馆')

  const field = await captureJson(['show', 'inn.json', '--field', 'first_mes', '--json'])
  assert.equal(field.value, '欢迎光临')

  const wb = await captureJson(['worldbook', 'inn.json', '--json'])
  assert.equal(wb.books.length, 1)
  assert.equal(wb.books[0].entryCount, 1)

  const dup = await captureJson(['duplicate', 'inn.json', '--name', '测试副本', '--json'])
  assert.equal(dup.card.name, '测试副本')

  const ren = await captureJson(['rename', 'inn.json', '新旅店', '--json'])
  assert.equal(ren.resource.name, '新旅店')

  // Delete without --yes must fail safely
  await assert.rejects(() => runCardManagementCommand(['delete', 'inn.json'], { client: fakeClient, stdout: () => {} }), /--yes/)
  const del = await captureJson(['delete', 'inn.json', '--yes', '--json'])
  assert.equal(del.deleted, true)

  // Export & import round-trip to temp file
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-card-cli-'))
  try {
    const outFile = path.join(tmpDir, 'exported.json')
    const exp = await captureJson(['export', 'inn.json', '--out', outFile, '--json'])
    assert.equal(exp.exported, true)
    const exportedJson = JSON.parse(await readFile(outFile, 'utf8'))
    assert.equal(exportedJson.spec, 'chara_card_v3')

    const inFile = path.join(tmpDir, 'in.json')
    await writeFile(inFile, JSON.stringify({ data: { name: '新导入卡' } }), 'utf8')
    const imp = await captureJson(['import', inFile, '--json'])
    assert.equal(imp.card.name, '新导入卡')
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('runPlayCommand supports sessions and rollback', async () => {
  const calls = []
  const fakeClient = {
    rpc: async (method, payload) => {
      calls.push({ method, payload })
      if (method === 'listSessions') {
        return {
          sessions: [
            { sessionId: 'test-1', id: 'chat-1', cardName: 'A', updatedAt: 100 },
            { sessionId: 'user-1', id: 'chat-2', cardName: 'B', updatedAt: 200 },
          ],
        }
      }
      if (method === 'gameplay.rollback') return { rolledBack: true }
      if (method === 'gameplay.state') return { chat: { messages: [{ role: 'assistant', turn: 1, text: '开场白' }] } }
      throw new Error('Unexpected RPC: ' + method)
    },
  }
  async function captureJson(args) {
    let out = ''
    await runPlayCommand(args, { client: fakeClient, stdout: chunk => { out += String(chunk) } })
    return JSON.parse(out)
  }

  const testOnly = await captureJson(['sessions', '--json'])
  assert.equal(testOnly.sessions.length, 1)
  assert.equal(testOnly.sessions[0].sessionId, 'test-1')

  const all = await captureJson(['sessions', '--all', '--json'])
  assert.equal(all.sessions.length, 2)

  const rb = await captureJson(['rollback', 'test-1', '--turn', '1', '--json'])
  assert.equal(rb.rolledBack, true)
  assert.equal(rb.latestTurn, 1)
  assert.ok(calls.some(c => c.method === 'gameplay.rollback' && c.payload.turn === 1))
})
