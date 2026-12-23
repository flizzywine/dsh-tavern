import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'

const branch = 'refs/heads/memory-benchmark-history'
const { GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt, GITHUB_SHA: revision, GITHUB_REPOSITORY: repository } = process.env
assert.match(run, /^\d+$/)
assert.match(attempt, /^\d+$/)
assert.match(revision, /^[\da-f]{40}$/)
assert.match(repository, /^[\w.-]+\/[\w.-]+$/)
const verdict = JSON.parse(await readFile(process.argv[2], 'utf8'))
assert.ok(['passed', 'regression', 'error'].includes(verdict.status))
if (verdict.status !== 'error') assert.equal(verdict.revision, revision)
const record = { ...verdict, revision, run, attempt }
const file = 'runs/' + run + '-' + attempt + '.json'
const root = await mkdtemp(join(tmpdir(), 'dsh-memory-history-'))
const env = {
  ...process.env, GIT_INDEX_FILE: join(root, 'index'),
  GIT_AUTHOR_NAME: 'github-actions[bot]', GIT_COMMITTER_NAME: 'github-actions[bot]',
  GIT_AUTHOR_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com',
  GIT_COMMITTER_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com'
}
function git(args, input) {
  return execFileSync('git', args, { env, encoding: 'utf8', input }).trim()
}
function store(path, input) {
  const hash = git(['hash-object', '-w', '--stdin'], input)
  git(['update-index', '--add', '--cacheinfo', '100644,' + hash + ',' + path])
}
function outline(records) {
  const cell = (row, scenario, metric) => row.metrics?.find(value =>
    value.scenario === scenario && value.metric === metric)?.value.toFixed(1) ?? '—'
  return [
    '# DSH Tavern Memory Benchmark', '',
    'Latest 20 main results, newest first. Columns are MiB. All metrics and like-for-like baselines are in each JSON record.',
    '', '| Run | Revision | Result | Long save peak heap | Disconnect GC heap | Attachment peak external | Image peak RSS | Chromium peak RSS |',
    '|---|---|---|---:|---:|---:|---:|---:|',
    ...records.map(row => '| ' + [
      '[' + row.run + '.' + row.attempt + '](runs/' + row.run + '-' + row.attempt + '.json)',
      row.revision.slice(0, 12), '[' + row.status + '](https://github.com/' + repository + '/actions/runs/' + row.run + '/attempts/' + row.attempt + ')',
      cell(row, 'longSave', 'peak.heapUsed'), cell(row, 'disconnect', 'gc.heapUsed'), cell(row, 'attachmentSearch', 'peak.external'),
      cell(row, 'images', 'peak.rss'), cell(row, 'browserPages', 'peak.browserRSS')
    ].join(' | ') + ' |'), ''
  ].join('\n')
}

try {
  for (let retry = 0; ; retry++) {
    const remote = git(['ls-remote', 'origin', branch]).split(/\s/)[0]
    let parent
    if (remote) {
      git(['fetch', '--no-tags', '--depth=1', 'origin', branch])
      parent = git(['rev-parse', 'FETCH_HEAD'])
      git(['read-tree', parent])
    } else git(['read-tree', '--empty'])
    const paths = git(['ls-files', 'runs/']).split('\n').filter(Boolean)
    if (paths.includes(file)) break
    const newest = [...paths, file].sort((left, right) => {
      const ids = value => value.match(/(\d+)-(\d+)\.json$/).slice(1).map(Number)
      const [leftId, leftAttempt] = ids(left), [rightId, rightAttempt] = ids(right)
      return rightId - leftId || rightAttempt - leftAttempt
    }).slice(0, 20)
    store(file, JSON.stringify(record, null, 2) + '\n')
    store('README.md', outline(newest.map(path => path === file ? record : JSON.parse(git(['show', parent + ':' + path])))))
    const tree = git(['write-tree'])
    const commit = git(['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', 'Record memory benchmark ' + run + '.' + attempt])
    try {
      git(['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential', 'push', 'origin', commit + ':' + branch])
      break
    } catch (error) {
      if (retry >= 4 || !/non-fast-forward|fetch first|failed to update ref|reference already exists/.test(error.stderr ?? '')) throw error
      await pause(1000 * (retry + 1))
    }
  }
} finally {
  await rm(root, { recursive: true, force: true })
}
