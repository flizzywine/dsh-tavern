import assert from 'node:assert/strict'
import test from 'node:test'

import { createReplyHistoryProjector, editableReplyParts, projectReplyHistory, projectReplyLayers } from "../tavern-plugin/lib/domain/reply-presentation.js"

test('history cache reports the estimated bytes of retained projections', () => {
  const project = createReplyHistoryProjector({ maxCacheEntries: 1 })
  assert.equal(project.cacheStats().estimatedBytes, 0)
  project([{ role: 'assistant', text: 'a long reply '.repeat(10) }])
  const first = project.cacheStats()
  assert.equal(first.entries, 1)
  assert.ok(first.estimatedBytes > 0)
  project([{ role: 'assistant', text: 'short reply' }])
  const second = project.cacheStats()
  assert.equal(second.entries, 1)
  assert.ok(second.estimatedBytes > 0 && second.estimatedBytes < first.estimatedBytes)
})

function script(name, findRegex, replaceString, flags = {}) {
  return {
    id: name,
    name,
    findRegex,
    replaceString,
    trimStrings: [],
    placement: [2],
    enabled: true,
    markdownOnly: flags.markdownOnly === true,
    promptOnly: flags.promptOnly === true,
    runOnEdit: false,
    minDepth: null,
    maxDepth: null
  }
}

test('损坏规则只产生目标诊断，后续规则继续执行', () => {
  const result = projectReplyLayers('进入校园', {
    regexScripts: [
      script('损坏规则', '/[/', '坏'),
      script('可用规则', '校园', '学院')
    ],
    placement: 2
  })

  assert.equal(result.sessionText, '进入学院')
  assert.equal(result.displayText, '进入学院')
  assert.match(result.warnings.join('\n'), /Session：损坏规则/)
  assert.match(result.warnings.join('\n'), /展示：损坏规则/)
})

test('旧文风工具标签从正文投影移除，历史原文仍可编辑', () => {
  const text = '<style_reference_submit">门开了。<style_reference_submit>范文<style_reference_submit>内层</style_reference_submit></style_reference_submit>'
  const projected = projectReplyLayers(text)
  assert.equal(projected.sessionText, text)
  assert.equal(projected.displayText, '门开了。')
  assert.deepEqual(projected.displayParts, [{ kind: 'markdown', text: '门开了。' }])
  assert.equal(editableReplyParts(text).map(part => part.text).join(''), text)

  const { projections } = projectReplyHistory([{ role: 'assistant', turn: 1, text, displayText: text, bodyHostRegexApplied: true }])
  assert.equal(projections[0].text, '门开了。')
  assert.deepEqual(projections[0].parts, projected.displayParts)
})

for (const [block, sessionBlock = block] of [
  ['<UpdateVariable>secret</UpdateVariable>'],
  ['<INITVAR>secret\r\nsecond</INITVAR>', ''],
  ['<initvar format="yaml">secret</initvar>', ''],
  ['<UpdateVariable><initvar>secret</initvar></UpdateVariable>', '<UpdateVariable></UpdateVariable>'],
  ['<initvar><initvar>secret</initvar>secret</initvar>', ''],
  ['<Variables>{"version":1}</Variables>'],
  ['<update_variable>{"op":"replace"}</update_variable>'],
  ['<jsonpatch>[{"op":"replace"}]</jsonpatch>'],
  ['<mvu_update>{"hp":1}</mvu_update>'],
  ['<story_choices>{"actors":[{"name":"我","actions":["a"]}],"event":"e","scene":"s"}</story_choices>'],
  ['<ta_hub>{"version":1,"source":"preset fallback"}</ta_hub>']
]) test('变量控制块不作为正文展示：' + block.split('>')[0], () => {
  const source = '之前\r\n' + block + '\r\n之后'
  const result = projectReplyLayers(source)
  assert.equal(result.sourceText, source)
  assert.equal(result.sessionText, '之前\r\n' + sessionBlock + '\r\n之后')
  assert.deepEqual(result.displayParts, [{ kind: 'markdown', text: '之前\r\n' }, { kind: 'markdown', text: '\r\n之后' }])
  assert.equal(editableReplyParts(source).map(part => part.text).join(''), source)
})
