import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {JSDOM} from 'jsdom'

test('retained React status placement renews its released iframe lease only on return',()=>{
 const dom=new JSDOM('<div id="a"></div><div id="b"></div>',{runScripts:'outside-only'}),win=dom.window
 win.Element.prototype.moveBefore=function(node,before){this.insertBefore(node,before)}
 for(const name of ['session-resource-retention','retained-message-frames'])win.eval(readFileSync(new URL('../tavern-plugin/src/client/modules/'+name+'.js',import.meta.url),'utf8'))
 const retention=win.createTavernSessionRetention({window:win}),created=[],closed=[]
 const frames=win.createRetainedTavernFrames({window:win,retention,createLifecycle:props=>{
   const id=created.length;created.push(props.sessionId)
   return {snapshot:()=>({height:50,visibleDocument:null,pendingDocument:null}),start:()=>()=>closed.push(id),update(){}}
 }})
 const props=id=>({sessionId:id,persistent:true,panelId:'status',partIndex:0})
 try {
 retention.select('A');const a=frames.mount(props('A'),win.document.querySelector('#a'))
 retention.select('B');const b=frames.mount(props('B'),win.document.querySelector('#b'))
 assert.equal(win.document.querySelector('#a').children.length,0)
 a.update(props('A'));assert.equal(created.length,2,'hidden cached React panel must not revive')
 retention.select('A')
 assert.equal(win.document.querySelector('#a').children.length,1)
 assert.equal(win.document.querySelector('#b').children.length,0)
 assert.deepEqual(created,['A','B','A']);assert.deepEqual(closed,[0,1])
 a.update(props('A'));assert.equal(created.length,3)
 a.detach();a.update(props('A'));b.detach()
 retention.select('B');retention.select('A');assert.equal(created.length,3,'detached leases must remove selection listeners')
 }finally{frames.clear();retention.clear();win.close()}
})

test('permanent deletion removes a parked card iframe and prevents a stale placement from starting its soundtrack again', async () => {
  const dom = new JSDOM('<div id="a"></div><div id="b"></div>', { runScripts: 'outside-only' })
  const win = dom.window
  win.Element.prototype.moveBefore = function (node, before) { this.insertBefore(node, before) }
  win.bindTavernFontZoom = () => () => {}
  for (const name of ['session-resource-retention', 'retained-message-frames']) {
    win.eval(readFileSync(new URL('../tavern-plugin/src/client/modules/' + name + '.js', import.meta.url), 'utf8'))
  }
  const retention = win.createTavernSessionRetention({ window: win })
  const closed = []
  const frames = win.createRetainedTavernFrames({ window: win, retention, createLifecycle: props => ({
    snapshot: () => ({ height: 50, visibleDocument: {
      token: props.sessionId, html: '<audio autoplay loop></audio>', trustedCardMode: true, ref() {},
    } }),
    start: () => () => closed.push(props.sessionId),
    update() {},
  }) })
  const props = id => ({ sessionId: id, turn: 1, partIndex: 0 })
  const a = win.document.querySelector('#a')
  const b = win.document.querySelector('#b')
  try {
    retention.select('A')
    const aLease = frames.mount(props('A'), a)
    const aFrame = a.querySelector('iframe')
    aLease.detach()
    assert.equal(aFrame.isConnected, true, 'virtualized messages are kept alive')
    retention.select('B')
    frames.mount(props('B'), b)
    const bFrame = b.querySelector('iframe')
    assert.equal(aFrame.isConnected, true, 'switching games retains the previous card')
    const measurement = frames.measure({ ...props('A'), turn: 2 }, a, () => ({ ...props('A'), turn: 2 }))
    retention.discard('A')
    assert.equal(aFrame.isConnected, false)
    assert.equal(bFrame.isConnected, true)
    assert.deepEqual(closed, ['A'])
    retention.select('A')
    frames.mount(props('A'), a).update(props('A'))
    assert.equal(await measurement.result, 0)
    assert.equal(a.querySelector('iframe'), null)
    assert.equal(win.document.querySelectorAll('iframe').length, 1)
  } finally {
    frames.clear()
    retention.clear()
    win.close()
  }
})
