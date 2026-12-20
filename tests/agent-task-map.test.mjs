import assert from 'node:assert/strict'
import { readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parse as parseJavaScript } from 'acorn'
import { parse as parseYaml } from 'yaml'
import { z } from 'zod'

const root = await realpath(fileURLToPath(new URL('..', import.meta.url)))
const nonEmptyText = z.string().trim().min(1)
const textList = z.array(nonEmptyText)
const requiredList = textList.min(1)

const taskMapSchema = z.strictObject({
  version: z.literal(1),
  verified_against: z.string().regex(/^[0-9a-f]{40}$/),
  tasks: z.array(z.strictObject({
    id: z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/),
    title: nonEmptyText,
    use_first: z.array(z.strictObject({
      kind: z.enum(['mcp', 'cli', 'skill', 'plugin-api', 'browser-api', 'doc', 'wiki']),
      entry: nonEmptyText,
    })).min(1).max(3),
    public_contract: requiredList,
    boundary: requiredList,
    implementation: z.array(z.strictObject({
      path: nonEmptyText,
      symbols: z.array(z.string().regex(/^[A-Za-z_$][\w$]*$/)).min(1),
      role: nonEmptyText,
    })).min(1).max(3),
    verify: z.strictObject({
      tests: z.array(z.string().regex(/^(?:tests|testsets\/tests)\/.+\.test\.mjs$/)).min(1),
      commands: requiredList,
      live_commands: requiredList.optional(),
      observe: requiredList,
    }),
    authority: z.strictObject({
      domain: textList,
      contracts: requiredList,
      decisions: textList,
      history: textList,
    }),
  })).min(1),
})

async function repositoryFile(relative, taskId) {
  const label = `${taskId}: ${relative}`
  const withinRepository = !relative.includes('\\') && !path.isAbsolute(relative)
    && relative.split('/').every(part => part && part !== '.' && part !== '..')
  assert(withinRepository, `${label} must be a repository-relative path`)
  const file = await realpath(path.join(root, relative))
    .catch(error => assert.fail(`${label}: ${error.code}`))
  assert(file.startsWith(root + path.sep), `${label} resolves outside the repository`)
  assert((await stat(file)).isFile(), `${label} must be a file`)
  return file
}

// Parse declarations without loading the referenced module or its dependencies.
function moduleSymbols(source) {
  const names = new Set()
  for (const statement of parseJavaScript(source, { ecmaVersion: 'latest', sourceType: 'module' }).body) {
    const declaration = statement.declaration ?? statement
    if (declaration.type === 'FunctionDeclaration' || declaration.type === 'ClassDeclaration') {
      if (declaration.id) names.add(declaration.id.name)
    }
    if (declaration.type === 'VariableDeclaration') {
      for (const { id } of declaration.declarations) {
        if (id.type === 'Identifier') names.add(id.name)
      }
    }
  }
  return names
}

test('external agent task map has complete tasks and references real source and test files', async t => {
  const { tasks } = taskMapSchema.parse(parseYaml(await readFile(path.join(root, 'docs/agent-task-map.yml'), 'utf8')))
  const ids = new Set()
  for (const task of tasks) {
    assert(!ids.has(task.id), `Duplicate task ID: ${task.id}`)
    ids.add(task.id)
  }

  for (const task of tasks) {
    await t.test(task.id, async () => {
      for (const entry of task.implementation) {
        const source = await repositoryFile(entry.path, task.id)
        const symbols = moduleSymbols(await readFile(source, 'utf8'))
        for (const symbol of entry.symbols) {
          assert(symbols.has(symbol), `${task.id}: ${entry.path} does not declare ${symbol}`)
        }
      }
      for (const file of task.verify.tests) await repositoryFile(file, task.id)
    })
  }
})
