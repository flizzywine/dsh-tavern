import { readdir, readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Lexer, Marked, Parser, TextRenderer } from 'marked'
import { parseFragment } from 'parse5'
import { moduleSymbols, readAgentTasks, repositoryFile } from './agent-task-map.mjs'

const github = 'https://github.com'
const wikiPath = '/flizzywine/dsh-tavern/wiki'
const blobPath = '/flizzywine/dsh-tavern/blob/main/'
const taskPage = '开发者：外部-Agent-的任务与源码导航'
const navigationPages = ['Home', '_Sidebar', '功能索引', '开发者：设计文档', '本机开发与测试']
const pages = [taskPage, ...navigationPages]

const markdown = new Marked({
  extensions: [{
    name: 'wikiLink',
    level: 'inline',
    start: source => source.indexOf('[['),
    tokenizer(source) {
      const match = /^\[\[([^|\]\n]+)(?:\|([^\]\n]+))?\]\]/.exec(source)
      if (match) return { type: 'wikiLink', raw: match[0], text: match[1], href: (match[2] ?? match[1]).trim() }
    },
    renderer(token) {
      return token.text
    },
  }, {
    // Marked correctly leaves a bare destination with spaces as text. Keep it
    // as a diagnostic instead of silently dropping the broken link.
    name: 'malformedLink',
    level: 'inline',
    start: source => source.indexOf('['),
    tokenizer(source) {
      const match = /^\[(?:[^[\]\n]|\[[^[\]\n]*\])+\]\(([^<()\n]*(?:\([^()\n]*\)[^()\n]*)*)\)/.exec(source)
      if (!match || !/\s/.test(match[1].trim())) return
      if (!Lexer.lexInline(match[0]).some(token => token.type === 'link' && token.raw === match[0])) {
        return { type: 'malformedLink', raw: match[0] }
      }
    },
    renderer(token) {
      return token.raw
    },
  }],
})

function htmlAnchors(raw) {
  const anchors = []
  function visit(node) {
    if (['code', 'pre', 'script', 'style', 'template'].includes(node.tagName)) return
    if (node.tagName === 'a') anchors.push(Object.fromEntries(node.attrs.map(({ name, value }) => [name, value])))
    node.childNodes?.forEach(visit)
  }
  visit(parseFragment(raw))
  return anchors
}

function linksIn(tokens) {
  const links = []
  markdown.walkTokens(tokens, token => {
    if (['link', 'wikiLink', 'malformedLink'].includes(token.type)) links.push(token)
    if (token.type === 'html') {
      for (const { href } of htmlAnchors(token.raw)) {
        if (href !== undefined) links.push({ href, raw: token.raw })
      }
    }
  })
  return links
}

function pageAnchors(tokens) {
  const explicit = []
  const headings = new Set()
  markdown.walkTokens(tokens, token => {
    if (token.type === 'html') {
      for (const { id, name } of htmlAnchors(token.raw)) {
        if (id || name) explicit.push(id || name)
      }
    }
    if (token.type === 'heading') {
      const text = Parser.parseInline(token.tokens, { ...markdown.defaults, renderer: new TextRenderer() })
      const base = text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}_\- ]/gu, '').replace(/ /g, '-')
      let slug = base
      for (let suffix = 1; headings.has(slug); suffix++) slug = base + '-' + suffix
      headings.add(slug)
    }
  })
  return { explicit, all: new Set([...explicit, ...headings]) }
}

function linkTarget(href, from) {
  const url = new URL(href, github + wikiPath + '/' + encodeURIComponent(from))
  if (url.origin !== github) return {}
  const pathname = decodeURIComponent(url.pathname)
  const fragment = decodeURIComponent(url.hash.slice(1)).replace(/^user-content-/, '')
  if (pathname.startsWith(blobPath)) return { file: pathname.slice(blobPath.length) }
  if (pathname === wikiPath || pathname.startsWith(wikiPath + '/')) {
    const page = pathname.slice(wikiPath.length + 1).replace(/\/$/, '').replace(/ /g, '-') || 'Home'
    return { page, fragment }
  }
  if (!/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(href)) throw new Error('relative link leaves the Wiki')
  return {}
}

async function checkTaskSections(tokens, ids, tasks, root, report) {
  const blocks = tokens.filter(token => token.type !== 'space')
  const headings = blocks.filter(token => token.type === 'heading' && token.depth === 3)
  if (headings.length !== tasks.length) {
    report('expected ' + tasks.length + ' task headings (###), found ' + headings.length)
  }
  const overview = headings.length ? blocks.slice(0, blocks.indexOf(headings[0])) : blocks
  const jumps = new Set()
  for (const { href } of linksIn(overview)) {
    if (!href) continue
    try {
      const target = linkTarget(href, taskPage)
      if (target.page === taskPage) jumps.add(target.fragment)
    } catch {
      // The page-wide link check reports malformed destinations.
    }
  }
  const sourceCache = new Map()

  for (const [index, task] of tasks.entries()) {
    if (ids.filter(id => id === task.id).length !== 1) report('expected one explicit anchor #' + task.id)
    if (!jumps.has(task.id)) report('missing overview jump to #' + task.id)

    const heading = headings[index]
    const start = blocks.indexOf(heading)
    const previous = blocks[start - 1]
    const anchorBlock = previous?.type === 'html' || (previous?.type === 'paragraph'
      && previous.tokens.every(token => token.type === 'html' || !token.raw.trim()))
    const headingAnchor = anchorBlock && htmlAnchors(previous.raw).some(({ id, name }) => (id || name) === task.id)
    if (!headingAnchor || !heading?.text.startsWith((index + 1) + '. ')) {
      report('task section ' + (index + 1) + ' must start with #' + task.id + ' before its numbered heading')
      continue
    }
    const end = blocks.findIndex((token, position) => position > start && token.type === 'heading' && token.depth <= 3)
    const section = blocks.slice(start + 1, end < 0 ? undefined : end)
    const implementations = section.filter(token => token.type === 'paragraph'
      && /^\*\*实现入口\*\*[：:]/.test(token.raw))
    if (implementations.length !== 1) {
      report('#' + task.id + ': expected one 实现入口 paragraph')
      continue
    }
    const listed = new Map()
    let currentSymbols
    for (const token of implementations[0].tokens) {
      if (token.type === 'link') {
        currentSymbols = undefined
        try {
          const { file } = linkTarget(token.href, taskPage)
          if (file) {
            if (!listed.has(file)) listed.set(file, new Set())
            currentSymbols = listed.get(file)
          }
        } catch {
          // The page-wide link check reports malformed destinations.
        }
      }
      if (token.type === 'codespan') currentSymbols?.add(token.text)
    }

    for (const entry of task.implementation) {
      for (const symbol of entry.symbols) {
        if (!listed.get(entry.path)?.has(symbol)) {
          report('#' + task.id + ': missing implementation entry ' + entry.path + ' → ' + symbol + ' from docs/agent-task-map.yml')
        }
      }
    }
    for (const [file, symbols] of listed) {
      if (!symbols.size) report('#' + task.id + ': ' + file + ' lists no source symbols')
      try {
        if (!sourceCache.has(file)) {
          const source = await mainFile(root, file)
          sourceCache.set(file, moduleSymbols(await readFile(source, 'utf8')))
        }
        for (const symbol of symbols) {
          if (!sourceCache.get(file).has(symbol)) report('#' + task.id + ': ' + file + ' does not declare ' + symbol)
        }
      } catch (error) {
        report('#' + task.id + ': cannot check symbols in ' + file + ': ' + error.message)
      }
    }
  }
}

async function mainFile(root, relative) {
  const file = await repositoryFile(root, relative, 'repository file')
  const resolved = path.relative(root, file).split(path.sep).join('/')
  if (resolved.normalize('NFC') !== relative.normalize('NFC')) {
    throw new Error('repository path must match the actual file: ' + resolved)
  }
  return file
}

async function checkAgentTaskWiki({ root, wikiRoot }) {
  root = await realpath(root)
  wikiRoot = await realpath(wikiRoot)
  const tasks = await readAgentTasks(root)
  const errors = []
  const loaded = new Map()
  for (const page of pages) {
    try {
      const file = await repositoryFile(wikiRoot, page + '.md', 'Wiki')
      const tokens = markdown.lexer(await readFile(file, 'utf8'))
      loaded.set(page, { tokens, anchors: pageAnchors(tokens) })
    } catch (error) {
      errors.push(error.message)
    }
  }

  // GitHub Wiki resolves page names without regard to case, unlike blob URLs.
  const pageNames = new Map((await readdir(wikiRoot))
    .filter(filename => filename.endsWith('.md'))
    .map(filename => [filename.slice(0, -3).toLowerCase(), filename.slice(0, -3)]))
  const wikiFiles = new Map()
  const repoFiles = new Map()
  for (const [page, { tokens, anchors }] of loaded) {
    const report = message => errors.push(page + '.md: ' + message)
    let linksToTasks = false
    for (const link of linksIn(tokens)) {
      if (link.type === 'malformedLink') {
        report('unescaped whitespace in Markdown link ' + link.raw)
        continue
      }
      try {
        const target = linkTarget(link.href, page)
        if (target.file !== undefined) {
          if (!repoFiles.has(target.file)) {
            repoFiles.set(target.file, mainFile(root, target.file))
          }
          await repoFiles.get(target.file)
        }
        if (target.page) {
          const rawMarkdown = target.page.endsWith('.md')
          const pageName = pageNames.get(target.page.toLowerCase()) ?? target.page
          const filename = rawMarkdown ? target.page : pageName + '.md'
          if (!wikiFiles.has(filename)) wikiFiles.set(filename, repositoryFile(wikiRoot, filename, 'Wiki target'))
          await wikiFiles.get(filename)
          // Only inspect fragments on the six pages whose contents are in scope.
          const targetAnchors = loaded.get(pageName)?.anchors.all
          if (target.fragment && targetAnchors && !targetAnchors.has(target.fragment)) {
            throw new Error('missing fragment #' + target.fragment + ' in ' + filename)
          }
          if (pageName === taskPage) linksToTasks = true
        }
      } catch (error) {
        report(link.raw + ': ' + error.message)
      }
    }
    if (page === taskPage) await checkTaskSections(tokens, anchors.explicit, tasks, root, report)
    else if (!linksToTasks) report('missing valid link to ' + taskPage)
  }
  return { errors, taskCount: tasks.length, pageCount: pages.length }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [flag, wikiRoot, ...extra] = process.argv.slice(2)
  if (flag !== '--wiki-root' || !wikiRoot || extra.length) {
    console.error('Usage: node docs/testing/check-agent-task-wiki.mjs --wiki-root <local Wiki clone>')
    process.exitCode = 1
  } else {
    try {
      const root = fileURLToPath(new URL('../..', import.meta.url))
      const { errors, taskCount, pageCount } = await checkAgentTaskWiki({ root, wikiRoot })
      if (errors.length) {
        console.error(errors.join('\n'))
        process.exitCode = 1
      } else {
        console.log('Wiki navigation passed: ' + taskCount + ' tasks across ' + pageCount + ' pages.')
      }
    } catch (error) {
      console.error('Wiki navigation check failed: ' + error.message)
      process.exitCode = 1
    }
  }
}
