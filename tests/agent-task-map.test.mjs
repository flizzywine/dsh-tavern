import assert from 'node:assert/strict'
import { readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { moduleSymbols, readAgentTasks, repositoryFile } from '../docs/testing/agent-task-map.mjs'

const root = await realpath(fileURLToPath(new URL('..', import.meta.url)))

test('external agent task map has complete tasks and references real source and test files', async t => {
  const tasks = await readAgentTasks(root)

  for (const task of tasks) {
    await t.test(task.id, async () => {
      for (const entry of task.implementation) {
        const source = await repositoryFile(root, entry.path, task.id)
        const symbols = moduleSymbols(await readFile(source, 'utf8'))
        for (const symbol of entry.symbols) {
          assert(symbols.has(symbol), `${task.id}: ${entry.path} does not declare ${symbol}`)
        }
      }
      for (const file of task.verify.tests) await repositoryFile(root, file, task.id)
    })
  }
})
