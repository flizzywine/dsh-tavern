import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'

test('the dedicated game page takes an opaque level paint, as the asset library page does', async () => {
  const css = await readFile(new URL('../tavern-plugin/lib/client-assets/theme.css', import.meta.url), 'utf8')
  const level = css.split('\n').find(line => line.includes('--fk-current-bgSolid: var(--fk-s-base-bgSolid)'))
  assert.match(level, /\.dsh-tavern-game-page/, 'the page is a base-level surface')
  const repoint = css.split('\n').find(line => line.startsWith(':is(:is(.fork-popover') && line.includes('.ap-ui:not(.fork-gal-theme-scope)'))
  assert.match(repoint, /\.dsh-tavern-game-page/, '--fork-surface inside the page resolves to that solid paint')
})

test('retired native rows cannot advance the game; concurrent surfaces share one action', { skip: !process.env.TAVERN_BROWSER_CHANNEL }, async () => {
  const source = await readFile(new URL('../tavern-plugin/src/client/features/reply-observer.js', import.meta.url), 'utf8')
  const surface = source.slice(source.indexOf('function TavernGameModeSurface('), source.indexOf('function TavernComposerSlot('))
  const require = createRequire(import.meta.url)
  let bundle = 'const modules = {};'
  for (const [name, file] of [['react','react.production.js'],['scheduler','scheduler.production.js'],['react-dom','react-dom.production.js'],['react-dom/client','react-dom-client.production.js']]) {
    bundle += `modules[${JSON.stringify(name)}]=(()=>{const module={exports:{}};const exports=module.exports;const require=n=>modules[n];${await readFile(join(dirname(require.resolve(name)), 'cjs', file), 'utf8')};return module.exports;})();`
  }
  const browser = await chromium.launch({ channel: process.env.TAVERN_BROWSER_CHANNEL, headless: true })
  try {
    const page = await browser.newPage()
    const errors = []; page.on('pageerror', e => errors.push(e.message))
    await page.route('http://127.0.0.1/game-test', route => route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }))
    await page.goto('http://127.0.0.1/game-test')
    await page.addScriptTag({ content: bundle + `
      const React=modules.react, ReactDOM=modules['react-dom'];
      const useTavernUiExtensions=()=>0, tavernSessionSignals={subscribe:()=>()=>{}};
      const tavernPluginBoundary=()=>p=>p.children, randomId=()=>crypto.randomUUID();
      const tavernUiExtensions={gameModeView:()=>({owner:'test',render:p=>{
        React.useEffect(()=>{p.advance(null)},[]); return React.createElement('span',null,'active game');
      }})};
      window.calls=0; window.views=0;
      const rpc=async (_,args)=>{
        if(args.op==='view'){window.views++;return {mode:{key:'test',revision:1,cursor:0,length:1,foreground:true,foregroundMessageId:'current',data:{}}};}
        window.calls++; return new Promise(()=>{});
      };
      ${surface}
      modules['react-dom/client'].createRoot(document.getElementById('app')).render(React.createElement(React.Fragment,null,
        ...['retired','current','current'].map((id,i)=>React.createElement(TavernGameModeSurface,{key:i,sessionId:'game',foreground:true,messageId:id}))));
    ` })
    await page.waitForFunction(() => window.views === 3 && window.calls > 0)
    assert.equal(await page.getByText('active game', { exact: true }).count(), 2, 'retired row must not mount the game controller')
    assert.equal(await page.evaluate(() => window.calls), 1, 'only one concurrent advance may reach RPC')
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})

test('page presentation owns one controller, hides inline views and can return and resume', { skip: !process.env.TAVERN_BROWSER_CHANNEL }, async () => {
  const source = await readFile(new URL('../tavern-plugin/src/client/features/reply-observer.js', import.meta.url), 'utf8')
  const surface = source.slice(source.indexOf('function TavernGameModeSurface('), source.indexOf('function TavernComposerSlot('))
  const require = createRequire(import.meta.url)
  let bundle = 'const modules = {};'
  for (const [name, file] of [['react','react.production.js'],['scheduler','scheduler.production.js'],['react-dom','react-dom.production.js'],['react-dom/client','react-dom-client.production.js']]) {
    bundle += `modules[${JSON.stringify(name)}]=(()=>{const module={exports:{}};const exports=module.exports;const require=n=>modules[n];${await readFile(join(dirname(require.resolve(name)), 'cjs', file), 'utf8')};return module.exports;})();`
  }
  const browser = await chromium.launch({ channel: process.env.TAVERN_BROWSER_CHANNEL, headless: true })
  try {
    const page = await browser.newPage()
    const errors = []; page.on('pageerror', e => errors.push(e.message))
    await page.route('http://127.0.0.1/game-test', route => route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }))
    await page.goto('http://127.0.0.1/game-test')
    await page.addScriptTag({ content: bundle + `
      const React=modules.react, ReactDOM=modules['react-dom'];
      const useTavernUiExtensions=()=>0, tavernSessionSignals={subscribe:()=>()=>{}};
      const tavernPluginBoundary=()=>p=>p.children, randomId=()=>crypto.randomUUID();
      const tavernUiExtensions={gameModeView:()=>({owner:'test',page:true,render:p=>{
        React.useEffect(()=>{p.advance(null)},[]);
        return React.createElement(React.Fragment,null,React.createElement('span',null,'active game'),
          React.createElement('button',{type:'button',onKeyDown:e=>{if(e.key==='Escape')e.preventDefault();}},'inner sheet'));
      }})};
      window.calls=0; window.views=0;
      const rpc=async (_,args)=>{
        if(args.op==='view'){window.views++;return {mode:{key:'test',revision:1,cursor:0,length:1,foreground:true,foregroundMessageId:'current',data:{}}};}
        window.calls++; return new Promise(()=>{});
      };
      ${surface}
      modules['react-dom/client'].createRoot(document.getElementById('app')).render(React.createElement(React.Fragment,null,
        React.createElement(TavernGameModeSurface,{key:'page',sessionId:'game',pageHost:true}), ...['retired','current','current'].map((id,i)=>React.createElement(TavernGameModeSurface,{key:i,sessionId:'game',foreground:true,messageId:id}))));
    ` })
    await page.waitForFunction(() => window.views === 4 && window.calls > 0)
    assert.equal(await page.getByText('active game', { exact: true }).count(), 1, 'only the dedicated page may mount the game controller')
    assert.equal(await page.evaluate(() => window.calls), 1, 'only one concurrent advance may reach RPC')
    const buttons = page.getByRole('dialog').getByRole('button')
    assert.deepEqual(await buttons.allTextContents(), ['返回酒馆', 'inner sheet'], 'a page that ignores GameControls keeps its own layout')
    await page.getByRole('button', { name: '返回酒馆', exact: true }).click()
    assert.equal(await page.getByRole('dialog', { name: '专属游玩页面' }).count(), 0)
    await page.getByRole('button', { name: '返回游戏页面' }).click()
    await page.getByRole('dialog', { name: '专属游玩页面' }).waitFor()
    assert.equal(await page.getByText('active game', { exact: true }).count(), 1)
    assert.equal(await page.evaluate(() => window.calls), 1)
    const dialog = page.getByRole('dialog', { name: '专属游玩页面' })
    assert.equal(await dialog.evaluate(node => node.contains(document.activeElement)), true, 'focus moves into the page when it opens')
    await page.getByRole('button', { name: 'inner sheet' }).focus()
    await page.keyboard.press('Escape')
    assert.equal(await dialog.count(), 1, 'an Esc the game handled itself does not close the page')
    // A popup stack installed on document only after the page opened (its first menu) still closes its menu first.
    await page.evaluate(() => { window.menuOpen = true; document.addEventListener('keydown', e => { if (e.key === 'Escape' && window.menuOpen) { window.menuOpen = false; e.preventDefault(); } }); })
    await page.getByText('active game', { exact: true }).click()
    await page.keyboard.press('Escape')
    assert.equal(await dialog.count(), 1, 'Esc closes an open menu in the page before the page')
    assert.equal(await page.evaluate(() => window.menuOpen), false)
    await page.keyboard.press('Escape')
    assert.equal(await dialog.count(), 0, 'Esc returns to the tavern')
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), '返回游戏页面', 'focus goes back to the way into the page')
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})

test('page plugins can place live GameControls in their own layout', { skip: !process.env.TAVERN_BROWSER_CHANNEL }, async () => {
  const source = await readFile(new URL('../tavern-plugin/src/client/features/reply-observer.js', import.meta.url), 'utf8')
  const surface = source.slice(source.indexOf('function TavernGameModeSurface('), source.indexOf('function TavernComposerSlot('))
  const browser = await chromium.launch({ channel: process.env.TAVERN_BROWSER_CHANNEL, headless: true })
  try {
    const page = await browser.newPage()
    const errors = []; page.on('pageerror', e => errors.push(e.message))
    await page.route('http://127.0.0.1/game-test', route => route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }))
    await page.goto('http://127.0.0.1/game-test')
    await page.addScriptTag({ content: await browserReactScript() + `
      const React=modules.react, ReactDOM=modules['react-dom'], h=React.createElement, Boundary=p=>p.children;
      const useTavernUiExtensions=()=>0, tavernSessionSignals={subscribe:()=>()=>{}};
      const tavernPluginBoundary=()=>Boundary, randomId=()=>crypto.randomUUID();
      window.calls=[]; window.submits=0;
      const Toolbar=React.memo(({GameControls})=>h('form', { 'aria-label':'custom controls', onSubmit:e=>{e.preventDefault();window.submits++} },
        GameControls ? h(GameControls) : 'legacy toolbar'));
      const render=({GameControls,data,revision,advance})=>h(React.Fragment,null,
        h('output',null,data.step+' @ '+revision),
        h('button',{type:'button',onClick:()=>advance(null)},'advance'),
        h(Toolbar,{GameControls}));
      const tavernUiExtensions={gameModeView:()=>({owner:'test',page:true,render})};
      let mode={key:'test',revision:2,cursor:1,length:2,data:{step:1}}, cancelAdvance;
      const rpc=async (_, args, gameId)=>{
        if(args.op==='view')return {mode};
        window.calls.push([gameId,args.op,args.revision,args.cursor??null]);
        if(args.op==='advance')return new Promise((_,reject)=>{cancelAdvance=reject});
        if(args.op==='stop'){cancelAdvance(new Error('玩法已停止'));return {stopped:true};}
        mode={...mode,revision:mode.revision+1,cursor:args.cursor,data:{step:args.cursor}};
        return {mode};
      };
      ${surface}
      modules['react-dom/client'].createRoot(document.getElementById('app')).render(h(TavernGamePage,{sessionId:'game'}));
    ` })
    const toolbar = page.getByRole('form', { name: 'custom controls' })
    const stop = toolbar.getByRole('button', { name: '停止', exact: true })
    const back = toolbar.getByRole('button', { name: '回退一步', exact: true })
    const undo = toolbar.getByRole('button', { name: '撤销回退', exact: true })
    await stop.waitFor()
    assert.equal(await stop.isDisabled(), true)
    assert.equal(await undo.isDisabled(), true)
    await back.click()
    await page.getByText('0 @ 3', { exact: true }).waitFor()
    assert.equal(await back.isDisabled(), true)
    await undo.click()
    await page.getByText('1 @ 4', { exact: true }).waitFor()
    assert.equal(await undo.isDisabled(), true)

    await page.getByRole('button', { name: 'advance' }).click()
    assert.equal(await back.isDisabled(), true)
    assert.equal(await undo.isDisabled(), true)
    await stop.click()
    await page.getByRole('alert').filter({ hasText: '玩法已停止' }).waitFor()
    assert.equal(await stop.isDisabled(), true)
    assert.equal(await back.isEnabled(), true)
    assert.equal(await page.getByText('1 @ 4', { exact: true }).count(), 1)
    assert.deepEqual(await page.evaluate(() => ({ calls: window.calls, submits: window.submits })), {
      calls: [['game', 'seek', 2, 0], ['game', 'seek', 3, 1], ['game', 'advance', 4, null], ['game', 'stop', 4, null]],
      submits: 0,
    })
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})

test('page, inline and stage views show progress while notifications outpace reads', { skip: !process.env.TAVERN_BROWSER_CHANNEL }, async () => {
  const source = await readFile(new URL('../tavern-plugin/src/client/features/reply-observer.js', import.meta.url), 'utf8')
  const surface = source.slice(source.indexOf('function TavernGameModeSurface('), source.indexOf('function TavernComposerSlot('))
  const browser = await chromium.launch({ channel: process.env.TAVERN_BROWSER_CHANNEL, headless: true })
  try {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.setContent('<div id="app"></div><output id="stage"></output>')
    await page.addScriptTag({ content: await browserReactScript() + `
      const React = modules.react, ReactDOM = modules['react-dom'], h = React.createElement;
      const ids = ['page', 'inline', 'stage'], listeners = new Map(), Boundary = p => p.children;
      const useTavernUiExtensions = () => 0, tavernPluginBoundary = () => Boundary;
      const tavernSessionSignals = { subscribe(id, kind, changed) {
        const key = id + ':' + kind;
        if (!listeners.has(key)) listeners.set(key, new Set());
        listeners.get(key).add(changed);
        return () => listeners.get(key).delete(changed);
      } };
      const publish = name => ids.forEach(id => listeners.get(id + ':plugin-state:@tavern:' + name)?.forEach(changed => changed()));
      window.seen = Object.fromEntries(ids.map(id => [id, []]));
      window.reads = Object.fromEntries(ids.map(id => [id, { active: 0, max: 0 }]));
      let progress, revision = 1;
      const renderProgress = ({ gameId, progress, revision }) => {
        if (progress && window.seen[gameId].at(-1) !== progress.step) window.seen[gameId].push(progress.step);
        return gameId + ' ' + (progress ? progress.step : 'waiting') + ' @ ' + revision;
      };
      const render = p => h('output', { id: p.gameId }, renderProgress(p));
      const views = {
        page: { owner: 'test', page: true, render },
        inline: { owner: 'test', render },
        stage: { owner: 'test', page: true, render, stage: { scene: () => ({}) } },
      };
      const tavernUiExtensions = { gameModeView: id => views[id] };
      const tavernStageLeases = {
        subscribe: () => () => {}, attached: id => id === 'stage', refused: () => false, release() {},
        publish(id, lease) { document.getElementById(id).textContent = renderProgress(lease.props); },
      };
      const liveTavernView = { getSnapshot: () => null, subscribe: () => () => {} }, stageClientProblem = { get: () => null, subscribe: () => () => {} };
      const rpc = async (_, args, id) => {
        if (args.op !== 'view') throw new Error('Unexpected ' + args.op);
        const mode = { key: id, cursor: 0, length: 1, revision, data: {},
          busy: progress !== undefined, progress: progress === undefined ? undefined : { step: progress } };
        const reads = window.reads[id];
        reads.max = Math.max(reads.max, ++reads.active);
        if (window.timer) await new Promise(resolve => setTimeout(resolve, 170));
        reads.active--;
        return { mode };
      };
      ${surface}
      const root = modules['react-dom/client'].createRoot(document.getElementById('app'));
      root.render(h(React.Fragment, null, ids.map(id =>
        h(TavernGameModeSurface, { key: id, sessionId: id, pageHost: id !== 'inline' }))));
      window.startProgress = () => {
        const tick = () => { progress = (progress ?? 0) + 1; publish('game-mode-progress'); };
        window.timer = setInterval(tick, 80);
        tick();
      };
      window.finishProgress = () => {
        clearInterval(window.timer);
        window.timer = null;
        progress = undefined; revision++;
        publish('game-mode');
      };
    ` })
    for (const id of ['page', 'inline', 'stage']) await page.getByText(id + ' waiting @ 1', { exact: true }).waitFor()
    await page.evaluate(() => window.startProgress())
    await page.waitForFunction(() => Object.values(window.seen).every(steps => steps.length >= 3), null, { timeout: 5000 })
    const during = await page.evaluate(() => ({ seen: window.seen, streaming: Boolean(window.timer), maxReads: Object.values(window.reads).map(x => x.max) }))
    assert.equal(during.streaming, true)
    for (const steps of Object.values(during.seen)) assert.deepEqual(steps, [...steps].sort((a, b) => a - b))
    assert.deepEqual(during.maxReads, [1, 1, 1])
    await page.evaluate(() => window.finishProgress())
    for (const id of ['page', 'inline', 'stage']) await page.getByText(id + ' waiting @ 2', { exact: true }).waitFor()
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})

test('a game page opens only scoped role agents in the host top layer', { skip: !process.env.TAVERN_BROWSER_CHANNEL }, async () => {
  const readClient = file => readFile(new URL('../tavern-plugin/src/client/features/' + file, import.meta.url), 'utf8')
  const [source, subagents, inlineField, navigation, stageBridge, css, react] = await Promise.all([
    readClient('reply-observer.js'), readClient('subagent-header-menu.js'),
    readFile(new URL('../tavern-plugin/src/client/inline-field.js', import.meta.url), 'utf8'),
    readFile(new URL('../tavern-plugin/packages/dsh-tavern-stage/src/client/navigation.cjs', import.meta.url), 'utf8'),
    readFile(new URL('../tavern-plugin/src/client/gal-stage-active.cjs', import.meta.url), 'utf8'),
    readFile(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8'), browserReactScript(),
  ])
  const surface = source.slice(source.indexOf('function TavernGameModeSurface('), source.indexOf('function TavernComposerSlot('))
  const overlay = inlineField.slice(inlineField.indexOf('const overlayStack'), inlineField.indexOf('// useOverlay('))
  const shortcut = navigation.slice(navigation.indexOf('function galStageShortcut('), navigation.indexOf('return {galKeyboardFocus:'))
    .replace('function galStageShortcut', 'function installStageShortcut')
  const shortcutBridge = stageBridge.split('\n').find(line => line.startsWith('const galStageShortcut = '))
  const browser = await chromium.launch({ channel: process.env.TAVERN_BROWSER_CHANNEL, headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 860, height: 480 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.setContent('<div id="app"></div><div style="height:200vh"></div>')
    await page.addStyleTag({ content: css + '.dsh-tavern-game-page { inset: 0; }' })
    await page.addScriptTag({ content: react + subagents + overlay + shortcut + `
      const React = modules.react, ReactDOM = modules['react-dom'], h = React.createElement;
      const root = modules['react-dom/client'].createRoot(document.getElementById('app'));
      const sessionListeners = new Set(), preferenceListeners = new Set(), extensionListeners = new Set(), Boundary = p => p.children;
      const gameListeners = new Map();
      let actionSequence = 0;
      const randomId = () => String(++actionSequence);
      const subscribe = listeners => changed => { listeners.add(changed); return () => listeners.delete(changed); };
      const actor = (id, label) => ({ id, label, mode: 'continuable' });
      const crew = Array.from({ length: 30 }, (_, i) => actor('crew-' + i, 'Crew ' + i));
      const catalog = entries => ({ state: 'ready', values: { subagentCatalog: entries } });
      let list = { byId: { misplaced: { parentId: 'game-b' } }, current: 'game-a', projectionsBySession: {
        'game-a': catalog([actor('alice', 'Alice from A'), actor('native', 'Native conversation worker'), actor('misplaced', 'Other parent'), ...crew]),
        'game-b': catalog([actor('bob', 'Bob from B')]),
      } };
      let preferences = { debugViewEnabled: true };
      let scoped = true;
      const sessions = {
        list: { subscribe: subscribe(sessionListeners), getSnapshot: () => list },
        refreshProjections: id => new Promise(resolve => {
          window.finishRefresh = () => {
            list = { ...list, projectionsBySession: { ...list.projectionsBySession, [id]: catalog([actor('alice', 'Late A')]) } };
            sessionListeners.forEach(changed => changed());
            resolve();
          };
        }),
      };
      const displayPreferences = { subscribe: subscribe(preferenceListeners), snapshot: () => preferences };
      const tavernMainSessionId = sessions => sessions.list.getSnapshot().current;
      const tavernPluginAllowed = () => scoped, useTavernCardPluginScopes = () => null;
      let extensionVersion = 0;
      const useTavernUiExtensions = () => React.useSyncExternalStore(subscribe(extensionListeners), () => extensionVersion);
      const tavernSessionSignals = { subscribe(id, kind, changed) {
        const key = id + ':' + kind;
        if (!gameListeners.has(key)) gameListeners.set(key, new Set());
        return subscribe(gameListeners.get(key))(changed);
      } };
      const tavernPluginBoundary = () => Boundary;
      window.handles = {}; window.renders = 0; window.menuEscapes = 0; window.writes = [];
      window.stageKeys = 0; window.pluginKeys = 0;
      const stageNavigation = { galStageShortcut: installStageShortcut };
      const galActive = { get: () => '', subscribe: () => () => {} };
      const getSessionId = () => list.current, getSettings = () => ({ cardPath: 'test', config: { enabled: true } });
      const galLeave = () => {}, galEnter = () => { window.stageKeys++; };
      ${shortcutBridge}
      galStageShortcut();
      window.addEventListener('keydown', e => {
        if (e.key === 'F2' && !window.handles[list.current]?.isHostPanelOpen?.()) window.pluginKeys++;
      }, true);
      document.addEventListener('keydown', e => { if (e.key === 'Escape') window.menuEscapes++; });
      document.addEventListener('keydown', e => { if (e.key === 'Escape') window.menuEscapes++; }, true);
      const render = props => {
        window.renders++;
        window.handles[props.gameId] = props;
        return h('div', null, h('textarea', { 'aria-label': 'Draft' }),
          h('output', null, props.gameId + ' @ ' + props.revision),
          props.GameControls && h(props.GameControls),
          props.hostPanels?.map(({ id, title }) => h('button', { key: id, onClick: event =>
            props.openHostPanel(id, { gameId: props.gameId, trigger: event.currentTarget }) }, title)));
      };
      let view = { owner: 'test', page: true, render };
      const tavernUiExtensions = { gameModeView: () => view };
      const mode = (cursor, revision, actorTraceIds) => ({ key: 'test', data: {}, cursor, length: 2, revision, actorTraceIds });
      const modes = {
        'game-a': mode(1, 4, ['alice', 'misplaced', ...crew.map(row => row.id)]),
        'game-b': mode(1, 4, ['bob']),
      };
      const publish = (id, kind = 'game-mode') => gameListeners.get(id + ':plugin-state:@tavern:' + kind).forEach(changed => changed());
      const rpc = async (_, args, id) => {
        if (args.op === 'view') {
          const snapshot = modes[id];
          if (window.delayView) {
            window.delayView = false;
            return new Promise(resolve => { window.releaseView = () => resolve({ mode: snapshot }); });
          }
          return { mode: snapshot };
        }
        window.writes.push(args.op);
        if (args.op === 'seek') {
          modes[id] = mode(args.cursor, modes[id].revision + 1, args.cursor ? ['bob'] : undefined);
          publish(id);
          return { mode: modes[id] };
        }
      };
      ${surface}
      const mount = sessionId => root.render(h(TavernGamePage, { sessionId, sessions }));
      window.setDebug = enabled => { preferences = { debugViewEnabled: enabled }; preferenceListeners.forEach(changed => changed()); };
      window.overlayCount = () => overlayStack.length;
      window.mountPeer = () => {
        const peer = document.createElement('div');
        document.body.append(peer);
        const peerRoot = modules['react-dom/client'].createRoot(peer);
        peerRoot.render(h(TavernGamePage, { sessionId: 'game-b', sessions }));
        window.unmountPeer = () => { peerRoot.unmount(); peer.remove(); };
      };
      window.queueDelayedRead = () => { window.delayView = true; publish(list.current); };
      window.refreshProgress = () => publish(list.current, 'game-mode-progress');
      window.refreshRegistration = () => { view = { ...view }; extensionVersion++; extensionListeners.forEach(changed => changed()); };
      window.switchGame = () => {
        list = { ...list, current: 'game-b' };
        sessionListeners.forEach(changed => changed());
        const old = window.handles['game-a'];
        window.duringSwitch = old.openHostPanel(old.hostPanels[0].id, { gameId: 'game-a' });
        mount('game-b');
      };
      mount('game-a');
    ` })
    const game = page.locator('.dsh-tavern-game-page')
    const opener = game.getByRole('button', { name: '子代理', exact: true })
    const modal = page.getByRole('dialog', { name: '子代理', exact: true })
    await opener.waitFor()
    await page.keyboard.press('F2')
    await page.keyboard.press('F12')
    assert.deepEqual(await page.evaluate(() => [window.pluginKeys, window.stageKeys]), [1, 1])
    assert.deepEqual(await page.evaluate(() => {
      const a = window.handles['game-a'], id = a.hostPanels[0].id
      return [a.hostPanels, a.openHostPanel(id, { gameId: 'game-b' }), a.openHostPanel('dsh-tavern:gallery', { gameId: 'game-a' }), a.openHostPanel(id)]
    }), [[{ id: 'dsh-tavern:game-subagents', title: '子代理', mode: 'readonly' }], false, false, false])
    assert.equal(await modal.count(), 0)
    const draft = game.getByRole('textbox', { name: 'Draft' })
    await draft.fill('Unsent draft')
    await draft.evaluate(node => { window.originalDraft = node })
    const renders = await page.evaluate(() => window.renders)
    await opener.click()
    await modal.getByText('Alice from A', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.overlayCount()), 1)
    assert.equal(await modal.getByText(/Native conversation worker|Other parent|Bob from B/).count(), 0)
    assert.equal(await modal.getByRole('button').count(), 1, 'only the host close button is interactive')
    assert.equal(await page.evaluate(() => window.renders), renders)
    assert.equal(await modal.evaluate(node => {
      const r = node.getBoundingClientRect()
      return node.parentElement === document.body && node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
    }), true, 'the host dialog receives hits above the fixed page')
    const close = modal.getByRole('button', { name: '关闭' })
    assert.equal(await close.evaluate(node => document.activeElement === node), true)
    assert.equal(await modal.getAttribute('aria-modal'), 'true')
    await page.keyboard.press('F2')
    await page.keyboard.press('F12')
    assert.deepEqual(await page.evaluate(() => [window.pluginKeys, window.stageKeys]), [1, 1])
    const scroll = modal.locator('.dsh-tavern-game-host-panel-scroll')
    assert.equal(await scroll.evaluate(node => node.scrollHeight > node.clientHeight), true)
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).overflow), 'hidden')
    await page.keyboard.press('Shift+Tab')
    assert.equal(await scroll.evaluate(node => document.activeElement === node), true)
    await page.keyboard.press('Tab')
    assert.equal(await close.evaluate(node => document.activeElement === node), true)
    await page.keyboard.press('Escape')
    await modal.waitFor({ state: 'hidden' })
    assert.equal(await page.evaluate(() => window.overlayCount()), 0)
    assert.equal(await opener.evaluate(node => document.activeElement === node), true)
    assert.equal(await page.evaluate(() => window.menuEscapes), 0)
    assert.equal(await draft.evaluate(node => node === window.originalDraft && node.value === 'Unsent draft'), true)
    await page.keyboard.press('F2')
    await page.keyboard.press('F12')
    assert.deepEqual(await page.evaluate(() => [window.pluginKeys, window.stageKeys]), [2, 2])

    await opener.click()
    await modal.getByText('Alice from A', { exact: true }).waitFor()
    await page.evaluate(() => window.setDebug(false))
    await modal.waitFor({ state: 'hidden' })
    assert.equal(await opener.count(), 0)
    assert.equal(await page.evaluate(() => window.handles['game-a'].openHostPanel('dsh-tavern:game-subagents', { gameId: 'game-a' })), false)
    await page.evaluate(() => window.setDebug(true))
    await opener.click()
    await page.evaluate(() => { window.finishOldRefresh = window.finishRefresh; window.switchGame(); })
    await game.getByText('game-b @ 4', { exact: true }).waitFor()
    assert.equal(await modal.count(), 0)
    const closedState = await page.evaluate(() => ({
      duringSwitch: window.duringSwitch,
      stale: window.handles['game-a'].openHostPanel('dsh-tavern:game-subagents', { gameId: 'game-a' }),
      rootOverflow: getComputedStyle(document.documentElement).overflow,
      overlays: window.overlayCount(),
    }))
    assert.deepEqual(closedState, { duringSwitch: false, stale: false, rootOverflow: 'visible', overlays: 0 })
    await opener.click()
    await modal.getByText('Bob from B', { exact: true }).waitFor()
    await page.evaluate(() => window.finishOldRefresh())
    assert.equal(await modal.getByText(/Alice from A|Late A/).count(), 0)
    await close.click()
    assert.equal(await opener.evaluate(node => document.activeElement === node), true)
    assert.deepEqual(await page.evaluate(() => window.writes), [])

    // A second normal controller for this game shares the same notification stream.
    await page.evaluate(() => window.mountPeer())
    const primary = game.first(), peer = game.nth(1)
    await peer.getByText('game-b @ 4', { exact: true }).waitFor()
    const primaryOpener = primary.getByRole('button', { name: '子代理' })
    // The second full-screen surface covers the first, as a separate browser's
    // surface would. Drive their real click handlers independently.
    await primaryOpener.evaluate(node => node.click())
    await modal.getByText('Bob from B', { exact: true }).waitFor()
    await page.evaluate(() => window.refreshProgress())
    assert.equal(await modal.getByText('Bob from B', { exact: true }).count(), 1)
    await page.evaluate(() => window.queueDelayedRead())
    await modal.waitFor({ state: 'hidden' })
    await peer.getByRole('button', { name: '回退一步' }).evaluate(node => node.click())
    await peer.getByText('game-b @ 5', { exact: true }).waitFor()
    assert.equal(await primaryOpener.count(), 0)
    await page.evaluate(() => window.refreshProgress())
    await page.evaluate(() => {
      window.oldRead = window.releaseView;
      window.delayView = true;
      window.releaseView();
    })
    await page.waitForFunction(() => window.oldRead !== window.releaseView)
    assert.equal(await primaryOpener.count(), 0, 'pre-seek response cannot reveal old actors while the current read is pending')
    await page.evaluate(() => window.releaseView())
    await primary.getByText('game-b @ 5', { exact: true }).waitFor()
    assert.equal(await primaryOpener.count(), 0, 'a delayed pre-seek view never re-enables the old actor')
    await peer.getByRole('button', { name: '撤销回退' }).evaluate(node => node.click())
    await primary.getByText('game-b @ 6', { exact: true }).waitFor()
    await page.evaluate(() => window.unmountPeer())
    await primaryOpener.click()
    await modal.getByText('Bob from B', { exact: true }).waitFor()
    await page.evaluate(() => window.refreshRegistration())
    await modal.waitFor({ state: 'hidden' })
    await primaryOpener.click()
    await modal.getByText('Bob from B', { exact: true }).waitFor()
    assert.deepEqual(await page.evaluate(() => window.writes), ['seek', 'seek'])
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})

// A card declares that its new game starts its game mode at once (card dsh_tavern.gameMode, the list's `start`): the page
// host creates the game with the lobby's own request and shows no lobby, on the stage (as its lease) or on the page.
// Without the declaration the lobby opens the game as before; a failed start shows the lobby with the error.
async function mountGameCard({ start, attached, failCreate = false }) {
  const source = await readFile(new URL('../tavern-plugin/src/client/features/reply-observer.js', import.meta.url), 'utf8')
  const surface = source.slice(source.indexOf('function TavernGameModeSurface('), source.indexOf('function TavernComposerSlot('))
  const require = createRequire(import.meta.url)
  let bundle = 'const modules = {};'
  for (const [name, file] of [['react','react.production.js'],['scheduler','scheduler.production.js'],['react-dom','react-dom.production.js'],['react-dom/client','react-dom-client.production.js']]) {
    bundle += `modules[${JSON.stringify(name)}]=(()=>{const module={exports:{}};const exports=module.exports;const require=n=>modules[n];${await readFile(join(dirname(require.resolve(name)), 'cjs', file), 'utf8')};return module.exports;})();`
  }
  const browser = await chromium.launch({ channel: process.env.TAVERN_BROWSER_CHANNEL, headless: true })
  const page = await browser.newPage()
  const errors = []; page.on('pageerror', e => errors.push(e.message))
  await page.route('http://127.0.0.1/game-test', route => route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }))
  await page.goto('http://127.0.0.1/game-test')
  await page.addScriptTag({ content: bundle + `
    const React=modules.react, ReactDOM=modules['react-dom'];
    const useTavernUiExtensions=()=>0, tavernSessionSignals={subscribe:()=>()=>{}};
    const tavernPluginBoundary=()=>p=>p.children, randomId=()=>crypto.randomUUID();
    const usePackRevision=()=>0;
    const gameFigureRows=async(id,figures,names)=>{window.pageLookup={id,figures,names};return []};
    const stageViews={lease:{pageCast:({read})=>({Cast:()=>{
      React.useEffect(()=>{read({guest:'selected'},['host'])},[]);
      return null;
    }})}};
    const view={owner:'test',page:true,lobby:p=>React.createElement('button',{onClick:p.start},'lobby'),
      render:p=>React.createElement('span',null,'page game',p.Cast&&React.createElement(p.Cast)),stage:{scene:p=>({seats:p.data.seats})}};
    const tavernUiExtensions={gameModeView:()=>view};
    window.creates=0; window.leases=[];
    const offView={view:{stage:{dialogue:false,stage:false}}}, liveTavernView={getSnapshot:()=>offView,subscribe:()=>()=>{}}, stageClientProblem={get:()=>null,subscribe:()=>()=>{}};
    const tavernStageLeases={subscribe:()=>()=>{},attached:()=>${attached},refused:()=>false,publish:(id,lease)=>window.leases.push(lease.scene),release(){}};
    let game=null;
    const rpc=async (_,args)=>{
      if(args.op==='view')return {mode:game};
      if(args.op==='list')return {modes:[{key:'test:mode',title:'测试玩法',version:1}],start:${JSON.stringify(start)}};
      if(args.op==='create'){window.creates++;if(${failCreate})throw new Error('玩法插件未加载，请恢复原插件');game={key:args.key,revision:1,cursor:0,length:1,foreground:false,data:{seats:12}};return {mode:game};}
    };
    ${surface}
    modules['react-dom/client'].createRoot(document.getElementById('app')).render(React.createElement(TavernGameModeSurface,{sessionId:'game',pageHost:true}));
  ` })
  return { page, errors, close: () => browser.close() }
}

test('a card that declares its game mode opens its new game on the stage without a lobby', { skip: !process.env.TAVERN_BROWSER_CHANNEL }, async () => {
  const { page, errors, close } = await mountGameCard({ start: 'test:mode', attached: true })
  try {
    await page.waitForFunction(() => window.leases.length > 0)
    assert.equal(await page.evaluate(() => window.creates), 1, 'the game is created once')
    assert.deepEqual(await page.evaluate(() => window.leases[0]), { seats: 12 }, 'the game takes the stage as its lease')
    assert.equal(await page.getByRole('dialog', { name: '专属游玩页面' }).count(), 0, 'no game page over the stage')
    assert.equal(await page.getByText('lobby').count(), 0)
    assert.deepEqual(errors, [])
  } finally { await close() }
})

test('with the stage off the declared game opens on its page, already started', { skip: !process.env.TAVERN_BROWSER_CHANNEL }, async () => {
  const { page, errors, close } = await mountGameCard({ start: 'test:mode', attached: false })
  try {
    await page.getByText('page game').waitFor()
    assert.equal(await page.evaluate(() => window.creates), 1)
    assert.equal(await page.getByRole('dialog', { name: '专属游玩页面' }).count(), 1)
    assert.equal(await page.getByText('lobby').count(), 0, 'no lobby before the game')
    await page.waitForFunction(() => window.pageLookup)
    assert.deepEqual(await page.evaluate(() => window.pageLookup), { id: 'game', figures: { guest: 'selected' }, names: ['host'] })
    assert.deepEqual(errors, [])
  } finally { await close() }
})

test('a card without the declaration opens its new game at the lobby, stage or not', { skip: !process.env.TAVERN_BROWSER_CHANNEL }, async () => {
  for (const attached of [true, false]) {
    const { page, errors, close } = await mountGameCard({ start: '', attached })
    try {
      await page.getByRole('button', { name: 'lobby' }).waitFor()
      assert.equal(await page.evaluate(() => window.creates), 0, 'nothing starts before the player does')
      await page.getByRole('button', { name: 'lobby' }).click()
      await page.waitForFunction(() => window.creates === 1)
      assert.deepEqual(errors, [])
    } finally { await close() }
  }
})

test('a declared start that fails shows the lobby with the error, to try again', { skip: !process.env.TAVERN_BROWSER_CHANNEL }, async () => {
  const { page, errors, close } = await mountGameCard({ start: 'test:mode', attached: true, failCreate: true })
  try {
    await page.getByRole('alert').filter({ hasText: '玩法插件未加载' }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'lobby' }).count(), 1)
    assert.equal(await page.evaluate(() => window.creates), 1, 'the start is not retried by itself')
    assert.deepEqual(errors, [])
  } finally { await close() }
})

test('dedicated game page stays out of Windows Desktop fullscreen and clears the titlebar', { skip: !process.env.TAVERN_BROWSER_CHANNEL }, async () => {
  const source = await readFile(new URL('../tavern-plugin/src/client/features/reply-observer.js', import.meta.url), 'utf8')
  const surface = source.slice(source.indexOf('function TavernGameModeSurface('), source.indexOf('function TavernComposerSlot('))
  const inlineField = await readFile(new URL('../tavern-plugin/src/client/inline-field.js', import.meta.url), 'utf8')
  const fullscreenHelper = inlineField.slice(inlineField.indexOf('function holdWindowFullscreen('), inlineField.indexOf('function useInlinePopup('))
  const tavernCss = await readFile(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')
  const require = createRequire(import.meta.url)
  let bundle = 'const modules = {};'
  for (const [name, file] of [['react','react.production.js'],['scheduler','scheduler.production.js'],['react-dom','react-dom.production.js'],['react-dom/client','react-dom-client.production.js']]) {
    bundle += `modules[${JSON.stringify(name)}]=(()=>{const module={exports:{}};const exports=module.exports;const require=n=>modules[n];${await readFile(join(dirname(require.resolve(name)), 'cjs', file), 'utf8')};return module.exports;})();`
  }
  const browser = await chromium.launch({ channel: process.env.TAVERN_BROWSER_CHANNEL, headless: true })
  try {
    const page = await browser.newPage()
    const errors = []; page.on('pageerror', e => errors.push(e.message))
    await page.route('http://127.0.0.1/game-test', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html data-windows-titlebar><body><div id="app"></div></body></html>' }))
    await page.goto('http://127.0.0.1/game-test')
    await page.addStyleTag({ content: tavernCss })
    await page.addScriptTag({ content: bundle + `
      const React=modules.react, ReactDOM=modules['react-dom'];
      let fsEl = null;
      window.fsLog = [];
      Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fsEl });
      document.documentElement.requestFullscreen = async () => {
        fsEl = document.documentElement;
        window.fsLog.push('enter');
        document.dispatchEvent(new Event('fullscreenchange'));
      };
      document.exitFullscreen = async () => {
        fsEl = null;
        window.fsLog.push('exit');
        document.dispatchEvent(new Event('fullscreenchange'));
      };
      ${fullscreenHelper}
      const useTavernUiExtensions=()=>0, tavernSessionSignals={subscribe:()=>()=>{}};
      const tavernPluginBoundary=()=>p=>p.children, randomId=()=>crypto.randomUUID();
      const tavernUiExtensions={gameModeView:()=>({owner:'test',page:true,render:()=>React.createElement('span',null,'active game')})};
      const rpc=async (_,args)=>{
        if(args.op==='view')return {mode:{key:'test',revision:1,cursor:0,length:1,foreground:false,data:{}}};
        return {modes:[],start:''};
      };
      ${surface}
      modules['react-dom/client'].createRoot(document.getElementById('app')).render(
        React.createElement(TavernGameModeSurface,{sessionId:'game',pageHost:true})
      );
    ` })
    await page.getByRole('dialog', { name: '专属游玩页面' }).waitFor()
    assert.deepEqual(await page.evaluate(() => window.fsLog), [])
    // Offset below the 40px Windows titlebar overlay instead of entering fullscreen.
    const topOutsideFullscreen = await page.evaluate(() => {
      const dialog = document.querySelector('.dsh-tavern-game-page')
      return getComputedStyle(dialog).top
    })
    assert.equal(topOutsideFullscreen, '40px')
    await page.getByRole('button', { name: '返回酒馆', exact: true }).click()
    await page.getByRole('button', { name: '返回游戏页面', exact: true }).click()
    await page.getByRole('dialog', { name: '专属游玩页面' }).waitFor()
    assert.deepEqual(await page.evaluate(() => window.fsLog), [])
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})
