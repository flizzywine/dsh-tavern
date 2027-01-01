import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const {
  DEFAULT_AVATAR_CROP,
  packSpriteCrop,
  packPortraitCrop,
  packCropHead,
  selectPackAvatar,
} = require('../tavern-plugin/lib/domain/pack-avatar.cjs')
const { packFigureStill } = require('../tavern-plugin/src/client/pack-playback.cjs')

const HASH = 'a'.repeat(64)
const OTHER_HASH = 'b'.repeat(64)
const STATE = 'idle'

const PORTRAIT = Object.freeze({ x: 0.1, y: 0.2, w: 0.6, h: 0.4 })
const MANUAL = Object.freeze({ x: 0.3, y: 0.1, w: 0.3, h: 0.2 })
const OUTFIT = Object.freeze({ x: 0.2, y: 0.1, w: 0.4, h: 0.3 })
const AUTO = Object.freeze({ x: 0.4, y: 0.05, w: 0.2, h: 0.15 })

function makeOutfit(crop = PORTRAIT, media = HASH) {
  return {
    id: 'default',
    sprite: {
      assets: { 'idle.png': HASH },
      avatarCrop: { [STATE]: MANUAL },
      avatarCropAuto: { [STATE]: AUTO },
    },
    avatarCrop: OUTFIT,
    extensions: {
      'dsh.portrait-crops': {
        [STATE]: { media, crop },
      },
    },
  }
}

function makeFigure(outfit = makeOutfit()) {
  return {
    ref: { packId: 'example' },
    outfit,
    state: { id: STATE, src: 'idle.png' },
  }
}

function expectedStill(hash, crop) {
  return {
    hash,
    head: {
      x: crop.x + crop.w / 2,
      top: crop.y + crop.h * 0.08,
      chin: crop.y + crop.h * 0.8,
    },
  }
}

test('portrait crop accepts matching object and returns clean coordinates only', () => {
  const crop = Object.freeze({ ...PORTRAIT, extra: 'ignored', metadata: { source: 'manual' } })
  const result = packPortraitCrop(makeOutfit(crop), STATE, HASH)
  assert.deepEqual(result, PORTRAIT)
  assert.notStrictEqual(result, crop)
  assert.deepEqual(Object.keys(result).sort(), ['h', 'w', 'x', 'y'])
})

test('portrait crop accepts compact ten-thousandths including all exact canvas-edge pairs', () => {
  assert.deepEqual(packPortraitCrop(makeOutfit([1000, 2000, 6000, 4000]), STATE, HASH), PORTRAIT)
  const outfit = makeOutfit()
  const bound = outfit.extensions['dsh.portrait-crops'][STATE]
  for (let a = 0; a < 10000; a++) {
    const b = 10000 - a
    bound.crop = [a, a, b, b]
    assert.deepEqual(
      packPortraitCrop(outfit, STATE, HASH),
      { x: a / 10000, y: a / 10000, w: b / 10000, h: b / 10000 },
    )
  }
})

test('portrait crop requires matching non-empty media hash and own state key', () => {
  const outfit = makeOutfit()
  for (const hash of [OTHER_HASH, undefined, null, '', false, 123]) {
    assert.strictEqual(packPortraitCrop(outfit, STATE, hash), MANUAL)
  }
  const inherited = { media: HASH, crop: PORTRAIT }
  for (const key of ['constructor', 'toString', '__proto__', STATE]) {
    const crops = Object.create({ [key]: inherited })
    assert.strictEqual(packPortraitCrop({ avatarCrop: OUTFIT, extensions: { 'dsh.portrait-crops': crops } }, key, HASH), OUTFIT)
  }
  const nullProto = Object.create(null)
  nullProto[STATE] = { media: HASH, crop: PORTRAIT }
  assert.deepEqual(packPortraitCrop({ extensions: { 'dsh.portrait-crops': nullProto } }, STATE, HASH), PORTRAIT)
})

test('portrait crop rejects malformed, sparse, and out-of-bounds objects or compact arrays', () => {
  const invalidObjects = [
    null, false, true, 0, 123, '', 'bad', {},
    { x: 0, y: 0, w: 1 }, { x: '0', y: 0, w: 1, h: 1 },
    { x: -0.1, y: 0, w: 0.5, h: 0.5 }, { x: 0, y: 0, w: 0, h: 1 },
    { x: 0, y: 0, w: 1, h: 0 }, { x: 0.8, y: 0, w: 0.3, h: 1 },
    { x: 0, y: 0.8, w: 1, h: 0.3 }, { ...PORTRAIT, w: NaN }, { ...PORTRAIT, h: Infinity },
  ]
  for (const crop of invalidObjects) {
    assert.strictEqual(packPortraitCrop(makeOutfit(crop), STATE, HASH), MANUAL)
  }

  const sparse = new Array(4)
  sparse[0] = 0; sparse[1] = 0; sparse[3] = 1000
  const invalidArrays = [
    [], [0, 0, 1], [0, 0, 1, 1, 1], [0, 0, 1.5, 1], [0, 0, '1000', 1000],
    [-1, 0, 1000, 1000], [0, 0, 0, 1000], [0, 0, 1000, 0],
    [3000, 0, 7001, 10000], [0, 3000, 10000, 7001],
    sparse, Object.assign([0, 0, 1.5, 1], PORTRAIT),
  ]
  for (const crop of invalidArrays) {
    assert.strictEqual(packPortraitCrop(makeOutfit(crop), STATE, HASH), MANUAL)
  }
})

test('fallback preserves sprite crop precedence and defaults when no sprite crop exists', () => {
  const outfit = makeOutfit()
  assert.deepEqual(packPortraitCrop(outfit, STATE, HASH), PORTRAIT)
  delete outfit.extensions['dsh.portrait-crops'][STATE]
  assert.strictEqual(packPortraitCrop(outfit, STATE, HASH), MANUAL)
  delete outfit.sprite.avatarCrop[STATE]
  assert.strictEqual(packPortraitCrop(outfit, STATE, HASH), OUTFIT)
  delete outfit.avatarCrop
  assert.strictEqual(packPortraitCrop(outfit, STATE, HASH), AUTO)
  delete outfit.sprite.avatarCropAuto[STATE]
  assert.strictEqual(packSpriteCrop(outfit, STATE), null)
  assert.strictEqual(packPortraitCrop(outfit, STATE, HASH), DEFAULT_AVATAR_CROP)
})

test('packFigureStill reads media-bound portrait crops while packSpriteCrop and selectPackAvatar stay decoupled', () => {
  const outfit = makeOutfit()
  const figure = makeFigure(outfit)

  assert.deepEqual(packFigureStill(figure), expectedStill(HASH, PORTRAIT))
  assert.deepEqual(packFigureStill(makeFigure(makeOutfit([1000, 2000, 6000, 4000]))), expectedStill(HASH, PORTRAIT))

  const beforeSprite = packSpriteCrop(outfit, STATE)
  const beforeHead = packCropHead(beforeSprite)
  const beforeBubble = selectPackAvatar({ outfit, state: figure.state, emotion: STATE })
  assert.deepEqual(beforeBubble, { hash: HASH, stateId: STATE, crop: MANUAL })

  const replacement = { x: 0.5, y: 0.4, w: 0.2, h: 0.3 }
  outfit.extensions['dsh.portrait-crops'][STATE].crop = replacement

  assert.deepEqual(packFigureStill(figure), expectedStill(HASH, replacement))
  assert.strictEqual(packSpriteCrop(outfit, STATE), beforeSprite)
  assert.deepEqual(packCropHead(packSpriteCrop(outfit, STATE)), beforeHead)
  assert.deepEqual(selectPackAvatar({ outfit, state: figure.state, emotion: STATE }), beforeBubble)

  // Stale media hash falls back to manual sprite crop.
  outfit.sprite.assets['idle.png'] = OTHER_HASH
  assert.deepEqual(packFigureStill(figure), expectedStill(OTHER_HASH, MANUAL))
})
