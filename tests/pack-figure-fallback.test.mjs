// A figure whose default and calm pictures are both missing still stands on the stage with another picture of the
// same outfit; the missing slot is reported, never filled, and a recorded image choice is never replaced.
import test from 'node:test'
import assert from 'node:assert/strict'
import {selectPackFigure} from '../tavern-plugin/lib/domain/pack-figure-presentation.js'

const emotions = [{id:'calm',label:'平和'}, {id:'joy',label:'喜悦'}, {id:'tear',label:'哭泣'}]
const figure = outfit => ({enabled:true, name:'甲', appearance:'sprite', emotions, outfits:[outfit]})

test('a one-picture outfit without its default shows another picture of that outfit', () => {
  const outfit = {key:'school', enabled:true, defaultEmotion:'calm', sprite:{manifestKey:'school'}}
  const sprites = {school:{emotions:{tear:{src:'tear.png'}}}}
  const shown = selectPackFigure(figure(outfit), sprites, {emotion:'calm'})
  assert.equal(shown.state.id, 'tear')
  assert.equal(shown.spriteResolution.missing, true)
  assert.equal(shown.spriteResolution.resolvedEmotion, 'tear')
  assert.equal(Object.hasOwn(sprites.school.emotions, 'calm'), false, 'the missing picture is not written')
  assert.equal(selectPackFigure(figure(outfit), {school:{emotions:{}}}, {emotion:'calm'}).state, null, 'an outfit with no picture falls to the avatar')
})

test('an image-pool outfit without its default shows another pool, but a recorded image stays as recorded', () => {
  const outfit = {key:'school', enabled:true, defaultEmotion:'calm',
    sprite:{manifestKey:'school', imagePools:{joy:{imageIds:['joy-1'], defaultImageId:'joy-1'}}}}
  const sprites = {school:{version:2, images:{'joy-1':{src:'joy.png'}}}}
  const shown = selectPackFigure(figure(outfit), sprites, {emotion:'tear'})
  assert.equal(shown.state.id, 'joy-1')
  assert.equal(shown.spriteResolution.resolvedEmotion, 'joy')
  assert.equal(shown.spriteResolution.missing, true)
  const recorded = selectPackFigure(figure(outfit), sprites, {emotion:'tear', imageSelection:{outfitKey:'school', manifestKey:'school', imageId:'gone'}})
  assert.equal(recorded.state, null)
})
