// A spoken line leaves one timing row (onTiming, the host log's [dsh-tts.timing]): where its wait went, step by step.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {createTts} from '../tavern-plugin/packages/dsh-tavern-tts/src/service.js'
import {createFishAudioAdapter} from '../tavern-plugin/packages/dsh-tavern-tts/src/providers/fish-audio.js'

test('a line\'s timing row splits its wait into the host\'s steps and the server\'s answer', async t => {
  const server = createServer(async (req, res) => {
    if (req.url === '/v1/info') return res.end(JSON.stringify({protocol:'fish-audio', models:[{id:'drama-3', billing:'free'}], capabilities:{}}))
    for await (const _ of req) {}
    // The server takes a while before its first audio (a worker encoding, loading or busy with the line before).
    await new Promise(resolve => setTimeout(resolve, 150))
    res.writeHead(200, {'Content-Type':'application/octet-stream'})
    res.write(Buffer.alloc(4410 * 2))
    await new Promise(resolve => setTimeout(resolve, 50))
    res.end(Buffer.alloc(4410 * 2))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve) }))
  const provider = {config:{url:'http://127.0.0.1:' + server.address().port, model:'drama-3'}}
  const rows = [], tts = createTts({onTiming:row => rows.push(row)}), adapter = createFishAudioAdapter()
  t.after(() => tts.dispose())
  tts.registerProvider('fixture', {id:'provider', kind:'fish-audio', revision:'one', model:'drama-3', capabilities:{stream:{sampleRate:44100}},
    synthesize:(spec, options) => adapter.synthesize(provider, {key:'fixture-token'}, {...spec, signal:options.signal, onPcm:options.onPcm})})
  tts.registerVoiceSource({owner:'fixture', sourceId:'card', revision:'one', voices:[{schemaVersion:1, id:'voice-id', label:'Voice', enabled:true, kind:'fish-audio', languages:['ja'], params:{referenceId:'voice'}}], bindings:{'voice-id':'provider'}})
  const {grant} = tts.grantConsumer({source:'card', principal:'fixture', scope:'card'})
  const line = {voice:{source:'card', id:'voice-id'}, text:'fixture', language:'ja'}
  await tts.synthesize(line, {grant})
  assert.equal(rows.length, 1)
  const [row] = rows
  assert.equal(row.outcome, 'ok'); assert.equal(row.provider, 'provider'); assert.equal(row.chars, 7)
  assert.ok(!Number.isNaN(Date.parse(row.at)))
  const order = ['cacheChecked', 'resolved', 'lane', 'references', 'adapterLane', 'model', 'sent', 'headers', 'firstAudio', 'complete', 'cached', 'settled']
  assert.deepEqual(Object.keys(row.ms).sort(), [...order].sort())
  for (let i = 1; i < order.length; i++) assert.ok(row.ms[order[i]] >= row.ms[order[i - 1]], order[i] + ' after ' + order[i - 1])
  assert.ok(row.ms.headers - row.ms.sent >= 140, 'the server\'s wait shows between sent and headers')
  // A cached line is not spoken again and leaves no row.
  await tts.synthesize(line, {grant})
  assert.equal(rows.length, 1)
})
