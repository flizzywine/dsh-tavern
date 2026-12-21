import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { sourceFunction } from './fixtures/source-function.mjs'
import { projectCardSummary } from '../tavern-plugin/lib/domain/card-preparation.js'

// A card whose initial entry page (page-contract「入口」) opens each new game on the stage and that has nothing for the
// 游戏准备 to ask (no opening setup, no opening page, one greeting) starts its game at once from 开始游戏.
const handbook = { id: 'handbook', label: '员工手册', html: '<p>h</p>', size: 'full', showOn: { event: 'stage-enter' }, initial: true }
const title = { id: 'title', label: '标题', html: '<p>t</p>', size: 'full', showOn: { event: 'stage-enter' } }
const setup = { version: 2, title: '开局', fields: [{ key: 'name', type: 'text', label: '名字' }], message: '{name}' }
const summary = (data) => projectCardSummary({ spec: 'chara_card_v2', data: { name: 'Card', first_mes: '欢迎入职。', ...data } })
const pages = list => ({ extensions: { dsh_tavern: { schemaVersion: 1, pages: list } } })

test('the card summary marks a card whose initial entry page starts each game', () => {
  assert.equal(summary(pages([title, handbook])).entryStart, true)
  assert.equal(summary({ ...pages([handbook]), alternate_greetings: [] }).entryStart, true, 'an empty alternate list is still one greeting')
})

test('only cards whose initial entry page starts the game are marked', () => {
  assert.equal(summary({}).entryStart, false, 'no pages')
  assert.equal(summary(pages([title])).entryStart, false, 'no initial page')
  assert.equal(summary({ ...pages([handbook]), alternate_greetings: ['另一段开场。'] }).entryStart, false, 'several greetings')
  assert.equal(summary({ ...pages([handbook]), first_mes: '' }).entryStart, false, 'no greeting')
  assert.equal(summary({ extensions: { dsh_tavern: { schemaVersion: 1, pages: [handbook], openingSetup: setup } } }).entryStart, false, 'an opening setup')
  const opening = { id: 'opening', label: '开局', html: '<p>o</p>', size: 'full', opening: true }
  assert.equal(summary({ extensions: { dsh_tavern: { schemaVersion: 1, pages: [handbook, opening], openingSetup: setup } } }).entryStart, false, 'an opening page')
})

const source = readFileSync(new URL('../tavern-plugin/src/client/features/sidebar.js', import.meta.url), 'utf8')
function sidebar(stage, plugins) {
  const events = []
  const context = vm.createContext({
    tavernUiExtensions: { gameModeView: () => true }, ...plugins,
    busy: false, pendingChatImport: null, console: { warn() {} }, setOpeningCardName() {}, setBusy() {}, setError() {},
    galStageAvailable: { get: () => true, subscribe: () => () => {} },
    galStageHold: () => { events.push('hold'); return () => events.push('release') },
    galEnter: (id, target) => events.push(['enter', id, target === undefined ? 'entry' : target]),
    call: async method => { assert.equal(method, 'prepareCardStage'); if (stage === 'broken') throw new Error('offline'); return { stage } },
    preparePlayConversation: async () => { events.push('游戏准备') },
    newConversation: async (card, mode, openingId, userName, input, from) => {
      if (plugins) events.push(context.tavernUiExtensions.gameModeView(card.gameMode))
      events.push(['create', openingId, userName, input])
      from.onCreated?.({ sessionId: 'new-game' })
    }
  })
  if (plugins) {
    vm.runInContext(readFileSync(new URL('../tavern-plugin/src/client/modules/session-compat.js', import.meta.url), 'utf8'), context)
    vm.runInContext(readFileSync(new URL('../tavern-plugin/src/client/features/card-plugins.js', import.meta.url), 'utf8'), context)
    context.followTavernPagePlugins(plugins.host)
  }
  for (const name of ['openPlayCard', 'stageOpens', 'whenStageAvailable']) vm.runInContext(sourceFunction(source, name), context)
  return { open: (card, toOpening) => context.openPlayCard(card, toOpening).then(() => JSON.parse(JSON.stringify(events))) }
}
const card = { path: 'cards/agency.json', name: '机构', hasOpeningForm: false, entryStart: true }

test('开始游戏 on such a card with the stage on starts the game and enters the stage at its entry pages', async () => {
  assert.deepEqual(await sidebar(true).open(card), ['hold', ['create', null, null, null], 'release', ['enter', 'new-game', 'entry']])
  // the stage's 新游戏 on a saved game: the new game also opens at its initial page, not at a blank first act
  assert.deepEqual(await sidebar(true).open(card, true), ['hold', ['create', null, null, null], 'release', ['enter', 'new-game', 'entry']])
})

test('with the stage off the game starts in text mode at its greeting, still without the 游戏准备', async () => {
  assert.deepEqual(await sidebar(false).open(card), [['create', null, null, null]])
  assert.deepEqual(await sidebar('broken').open(card), [['create', null, null, null]])
})

test('plain cards start in the conversation and only cards with an opening form use 游戏准备', async () => {
  assert.deepEqual(await sidebar(true).open(summary({ alternate_greetings: ['另一段开场。'] })), [['create', null, null, null]])
  assert.deepEqual(await sidebar(true).open({ path: 'cards/form.json', hasOpeningForm: true }), ['游戏准备'])
  assert.deepEqual(await sidebar(false).open({ path: 'cards/page.json', hasOpeningForm: true, openingPage: 'opening' }), ['游戏准备'])
})

// A card whose new game starts its game mode at once (dsh_tavern.gameMode, e.g. 经典狼人杀) opens that game on the stage
// when its stage is on, like a card that starts itself; the game's page host then creates the game (game-mode-surface).
const gameCard = extensions => projectCardSummary({ spec: 'chara_card_v3', data: { name: '狼人杀', first_mes: '欢迎。', extensions: { dsh_tavern: { schemaVersion: 1, ...extensions } } } })

test('the card summary carries the game mode a card declares, and nothing for cards without one', () => {
  assert.equal(gameCard({ gameMode: 'dsh-card-werewolf-classic:classic-werewolf' }).gameMode, 'dsh-card-werewolf-classic:classic-werewolf')
  assert.equal('gameMode' in gameCard({}), false)
})

test('a new game of a card that declares its game mode enters the stage when its stage is on, else stays on its page', async () => {
  const game = { path: 'cards/werewolf.json', name: '狼人杀', hasOpeningForm: false, gameMode: 'dsh-card-werewolf-classic:classic-werewolf' }
  assert.deepEqual(await sidebar(true).open(game), ['hold', ['create', null, null, null], 'release', ['enter', 'new-game', 'entry']])
  assert.deepEqual(await sidebar(false).open(game), [['create', null, null, null]])
  assert.deepEqual(await sidebar(true).open({ ...game, gameMode: undefined }), [['create', null, null, null]], 'without the declaration nothing changes')
  assert.deepEqual(await sidebar(true).open({ ...game, hasOpeningForm: true }), ['游戏准备'], 'an opening setup is still filled in first')
})
test('a card write checks the game mode key once, and the declaration does not mark playing games as updated', async () => {
  const { createCardPreparation } = await import('../tavern-plugin/lib/domain/card-preparation.js')
  const { cardContentDigest } = await import('../tavern-plugin/lib/domain/play-card-snapshots.js')
  const preparation = createCardPreparation({ id: () => 'fixture-card', now: () => 1 })
  const card = preparation.create({ kind: 'import', payload: { spec: 'chara_card_v3', spec_version: '3.0', data: { name: 'Card', first_mes: 'Hi', extensions: { dsh_tavern: { schemaVersion: 1 } } } } })
  const set = value => preparation.update({ kind: 'card', card, rawOperations: [{ op: 'set', path: '/data/extensions/dsh_tavern/gameMode', value }] })
  for (const value of ['classic', 'plugin:Classic', '', 3]) assert.throws(() => set(value), { code: 'CARD_GAME_MODE_INVALID' }, JSON.stringify(value))
  assert.equal(projectCardSummary(set('dsh-card-werewolf-classic:classic-werewolf').card).gameMode, 'dsh-card-werewolf-classic:classic-werewolf')
  const played = { name: 'Card', extensions: { dsh_tavern: { schemaVersion: 1 } } }
  assert.equal(cardContentDigest({ ...played, extensions: { dsh_tavern: { schemaVersion: 1, gameMode: 'a:b' } } }), cardContentDigest(played))
})

test('the game mode list tells the page host which mode the card starts', async () => {
  const { createPluginHandlers } = await import('../tavern-plugin/lib/rpc/plugins.js')
  const handlers = createPluginHandlers({ str: value => String(value || ''), cardGameModeOf: async id => id === 'game' ? 'p:m' : '',
    pluginApi: { gameModes: { list: async () => [{ key: 'p:m', title: 'M', version: 1 }] } } })
  assert.deepEqual(await handlers.gameMode({ sessionId: 'game', op: 'list' }), { modes: [{ key: 'p:m', title: 'M', version: 1 }], start: 'p:m' })
  assert.equal((await handlers.gameMode({ sessionId: 'other', op: 'list' })).start, '')
})
test('new play after an upload outside the page loads the imported game view before creating the chat', async () => {
  const key = 'test-game:play', views = new Map(), graph = { entries: [] }
  const page = sidebar(false, {
    window: new EventTarget(), CustomEvent,
    tavernUiExtensions: { gameModeView: key => views.get(key) },
    host: { inject: (_, attach) => attach({
      effect: run => run(), sessions: { list: { subscribe: () => () => {} } },
      modules: { entries: {
        async sync({ entries }) { await Promise.resolve(); for (const entry of entries) views.set(entry.id, 'game page') }
      } }
    }) },
    rpc: async method => method === 'pagePluginGraph' ? { graph, settled: true } : { scopes: {} }
  })
  graph.entries.push({ id: key }) // importCardUpload changes the host graph without a local data-change event
  const game = { path: 'cards/game.json', gameMode: key }
  assert.deepEqual(await page.open(game), ['game page', ['create', null, null, null]])
})
