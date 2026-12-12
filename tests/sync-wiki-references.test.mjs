import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  DEFAULT_BLOB_BASE,
  DEFAULT_REPO_ROOT,
  SKILL_DIRECTORIES,
  buildWikiReferences,
} from '../bin/sync-wiki-references.mjs'

const scriptPath = fileURLToPath(new URL('../bin/sync-wiki-references.mjs', import.meta.url))

test('configured skill directories all exist in the repository', async () => {
  for (const directory of SKILL_DIRECTORIES) {
    const info = await stat(path.join(DEFAULT_REPO_ROOT, directory))
    assert.equal(info.isDirectory(), true, `Expected skill directory to exist: ${directory}`)
  }
})

test('CLI generates Skill-参考文档.md with valid repository links and no dead links', async () => {
  const tempWiki = await mkdtemp(path.join(os.tmpdir(), 'dsh-sync-wiki-'))
  try {
    await mkdir(path.join(tempWiki, '.git'))
    const stdout = execFileSync(process.execPath, [scriptPath, '--wiki-root', tempWiki], {
      cwd: DEFAULT_REPO_ROOT,
      encoding: 'utf8',
    })
    assert.match(stdout, /Updated .*Skill-参考文档\.md \(\d+ topics\)\./)

    const outputPath = path.join(tempWiki, 'Skill-参考文档.md')
    const content = await readFile(outputPath, 'utf8')
    const blobPrefix = DEFAULT_BLOB_BASE
    const links = [...content.matchAll(/\]\((https:\/\/github\.com\/flizzywine\/dsh-tavern\/blob\/main\/[^)]+)\)/g)]
      .map(match => match[1])

    assert.ok(links.length > 0, 'Expected at least one generated repository link')
    assert.ok(content.includes('presets/tavern/skills/stage/SKILL.md'))
    assert.ok(!content.includes('presets/tavern-background/skills'))
    assert.ok(!content.includes('character-authoring'))

    for (const url of links) {
      const relativePath = url.slice(blobPrefix.length)
      const fullPath = path.join(DEFAULT_REPO_ROOT, relativePath)
      const info = await stat(fullPath)
      assert.equal(info.isFile(), true, `Dead link in generated Wiki reference: ${relativePath}`)
    }
  } finally {
    await rm(tempWiki, { recursive: true, force: true })
  }
})

test('buildWikiReferences skips missing directories and non-skill folders', async () => {
  const tempRepo = await mkdtemp(path.join(os.tmpdir(), 'dsh-sync-wiki-fixture-'))
  try {
    await mkdir(path.join(tempRepo, 'skills/alpha/references/nested'), { recursive: true })
    await mkdir(path.join(tempRepo, 'skills/not-a-skill'), { recursive: true })
    await writeFile(path.join(tempRepo, 'skills/alpha/SKILL.md'), '# Alpha Skill\r\n')
    await writeFile(path.join(tempRepo, 'skills/alpha/references/guide.md'), '# Guide\r\n')
    await writeFile(path.join(tempRepo, 'skills/alpha/references/nested/extra.md'), '# Extra\n')

    const { content, topicCount } = await buildWikiReferences({
      root: tempRepo,
      directories: ['skills', 'removed/skills'],
    })

    assert.equal(topicCount, 1)
    assert.ok(content.includes('## Alpha Skill\n\n[对应 Skill](https://github.com/flizzywine/dsh-tavern/blob/main/skills/alpha/SKILL.md)'))
    assert.ok(content.includes('- [Guide](https://github.com/flizzywine/dsh-tavern/blob/main/skills/alpha/references/guide.md)'))
    assert.ok(content.includes('- [Extra](https://github.com/flizzywine/dsh-tavern/blob/main/skills/alpha/references/nested/extra.md)'))
  } finally {
    await rm(tempRepo, { recursive: true, force: true })
  }
})
