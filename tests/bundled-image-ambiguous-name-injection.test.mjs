import test from 'node:test'
import assert from 'node:assert/strict'
import { imagePluginFixture, IMAGE_PNG, imageJson } from './fixtures/image-plugin-runtime.mjs'
import { expandRosterCalls, injectDefinitions } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/index.js'

const person = (id, name, match, face, extra = {}) => ({ id, name, match, enabled: true, traits: { face }, ...extra })
const run = (text, characters, style = 'natural') => injectDefinitions(text, { characters }, {}, { style, raw: text })

const a = person('a', '鹿目圆', '鹿目', 'pink twin tails, gentle eyes')
const b = person('b', '鹿目詢子', '鹿目', 'short brown hair, sharp eyes')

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
