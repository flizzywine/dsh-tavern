const root = document.documentElement
const $ = selector => document.querySelector(selector)
const passages = [...document.querySelectorAll('.front, .text p[id], details, #cove img')]
const key = 'paper-theater.harbor.chapter-12'
const sizes = [.88, 1, 1.12, 1.24, 1.36]
const savedLink = $('#saved')
const mark = $('#mark')
const statusLine = $('#status')
const progress = $('#progress')
const letter = $('details')
const mast = $('.mast')
const state = { size: 1, line: '2', page: 'ivory', bookmark: '', letterOpen: false }
try {
  const saved = JSON.parse(localStorage.getItem(key))
  if (saved) {
    if (Number.isInteger(saved.size) && sizes[saved.size]) state.size = saved.size
    if (['1.75', '2', '2.35'].includes(saved.line)) state.line = saved.line
    if (['ivory', 'mist', 'night'].includes(saved.page)) state.page = saved.page
    if (passages.some(p => p.id === saved.bookmark)) state.bookmark = saved.bookmark
    state.letterOpen = saved.letterOpen === true
  }
} catch { /* Local file viewers can disable storage. */ }

function save() {
  try {
    localStorage.setItem(key, JSON.stringify(state))
    return true
  } catch { return false }
}

function place() {
  // Store a paragraph, so changing screen width or opening the letter cannot move a bookmark.
  const line = mast.offsetHeight + 30
  const current = passages.find(p => p.getBoundingClientRect().bottom > line)
  return current ?? passages.at(-1)
}

function updatePosition() {
  const length = root.scrollHeight - innerHeight
  progress.style.transform = 'scaleX(' + (length > 0 ? Math.max(0, Math.min(1, scrollY / length)) : 0) + ')'
  const here = Boolean(state.bookmark) && state.bookmark === place().id
  const label = here ? '移除书签' : state.bookmark ? '把书签移到此处' : '添加书签'
  if (mark.title === label) return
  mark.setAttribute('aria-pressed', String(here))
  mark.title = label
  mark.setAttribute('aria-label', mark.title)
}

function renderBookmark() {
  savedLink.hidden = !state.bookmark
  if (state.bookmark) {
    savedLink.href = '#' + state.bookmark
    const node = document.getElementById(state.bookmark)
    savedLink.textContent = '书签 · ' + (node.dataset.title || node.textContent.slice(0, 10))
  }
  updatePosition()
}

let clearStatus
mark.onclick = () => {
  const target = place().id
  state.bookmark = state.bookmark === target ? '' : target
  state.letterOpen = target === letter.id && letter.open
  const stored = save()
  renderBookmark()
  statusLine.textContent = !state.bookmark ? '已移除书签' : stored ? '已添加书签，可从目录返回' : '书签仅在本次阅读有效'
  clearTimeout(clearStatus)
  clearStatus = setTimeout(() => { statusLine.textContent = '' }, 2200)
}

function typeset() {
  root.style.setProperty('--size', sizes[state.size])
  root.style.setProperty('--leading', state.line)
  root.dataset.page = state.page
  $('#size').value = Math.round(sizes[state.size] * 100) + '%'
  $('#smaller').disabled = state.size === 0
  $('#larger').disabled = state.size === sizes.length - 1
  for (const button of document.querySelectorAll('#settings [data-line], #settings [data-page]')) {
    const active = button.dataset.page === state.page || button.dataset.line === state.line
    button.setAttribute('aria-pressed', String(active))
  }
}

$('#settings').onclick = event => {
  const button = event.target.closest('button')
  if (!button) return
  const anchor = place()
  const y = anchor.getBoundingClientRect().top
  if (button.dataset.line) state.line = button.dataset.line
  if (button.dataset.page) state.page = button.dataset.page
  if (button.id === 'larger') state.size++
  if (button.id === 'smaller') state.size--
  typeset()
  if (scrollY > 0) scrollBy(0, anchor.getBoundingClientRect().top - y)
  save()
}

$('#contents').onclick = event => {
  const link = event.target.closest('a')
  if (!link) return
  if (link === savedLink && state.bookmark === letter.id) letter.open = state.letterOpen
  $('#contents').hidePopover()
}
letter.ontoggle = () => {
  // The summary moves below the open sheet. Anchor the letter, not the clicked label.
  letter.scrollIntoView({ block: 'start' })
}
typeset()
renderBookmark()
addEventListener('scroll', updatePosition, { passive: true })
new ResizeObserver(updatePosition).observe(document.body)
