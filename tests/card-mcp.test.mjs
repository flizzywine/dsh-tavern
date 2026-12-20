import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { initCardWorkspace, mergeCodexConfig, renderCodexMcpBlock, resolveMcpInvocation } from '../bin/card-workbench-cli.mjs'
import { dshParamsToJsonSchema } from '../tavern-plugin/lib/card-mcp.js'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CLI_ENTRY = path.join(REPO_ROOT, 'bin', 'dsh-tavern.mjs')

function startMcpClient(args = []) {
  const child = spawn(process.execPath, [CLI_ENTRY, 'card', 'mcp', ...args], {
    cwd: REPO_ROOT,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const stderrChunks = []
  child.stderr.on('data', chunk => stderrChunks.push(chunk.toString('utf8')))

  const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity })
  const pending = new Map()
  let nextId = 1

  rl.on('line', line => {
    const trimmed = line.trim()
    if (!trimmed) return
    const msg = JSON.parse(trimmed)
    if (msg.id !== undefined && pending.has(msg.id)) {
      const resolve = pending.get(msg.id)
      pending.delete(msg.id)
      resolve(msg)
    }
  })

  function request(method, params = {}) {
    const id = nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(`MCP request timeout: ${method}\nstderr:\n${stderrChunks.join('')}`))
      }, 15000)
      pending.set(id, msg => {
        clearTimeout(timer)
        resolve(msg)
      })
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    })
  }

  function notify(method, params = {}) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n')
  }

  async function close() {
    rl.close()
    child.stdin.end()
    await new Promise(resolve => {
      const timer = setTimeout(() => {
        child.kill('SIGTERM')
        resolve()
      }, 3000)
      child.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    })
  }

  return { request, notify, close, stderr: () => stderrChunks.join('') }
}

test('dshParamsToJsonSchema converts required flags and json type', () => {
  const schema = dshParamsToJsonSchema({
    name: { type: 'string', required: true, description: '名称' },
    payload: { type: 'json', description: '任意 JSON' },
    nested: {
      type: 'object',
      additionalProperties: false,
      properties: {
        op: { type: 'string', enum: ['set', 'delete'], required: true },
      },
    },
  })
  assert.equal(schema.type, 'object')
  assert.deepEqual(schema.required, ['name'])
  assert.deepEqual(schema.properties.payload, { description: '任意 JSON' })
  assert.deepEqual(schema.properties.nested.required, ['op'])
  assert.deepEqual(schema.properties.nested.properties.op.enum, ['set', 'delete'])
})

test('dsh-tavern card mcp serves full card authoring workflow over stdio MCP', async t => {
  const tmpData = await mkdtemp(path.join(os.tmpdir(), 'dsh-card-mcp-data-'))
  const client = startMcpClient(['--data-dir', tmpData])
  t.after(async () => {
    await client.close()
    await rm(tmpData, { recursive: true, force: true })
  })

  const init = await client.request('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'test-client', version: '1.0.0' },
  })
  assert.equal(init.result.protocolVersion, '2024-11-05')
  assert.equal(init.result.serverInfo.name, 'dsh-tavern-card-workbench')
  client.notify('notifications/initialized')

  const list = await client.request('tools/list')
  const names = new Set(list.result.tools.map(tool => tool.name))
  for (const expected of [
    'tavern_list_resources',
    'tavern_update_card',
    'tavern_read_card',
    'tavern_validate_card',
    'tavern_lorebook',
    'tavern_apply_mvu',
    'tavern_mvu_overview',
    'tavern_read_skill_reference',
  ]) {
    assert.ok(names.has(expected), `missing tool ${expected}`)
  }
  for (const tool of list.result.tools) {
    assert.equal(tool.inputSchema.type, 'object')
  }

  // 1. Create a new card from blank workbench.
  const created = await client.request('tools/call', {
    name: 'tavern_update_card',
    arguments: {
      fields: {
        name: '林雾',
        player: '刚到海港小镇的旅人',
        description: '海港灯塔的守塔人，话不多但记得每艘归航的船。',
        first_mes: '雨点打在灯塔铁门上，林雾提着马灯探出身来：“这么晚还靠岸，船没事吧？”',
      },
    },
  })
  assert.equal(created.result.isError, false, JSON.stringify(created.result))
  const createText = created.result.content[0].text
  assert.match(createText, /已创建并绑定正式人物卡/)
  assert.match(createText, /格式校验：通过/)

  // 2. List resources and verify currentCard is bound.
  const listed = await client.request('tools/call', {
    name: 'tavern_list_resources',
    arguments: { kind: 'card' },
  })
  assert.equal(listed.result.isError, false)
  const listData = JSON.parse(listed.result.content[0].text)
  assert.equal(listData.cards.length, 1)
  assert.equal(listData.currentCard, listData.cards[0])

  // 3. Read back field.
  const readBack = await client.request('tools/call', {
    name: 'tavern_read_card',
    arguments: { action: 'field', field: 'description' },
  })
  assert.equal(readBack.result.isError, false)
  assert.match(readBack.result.content[0].text, /海港灯塔的守塔人/)

  // 4. Add a lorebook entry to the embedded worldbook and read it back.
  const loreAdded = await client.request('tools/call', {
    name: 'tavern_lorebook',
    arguments: {
      action: 'update',
      operations: [
        {
          op: 'add',
          entry: {
            comment: '地点·老灯塔',
            primaryKeys: ['灯塔', '老灯塔'],
            content: '建在北礁石上的石砌灯塔，一层堆满缆绳和航海日志。',
          },
        },
      ],
    },
  })
  assert.equal(loreAdded.result.isError, false, JSON.stringify(loreAdded.result))
  const loreRead = await client.request('tools/call', {
    name: 'tavern_lorebook',
    arguments: { action: 'read', query: '老灯塔' },
  })
  assert.equal(loreRead.result.isError, false)
  assert.match(loreRead.result.content[0].text, /建在北礁石上的石砌灯塔/)

  // 5. Validate the card explicitly.
  const validated = await client.request('tools/call', {
    name: 'tavern_validate_card',
    arguments: {},
  })
  assert.equal(validated.result.isError, false)
  assert.equal(JSON.parse(validated.result.content[0].text).valid, true)

  // 6. Read a built-in skill reference directly from presets/tavern/skills.
  const ref = await client.request('tools/call', {
    name: 'tavern_read_skill_reference',
    arguments: { name: 'create-card', path: 'references/worldbook-entries.md' },
  })
  assert.equal(ref.result.isError, false, JSON.stringify(ref.result))
  assert.ok(ref.result.content[0].text.length > 50)
})

test('card mcp keeps plugin logs on stderr and only JSON-RPC frames on stdout when packing', async t => {
  const data = await mkdtemp(path.join(os.tmpdir(), 'dsh-card-mcp-pack-'))
  t.after(() => rm(data, { recursive: true, force: true }))
  const pluginDir = 'materials/counter'
  const dir = path.join(data, 'resources', pluginDir)
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'counter', version: '1.0.0', type: 'module' }))
  await writeFile(path.join(dir, 'client.js'), `window.__ModuleLoader__.load({ id: 'counter', factory: () => ({ inject: ['tavernUi'], apply() {} }) })`)
  await writeFile(path.join(dir, 'index.mjs'), `
    export const name = 'counter'
    export function apply({ tavern }) {
      console.log('counter plugin loaded')
      console.info('counter plugin ready')
      tavern.gameMode({
        name: 'count',
        create() { return { state: { history: [] } } },
        project({ state }) { return { state } },
      })
    }
  `)

  const input = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test-client', version: '1.0.0' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: {
      name: 'tavern_pack_dshcard',
      arguments: { pluginDir, output: 'materials/counter.dshcard', gameMode: 'counter:count', title: 'Counter' },
    } },
  ].map(message => JSON.stringify(message) + '\n').join('')
  const { status, stdout, stderr, error } = spawnSync(process.execPath, [CLI_ENTRY, 'card', 'mcp', '--data-dir', data], {
    cwd: REPO_ROOT, input, encoding: 'utf8', timeout: 30000, windowsHide: true,
  })
  assert.ifError(error)
  assert.equal(status, 0, stderr)
  const frames = stdout.trimEnd().split(/\r?\n/).map(line => JSON.parse(line))
  assert.deepEqual(frames.map(({ jsonrpc, id }) => [jsonrpc, id]), [['2.0', 1], ['2.0', 2]])
  assert.equal(frames[1].result.isError, false, JSON.stringify(frames[1]))
  assert.equal(JSON.parse(frames[1].result.content[0].text).ok, true)
  assert.match(stderr, /counter plugin loaded/)
  assert.match(stderr, /counter plugin ready/)
})

test('initCardWorkspace generates scoped AGY and Codex configs pointing to single skill source', async t => {
  const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-card-ws-'))
  t.after(async () => {
    await rm(workspaceDir, { recursive: true, force: true })
  })

  // Seed an existing Codex config to verify non-destructive append.
  const codexFile = path.join(workspaceDir, '.codex', 'config.toml')
  await initCardWorkspace({ dir: workspaceDir, dataDir: path.join(workspaceDir, 'data') })

  const pluginJson = JSON.parse(await readFile(path.join(workspaceDir, '.agents', 'plugins', 'dsh-card-workbench', 'plugin.json'), 'utf8'))
  assert.equal(pluginJson.name, 'dsh-card-workbench')

  const mcpJson = JSON.parse(await readFile(path.join(workspaceDir, '.agents', 'plugins', 'dsh-card-workbench', 'mcp_config.json'), 'utf8'))
  const serverCfg = mcpJson.mcpServers['dsh-card-workbench']
  assert.ok(serverCfg.command)
  assert.ok(serverCfg.args.includes('card'))
  assert.ok(serverCfg.args.includes('mcp'))
  assert.ok(serverCfg.args.includes('--data-dir'))

  const skillsLink = path.join(workspaceDir, '.agents', 'skills')
  const stat = await lstat(skillsLink)
  assert.ok(stat.isSymbolicLink(), 'expected .agents/skills to symlink to presets/tavern/skills')
  assert.equal(await realpath(skillsLink), await realpath(path.join(REPO_ROOT, 'presets', 'tavern', 'skills')))

  const codexText = await readFile(codexFile, 'utf8')
  assert.match(codexText, /\[mcp_servers\.dsh-card-workbench\]/)

  // Idempotent re-run keeps existing files untouched.
  const second = await initCardWorkspace({ dir: workspaceDir })
  assert.equal(second.files.pluginManifest.status, 'kept')
  assert.equal(second.files.mcpConfig.status, 'kept')
  assert.equal(second.files.codexConfig.status, 'kept')

  // Verify mergeCodexConfig preserves unrelated settings and updates on force.
  const blockA = renderCodexMcpBlock({ command: '/node', args: ['a', 'card', 'mcp'] })
  const blockB = renderCodexMcpBlock({ command: '/node', args: ['b', 'card', 'mcp'] })
  const appended = mergeCodexConfig('model = "o3"\n', blockA)
  assert.equal(appended.status, 'appended')
  assert.match(appended.content, /^model = "o3"/)
  const updated = mergeCodexConfig(appended.content, blockB, { force: true })
  assert.equal(updated.status, 'updated')
  assert.match(updated.content, /^model = "o3"/)
  assert.match(updated.content, /"b"/)
  assert.doesNotMatch(updated.content, /"a"/)
})

test('resolveMcpInvocation prefers dsh-tavern from PATH when matching current install', async () => {
  const sameBinDir = path.dirname(CLI_ENTRY)
  const fromPath = await resolveMcpInvocation({
    scriptPath: CLI_ENTRY,
    envPath: sameBinDir,
    dataDir: '/tmp/custom-data',
  })
  assert.equal(fromPath.command, 'dsh-tavern')
  assert.deepEqual(fromPath.args, ['card', 'mcp', '--data-dir', path.resolve('/tmp/custom-data')])

  const fallback = await resolveMcpInvocation({
    scriptPath: CLI_ENTRY,
    envPath: '',
  })
  assert.equal(fallback.command, process.execPath)
  assert.deepEqual(fallback.args, [CLI_ENTRY, 'card', 'mcp'])
})
