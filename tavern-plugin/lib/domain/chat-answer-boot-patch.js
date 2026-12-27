// Page-side half of the answer-step fix (chat-answer-step.js): a desktop host keeps the
// chat view in a read-only app.asar, so the install-time patch cannot write it. A small
// script injected first into index.html wraps window.__ModuleLoader__.load and rebuilds
// the affected view factories from patched source when they register. A factory is a
// self-contained `(require) => …` bundle, so rebuilding it loses no scope. Any failure
// (a changed shape, a CSP without eval) leaves the original factory in place.
import { patchChatSource } from './chat-answer-step.js'
import { patchReasoningChatSource } from './chat-reasoning-fold.js'
import { patchSettingsModelsSource } from './settings-models-endpoints.js'
import { patchToolReplyStreamChatSource } from './chat-tool-reply-stream.js'
import { patchTurnUsageTimingChatSource } from './chat-turn-usage-timing.js'

export const CHAT_UI_MODULE_ID = '@deepseek-ai/dsh-client-ui-chat'
export const TRAJECTORY_UI_MODULE_ID = '@deepseek-ai/dsh-client-ui-trajectory'
export const SETTINGS_MODELS_UI_MODULE_ID = '@deepseek-ai/dsh-client-ui-settings-models'

// The initial prompt for a real request belongs to that request's turn. Hoisting
// that cell ahead of an opening turn also hoists its entire turn in the layout.
// DSH <=0.2.3-alpha.3 used `layoutEntryOrder` with `-Infinity` for initial prompts,
// which this regex patches. DSH >=0.2.3-alpha.4 natively orders trajectory entries
// via `orderLayoutEntries` + `turnStartSeq`, already anchoring each initial prompt
// to its own turn's start seq; returning `unmatched` there safely preserves the
// native behavior without modifying the factory.
export function patchTrajectoryPromptOrder(text) {
  const marker = '/* dsh-tavern:trajectory-prompt-order */'
  if (text.includes(marker)) return { status: 'patched', text }
  const order = /(function\s+layoutEntryOrder\s*\(\s*([\w$]+)\s*\)\s*\{\s*return\s+\2\.kind\s*===\s*(['"`])system\3\s*&&\s*\2\.change\.kind\s*===\s*(['"`])initial\4)(\s*\?\s*(?:Number\.NEGATIVE_INFINITY|-Infinity)\s*:\s*\2\.seq\b)/
  const patched = text.replace(order, (_match, condition, entry, _systemQuote, _initialQuote, result) =>
    condition + ' && ' + marker + entry + '.request === undefined' + result)
  return patched === text ? { status: 'unmatched', text } : { status: 'applied', text: patched }
}

export function chatAnswerBootScript() {
  return `(function () {
  var CHAT_ID = ${JSON.stringify(CHAT_UI_MODULE_ID)}
  var TRAJECTORY_ID = ${JSON.stringify(TRAJECTORY_UI_MODULE_ID)}
  var SETTINGS_MODELS_ID = ${JSON.stringify(SETTINGS_MODELS_UI_MODULE_ID)}
  var patchChatSource = ${patchChatSource.toString()}
  var patchReasoningChatSource = ${patchReasoningChatSource.toString()}
  var patchSettingsModelsSource = ${patchSettingsModelsSource.toString()}
  var patchToolReplyStreamChatSource = ${patchToolReplyStreamChatSource.toString()}
  var patchTurnUsageTimingChatSource = ${patchTurnUsageTimingChatSource.toString()}
  var patchTrajectoryPromptOrder = ${patchTrajectoryPromptOrder.toString()}
  function patchFactory(id, factory) {
    try {
      var source = String(factory)
      var changed = false
      var patches = id === TRAJECTORY_ID ? [patchTrajectoryPromptOrder]
        : id === SETTINGS_MODELS_ID ? [patchSettingsModelsSource]
        : [patchChatSource, patchReasoningChatSource, patchToolReplyStreamChatSource, patchTurnUsageTimingChatSource]
      for (var patch of patches) {
        var result = patch(source)
        if (result.status === 'applied') { source = result.text; changed = true }
      }
      if (!changed) return factory
      var rebuilt = new Function('return (' + source + ')')()
      return typeof rebuilt === 'function' ? rebuilt : factory
    } catch (error) {
      console.warn('[dsh-tavern] 界面补丁未生效：', id, error)
      return factory
    }
  }
  function installed(load) {
    return function (registration) {
      if (registration && (registration.id === CHAT_ID || registration.id === TRAJECTORY_ID || registration.id === SETTINGS_MODELS_ID) && typeof registration.factory === 'function') {
        var factory = patchFactory(registration.id, registration.factory)
        if (factory !== registration.factory) registration = Object.assign({}, registration, { factory: factory })
      }
      return load.call(this, registration)
    }
  }
  function wrap(loader) {
    if (!loader || typeof loader.load !== 'function' || loader.__dshTavernAnswerStep) return loader
    // The host swaps its queued loader for the live one by assigning load again; keep wrapping.
    var current = installed(loader.load)
    try {
      Object.defineProperty(loader, 'load', { configurable: true, enumerable: true,
        get: function () { return current },
        set: function (value) { current = typeof value === 'function' ? installed(value) : value } })
      Object.defineProperty(loader, '__dshTavernAnswerStep', { value: true })
    } catch (error) { loader.load = current }
    return loader
  }
  var loader = wrap(window.__ModuleLoader__)
  try {
    Object.defineProperty(window, '__ModuleLoader__', { configurable: true, enumerable: true,
      get: function () { return loader },
      set: function (value) { loader = wrap(value) } })
  } catch (error) { console.warn('[dsh-tavern] 回复步骤补丁未能安装：', error) }
})()`
}

/** Put the script first in the page head, before any plugin bundle registers its factory. */
export function installChatAnswerBootPatch(ctx) {
  ctx.inject(['webServer'], webCtx => {
    webCtx.on('webserver/index-inject', table => {
      if (!Array.isArray(table) || table.some(row => row?.dshTavernAnswerStep)) return
      table.unshift({ kind: 'script', placement: 'head', text: chatAnswerBootScript(), dshTavernAnswerStep: true })
    })
  })
}
