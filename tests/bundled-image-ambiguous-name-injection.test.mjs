import test from 'node:test'
import assert from 'node:assert/strict'
import { imagePluginFixture, IMAGE_PNG, imageJson } from './fixtures/image-plugin-runtime.mjs'
import { expandRosterCalls, injectDefinitions } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/index.js'
import { containsNameToken, resolveNameTokenMatches } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/name-match.js'
import { compileJob } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/job-compiler.js'
import { selectPlannerContext } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/planner-context.js'

const person = (id, name, match, face, extra = {}) => ({ id, name, match, enabled: true, traits: { face }, ...extra })
const run = (text, characters, style = 'natural') => injectDefinitions(text, { characters }, {}, { style, raw: text })

const a = person('a', '鹿目圆', '鹿目', 'pink twin tails, gentle eyes')
const b = person('b', '鹿目詢子', '鹿目', 'short brown hair, sharp eyes')

test('a supporting character tag does not inject a character named in the work title', () => {
  const sanae = person('sanae', '早苗', 'sanae', 'short black hair')
  const takagi = person('takagi', '高木', 'takagi', 'long brown hair')
  const { text, hits } = run('1girl, sanae (karakai jouzu no takagi-san), solo', [sanae, takagi], 'tags')
  assert.deepEqual(hits, ['早苗'])
  assert.match(text, /short black hair/)
  assert.doesNotMatch(text, /long brown hair/)
})

test('work titles and hyphenated names preserve full tags and independent name offsets', () => {
  const tag = 'sanae (karakai jouzu no takagi-san)'
  assert.equal(containsNameToken(tag, 'jouzu'), false)
  assert.equal(containsNameToken('takagi-san', 'takagi'), false)
  assert.equal(containsNameToken('ang-xiao', 'xiao'), false)
  assert.equal(containsNameToken('早苗（高木）', '高木'), true)
  const prompt = tag + ', (Takagi:1.2), ang-xiao'
  const matches = resolveNameTokenMatches(prompt, ['sanae', tag, 'jouzu', 'takagi', 'xiao', 'ang-xiao'])
  assert.deepEqual(matches.map(({ start, end }) => prompt.slice(start, end)), [tag, 'Takagi', 'ang-xiao'])
})

test('a full name in a mid-sentence parenthesis still selects the character', () => {
  const raw = 'Her friend (Mary Jane) walks through the door.'
  const mary = person('mary', 'Mary Jane', 'Mary Jane', 'red hair')
  assert.equal(containsNameToken(raw, mary.name), true)
  assert.deepEqual(run(raw, [mary]).hits, [mary.name])
  const context = selectPlannerContext({ text: raw, definitions: { characters: [mary] } })
  assert.deepEqual(context.definitions.characters.map(c => c.name), [mary.name])
})

test('case and single-word work suffixes do not select title names in character, planner or LoRA matching', () => {
  const titleCharacter = person('title', 'Takagi', 'Takagi', 'long brown hair', {
    comfyLoras: [{ workflowId: 'test', name: 'takagi.safetensors' }]
  })
  const workflow = {
    id: 'test',
    prompt: {
      model: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'base' } },
      text: { class_type: 'CLIPTextEncode', inputs: { clip: ['model', 1], text: '' } },
      sampler: { class_type: 'KSampler', inputs: { model: ['model', 0], positive: ['text', 0] } }
    },
    bindings: { positive: [{ node: 'text', input: 'text' }], seed: [], loras: [] }
  }
  for (const [tag, prefix = '', suffix = ''] of [
    ['Sanae (The Takagi Story)'],
    ['sanae (takagi)'],
    ['SANAE (TAKAGI)'],
    ['Sanae (Takagi)', '(', ':1.2)'],
    ['Sanae (The Takagi Story)', '1.2::', '::'],
    ['Sanae (Takagi)', '{', '}']
  ]) {
    const tagged = person('support', 'Sanae', tag.toLowerCase(), 'short black hair')
    const definitions = { characters: [tagged, titleCharacter] }
    const prompt = 'solo, ' + prefix + tag + suffix
    const duo = prompt + ', Takagi stands at the door.'
    assert.equal(containsNameToken(prompt, 'takagi'), false, tag)
    assert.deepEqual(resolveNameTokenMatches(duo, [tag.toLowerCase(), 'Takagi'])
      .map(({ start, end }) => duo.slice(start, end)), [tag, 'Takagi'])
    assert.deepEqual(run(prompt, definitions.characters, 'tags').hits, ['Sanae'])
    assert.deepEqual(selectPlannerContext({ text: prompt, definitions }).definitions.characters.map(c => c.name), ['Sanae'])
    const compile = (rawTag) => compileJob({
      workflow, params: { tag: rawTag, rawTag, seed: 1 }, config: { promptMode: 'tags' }, definitions
    })
    assert.deepEqual(compile(prompt).loras, [])
    assert.deepEqual(compile(duo).loras.map(lora => lora.name), ['takagi.safetensors'])
  }
  assert.equal(containsNameToken('Sanae (Takagi) walks through the door.', 'Takagi'), true)
  assert.equal(containsNameToken('solo, (Takagi:1.2)', 'Takagi'), true)
})

test('a name shared by two different people injects neither look', () => {
  const { text, hits } = run('鹿目站在窗边', [a, b])
  assert.doesNotMatch(text, /pink twin tails|short brown hair/)
  assert.deepEqual(hits, [])
})

test('a unique full name still injects only that person', () => {
  const { text } = run('鹿目圆站在窗边', [a, b])
  assert.match(text, /pink twin tails/)
  assert.doesNotMatch(text, /short brown hair/)
})

test('forms of one character are not ambiguous', () => {
  const human = person('h', '殷雪（人形）', '殷雪', 'silver hair, pale skin')
  const fox = person('f', '殷雪（显形）', '殷雪', 'silver fox ears, silver tail')
  const { text } = run('殷雪站在窗边', [human, fox])
  assert.match(text, /silver hair/)
})
test('distinct records with exactly the same full name are ambiguous', () => {
  const { text, hits } = run('安娜站在窗边', [person('anna-a', '安娜', 'Anna A', 'red hair'), person('anna-b', '安娜', 'Anna B', 'blue hair')])
  assert.deepEqual(hits, [])
  assert.doesNotMatch(text, /red hair|blue hair/)
})


test('planner warns for a shared short name, but a unique full name is resolved without that warning', async t => {
  const fixture = await imagePluginFixture(t, { definitions: { characters: [a, b] }, llm: { async *stream({ messages }) {
    const text = (messages?.at(-1)?.content || []).map(part => part.text || '').join('')
    const scene = text.includes('鹿目圆') ? '鹿目圆站在窗边。' : '鹿目站在窗边。'
    yield { type: 'text-delta', text: '<images><image><regex>' + scene + '</regex><prompts>' + scene + '</prompts></image></images>' }
  } } })
  globalThis.fetch = async (url) => url.endsWith('/generateImage') ? imageJson({ data: { id: 'done', status: 'completed', outputs: ['https://images.example.test/result.png'] } }) : new Response(IMAGE_PNG)
  const runtime = await fixture.start()
  for (const [name, warn] of [['鹿目圆', false], ['鹿目', true]]) {
    const result = await runtime.request('plan', { text: name + '站在窗边。', messageId: 'name-warning-' + name, count: 1, manual: true })
    assert.equal(result.status, 200, JSON.stringify(result.body))
    assert.equal(result.body.plans.length, 1, JSON.stringify(result.body))
    assert.equal((result.body.plan.characterWarnings || []).some(text => text.includes('不止一个人')), warn, JSON.stringify(result.body))
  }
})

const linQing = person('lin-qing', '林晴', '林晴, 晴', 'short black hair, amber eyes', {
  outfits: [{ id: 'o-lin', name: '常服', upper: 'white blouse', shoes: 'brown loafers', default: true }],
})
const zhouQingxue = person('zhou-qingxue', '周晴雪', '周晴雪, 晴晴', 'long silver hair, blue eyes', {
  outfits: [{ id: 'o-zhou', name: '常服', upper: 'navy cardigan', shoes: 'white sneakers', default: true }],
})

test('longer Chinese full name does not trigger another character short alias across modes and character order', () => {
  const cases = [
    ['周晴雪站在窗边。', ['周晴雪'], /long silver hair/, /short black hair/],
    ['晴站在窗边。', ['林晴'], /short black hair/, /long silver hair/],
    ['晴晴站在窗边。', ['周晴雪'], /long silver hair/, /short black hair/],
    ['周晴雪向晴挥手。', ['林晴', '周晴雪'], /long silver hair/, null],
    ['晴向周晴雪挥手。', ['林晴', '周晴雪'], /short black hair/, null],
  ]
  for (const style of ['natural', 'structured', 'tags']) {
    for (const roster of [[linQing, zhouQingxue], [zhouQingxue, linQing]]) {
      for (const [scene, expectedHits, mustMatch, mustNotMatch] of cases) {
        const { text, hits } = run(scene, roster, style)
        assert.deepEqual([...hits].sort(), [...expectedHits].sort(), `${style} / ${scene}`)
        assert.match(text, mustMatch, `${style} / ${scene}`)
        if (mustNotMatch) assert.doesNotMatch(text, mustNotMatch, `${style} / ${scene}`)
        if (expectedHits.length === 2) {
          assert.match(text, /short black hair/, `${style} / ${scene}`)
          assert.match(text, /long silver hair/, `${style} / ${scene}`)
        }
      }
    }
  }
})

test('tag mode places each character traits after their own winning segment', () => {
  const { text, hits } = run('周晴雪站在窗边, 晴向她挥手', [linQing, zhouQingxue], 'tags')
  assert.deepEqual([...hits].sort(), ['林晴', '周晴雪'].sort())
  assert.ok(text.indexOf('long silver hair') < text.indexOf('晴向她挥手'), text)
  assert.ok(text.indexOf('晴向她挥手') < text.indexOf('short black hair'), text)
})

test('explicit macro expansion for 周晴雪 does not also inject 林晴 via covered short alias', () => {
  const scoped = { characters: [linQing, zhouQingxue] }
  for (const style of ['natural', 'structured', 'tags']) {
    const raw = '${"name":"周晴雪"}$站在窗边。'
    const expanded = expandRosterCalls(raw, scoped, 'sfw', { style })
    const { text, hits } = injectDefinitions(expanded, scoped, {}, { style, raw })
    assert.deepEqual(hits, ['周晴雪'], `${style}: ${text}`)
    assert.match(text, /long silver hair/, style)
    assert.doesNotMatch(text, /short black hair/, style)
  }
})

test('solo barefoot scene and two-person footwear ownership ignore covered short aliases', () => {
  for (const style of ['natural', 'tags']) {
    const solo = run('周晴雪赤脚站在窗边。', [linQing, zhouQingxue], style)
    assert.deepEqual(solo.hits, ['周晴雪'], style)
    assert.doesNotMatch(solo.text, /white sneakers|short black hair|brown loafers/, style)
    assert.ok(solo.negatives.includes('shoes'), `${style}: ${JSON.stringify(solo.negatives)}`)
  }
  const duoTags = run('周晴雪赤脚站在窗边，晴站在她身旁', [linQing, zhouQingxue], 'tags')
  assert.deepEqual([...duoTags.hits].sort(), ['林晴', '周晴雪'].sort())
  assert.doesNotMatch(duoTags.text, /white sneakers/)
  assert.match(duoTags.text, /brown loafers/)
})

test('ambiguous longer full name blocks covered short alias of a third character', () => {
  const zhouA = person('z-a', '周晴雪', '周晴雪', 'red ribbon')
  const zhouB = person('z-b', '周晴雪', '周晴雪', 'green ribbon')
  const solo = run('周晴雪站在窗边。', [linQing, zhouA, zhouB])
  assert.deepEqual(solo.hits, [])
  assert.doesNotMatch(solo.text, /short black hair|red ribbon|green ribbon/)

  const duo = run('周晴雪向晴挥手。', [linQing, zhouA, zhouB])
  assert.deepEqual(duo.hits, ['林晴'])
  assert.match(duo.text, /short black hair/)
  assert.doesNotMatch(duo.text, /red ribbon|green ribbon/)
})

test('specific form full name does not also inject sibling form via shared short alias', () => {
  const human = person('h', '殷雪（人形）', '殷雪', 'silver hair, pale skin')
  const fox = person('f', '殷雪（显形）', '殷雪', 'silver fox ears, silver tail')
  const { text, hits } = run('殷雪（显形）站在窗边', [human, fox])
  assert.deepEqual(hits, ['殷雪（显形）'])
  assert.match(text, /silver fox ears/)
  assert.doesNotMatch(text, /pale skin/)
})

test('multi-word English and mixed CJK-Latin names prefer the longest valid token', () => {
  const alice = person('alice', 'Alice', 'Alice', 'blonde bob')
  const aliceChen = person('alice-chen', 'Alice Chen', 'Alice Chen', 'dark ponytail')
  const soloEn = run('Alice Chen stands by the window.', [alice, aliceChen])
  assert.deepEqual(soloEn.hits, ['Alice Chen'])
  assert.match(soloEn.text, /dark ponytail/)
  assert.doesNotMatch(soloEn.text, /blonde bob/)

  const duoEn = run('Alice Chen waves to Alice.', [alice, aliceChen])
  assert.deepEqual([...duoEn.hits].sort(), ['Alice', 'Alice Chen'])

  const xiaoA = person('xa', '小A', '小A', 'round glasses')
  const xiaoAB = person('xab', '小AB', '小AB', 'red scarf')
  const mixed = run('小AB站在窗边。', [xiaoA, xiaoAB])
  assert.deepEqual(mixed.hits, ['小AB'])
  assert.match(mixed.text, /red scarf/)
  assert.doesNotMatch(mixed.text, /round glasses/)
})

test('selectPlannerContext 与 wardrobeSection 共用最长非重叠匹配', async () => {
  const { selectPlannerContext } = await import('../tavern-plugin/packages/dsh-tavern-image-bundled/lib/planner-context.js')
  const { wardrobeSection } = await import('../tavern-plugin/packages/dsh-tavern-image-bundled/lib/wardrobe-hints.js')
  const qing = person('q', '林晴', '林晴, 晴雪', 'short hair')
  const zhou = person('z', '周晴雪', '周晴雪', 'long hair')
  const solo = selectPlannerContext({ text: '周晴雪推开书店门。', definitions: { characters: [qing, zhou] } })
  assert.deepEqual(solo.definitions.characters.map(c => c.name), ['周晴雪'])
  const duo = selectPlannerContext({ text: '周晴雪和晴雪一起推开书店门。', definitions: { characters: [qing, zhou] } })
  assert.deepEqual(duo.definitions.characters.map(c => c.name).sort(), ['周晴雪', '林晴'])

  const people = [{
    id: 'p1', name: '周晴雪', enabled: true, cards: ['c.json'],
    outfits: [
      { id: 'o1', name: '晚礼服', nsfw: true, full: '红色露背晚礼服' },
      { id: 'o2', name: '黑色晚礼服', full: '端庄黑色长袖礼服' },
      { id: 'o3', name: 'suit', nsfw: true, full: 'tight bodysuit' },
    ],
  }]
  const section = wardrobeSection(people, [], '今天穿黑色晚礼服，昨天买过 swimsuit')
  assert.match(section, /黑色晚礼服/)
  assert.doesNotMatch(section, /红色露背晚礼服/)
  assert.doesNotMatch(section, /tight bodysuit/)
})

test('recallFigures 跨角色最长非重叠匹配：全名覆盖他人简称，独立出现仍召回', async () => {
  const { recallFigures } = await import('../tavern-plugin/lib/domain/figure-recall.js')
  const rows = [
    { enabled: true, name: '林晴', aliases: ['晴雪'], ref: { packId: 'p', figureId: 'lin' } },
    { enabled: true, name: '周晴雪', aliases: [], ref: { packId: 'p', figureId: 'zhou' } },
  ]
  const solo = recallFigures({ rows, units: ['周晴雪走进房间。'] })
  assert.deepEqual(solo.rows.map(r => r.name), ['周晴雪'])
  const duo = recallFigures({ rows, units: ['周晴雪回头看了一眼晴雪。'] })
  assert.deepEqual(duo.rows.map(r => r.name).sort(), ['周晴雪', '林晴'])
})
