// 所有素材包统一用新版图片格式（每个表情一个图片池）：旧版包（每个表情一张图）由素材库在启动时、导入时和任何写入时
// 原样升成新版——每张图保留原来的键作为图片 id、成为本表情池里唯一的一张，只有头像没有立绘的表情保留它的头像。
// 升过的包不再改动；复制人物不再因为格式不同被拒绝。
import test from 'node:test'
import assert from 'node:assert/strict'
import {cp, mkdtemp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createRequire} from 'node:module'
import {createAssetPackService} from '../tavern-plugin/packages/dsh-asset-library/src/pack-v2/service.js'
import {createPackStorage} from '../tavern-plugin/packages/dsh-asset-library/src/pack-v2/storage.js'
import {PACK_LIMITS} from '../tavern-plugin/packages/dsh-asset-library/src/pack-v2/validation.js'
import {selectPackFigure} from '../tavern-plugin/lib/domain/pack-figure-presentation.js'
import {createChatPersistence} from '../tavern-plugin/lib/domain/chat-persistence.js'
import {createChatJournalStore} from '../tavern-plugin/lib/domain/chat-journal-store.js'
import {createStoryTimeline} from '../tavern-plugin/lib/domain/story-timeline.js'
import {createTurnOrchestrator} from '../tavern-plugin/lib/domain/turn-orchestration.js'
import {createForegroundFrameBuilder} from '../tavern-plugin/lib/domain/agent-input-frame.js'
import {syntheticPack, PACK_ID, FIGURE_ID} from './fixtures/asset-packs/pack.mjs'

const {selectFigureAvatar} = createRequire(import.meta.url)('../tavern-plugin/lib/domain/pack-avatar.cjs')

// a pack stored by an earlier version: the one-picture documents as they were written, straight into storage
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'image-schema-')), assetRoot = join(root, 'assets'), pack = await syntheticPack()
  const storage = createPackStorage({assetRoot, limits:PACK_LIMITS})
  await storage.run([PACK_ID], () => storage.publish(PACK_ID, {manifest:pack.manifest, files:pack.files}, {revision:'stored-before', retired:[], installedAt:1, updatedAt:1}))
  const service = createAssetPackService({assetRoot})
  t.after(async () => { await service.dispose(); await rm(root, {recursive:true, force:true}) })
  return {root, assetRoot, service, pack}
}

test('a stored one-picture pack is upgraded once: every picture keeps its key and is its 差分\'s only image', async t => {
  const {service, pack} = await fixture(t)
  const before = await service.getPackSnapshot({packId:PACK_ID})
  assert.equal(before.manifest.schemaVersion, 1)
  const first = await service.upgradeImageSchemas()
  assert.deepEqual(first.upgraded.map(row => row.packId), [PACK_ID]); assert.deepEqual(first.failed, [])
  const after = await service.getPackSnapshot({packId:PACK_ID}), figure = after.figures[FIGURE_ID], school = figure.outfits.find(o => o.key === 'school')
  assert.equal(after.manifest.schemaVersion, 2); assert.equal(figure.schemaVersion, 2)
  assert.deepEqual(after.sprites.school.images, pack.sprites.school.emotions, 'the same pictures under the same keys')
  assert.equal(after.sprites.school.version, 3); assert.equal(after.sprites.casual.version, 2)
  assert.deepEqual(school.sprite.imagePools, {calm:{imageIds:['calm'], defaultImageId:'calm'}, crying:{imageIds:['crying'], defaultImageId:'crying'}})
  assert.equal(school.defaultEmotion, 'calm', 'the implicit default is the figure\'s first 差分')
  assert.deepEqual(school.avatars, pack.figures[FIGURE_ID].outfits[0].avatars, 'heads keep their keys')
  // joy has a head shot and no picture in this outfit: it shows its own head, not the default picture's
  assert.equal(selectFigureAvatar(figure, after.sprites, {outfitKey:'school', emotion:'joy'}).hash, school.avatars.joy)
  assert.equal(selectFigureAvatar(figure, after.sprites, {outfitKey:'school', emotion:'crying'}).hash, school.avatars.crying)
  // Old stage records identify the expression, not the individual image.
  const historical = {outfitKey:'school', emotion:'crying', imageSelection:{}, appearance:'sprite'}
  const replay = selectPackFigure(figure, after.sprites, historical)
  assert.equal(replay.form, 'sprite')
  assert.equal(replay.state?.id, school.sprite.imagePools.crying.defaultImageId)
  assert.deepEqual(replay.state?.stage, pack.sprites.school.emotions.crying.stage)
  const unavailable = selectPackFigure(figure, after.sprites, {...historical,
    imageSelection:{outfitKey:'school', manifestKey:school.sprite.manifestKey, imageId:'retired'}})
  assert.equal(unavailable.state, null, 'a record that names a removed image does not silently play the default')
  // idempotent: the next start finds nothing to do and the pack keeps its revision
  assert.deepEqual(await service.upgradeImageSchemas(), {upgraded:[], failed:[]})
  assert.equal((await service.getPackSnapshot({packId:PACK_ID})).revision, after.revision)
})

test('a chat written before the pack upgrade can reopen and commit another turn', async t => {
  const {root, service} = await fixture(t)
  const open = () => createChatPersistence({store:createChatJournalStore({dataRoot:root})})
  const original = {role:'assistant', turn:1, text:'They arrived.', sourceText:'They arrived.', swipes:['They arrived.'], swipeId:0}
  await open().write({id:'old-chat', sessionId:'session', mode:'story', cardPath:'card.json', messages:[original]})
  assert.deepEqual((await service.upgradeImageSchemas()).failed, [])
  const persistence = open()
  assert.deepEqual((await persistence.read('old-chat')).messages, [original])
  const turns = createTurnOrchestrator({
    store:{chatForSession:() => persistence.read('old-chat'), readCard:async () => ({name:'Card'}),
      writeChat:persistence.write, updateChat:persistence.update},
    timeline:createStoryTimeline(), frameBuilder:createForegroundFrameBuilder(), planner:{plan:async () => ({text:'context'})},
    projectReply:text => ({sourceText:text, projectionText:text, sessionText:text, displayText:text})
  })
  const input = {sessionId:'session', turn:2, userText:'Continue.', assistantText:'They went home.'}
  await turns.prepare(input)
  assert.equal((await turns.finalize(input)).saved, true)
  const saved = await open().read('old-chat')
  assert.deepEqual(saved.messages[0], original)
  assert.deepEqual(saved.messages.slice(1).map(row => row.text), [input.userText, input.assistantText])
})

test('restoring a pre-upgrade pack backup opens the original revision and can upgrade it again', async t => {
  const {root, assetRoot, service, pack} = await fixture(t)
  const backup = join(root, 'backup'), restored = join(root, 'restored')
  await cp(assetRoot, backup, {recursive:true})
  assert.deepEqual((await service.upgradeImageSchemas()).failed, [])
  assert.equal((await service.getPackSnapshot({packId:PACK_ID})).manifest.schemaVersion, 2)

  await cp(backup, restored, {recursive:true})
  const reopened = createAssetPackService({assetRoot:restored})
  try {
    const original = await reopened.getPackSnapshot({packId:PACK_ID})
    assert.equal(original.revision, 'stored-before')
    assert.equal(original.manifest.contentHash, pack.manifest.contentHash)
    assert.deepEqual(original.sprites.school, pack.sprites.school)
    const {upgraded, failed} = await reopened.upgradeImageSchemas()
    assert.deepEqual(failed, [])
    assert.deepEqual(upgraded.map(row => row.packId), [PACK_ID])
    assert.deepEqual((await reopened.getPackSnapshot({packId:PACK_ID})).sprites.school.images, pack.sprites.school.emotions)
  } finally { await reopened.dispose() }
})

test('a write into a one-picture pack stores it upgraded, and its figure copies into an image-pool pack', async t => {
  const {service} = await fixture(t)
  const before = await service.getPackSnapshot({packId:PACK_ID})
  const target = (await service.createPack({name:'三角机构 · 自动素材', expectedRevision:null})).snapshot
  assert.equal(target.manifest.schemaVersion, 2, 'a new pack is made in the image-pool schema')
  // copying from the stored one-picture pack upgrades the copy on its way in
  const copied = await service.copyItems({sourcePackId:PACK_ID, itemRefs:[{kind:'figures', id:FIGURE_ID}], target:{packId:target.manifest.id, expectedRevision:target.revision}})
  const into = await service.getPackSnapshot({packId:copied.packId}), [figureId] = into.manifest.figures
  assert.equal(into.figures[figureId].schemaVersion, 2)
  assert.deepEqual(Object.keys(into.figures[figureId].outfits.find(o => o.key === 'school').sprite.imagePools).sort(), ['calm', 'crying'])
  // an ordinary edit of the stored pack writes it in the new schema
  const edited = await service.patchPack({packId:PACK_ID, expectedRevision:before.revision, patch:{description:'edited'}})
  assert.equal(edited.snapshot.manifest.schemaVersion, 2)
  assert.ok(edited.snapshot.figures[FIGURE_ID].outfits.find(o => o.key === 'school').sprite.imagePools.calm)
})
