import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { readAgentTasks } from '../docs/testing/agent-task-map.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const script = path.join(root, 'docs/testing/check-agent-task-wiki.mjs')
const taskPage = '开发者：外部-Agent-的任务与源码导航'
const taskFile = taskPage + '.md'
const wiki = 'https://github.com/flizzywine/dsh-tavern/wiki/'
const blob = 'https://github.com/flizzywine/dsh-tavern/blob/main/'
const node = process.env.DSH_TEST_NODE_EXECUTABLE || process.execPath

test('checks the published Wiki navigation format, with read-only success and failure', async t => {
  const tasks = await readAgentTasks(root)
  const first = tasks[0]
  const files = {
    'Home.md': '[开发者][task]\n\n[task]: ' + wiki + encodeURIComponent(taskPage) + '\n',
    '_Sidebar.md': '[[外部 Agent|' + taskPage.replaceAll('-', ' ') + ']]\n',
    '功能索引.md': '[导航](./' + taskPage + ' "任务导航")\n',
    '开发者：设计文档.md': '[导航](<' + taskPage.replaceAll('-', ' ') + '>)\n',
    '本机开发与测试.md': '<a href="' + taskPage + '">导航</a>\n',
    'Guide-Name（参考）.md': '[未检查的目标页链接](Missing-Outside-Scope)\n',
    [taskFile]: [
      '# 任务导航',
      tasks.map(({ id }) => '[任务](#' + id + ')').join(' · '),
      '[继续阅读](Guide-Name（参考）) · [有空格和大小写变化](guide%20name（参考）)',
      '[仓库文档](' + blob + 'docs/README.md)',
      '[含重复标题](#user-content-example-1)',
      '`[示例](Not a real link)`\n\n<!-- [示例](Missing-Comment) -->',
      '```md\n[示例](No such page)\n```',
      '## 按任务查找入口',
      ...tasks.flatMap(({ id, title, implementation }, index) => [
        '<a id="' + id + '"></a>',
        '### ' + (index + 1) + '. ' + title,
        '**实现入口**：' + implementation.map(entry => '[`源码`](' + blob + entry.path + ') '
          + entry.symbols.map(symbol => '`' + symbol + '`').join('、')).join('；')
        + '。',
      ]),
      '## Example\n\n## Example',
    ].join('\n\n') + '\n',
  }

  const wikiRoot = await mkdtemp(path.join(await realpath(os.tmpdir()), 'dsh-task-wiki-'))
  t.after(() => rm(wikiRoot, { recursive: true, force: true }))
  for (const [file, content] of Object.entries(files)) await writeFile(path.join(wikiRoot, file), content)

  async function check(expectedFiles) {
    const result = spawnSync(node, [
      '--permission', '--allow-fs-read=' + root, '--allow-fs-read=' + wikiRoot,
      script, '--wiki-root', wikiRoot,
    ], { encoding: 'utf8' })
    assert.ifError(result.error)
    assert.deepEqual((await readdir(wikiRoot)).sort(), Object.keys(expectedFiles).sort())
    for (const [file, content] of Object.entries(expectedFiles)) {
      assert.equal(await readFile(path.join(wikiRoot, file), 'utf8'), content, file)
    }
    return result
  }

  await t.test('valid Wiki links, fragments and source symbols', async () => {
    const { status, stdout, stderr } = await check(files)
    assert.equal(status, 0, stderr)
    assert.match(stdout, /Wiki navigation passed/)
  })

  const mutations = [
    ['task anchor', taskFile, 'id="' + first.id + '"', 'id="unexpected"', 'expected one explicit anchor #' + first.id],
    ['section order', taskFile, '### 1. ', '### 2. ', 'task section 1 must start with #' + first.id],
    ['duplicate task anchor', taskFile, '## Example', '<a id="' + first.id + '"></a>\n\n## Example',
      'expected one explicit anchor #' + first.id],
    ['page jump', taskFile, '(#' + first.id + ')', '(#missing-jump)', 'missing fragment #missing-jump'],
    ['removed overview link', taskFile, '[任务](#' + first.id + ')', '任务', 'missing overview jump to #' + first.id],
    ['missing relative page', taskFile, '(Guide-Name（参考）)', '(Missing-Page)', 'Wiki target: Missing-Page.md'],
    ['unescaped whitespace', taskFile, '(Guide-Name（参考）)', '(Guide Name（参考）)', 'unescaped whitespace in Markdown link'],
    ['missing repository file', taskFile, blob + first.implementation[0].path, blob + 'docs/absent.md', 'repository file: docs/absent.md'],
    ['incorrect repository file case', taskFile, blob + 'docs/README.md', blob + 'docs/readme.md', blob + 'docs/readme.md'],
    ['missing source symbol', taskFile, '`' + first.implementation[0].symbols[0] + '`', '`absentSymbol`', 'does not declare absentSymbol'],
    ['missing navigation entry', 'Home.md', '[开发者][task]', '开发者', 'missing valid link to ' + taskPage],
    ['navigation fragment', '功能索引.md', taskPage + ' "任务导航"', taskPage + '#no-anchor "任务导航"',
      'missing fragment #no-anchor'],
    ['raw page instead of Wiki entry', '本机开发与测试.md', taskPage + '"', taskPage + '.md"',
      'missing valid link to ' + taskPage],
  ]
  for (const [name, file, original, replacement, diagnostic] of mutations) {
    await t.test(name, async () => {
      assert.ok(files[file].includes(original))
      const mutated = files[file].replace(original, replacement)
      const filename = path.join(wikiRoot, file)
      await writeFile(filename, mutated)
      try {
        const { status, stderr } = await check({ ...files, [file]: mutated })
        assert.equal(status, 1, stderr)
        assert.ok(stderr.includes(file + ':') && stderr.includes(diagnostic), stderr)
      } finally {
        await writeFile(filename, files[file])
      }
    })
  }
})
