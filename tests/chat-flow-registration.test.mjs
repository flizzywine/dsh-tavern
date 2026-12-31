import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const context = vm.createContext({ React: { createElement: component => component } })
vm.runInContext(readFileSync(new URL('../tavern-plugin/src/client/host/chat-flow.js', import.meta.url), 'utf8'), context)
const install = context.installTavernHostChatFlow
const key = 'conversation.chat.flow'

function slotsWith(entries) {
  const registered = []
  let listener = null
  return {
    registered,
    entries(name) { assert.equal(name, key); return entries },
    subscribe(name, fn) { assert.equal(name, key); listener = fn; return () => { listener = null } },
    register(options, component) {
      const record = { options, component, disposed: false }
      registered.push(record)
      return () => { record.disposed = true }
    },
    inject(name, fn) { assert.equal(name, key); return fn() },
    notify() { listener?.() },
  }
}

function liveSlotsWith(entries) {
  const registered = []
  const releasedChildren = []
  const listeners = new Set()
  return {
    registered,
    releasedChildren,
    entries(name) { assert.equal(name, key); return entries },
    subscribe(name, fn) { assert.equal(name, key); listeners.add(fn); return () => { listeners.delete(fn) } },
    register(options, component) {
      if (entries.some(entry => (entry.options?.priority ?? 0) === (options.priority ?? 0))) {
        throw new Error(`single slot "${key}" already has a registration at priority ${options.priority ?? 0}`)
      }
      const entry = { component, options: { priority: options.priority }, registrant: options.registrant }
      if (options.children !== undefined) entry.children = options.children
      if (options.inject !== undefined) entry.inject = options.inject
      if (options.store !== undefined) entry.store = options.store
      if (options.locale !== undefined) entry.locale = options.locale
      entries.push(entry)
      const record = { options, component, entry, disposed: false }
      registered.push(record)
      const rawDispose = () => {
        record.disposed = true
        const index = entries.indexOf(entry)
        if (index < 0) return
        entries.splice(index, 1)
        if (entry.children) releasedChildren.push(entry.children)
      }
      record.rawDispose = rawDispose
      return rawDispose
    },
    inject(name, fn) { assert.equal(name, key); return fn() },
    notify() { for (const fn of listeners) fn() },
  }
}

test('声明在 entry.options 的兼容形状下复制 inject，且不改写宿主条目', () => {
  const Native = function Native() {}
  const inject = function inject() { return {} }
  const slots = slotsWith([{ component: Native, options: { children: { 'conversation.chat.node': {} }, inject } }])
  const stop = install(slots, () => null)
  assert.equal(slots.registered.length, 1)
  const entry = slots.registered[0]
  assert.equal(entry.options.name, key)
  assert.equal(entry.options.priority, -1e-6)
  assert.equal(entry.options.inject, inject, '覆盖注册必须带上原插槽的 inject，否则插槽不会实例化')
  assert.notEqual(entry.component, Native)
  assert.equal(slots.entries(key)[0].component, Native, '不改写宿主登记对象')
  stop()
  assert.equal(entry.disposed, true)
})

test('顶层声明形状也复制 inject，且不改写宿主条目', () => {
  const Native = function Native() {}
  const inject = function inject() { return {} }
  const native = { component: Native, children: { 'conversation.chat.node': {} }, inject }
  const slots = slotsWith([native])
  const stop = install(slots, () => null)
  assert.equal(slots.registered.length, 1)
  assert.equal(slots.registered[0].options.inject, inject)
  assert.equal(native.component, Native)
  stop()
  assert.equal(slots.registered[0].disposed, true)
})

test('活条目宿主下把原生 children 共享给覆盖注册，确保 renderSlot 仍可绑定', () => {
  const Native = function Native() {}
  const inject = function inject() { return {} }
  const children = { 'conversation.chat.node': { kind: 'keyed', scope: 'session' } }
  const native = { component: Native, children, inject, registrant: 'host' }
  const slots = liveSlotsWith([native])
  const stop = install(slots, () => null)
  const wrapper = slots.registered[0].entry
  assert.equal(wrapper.children, children)
  assert.equal(wrapper.inject, inject)
  assert.equal(native.children, children)
  assert.equal(slots.registered[0].options.priority, -1e-6)
  stop()
  assert.equal(wrapper.children, undefined)
  assert.equal(native.children, children)
  assert.equal(slots.registered[0].disposed, true)
})

test('原生声明在 options 下时也共享 children', () => {
  const Native = function Native() {}
  const inject = function inject() { return {} }
  const children = { 'conversation.chat.node': { kind: 'keyed', scope: 'session' } }
  const native = { component: Native, options: { children, inject } }
  const slots = liveSlotsWith([native])
  const stop = install(slots, () => null)
  const wrapper = slots.registered[0].entry
  assert.equal(wrapper.children, children)
  assert.equal(wrapper.inject, inject)
  stop()
  assert.equal(wrapper.children, undefined)
  assert.equal(native.options.children, children)
})

test('真实卸载顺序下覆盖条目先释放时不会释放原生子插槽', () => {
  const Native = function Native() {}
  const inject = function inject() { return {} }
  const children = { 'conversation.chat.node': { kind: 'keyed', scope: 'session' } }
  const native = { component: Native, children, inject, registrant: 'host' }
  const slots = liveSlotsWith([native])
  const stop = install(slots, () => null)
  const wrapper = slots.registered[0].entry
  assert.equal(wrapper.children, children)
  // Cordis 释放 effect 时，slots.register 的清理可能先于插件自己的 stop()
  // 执行；此时宿主已把 wrapper 从 entries 移除，getter 必须停止共享 children。
  slots.registered[0].rawDispose()
  assert.deepEqual(slots.releasedChildren, [])
  assert.equal(native.children, children)
  stop()
  assert.deepEqual(slots.releasedChildren, [])
})

test('原生 flow 条目被替换后重新绑定新条目', () => {
  const NativeOne = function NativeOne() {}
  const NativeTwo = function NativeTwo() {}
  const inject = function inject() { return {} }
  const childrenOne = { 'conversation.chat.node': { kind: 'keyed', scope: 'session' } }
  const childrenTwo = { 'conversation.chat.node': { kind: 'keyed', scope: 'session' } }
  const nativeOne = { component: NativeOne, children: childrenOne, inject, registrant: 'host' }
  const nativeTwo = { component: NativeTwo, children: childrenTwo, inject, registrant: 'host' }
  const entries = [nativeOne]
  const slots = liveSlotsWith(entries)
  const stop = install(slots, (props, renderNative) => renderNative())
  const wrapperOne = slots.registered[0].entry
  entries.splice(entries.indexOf(nativeOne), 1)
  entries.push(nativeTwo)
  slots.notify()
  assert.equal(slots.registered.length, 2)
  const wrapperTwo = slots.registered[1].entry
  assert.notEqual(wrapperTwo, wrapperOne)
  assert.equal(wrapperTwo.children, childrenTwo)
  assert.equal(wrapperTwo.component({}), NativeTwo)
  assert.equal(nativeTwo.children, childrenTwo)
  stop()
  assert.equal(slots.registered[1].disposed, true)
  assert.deepEqual(slots.releasedChildren, [])
})

test('第三方条目仍挂载时，原生 flow 卸载后重新注册也会重新绑定', () => {
	const Native = () => null
	const Replacement = () => null
	const Third = () => null
	const children = { 'conversation.chat.node': { kind: 'keyed', scope: 'session' } }
	for (const priority of [-1, 1]) {
		const native = { component: Native, children }
		const third = { component: Third, options: { priority } }
		const entries = [native, third]
		const slots = liveSlotsWith(entries)
		const stop = install(slots, (_props, renderNative) => renderNative())
		const originalWrapper = slots.registered[0].entry
		entries.splice(entries.indexOf(native), 1)
		slots.notify()
		assert.equal(originalWrapper.children, undefined)

		entries.push({ component: Replacement, children })
		slots.notify()
		const wrapper = entries.find(entry => entry.registrant === 'dsh-tavern')
		assert.equal(wrapper.children, children)
		assert.equal(wrapper.component({}), Replacement)
		stop()
		assert.ok(entries.includes(third))
		assert.deepEqual(slots.releasedChildren, [])
	}
})

test('同一注册表重复挂载不抛错并保留已有覆盖，首个卸载后可接管', () => {
  const Native = function Native() {}
  const inject = function inject() { return {} }
  const children = { 'conversation.chat.node': { kind: 'keyed', scope: 'session' } }
  const native = { component: Native, children, inject, registrant: 'host' }
  const slots = liveSlotsWith([native])
  const stopOne = install(slots, () => null)
  const stopTwo = install(slots, () => null)
  assert.equal(slots.registered.length, 1)
  assert.equal(slots.registered[0].entry.children, children)
  assert.equal(native.children, children)
  stopOne()
  assert.equal(slots.registered[0].disposed, true)
  slots.notify()
  assert.equal(slots.registered.length, 2)
  assert.equal(slots.registered[1].entry.children, children)
  assert.equal(native.children, children)
  stopTwo()
  assert.equal(slots.registered[1].disposed, true)
  assert.deepEqual(slots.releasedChildren, [])
})

test('已有其他插件同优先级覆盖时不抢占且不抛错', () => {
  const Native = function Native() {}
  const Other = function Other() {}
  const inject = function inject() { return {} }
  const children = { 'conversation.chat.node': { kind: 'keyed', scope: 'session' } }
  const otherChildren = { 'conversation.chat.node': { kind: 'keyed', scope: 'session' } }
  const native = { component: Native, children, inject, registrant: 'host' }
  const other = { component: Other, options: { priority: -1e-6 }, children: otherChildren, inject, registrant: 'other' }
  const slots = liveSlotsWith([native, other])
  const stop = install(slots, () => null)
  assert.equal(slots.registered.length, 0)
  assert.ok(slots.entries(key).includes(other))
  assert.equal(other.children, otherChildren)
  assert.equal(native.children, children)
  slots.entries(key).splice(slots.entries(key).indexOf(other), 1)
  slots.notify()
  assert.equal(slots.registered.length, 1)
  assert.equal(slots.registered[0].entry.children, children)
  stop()
  assert.equal(slots.registered[0].disposed, true)
  assert.deepEqual(slots.releasedChildren, [])
})

test('第三方 -1 覆盖卸载后酒馆接管且第三方可重新注册 -1', () => {
  const Native = function Native() {}
  const Third = function Third() {}
  const inject = function inject() { return {} }
  const children = { 'conversation.chat.node': { kind: 'keyed', scope: 'session' } }
  const thirdChildren = { 'conversation.chat.node': { kind: 'keyed', scope: 'session' } }
  const native = { component: Native, children, inject, registrant: 'host' }
  const third = { component: Third, options: { priority: -1 }, children: thirdChildren, inject, registrant: 'third' }
  const entries = [third, native]
  const slots = liveSlotsWith(entries)
  const stop = install(slots, () => null)
  assert.equal(slots.registered.length, 1)
  const tavern = slots.registered[0].entry
  assert.equal(tavern.options.priority, -1e-6)
  assert.equal(tavern.children, children)
  const active = () => [...entries].sort((a, b) => (a.options?.priority ?? 0) - (b.options?.priority ?? 0))[0]
  assert.equal(active(), third)
  entries.splice(entries.indexOf(third), 1)
  assert.equal(active(), tavern)
  const thirdDispose = slots.register({
    name: key, priority: -1, children: thirdChildren, inject, registrant: 'third'
  }, Third)
  const thirdAgain = entries.find(entry => entry.registrant === 'third')
  assert.ok(thirdAgain)
  assert.equal(active(), thirdAgain)
  stop()
  assert.equal(tavern.children, undefined)
  assert.equal(native.children, children)
  assert.equal(thirdAgain.children, thirdChildren)
  thirdDispose()
})

test('第三方 -0.5 覆盖在酒馆先挂载时仍优先且可重挂', () => {
  const Native = function Native() {}
  const Third = function Third() {}
  const inject = function inject() { return {} }
  const children = { 'conversation.chat.node': { kind: 'keyed', scope: 'session' } }
  const thirdChildren = { 'conversation.chat.node': { kind: 'keyed', scope: 'session' } }
  const native = { component: Native, children, inject, registrant: 'host' }
  const entries = [native]
  const slots = liveSlotsWith(entries)
  const stop = install(slots, () => null)
  const tavern = slots.registered[0].entry
  assert.equal(tavern.options.priority, -1e-6)
  const active = () => [...entries].sort((a, b) => (a.options?.priority ?? 0) - (b.options?.priority ?? 0))[0]
  const thirdDispose = slots.register({
    name: key, priority: -0.5, children: thirdChildren, inject, registrant: 'third'
  }, Third)
  const third = entries.find(entry => entry.registrant === 'third')
  assert.equal(active(), third)
  thirdDispose()
  assert.equal(active(), tavern)
  const thirdDisposeAgain = slots.register({
    name: key, priority: -0.5, children: thirdChildren, inject, registrant: 'third'
  }, Third)
  const thirdAgain = entries.find(entry => entry.registrant === 'third')
  assert.equal(active(), thirdAgain)
  stop()
  assert.equal(native.children, children)
  assert.equal(thirdAgain.children, thirdChildren)
  thirdDisposeAgain()
})

test('注册竞态抛优先级冲突时不向外抛错', () => {
  const Native = function Native() {}
  const inject = function inject() { return {} }
  const slots = slotsWith([{ component: Native, children: { 'conversation.chat.node': {} }, inject }])
  let conflict = true, attempts = 0
  slots.register = () => {
    attempts += 1
    if (conflict) {
      conflict = false
      throw new Error('single slot "conversation.chat.flow" already has a registration at priority -1')
    }
    return () => {}
  }
  let stop
  assert.doesNotThrow(() => { stop = install(slots, () => null) })
  assert.equal(attempts, 1)
  slots.notify()
  assert.equal(attempts, 2)
  stop()
})
